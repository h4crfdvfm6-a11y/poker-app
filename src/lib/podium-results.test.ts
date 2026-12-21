import assert from "node:assert/strict";
import test from "node:test";
import { startHand } from "./poker/engine";
import { parseCard } from "./poker/cards";

process.env.DATABASE_URL = "";

test("private podium summaries survive retries and exclude unfinished events", async t => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { startTournament } = await import("./tournament");
  const { recordHandFees } = await import("./club-fees");
  const { podiumResults, elapsed } = await import("./podium-results");
  await ensureClubSeeded();
  assert.equal(elapsed(9049), "02:30:49");
  assert.equal(elapsed(null), "");
  const ids = ["podium_a","podium_b","podium_c"];
  await sql(`insert into tournaments (id,club_id,title,buy_in,fee,starting_stack,max_players,blind_minutes,status,kind,game_type,bounty_pct)
    values ('podium_test',$1,'Bounty Hunter',100,0,1000,9,10,'scheduled','mtt','NLH',50)`,[DEFAULT_CLUB_ID]);
  for (const id of ids) {
    await sql("insert into members(id,club_id,display_name) values ($1,$2,$1)", [id,DEFAULT_CLUB_ID]);
    await sql("insert into tournament_entries(tournament_id,member_id) values ('podium_test',$1)", [id]);
  }
  await startTournament("podium_test");
  const [row] = await sql<{table_id:string}>("select table_id from tournaments where id='podium_test'");
  const state = startHand(ids.map((id,seat)=>({seat,memberId:id,name:id,stack:1000})),{
    button:0,handNo:1,sb:10,bb:20,rakePercent:0,rakeCapBb:0,bbjpEnabled:false,bbjpTrigger:"AAAKK",gameType:"NLH",
  });
  state.street = "showdown";
  state.endedAt = 100;
  state.board = ["Ac","Kd","7s","4c","2h"].map(parseCard);
  state.seats[0].hole = ["As","Ah"].map(parseCard);
  state.seats[1].hole = ["Kh","Ks"].map(parseCard);
  state.seats[2].hole = ["Th","Js"].map(parseCard);
  state.seats[2].folded = true;
  state.result = { winners:[{seat:0,amount:30}],rake:0,bbjpFee:0 };
  const save = () => recordHandFees(row.table_id,DEFAULT_CLUB_ID,state);
  await save(); await save();
  state.endedAt = 200;
  state.handNo++;
  state.seats[0].hole = ["8s","9d"].map(parseCard);
  await save();
  await sql(`update tournament_entries set busted_at=now(), finish_place=case when member_id='podium_a' then 1 else 2 end,
    prize=140, bounties_won=36.80 where tournament_id='podium_test'`);
  assert.deepEqual(await podiumResults(ids[0],""), []);
  await sql("update tournaments set status='finished' where id='podium_test'");
  const [a]=await podiumResults(ids[0],"");
  assert.equal(a.players,3);
  assert.equal(a.prize,140);
  assert.equal(a.bounties,36.8);
  assert.deepEqual(a.cards,[[],["As","Ah"],["8s","9d"]]);
  assert.deepEqual((await podiumResults(ids[1],""))[0].cards,[["Kh","Ks"],[],["Kh","Ks"]]);
  assert.deepEqual((await podiumResults(ids[2],""))[0].cards,[[],[],["Th","Js"]]);
  assert.deepEqual(await podiumResults("stranger","podium_test"),[]);
  assert.equal((await sql("select * from hand_fees where table_id=$1",[row.table_id])).length,0);
});
