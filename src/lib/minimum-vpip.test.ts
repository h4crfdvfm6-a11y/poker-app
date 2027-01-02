import assert from "node:assert/strict";
import test from "node:test";
import { applyAction, startHand, stampHistory } from "./poker/engine";
process.env.DATABASE_URL = "";
process.env.TEST_BOTS = "0";

void test("minimum VPIP warns, then cashes out safely between hands", { timeout: 180_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db"); t.after(closeDatabase);
  const club = await import("./club");
  const { getTableView } = await import("./table-play");
  const { saveOptions, removeOptions } = await import("./option-store");
  const { recordHandFees } = await import("./club-fees");
  const { enforceMinimumVpip, minimumVpipWarning, minimumVpipKey } = await import("./minimum-vpip");
  const { ruleWords, tableRules } = await import("./table-rules");
  await club.ensureClubSeeded();
  const table = await club.createTable({ title: "Minimum", clubId: club.DEFAULT_CLUB_ID, sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 500, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, isPrivate: false, gameType: "NLH" } as never);
  await getTableView(table.id, null, { trusted: true });
  const ids = ["min_raise", "min_fold", "min_call"];
  for (const [seat, m] of ids.entries()) {
    await sql("insert into members (id, club_id, display_name, role, chip_balance) values ($1,$2,$1,'player',800)", [m, club.DEFAULT_CLUB_ID]);
    await sql("update table_seats set member_id=$3, display_name=$3, stack=200 where table_id=$1 and seat_no=$2", [table.id, seat, m]);
    await sql("insert into chip_ledger (id,club_id,member_id,amount,reason) values ($1,$2,$3,-200,$4)", [`led_${m}`,club.DEFAULT_CLUB_ID,m,`table_buyin:${table.id}`]);
  }
  const hand = (n: number, calls: boolean, smallCalls = false) => {
    const s = startHand(ids.map((memberId,seat)=>({ seat,memberId,name:memberId,stack:200,isBot:false,sittingOut:false })), { handNo:n,button:0,sb:1,bb:2,rakePercent:0,rakeCapBb:0,bbjpEnabled:false,bbjpTrigger:"AAAKK",gameType:"NLH" });
    applyAction(s,0,"raise",6); applyAction(s,1,smallCalls ? "call" : "fold"); applyAction(s,2,calls ? "call" : "fold");
    while (s.toAct != null) applyAction(s,s.toAct,"check");
    stampHistory(s,Date.now()); return s;
  };
  const warn = () => minimumVpipWarning(table.id,ids[1]!);
  const age = async () => {
    const [r] = await sql<{value:string}>("select value from app_settings where key=$1",[minimumVpipKey(table.id)]);
    const w=JSON.parse(r!.value); for(const x of Object.values(w) as Array<{at:number}>) x.at=Date.now()-61_000;
    await sql("update app_settings set value=$2 where key=$1",[minimumVpipKey(table.id),JSON.stringify(w)]);
  };
  for(let n=1;n<=9;n++) await recordHandFees(table.id,club.DEFAULT_CLUB_ID,hand(n,true));
  await enforceMinimumVpip(table.id); assert.equal(await warn(),null,"off by default");
  await saveOptions("table",table.id,club.DEFAULT_CLUB_ID,{minimumVpip:25,minimumVpipHands:10});
  assert.match(ruleWords(tableRules({minimumVpip:25,minimumVpipHands:10},{created_at:new Date()})).join(" "),/25% after 10 hands/);
  await enforceMinimumVpip(table.id); assert.equal(await warn(),null,"sample too small");
  await recordHandFees(table.id,club.DEFAULT_CLUB_ID,hand(10,true));
  await Promise.all(Array.from({length:4},()=>enforceMinimumVpip(table.id)));
  // Only looking at A while other phones poll B must not start B's grace period.
  const other = await club.createTable({ title: "Other screen", clubId: club.DEFAULT_CLUB_ID, sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 500, rakePercent: 0, rakeCapBb: 0, bbjpEnabled: false, isPrivate: false, gameType: "NLH" } as never);
  await getTableView(other.id, null, { trusted: true });
  await sql("update table_seats set member_id=$2, display_name=$2, stack=100 where table_id=$1 and seat_no=0", [other.id, ids[1]]);
  assert.equal(await minimumVpipWarning(other.id, ids[1]!), null);
  const beforeDelivery = (await sql<{value:string}>("select value from app_settings where key=$1", [minimumVpipKey(table.id)]))[0]!.value;
  assert.equal(JSON.parse(beforeDelivery)[ids[1]!].at, 0);
  const realNow = Date.now;
  Date.now = () => realNow() + 120_000;
  try { await enforceMinimumVpip(table.id); } finally { Date.now = realNow; }
  assert.ok((await sql("select 1 from table_seats where table_id=$1 and member_id=$2", [table.id, ids[1]])).length, "unseen warning never removes a player");
  assert.equal((await sql<{value:string}>("select value from app_settings where key=$1", [minimumVpipKey(table.id)]))[0]!.value, beforeDelivery, "unchanged polls do not alter warning state");
  assert.match((await warn())!,/Your VPIP is 0%/);
  const delivered = (await sql<{value:string}>("select value from app_settings where key=$1", [minimumVpipKey(table.id)]))[0]!.value;
  assert.ok(JSON.parse(delivered)[ids[1]!].at > 0, "the player's own response starts their minute");
  const version = async () => (await sql<{version:string}>("select xmin::text as version from app_settings where key=$1", [minimumVpipKey(table.id)]))[0]!.version;
  const untouchedVersion = await version();
  for (let i=0;i<4;i++) { await enforceMinimumVpip(table.id); await warn(); }
  assert.equal(await version(), untouchedVersion, "unchanged warnings cause no database writes");
  assert.equal((await sql<{value:string}>("select value from app_settings where key=$1", [minimumVpipKey(table.id)]))[0]!.value, delivered, "polls neither restart grace nor rewrite warnings");
  assert.equal(await minimumVpipWarning(table.id,ids[0]!),null,"compliant player");
  assert.equal(await minimumVpipWarning(table.id,"watcher"),null,"private warning");
  const [sat] = await sql("select 1 from table_seats where table_id=$1 and member_id=$2",[table.id,ids[1]]); assert.ok(sat,"grace period");
  for(let n=11;n<=20;n++) await recordHandFees(table.id,club.DEFAULT_CLUB_ID,hand(n,true,true));
  await enforceMinimumVpip(table.id); assert.equal(await warn(),null,"recovering to the minimum cancels the warning");
  for(let n=21;n<=50;n++) await recordHandFees(table.id,club.DEFAULT_CLUB_ID,hand(n,true));
  await enforceMinimumVpip(table.id); assert.match((await warn())!,/Your VPIP is 20%/);
  await age();
  const live=hand(51,true); live.street="flop";
  await sql("update table_runtime set state_json=$2, phase='hand', hand_no=11 where table_id=$1",[table.id,JSON.stringify(live)]);
  await enforceMinimumVpip(table.id);
  assert.ok((await sql("select 1 from table_seats where table_id=$1 and member_id=$2",[table.id,ids[1]])).length,"not removed mid-hand");
  await sql("update table_runtime set state_json='{}', phase='waiting' where table_id=$1",[table.id]);
  await Promise.all(Array.from({length:6},()=>enforceMinimumVpip(table.id)));
  assert.equal((await sql("select 1 from table_seats where table_id=$1 and member_id=$2",[table.id,ids[1]])).length,0);
  const [money]=await sql<{chip_balance:string}>("select chip_balance from members where id=$1",[ids[1]]); assert.equal(Number(money!.chip_balance),1000);
  const cashouts=await sql("select 1 from chip_ledger where member_id=$1 and reason=$2",[ids[1],`table_cashout:${table.id}`]); assert.equal(cashouts.length,1,"concurrent cleanup pays exactly once");
  assert.equal(await warn(),null);
  // Returning is a new session, with no inherited warning/count.
  await sql("update table_seats set member_id=$2,display_name=$2,stack=100 where table_id=$1 and seat_no=1",[table.id,ids[1]]);
  await sql("insert into chip_ledger (id,club_id,member_id,amount,reason,created_at) values ('led_return_min',$1,$2,-100,$3,now()+interval '5 seconds')",[club.DEFAULT_CLUB_ID,ids[1],`table_buyin:${table.id}`]);
  await enforceMinimumVpip(table.id); assert.equal(await warn(),null);
  // Other low players are exempt when bots or tournaments.
  await sql("delete from chip_ledger where id='led_return_min'");
  await sql("update table_seats set member_id='min_fold',is_bot=true where table_id=$1 and seat_no=1",[table.id]);
  await enforceMinimumVpip(table.id); assert.equal(await warn(),null);
  await sql("update table_seats set is_bot=false where table_id=$1 and seat_no=1",[table.id]);
  await sql("update cash_tables set format='tournament' where id=$1",[table.id]);
  await enforceMinimumVpip(table.id); assert.equal(await warn(),null);
  // Broken optional state must not block the next hand.
  await sql("update cash_tables set format='ring' where id=$1", [table.id]);
  await sql("update app_settings set value='broken-json' where key=$1", [minimumVpipKey(table.id)]);
  await sql("update table_runtime set state_json='{}',phase='waiting' where table_id=$1", [table.id]);
  const recovered = await getTableView(table.id, ids[0]!, { trusted: true, advance: true });
  assert.ok(recovered.hand, "next hand dealt despite corrupt warning state");
  await removeOptions("table",table.id);
  assert.equal((await sql("select 1 from app_settings where key=$1",[minimumVpipKey(table.id)])).length,0);
});
