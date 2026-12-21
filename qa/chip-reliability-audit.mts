/**
 * Chip reconciliation and reliability audit.
 * Uses the local PGlite database only. Does not modify production code.
 */
process.env.DATABASE_URL = "";

import { writeFileSync } from "node:fs";
import { startHand, applyAction } from "../src/lib/poker/engine.ts";
import { parseCard } from "../src/lib/poker/cards.ts";

const OUT = new URL("./chip-reliability-results.json", import.meta.url).pathname;

type Finding = { name: string; ok: boolean; detail: string; executed: true };

const findings: Finding[] = [];
function record(name: string, ok: boolean, detail: string) {
  findings.push({ name, ok, detail, executed: true });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
}

function cents(n: number) {
  return Math.round(n * 100) / 100;
}

async function main() {
  const { sql, closeDatabase, withTransaction } = await import("../src/lib/db.ts");
  const { settleBusts } = await import("../src/lib/mtt.ts");
  const { ensureClubSeeded, DEFAULT_CLUB_ID, createTournament, registerForTournament, unregisterFromTournament, closeTable } =
    await import("../src/lib/club.ts");
  const { cancelScheduledTournament } = await import("../src/lib/tournament-cancel.ts");
  const { startTournament } = await import("../src/lib/tournament.ts");
  const { getTableView, sitAtTable, leaveTable, playerAction } = await import("../src/lib/table-play.ts");
  const { requestLeave } = await import("../src/lib/seat-presence.ts");
  const { enforceActionTimeout } = await import("../src/lib/action-timeout.ts");
  const { rebuyTournament } = await import("../src/lib/tournament-rebuy.ts");
  const { requestAddOn } = await import("../src/lib/table-addon.ts");
  const { voidHand } = await import("../src/lib/admin-tools.ts");

  await ensureClubSeeded();

  let seq = 0;
  async function player(tag: string, chips = 5000) {
    const id = `aud_${tag}_${++seq}`;
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance) values ($1,$2,$1,'player',$3)`,
      [id, DEFAULT_CLUB_ID, chips],
    );
    await sql(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1,$2,$3,$4,'audit_start','audit')`,
      [`led_${id}`, DEFAULT_CLUB_ID, id, chips],
    );
    return id;
  }
  async function balance(id: string) {
    const [row] = await sql<{ chip_balance: string }>("select chip_balance from members where id = $1", [id]);
    return Number(row?.chip_balance ?? 0);
  }
  async function rake() {
    const [row] = await sql<{ total_rake: string }>("select total_rake from club_rake where club_id = $1", [DEFAULT_CLUB_ID]);
    return Number(row?.total_rake ?? 0);
  }
  async function jackpot() {
    const [row] = await sql<{ balance: string; backup: string }>(
      "select balance, coalesce(backup,0) as backup from bbjp_settings where club_id = $1",
      [DEFAULT_CLUB_ID],
    );
    return Number(row?.balance ?? 0) + Number(row?.backup ?? 0);
  }

  // --- engine money, no database ---
  {
    const s = startHand(
      [1, 2, 3].map((n) => ({ seat: n, memberId: `m${n}`, name: `P${n}`, stack: 100 })),
      { handNo: 1, button: 1, sb: 1, bb: 2, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, bbjpTrigger: "AAAKK" },
    );
    applyAction(s, 1, "raise", 20);
    applyAction(s, 2, "fold");
    applyAction(s, 3, "fold");
    const total = s.seats.reduce((a, x) => a + x.stack, 0) + (s.result?.rake ?? 0);
    record("uncalled raise refund", Math.abs(total - 300) < 1e-9, `total ${total}, rake ${s.result?.rake}`);
  }
  {
    let bad = 0;
    for (let k = 0; k < 200; k++) {
      const s = startHand(
        [
          { seat: 1, memberId: "a", name: "A", stack: 10 },
          { seat: 2, memberId: "b", name: "B", stack: 40 },
          { seat: 3, memberId: "c", name: "C", stack: 100 },
        ],
        { handNo: k, button: 3, sb: 1, bb: 2, rakePercent: 0, rakeCapBb: 3, bbjpEnabled: false, bbjpTrigger: "AAAKK" },
      );
      let guard = 0;
      while (s.street !== "showdown" && guard++ < 10) applyAction(s, s.toAct!, "allin");
      const pay = new Map(s.result!.winners.map((w) => [w.seat, w.amount]));
      const total = s.seats.reduce((a, x) => a + x.stack, 0);
      if (Math.abs(total - 150) > 1e-9) bad++;
      if ((pay.get(1) ?? 0) > 30 + 1e-9) bad++;
      if ((pay.get(2) ?? 0) > 90 + 1e-9) bad++;
      if (s.seats.find((x) => x.seat === 3)!.stack < 60 - 1e-9) bad++;
    }
    record("side pots and multiple all-ins", bad === 0, `${bad} violations in 200 hands`);
  }
  {
    let bad = 0;
    let rakeSeen = 0;
    for (let k = 0; k < 80; k++) {
      const s = startHand(
        [1, 2, 3, 4].map((n) => ({ seat: n, memberId: `m${n}`, name: `P${n}`, stack: 200 })),
        { handNo: k, button: 1, sb: 1, bb: 2, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: true, bbjpTrigger: "AAAKK", bbjpRakeShare: 25 },
      );
      let guard = 0;
      while (s.street !== "showdown" && guard++ < 12) applyAction(s, s.toAct!, "allin");
      const total = s.seats.reduce((a, x) => a + x.stack, 0) + (s.result?.rake ?? 0) + (s.result?.bbjpFee ?? 0);
      if (Math.abs(total - 800) > 1e-9) bad++;
      rakeSeen += (s.result?.rake ?? 0) + (s.result?.bbjpFee ?? 0);
    }
    record("rake and jackpot fee conservation", bad === 0 && rakeSeen > 0, `${bad} breaks in 80 hands, fees collected ${cents(rakeSeen)}`);
  }
  {
    const fees = [0.01, 0.03, 0.07, 1, 1.01, 6];
    const rows = [];
    let bad = 0;
    for (const fee of fees) {
      const toBackup = Math.round(fee * 20) / 100;
      const toPot = Math.round((fee - toBackup) * 100) / 100;
      if (cents(toBackup + toPot) !== fee) bad++;
      rows.push(`${fee}->${toPot}+${toBackup}`);
    }
    record("jackpot backup split", bad === 0, rows.join("; "));
  }
  {
    const s = startHand(
      [1, 2].map((n) => ({ seat: n, memberId: `m${n}`, name: `P${n}`, stack: 0.55 })),
      { handNo: 1, button: 1, sb: 0.05, bb: 0.1, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, bbjpTrigger: "AAAKK" },
    );
    s.seats[0]!.hole = [parseCard("2c"), parseCard("3d")];
    s.seats[1]!.hole = [parseCard("2h"), parseCard("3s")];
    s.deck = ["9c", "Ah", "Kh", "Qh", "4d", "Jh", "5c", "Th"].map(parseCard);
    while (s.street !== "showdown") applyAction(s, s.toAct!, "allin");
    const amounts = s.result!.winners.map((w) => w.amount).sort((a, b) => a - b);
    const total = s.seats.reduce((a, x) => a + x.stack, 0) + s.result!.rake;
    record(
      "split pot odd chip",
      Math.abs(total - 1.1) < 1e-9 && amounts[0] === 0.52 && amounts[1] === 0.53,
      `shares ${amounts.join("/")}, rake ${s.result!.rake}, total ${total}`,
    );
  }
  {
    let lost = 0;
    const cases = [
      [1.01, 2],
      [1.01, 3],
      [10.33, 3],
      [50, 1],
      [50, 2],
    ] as const;
    const rows = [];
    for (const [bounty, n] of cases) {
      const share = Math.floor((bounty / n) * 100) / 100;
      let distributed = 0;
      for (let i = 0; i < n; i++) {
        const cash = Math.floor((share / 2) * 100) / 100;
        distributed += cash + Math.round((share - cash) * 100) / 100;
      }
      distributed = cents(distributed);
      const gap = cents(bounty - distributed);
      if (gap) lost++;
      rows.push(`${bounty}/${n} lost ${gap}`);
    }
    record("bounty split rounding", lost === 0, rows.join("; "));
  }
  {
    const pool = 100.01;
    const loser = Math.floor(pool * 0.5 * 100) / 100;
    const winner = Math.floor(pool * 0.25 * 100) / 100;
    const others = cents(pool - loser - winner);
    const each = Math.floor((others / 2) * 100) / 100;
    const last = cents(others - each);
    record(
      "jackpot payout shares",
      cents(loser + winner + each + last) === pool,
      `pool ${pool} -> loser ${loser}, winner ${winner}, others ${each}+${last}`,
    );
  }

  // --- registration, cancel, refunds ---
  {
    const a = await player("regA", 1000);
    const b = await player("regB", 1000);
    const t = await createTournament({
      title: "audit cancel",
      buyIn: 100,
      fee: 10,
      startingStack: 1000,
      maxPlayers: 4,
      blindMinutes: 1,
      botsEnabled: false,
    });
    const rakeBefore = await rake();
    await registerForTournament(t.id, a);
    await registerForTournament(t.id, b);
    let double = "";
    try {
      await registerForTournament(t.id, a);
    } catch (e) {
      double = e instanceof Error ? e.message : String(e);
    }
    const afterReg = (await balance(a)) + (await balance(b));
    await unregisterFromTournament(t.id, b);
    const afterUnreg = await balance(b);
    await registerForTournament(t.id, b);
    const cancelled = await cancelScheduledTournament(t.id);
    const afterCancel = (await balance(a)) + (await balance(b));
    const rakeAfter = await rake();
    record(
      "registration and scheduled cancel refunds",
      afterReg === 1780 &&
        double.includes("Already registered") &&
        afterUnreg === 1000 &&
        cancelled.refunded === 2 &&
        afterCancel === 2000 &&
        Math.abs(rakeAfter - rakeBefore) < 0.001,
      `after register ${afterReg}, double "${double}", unregister ${afterUnreg}, cancel refunded ${cancelled.refunded}, balances ${afterCancel}, rake delta ${cents(rakeAfter - rakeBefore)}`,
    );
  }
  {
    const a = await player("runA", 1000);
    const b = await player("runB", 1000);
    const t = await createTournament({
      title: "audit running cancel",
      buyIn: 50,
      fee: 0,
      startingStack: 500,
      maxPlayers: 2,
      blindMinutes: 1,
      botsEnabled: false,
    });
    await registerForTournament(t.id, a);
    await registerForTournament(t.id, b);
    await startTournament(t.id);
    let message = "";
    try {
      await cancelScheduledTournament(t.id);
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    const [row] = await sql<{ status: string }>("select status from tournaments where id = $1", [t.id]);
    record(
      "running tournament cancel",
      row?.status === "running" && message.includes("hasn't started"),
      `status ${row?.status}, cancel said "${message}", balances ${(await balance(a)) + (await balance(b))}`,
    );
  }

  async function openTables(tournamentId: string) {
    return sql<{ id: string }>(
      "select id from cash_tables where tournament_id = $1 and status = 'open' order by id",
      [tournamentId],
    );
  }
  async function warp(tournamentId: string, tableId: string) {
    const [row] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tableId]);
    let stateJson = row?.state_json ?? "{}";
    if (stateJson.includes('"endedAt":')) {
      const st = JSON.parse(stateJson);
      if (st.endedAt) st.endedAt -= 60_000;
      stateJson = JSON.stringify(st);
    }
    await sql("update table_runtime set updated_at = now() - interval '60 seconds', state_json = $2 where table_id = $1", [
      tableId,
      stateJson,
    ]);
    await sql("update tournaments set level_started_at = level_started_at - interval '20 seconds' where id = $1", [
      tournamentId,
    ]);
  }
  async function actingMember(tableId: string) {
    const [rt] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tableId]);
    const state = JSON.parse(rt?.state_json || "{}") as {
      street?: string;
      toAct?: number | null;
      seats?: Array<{ seat: number; memberId: string; folded?: boolean }>;
    };
    const actor = state.seats?.find((s) => s.seat === state.toAct)?.memberId ?? null;
    return { state, actor };
  }

  async function actHumans(tableId: string) {
    for (let i = 0; i < 16; i++) {
      try {
        await getTableView(tableId, null, { advance: true, trusted: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes("Table not open")) return;
        throw error;
      }
      const [rt] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tableId]);
      const state = JSON.parse(rt?.state_json || "{}") as {
        street?: string;
        toAct?: number | null;
        seats?: Array<{ seat: number; memberId: string }>;
      };
      if (!state.street || state.street === "showdown" || state.street === "waiting" || state.toAct == null) return;
      const actor = state.seats?.find((s) => s.seat === state.toAct)?.memberId;
      if (!actor) return;
      try {
        await playerAction(tableId, actor, "allin");
      } catch {
        try {
          await playerAction(tableId, actor, "fold");
        } catch {
          return;
        }
      }
    }
  }
  async function playTournament(tournamentId: string, rounds = 800) {
    for (let round = 0; round < rounds; round++) {
      const [tour] = await sql<{ status: string }>("select status from tournaments where id = $1", [tournamentId]);
      if (tour?.status === "finished") return round;
      const tables = await openTables(tournamentId);
      for (const tb of tables) {
        try {
          await warp(tournamentId, tb.id);
          await actHumans(tb.id);
          await getTableView(tb.id, null, { advance: true, trusted: true });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!message.includes("Table not open")) throw error;
        }
      }
    }
    throw new Error(`tournament ${tournamentId} did not finish`);
  }

  async function clubTotal(ids: string[]) {
    let sum = 0;
    for (const id of ids) sum += await balance(id);
    return cents(sum);
  }

  async function sitWhenReady(tableId: string, memberId: string, seat: number, buyIn: number) {
    let last = "";
    for (let i = 0; i < 24; i++) {
      const [rt] = await sql<{ phase: string; state_json: string }>(
        "select phase, state_json from table_runtime where table_id = $1",
        [tableId],
      );
      const st = JSON.parse(rt?.state_json || "{}") as { street?: string };
      if (rt?.phase === "hand" || (st.street && st.street !== "waiting" && st.street !== "showdown")) {
        await actHumans(tableId);
      }
      await sql(
        `update table_runtime set state_json = jsonb_set(coalesce(nullif(state_json,''),'{}')::jsonb, '{endedAt}', '1'::jsonb)::text
         where table_id = $1 and phase = 'showdown'`,
        [tableId],
      ).catch(() => undefined);
      await getTableView(tableId, null, { advance: true, trusted: true }).catch(() => undefined);
      try {
        await sitAtTable(tableId, memberId, seat, buyIn);
        return;
      } catch (error) {
        last = error instanceof Error ? error.message : String(error);
        if (!last.includes("Wait for the hand")) throw error;
      }
    }
    throw new Error(`could not sit ${memberId}: ${last}`);
  }

  // --- Sit and Go conservation ---
  {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await player(`sng${i}`, 1000));
    const before = await clubTotal(ids);
    const rakeBefore = await rake();
    const t = await createTournament({
      title: "audit sng",
      buyIn: 100,
      fee: 10,
      startingStack: 500,
      maxPlayers: 4,
      blindMinutes: 1,
      botsEnabled: false,
    });
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    const rounds = await playTournament(t.id);
    const [tour] = await sql<{ status: string; prize_pool: string }>(
      "select status, prize_pool from tournaments where id = $1",
      [t.id],
    );
    const prizes = await sql<{ prize: string; finish_place: number }>(
      "select prize, finish_place from tournament_entries where tournament_id = $1 order by finish_place",
      [t.id],
    );
    const paid = cents(prizes.reduce((a, r) => a + Number(r.prize), 0));
    const after = await clubTotal(ids);
    const rakeAfter = await rake();
    const places = prizes.map((p) => p.finish_place).join(",");
    record(
      "sit and go chip conservation",
      tour?.status === "finished" &&
        paid === 400 &&
        after === before - 40 &&
        Math.abs(rakeAfter - rakeBefore - 40) < 0.001 &&
        places === "1,2,3,4",
      `rounds ${rounds}, status ${tour?.status}, prizes ${paid}, player chips ${before} -> ${after}, rake +${cents(rakeAfter - rakeBefore)}, places ${places}`,
    );
  }

  // --- bounty tournament ---
  {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await player(`bh${i}`, 1000));
    const before = await clubTotal(ids);
    const rakeBefore = await rake();
    const t = await createTournament({
      title: "audit bounty",
      buyIn: 100,
      fee: 0,
      startingStack: 400,
      maxPlayers: 4,
      blindMinutes: 1,
      botsEnabled: false,
    });
    await sql("update tournaments set bounty_pct = 50 where id = $1", [t.id]);
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    const rounds = await playTournament(t.id);
    const rows = await sql<{ prize: string; bounty: string; bounties_won: string; finish_place: number }>(
      "select prize, bounty, bounties_won, finish_place from tournament_entries where tournament_id = $1",
      [t.id],
    );
    const prizes = cents(rows.reduce((a, r) => a + Number(r.prize), 0));
    const won = cents(rows.reduce((a, r) => a + Number(r.bounties_won), 0));
    const left = rows.every((r) => Number(r.bounty) === 0);
    const after = await clubTotal(ids);
    const rakeAfter = await rake();
    record(
      "bounty tournament conservation",
      prizes === 200 && left && Math.abs(won - 200) < 0.001 && after === before && Math.abs(rakeAfter - rakeBefore) < 0.001,
      `rounds ${rounds}, prizes ${prizes}, bounties won ${won}, balances ${before} -> ${after}, places ${rows.map((r) => r.finish_place).sort().join(",")}`,
    );
  }

  // --- multi-table ---
  {
    const ids = [];
    for (let i = 0; i < 10; i++) ids.push(await player(`mtt${i}`, 1000));
    const before = await clubTotal(ids);
    const t = await createTournament({
      title: "audit mtt",
      buyIn: 80,
      fee: 5,
      startingStack: 300,
      maxPlayers: 10,
      blindMinutes: 1,
      botsEnabled: false,
    });
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    const tablesAtStart = (await openTables(t.id)).length;
    const rounds = await playTournament(t.id, 1500);
    const prizes = await sql<{ prize: string; finish_place: number | null }>(
      "select prize, finish_place from tournament_entries where tournament_id = $1",
      [t.id],
    );
    const paid = cents(prizes.reduce((a, r) => a + Number(r.prize), 0));
    const placed = prizes.every((p) => p.finish_place != null);
    const after = await clubTotal(ids);
    record(
      "multi-table tournament conservation",
      tablesAtStart === 2 && placed && paid === 800 && after === before - 50,
      `tables ${tablesAtStart}, rounds ${rounds}, prizes ${paid}, chips ${before} -> ${after}`,
    );
  }

  // --- spin ---
  {
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push(await player(`spin${i}`, 1000));
    const before = await clubTotal(ids);
    const rakeBefore = await rake();
    const [floatBefore] = await sql<{ bot_float: string }>("select bot_float from club_rake where club_id = $1", [DEFAULT_CLUB_ID]);
    const t = await createTournament({
      title: "audit spin",
      buyIn: 100,
      fee: 0,
      startingStack: 300,
      maxPlayers: 3,
      blindMinutes: 1,
      kind: "spin",
      botsEnabled: false,
    });
    for (const id of ids) await registerForTournament(t.id, id);
    const [started] = await sql<{ status: string; prize_pool: string; spin_multiplier: string | null }>(
      "select status, prize_pool, spin_multiplier from tournaments where id = $1",
      [t.id],
    );
    const rounds = started?.status === "running" || started?.status === "finished" ? await playTournament(t.id) : -1;
    const [done] = await sql<{ status: string; prize_pool: string; spin_multiplier: string | null }>(
      "select status, prize_pool, spin_multiplier from tournaments where id = $1",
      [t.id],
    );
    const prizes = await sql<{ prize: string }>("select prize from tournament_entries where tournament_id = $1", [t.id]);
    const paid = cents(prizes.reduce((a, r) => a + Number(r.prize), 0));
    const after = await clubTotal(ids);
    const [floatAfter] = await sql<{ bot_float: string }>("select bot_float from club_rake where club_id = $1", [DEFAULT_CLUB_ID]);
    const rakeAfter = await rake();
    const mult = Number(done?.spin_multiplier ?? started?.spin_multiplier ?? 0);
    const expectedPrize = 100 * mult;
    const floatDelta = cents(Number(floatAfter?.bot_float ?? 0) - Number(floatBefore?.bot_float ?? 0));
    const playerDelta = cents(after - before);
    const rakeDelta = cents(rakeAfter - rakeBefore);
    record(
      "spin and gold accounting",
      done?.status === "finished" && paid === expectedPrize && cents(playerDelta + floatDelta + rakeDelta) === 0,
      `status ${done?.status}, multiplier ${mult}, prize paid ${paid}, player delta ${playerDelta}, bot float delta ${floatDelta}, rake delta ${rakeDelta}, rounds ${rounds}`,
    );
  }

  // --- rebuy double submit ---
  {
    const ids = [await player("rb0", 2000), await player("rb1", 2000)];
    const t = await createTournament({
      title: "audit rebuy",
      buyIn: 100,
      fee: 10,
      startingStack: 200,
      maxPlayers: 2,
      blindMinutes: 5,
      rebuyUntilLevel: 3,
      botsEnabled: false,
    });
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    const [table] = await openTables(t.id);
    let offered = false;
    for (let i = 0; i < 40 && !offered; i++) {
      await warp(t.id, table!.id);
      await actHumans(table!.id);
      const seats = await sql<{ member_id: string; stack: string; rebuy_deadline: string | null; rebuy_hand_no: number }>(
        "select member_id, stack, rebuy_deadline, rebuy_hand_no from table_seats where table_id = $1 and member_id is not null",
        [table!.id],
      );
      const busted = seats.find((s) => Number(s.stack) <= 0 && s.rebuy_deadline);
      if (busted) {
        const before = await balance(busted.member_id);
        const first = await rebuyTournament(table!.id, busted.member_id, busted.rebuy_hand_no);
        const mid = await balance(busted.member_id);
        const second = await rebuyTournament(table!.id, busted.member_id, busted.rebuy_hand_no);
        const after = await balance(busted.member_id);
        const [seat] = await sql<{ stack: string }>(
          "select stack from table_seats where table_id = $1 and member_id = $2",
          [table!.id, busted.member_id],
        );
        const [poolAfter] = await sql<{ prize_pool: string }>("select prize_pool from tournaments where id = $1", [t.id]);
        record(
          "rebuy charges once",
          first.rebought &&
            second.rebought &&
            cents(before - mid) === 110 &&
            mid === after &&
            Number(seat?.stack) === 200 &&
            Number(poolAfter?.prize_pool) === 300,
          `charged ${cents(before - mid)} then balance ${after}, stack ${seat?.stack}, prize pool ${poolAfter?.prize_pool}`,
        );
        offered = true;
      }
    }
    if (!offered) record("rebuy charges once", false, "no rebuy offer appeared");
  }

  // --- cash table reliability ---
  {
    const a = await player("cashA", 5000);
    const b = await player("cashB", 5000);
    const tableId = "audit_cash";
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1,$2,$1,'ring',1,2,6,100,1000,5,3,true)`,
      [tableId, DEFAULT_CLUB_ID],
    );
    await sitAtTable(tableId, a, 0, 400);
    await sitAtTable(tableId, b, 1, 400);
    await getTableView(tableId, a, { advance: true });

    // repeated and simultaneous actions
    await getTableView(tableId, a, { advance: true });
    const actor = (await actingMember(tableId)).actor;
    let firstOk = false;
    let second = "";
    if (actor) {
      await playerAction(tableId, actor, "call").then(() => {
        firstOk = true;
      }).catch((e) => {
        second = e instanceof Error ? e.message : String(e);
      });
      try {
        await playerAction(tableId, actor, "call");
        second = "second call accepted";
      } catch (e) {
        second = e instanceof Error ? e.message : String(e);
      }
    }
    record("repeated action submission", firstOk && second !== "second call accepted", `first ${firstOk}, second "${second}"`);

    // finish hand, settle twice
    for (let i = 0; i < 20; i++) {
      await getTableView(tableId, null, { advance: true, trusted: true });
      const current = await actingMember(tableId);
      if (current.state.street === "showdown") break;
      if (current.actor) await playerAction(tableId, current.actor, "allin").catch(() => undefined);
    }
    const rake1 = await rake();
    const jp1 = await jackpot();
    await getTableView(tableId, a, { advance: true });
    await getTableView(tableId, b, { advance: true });
    const rake2 = await rake();
    const jp2 = await jackpot();
    record("duplicate settlement prevention", rake1 === rake2 && jp1 === jp2, `rake ${rake1} then ${rake2}, jackpot ${jp1} then ${jp2}`);

    // restart = re-read persisted state
    const [rt] = await sql<{ state_json: string; hand_no: number }>(
      "select state_json, hand_no from table_runtime where table_id = $1",
      [tableId],
    );
    const again = await getTableView(tableId, a, { advance: false });
    record(
      "server state survives a fresh read",
      Boolean(rt?.state_json) && (again.hand as { handNo?: number } | null)?.handNo === rt?.hand_no,
      `stored hand ${rt?.hand_no}, view hand ${(again.hand as { handNo?: number } | null)?.handNo}`,
    );

    // leave during a hand that is actually in progress, on a fresh table so a bust cannot empty it
    const leaveA = await player("lvA", 2000);
    const leaveB = await player("lvB", 2000);
    const leaveTableId = "audit_leave";
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1,$2,$1,'ring',1,2,2,100,500,0,0,false)`,
      [leaveTableId, DEFAULT_CLUB_ID],
    );
    await sitAtTable(leaveTableId, leaveA, 0, 200);
    await sitAtTable(leaveTableId, leaveB, 1, 200);
    await getTableView(leaveTableId, leaveA, { advance: true });
    const leaveActor = (await actingMember(leaveTableId)).actor;
    if (leaveActor) await playerAction(leaveTableId, leaveActor, "call").catch(() => undefined);
    const [phaseRow] = await sql<{ phase: string; settled_hand_no: number; hand_no: number; state_json: string }>(
      "select phase, settled_hand_no, hand_no, state_json from table_runtime where table_id = $1",
      [leaveTableId],
    );
    const live = await actingMember(leaveTableId);
    if (!live.state.street) {
      live.state.street = `phase ${phaseRow?.phase} hand ${phaseRow?.hand_no} settled ${phaseRow?.settled_hand_no} json ${String(phaseRow?.state_json).slice(0, 80)}`;
    }
    let leaveMsg = "";
    try {
      await leaveTable(leaveTableId, leaveA);
      leaveMsg = "left immediately";
    } catch (e) {
      leaveMsg = e instanceof Error ? e.message : String(e);
    }
    const leave = await requestLeave(leaveTableId, leaveA);
    const still = await sql("select 1 from table_seats where table_id = $1 and member_id = $2", [leaveTableId, leaveA]);
    record(
      "leave during a hand",
      live.state.street !== "showdown" && live.state.street !== "waiting" && leaveMsg.includes("finish"),
      `street ${live.state.street}, leaveTable "${leaveMsg}", requestLeave ${leave}, still seated ${still.length}`,
    );
    // if still seated, finish and leave so later tests are clean
    if (still.length) {
      for (let i = 0; i < 30; i++) {
        await sql("update table_runtime set updated_at = now() - interval '60 seconds' where table_id = $1", [leaveTableId]);
        await enforceActionTimeout(leaveTableId).catch(() => undefined);
        await getTableView(leaveTableId, null, { advance: true, trusted: true }).catch(() => undefined);
        const seated = await sql("select 1 from table_seats where table_id = $1 and member_id = $2", [leaveTableId, leaveA]);
        if (!seated.length) break;
        await leaveTable(leaveTableId, leaveA).catch(() => undefined);
      }
    }
  }

  // timeout disconnect
  {
    const a = await player("toA", 2000);
    const b = await player("toB", 2000);
    const tableId = "audit_timeout";
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1,$2,$1,'ring',1,2,2,100,500,0,0,false)`,
      [tableId, DEFAULT_CLUB_ID],
    );
    await sitAtTable(tableId, a, 0, 200);
    await sitAtTable(tableId, b, 1, 200);
    await getTableView(tableId, a, { advance: true });
    const actor = (await actingMember(tableId)).actor;
    if (actor) {
      await sql(
        `insert into member_time_bank (member_id, cards) values ($1, 0)
         on conflict (member_id) do update set cards = 0`,
        [actor],
      );
    }
    await sql("update table_runtime set updated_at = now() - interval '60 seconds' where table_id = $1", [tableId]);
    await enforceActionTimeout(tableId);
    await sql("update table_runtime set updated_at = now() - interval '60 seconds' where table_id = $1", [tableId]);
    await enforceActionTimeout(tableId);
    const afterState = (await actingMember(tableId)).state;
    const folded = afterState.seats?.find((s) => s.memberId === actor)?.folded;
    const afterHand = { street: afterState.street ?? "" };
    record(
      "action timeout after disconnect",
      Boolean(folded) || afterHand.street === "showdown",
      `actor folded ${folded}, street ${afterHand.street}`,
    );
  }

  // simultaneous actions
  {
    const a = await player("simA", 2000);
    const b = await player("simB", 2000);
    const tableId = "audit_sim";
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1,$2,$1,'ring',1,2,2,100,500,0,0,false)`,
      [tableId, DEFAULT_CLUB_ID],
    );
    await sitAtTable(tableId, a, 0, 200);
    await sitAtTable(tableId, b, 1, 200);
    await getTableView(tableId, a, { advance: true });
    const actor = (await actingMember(tableId)).actor!;
    const results = await Promise.allSettled([
      playerAction(tableId, actor, "call"),
      playerAction(tableId, actor, "call"),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled").length;
    const [rt] = await sql<{ version: number; state_json: string }>(
      "select version, state_json from table_runtime where table_id = $1",
      [tableId],
    );
    const state = JSON.parse(rt!.state_json) as { seats: Array<{ contributed: number }> };
    const contrib = state.seats.reduce((s, x) => s + Number(x.contributed || 0), 0);
    record(
      "simultaneous identical actions",
      fulfilled === 1,
      `fulfilled ${fulfilled}, version ${rt?.version}, contributed ${contrib}`,
    );
  }

  // close table mid-hand
  {
    const a = await player("clA", 3000);
    const b = await player("clB", 3000);
    const before = (await balance(a)) + (await balance(b));
    const tableId = "audit_close";
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1,$2,$1,'ring',5,10,2,100,500,0,0,false)`,
      [tableId, DEFAULT_CLUB_ID],
    );
    await sitAtTable(tableId, a, 0, 300);
    await sitAtTable(tableId, b, 1, 300);
    await getTableView(tableId, a, { advance: true });
    const mid = await getTableView(tableId, a, { advance: false });
    const street = (mid.hand as { street?: string } | null)?.street;
    await closeTable(tableId, DEFAULT_CLUB_ID);
    const after = (await balance(a)) + (await balance(b));
    record(
      "close table during a hand",
      after === before && street !== "waiting",
      `street ${street}, balances ${before} -> ${after}`,
    );
  }

  // void hand
  {
    const a = await player("vdA", 3000);
    const b = await player("vdB", 3000);
    const tableId = "audit_void";
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1,$2,$1,'ring',5,10,2,100,500,5,3,false)`,
      [tableId, DEFAULT_CLUB_ID],
    );
    await sitAtTable(tableId, a, 0, 300);
    await sitAtTable(tableId, b, 1, 300);
    await getTableView(tableId, a, { advance: true });
    const stacksBefore = await sql<{ stack: string }>(
      "select stack from table_seats where table_id = $1 and member_id is not null",
      [tableId],
    );
    const voided = await voidHand(tableId);
    const stacksAfter = await sql<{ stack: string }>(
      "select stack from table_seats where table_id = $1 and member_id is not null",
      [tableId],
    );
    const sum = (rows: Array<{ stack: string }>) => rows.reduce((n, r) => n + Number(r.stack), 0);
    record(
      "void hand returns chips in the pot",
      sum(stacksAfter) === 600,
      `stacks ${sum(stacksBefore)} -> ${sum(stacksAfter)}, refunds ${voided.refunds.map((r) => r.back).join("+")}`,
    );
  }

  // cash add-on refused on a real tournament table
  {
    const ids = [await player("adA", 2000), await player("adB", 2000)];
    const t = await createTournament({
      title: "audit addon",
      buyIn: 40,
      fee: 0,
      startingStack: 200,
      maxPlayers: 2,
      blindMinutes: 5,
      botsEnabled: false,
    });
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    const [table] = await openTables(t.id);
    let tournamentMsg = "";
    try {
      await requestAddOn(table!.id, ids[0]!, 50);
    } catch (e) {
      tournamentMsg = e instanceof Error ? e.message : String(e);
    }
    record(
      "tournament add-on is refused",
      tournamentMsg.includes("No adding chips in tournaments"),
      `tournament table add-on said "${tournamentMsg}"`,
    );
  }

  // large cash simulation
  {
    const ids = [];
    for (let i = 0; i < 8; i++) ids.push(await player(`sim${i}`, 8000));
    const tableId = "audit_many";
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1,$2,$1,'ring',1,2,8,100,2000,5,3,true)`,
      [tableId, DEFAULT_CLUB_ID],
    );
    for (let i = 0; i < 8; i++) await sitWhenReady(tableId, ids[i]!, i, 500);
    await actHumans(tableId);
    await sql(
      `update table_runtime set state_json = jsonb_set(coalesce(nullif(state_json,''),'{}')::jsonb, '{endedAt}', '1'::jsonb)::text
       where table_id = $1 and phase = 'showdown'`,
      [tableId],
    ).catch(() => undefined);
    await getTableView(tableId, null, { advance: true, trusted: true }).catch(() => undefined);
    await actHumans(tableId);
    const seatedStacks = await sql<{ stack: string }>(
      "select stack from table_seats where table_id = $1 and member_id is not null",
      [tableId],
    );
    const startChips = cents((await clubTotal(ids)) + seatedStacks.reduce((s, r) => s + Number(r.stack), 0));
    const rake0 = await rake();
    const jp0 = await jackpot();
    let hands = 0;
    let broken = 0;
    for (let n = 0; n < 80; n++) {
      await sql(
        `update table_runtime set state_json = jsonb_set(coalesce(nullif(state_json,''),'{}')::jsonb, '{endedAt}', '1'::jsonb)::text
         where table_id = $1 and phase = 'showdown'`,
        [tableId],
      ).catch(() => undefined);
      await getTableView(tableId, null, { advance: true, trusted: true });
      await actHumans(tableId);
      await getTableView(tableId, null, { advance: true, trusted: true }).catch(() => undefined);
      const stacks = await sql<{ stack: string }>(
        "select stack from table_seats where table_id = $1 and member_id is not null",
        [tableId],
      );
      const onTable = stacks.reduce((s, r) => s + Number(r.stack), 0);
      const wallets = await clubTotal(ids);
      const accounted = cents(wallets + onTable + (await rake()) - rake0 + (await jackpot()) - jp0);
      if (Math.abs(accounted - startChips) > 0.02) broken++;
      hands++;
      // rebuy busted humans between hands so the table keeps playing
      for (let i = 0; i < 8; i++) {
        const [seat] = await sql<{ stack: string; member_id: string | null }>(
          "select stack, member_id from table_seats where table_id = $1 and seat_no = $2",
          [tableId, i],
        );
        if (!seat?.member_id) {
          await sql(
            `update table_runtime set state_json = jsonb_set(state_json::jsonb, '{endedAt}', '1'::jsonb)::text where table_id = $1 and phase = 'showdown'`,
            [tableId],
          ).catch(() => undefined);
          await getTableView(tableId, null, { advance: true, trusted: true }).catch(() => undefined);
          const [phase] = await sql<{ phase: string }>("select phase from table_runtime where table_id = $1", [tableId]);
          if (phase?.phase === "showdown" || phase?.phase === "waiting") {
            await sitWhenReady(tableId, ids[i]!, i, 500).catch(() => undefined);
          }
        }
      }
    }
    record("large cash-table simulation", broken === 0, `${hands} advances, ${broken} conservation breaks`);
  }

  // simultaneous eliminators through settleBusts
  {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await player(`bust${i}`, 1000));
    const t = await createTournament({
      title: "audit busts",
      buyIn: 50,
      fee: 0,
      startingStack: 200,
      maxPlayers: 4,
      blindMinutes: 5,
      botsEnabled: false,
    });
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    const [table] = await openTables(t.id);
    await sql("update table_seats set stack = case when member_id = $2 or member_id = $3 then 0 else 150 end where table_id = $1", [
      table!.id,
      ids[0],
      ids[1],
    ]);
    const state = {
      seats: [
        { seat: 0, memberId: ids[0], contributed: 25, stack: 0 },
        { seat: 1, memberId: ids[1], contributed: 80, stack: 0 },
        { seat: 2, memberId: ids[2], contributed: 40, stack: 150 },
        { seat: 3, memberId: ids[3], contributed: 40, stack: 150 },
      ],
      result: { winners: [{ seat: 2, amount: 185 }] },
    };
    await sql("update table_runtime set state_json = $2, phase = 'showdown' where table_id = $1", [
      table!.id,
      JSON.stringify(state),
    ]);
    const [tour] = await sql<{
      id: string;
      club_id: string;
      title: string;
      kind: string | null;
      prize_pool: string;
      payouts_json: string | null;
      table_id: string | null;
    }>("select id, club_id, title, kind, prize_pool, payouts_json, table_id from tournaments where id = $1", [t.id]);
    await withTransaction(async (q) => {
      await settleBusts(q, tour!, table!.id);
    });
    const places = await sql<{ member_id: string; finish_place: number }>(
      "select member_id, finish_place from tournament_entries where tournament_id = $1 and member_id = any($2)",
      [t.id, [ids[0], ids[1]]],
    );
    const shortPlace = places.find((p) => p.member_id === ids[0])?.finish_place;
    const bigPlace = places.find((p) => p.member_id === ids[1])?.finish_place;
    record(
      "simultaneous elimination order",
      bigPlace === 3 && shortPlace === 4,
      `contributed 80 finished ${bigPlace}, contributed 25 finished ${shortPlace}`,
    );
  }

  // live three-way bounty split
  {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await player(`bty${i}`, 2000));
    const before = await clubTotal(ids);
    const t = await createTournament({
      title: "audit bounty split",
      buyIn: 33.33,
      fee: 0,
      startingStack: 200,
      maxPlayers: 4,
      blindMinutes: 5,
      botsEnabled: false,
    });
    await sql("update tournaments set bounty_pct = 50 where id = $1", [t.id]);
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    const [entry] = await sql<{ bounty: string }>(
      "select bounty from tournament_entries where tournament_id = $1 and member_id = $2",
      [t.id, ids[3]],
    );
    const bounty = Number(entry?.bounty ?? 0);
    const [table] = await openTables(t.id);
    await sql(
      "update table_seats set stack = case when member_id = $2 then 0 else 150 end where table_id = $1",
      [table!.id, ids[3]],
    );
    const state = {
      seats: [
        { seat: 0, memberId: ids[0], contributed: 50, stack: 150 },
        { seat: 1, memberId: ids[1], contributed: 50, stack: 150 },
        { seat: 2, memberId: ids[2], contributed: 50, stack: 150 },
        { seat: 3, memberId: ids[3], contributed: 50, stack: 0 },
      ],
      result: {
        winners: [
          { seat: 0, amount: 50 },
          { seat: 1, amount: 50 },
          { seat: 2, amount: 50 },
        ],
      },
    };
    await sql("update table_runtime set state_json = $2, phase = 'showdown' where table_id = $1", [
      table!.id,
      JSON.stringify(state),
    ]);
    const walletsBefore = await clubTotal(ids);
    const [tour] = await sql<{
      id: string;
      club_id: string;
      title: string;
      kind: string | null;
      prize_pool: string;
      payouts_json: string | null;
      table_id: string | null;
    }>("select id, club_id, title, kind, prize_pool, payouts_json, table_id from tournaments where id = $1", [t.id]);
    await withTransaction(async (q) => {
      await settleBusts(q, tour!, table!.id);
    });
    const rows = await sql<{ member_id: string; bounty: string; bounties_won: string }>(
      "select member_id, bounty, bounties_won from tournament_entries where tournament_id = $1",
      [t.id],
    );
    const cash = cents((await clubTotal(ids)) - walletsBefore);
    const headLeft = cents(rows.reduce((a, r) => a + Number(r.bounty), 0));
    const startHeads = cents(bounty * 4);
    const accounted = cents(cash + (headLeft - (startHeads - bounty)));
    record(
      "three-way bounty split settlement",
      bounty > 0 && Math.abs(accounted - bounty) < 0.001,
      `starting bounty ${bounty}, cash paid ${cash}, heads now ${headLeft}, accounted ${accounted}, buy-ins still held ${before} -> wallets ${await clubTotal(ids)}`,
    );
  }

  // odd-chip prize distribution on a finished tournament
  {
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push(await player(`pay${i}`, 1000));
    const before = await clubTotal(ids);
    const t = await createTournament({
      title: "audit payouts",
      buyIn: 10.01,
      fee: 0,
      startingStack: 100,
      maxPlayers: 6,
      blindMinutes: 1,
      botsEnabled: false,
    });
    await sql(`update tournaments set payouts_json = '[50,30,20]' where id = $1`, [t.id]);
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    const [poolRow] = await sql<{ prize_pool: string }>("select prize_pool from tournaments where id = $1", [t.id]);
    const rounds = await playTournament(t.id);
    const prizes = await sql<{ prize: string; finish_place: number }>(
      "select prize, finish_place from tournament_entries where tournament_id = $1 order by finish_place",
      [t.id],
    );
    const paid = cents(prizes.reduce((a, r) => a + Number(r.prize), 0));
    const pool = Number(poolRow?.prize_pool ?? 0);
    const after = await clubTotal(ids);
    record(
      "tournament prize distribution",
      paid === pool && after === before,
      `pool ${pool}, paid ${paid}, prizes ${prizes.map((p) => `${p.finish_place}:${p.prize}`).join(" ")}, rounds ${rounds}, chips ${before} -> ${after}`,
    );
  }

  // interrupted tournament: stop mid-event, re-read stored state, then finish
  {
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push(await player(`rec${i}`, 1000));
    const before = await clubTotal(ids);
    const t = await createTournament({
      title: "audit recover",
      buyIn: 60,
      fee: 0,
      startingStack: 180,
      maxPlayers: 6,
      blindMinutes: 1,
      botsEnabled: false,
    });
    for (const id of ids) await registerForTournament(t.id, id);
    await startTournament(t.id);
    for (const tb of await openTables(t.id)) {
      await warp(t.id, tb.id);
      await actHumans(tb.id);
    }
    const [mid] = await sql<{ status: string }>("select status from tournaments where id = $1", [t.id]);
    let chipSum = 0;
    for (const tb of await openTables(t.id)) {
      const [rt] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tb.id]);
      const st = JSON.parse(rt?.state_json || "{}") as {
        street?: string;
        seats?: Array<{ stack?: number; contributed?: number }>;
      };
      if (st.seats?.length && st.street && st.street !== "showdown" && st.street !== "waiting") {
        chipSum += st.seats.reduce((a, s) => a + Number(s.stack || 0) + Number(s.contributed || 0), 0);
      } else {
        const stacks = await sql<{ stack: string }>(
          "select stack from table_seats where table_id = $1 and member_id is not null",
          [tb.id],
        );
        chipSum += stacks.reduce((a, r) => a + Number(r.stack), 0);
      }
    }
    chipSum = cents(chipSum);
    const rounds = mid?.status === "running" ? await playTournament(t.id) : 0;
    const [done] = await sql<{ status: string }>("select status from tournaments where id = $1", [t.id]);
    const prizes = await sql<{ prize: string }>("select prize from tournament_entries where tournament_id = $1", [t.id]);
    const paid = cents(prizes.reduce((a, r) => a + Number(r.prize), 0));
    const after = await clubTotal(ids);
    await getTableView((await openTables(t.id))[0]?.id ?? "none", ids[0]!, { advance: true }).catch(() => undefined);
    const afterAgain = await clubTotal(ids);
    record(
      "interrupted tournament recovery",
      mid?.status === "running" && chipSum === 1080 && done?.status === "finished" && paid === 360 && after === before && afterAgain === after,
      `mid status ${mid?.status}, table chips ${chipSum}, finish ${done?.status}, prizes ${paid}, chips ${before} -> ${after}, replay ${afterAgain}, rounds ${rounds}`,
    );
  }

  // jackpot contribution, staged payout, and duplicate payout
  {
    await sql(
      `update bbjp_settings set enabled = true, balance = 100.01, backup = 0, backup_pct = 20,
         frozen = true, frozen_hand = '22233', trigger_hand = '22233', rake_share_pct = 25
       where club_id = $1`,
      [DEFAULT_CLUB_ID],
    );
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await player(`jp${i}`, 4000));
    const tableId = "audit_jp";
    await sql(
      `insert into cash_tables (id, club_id, title, format, sb, bb, seats, buyin_min, buyin_max, rake_percent, rake_cap_bb, bbjp_enabled)
       values ($1,$2,$1,'ring',1,2,4,100,2000,5,3,true)`,
      [tableId, DEFAULT_CLUB_ID],
    );
    for (let i = 0; i < 4; i++) await sitWhenReady(tableId, ids[i]!, i, 400);
    const jp0 = await jackpot();
    const rake0 = await rake();
    let fees = 0;
    let hands = 0;
    for (let n = 0; n < 24; n++) {
      await sql(
        `update table_runtime set state_json = jsonb_set(state_json::jsonb, '{endedAt}', '1'::jsonb)::text
         where table_id = $1 and phase = 'showdown'`,
        [tableId],
      ).catch(() => undefined);
      await getTableView(tableId, null, { advance: true, trusted: true });
      await actHumans(tableId);
      const [rt] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tableId]);
      const st = JSON.parse(rt?.state_json || "{}") as { result?: { bbjpFee?: number; rake?: number } };
      fees += Number(st.result?.bbjpFee ?? 0);
      hands++;
    }
    const jp1 = await jackpot();
    const hits = await sql<{ n: string }>("select count(*)::text as n from bbjp_hits").catch(() => [{ n: "0" }]);
    const hitCount = Number(hits[0]?.n ?? 0);
    record(
      "jackpot contributions",
      hands === 24 && fees > 0 && (hitCount > 0 || Math.abs(jp1 - jp0 - fees) < 0.02),
      `${hands} hands, jackpot fees ${cents(fees)}, jackpot ${jp0} -> ${jp1}, hits ${hitCount}, rake +${cents((await rake()) - rake0)}`,
    );

    // Finish a real hand, then attach a jackpot hit to that stored showdown and settle it twice.
    await actHumans(tableId);
    await sql(
      `update table_runtime set state_json = jsonb_set(coalesce(nullif(state_json,''),'{}')::jsonb, '{endedAt}', '1'::jsonb)::text
       where table_id = $1 and phase = 'showdown'`,
      [tableId],
    ).catch(() => undefined);
    await getTableView(tableId, null, { advance: true, trusted: true }).catch(() => undefined);
    await actHumans(tableId);
    for (let i = 0; i < 4; i++) {
      const [seat] = await sql<{ member_id: string | null; stack: string }>(
        "select member_id, stack from table_seats where table_id = $1 and seat_no = $2",
        [tableId, i],
      );
      if (seat?.member_id && Number(seat.stack) <= 0) {
        await actHumans(tableId);
        await leaveTable(tableId, seat.member_id).catch(() => undefined);
      }
      const [again] = await sql<{ member_id: string | null }>(
        "select member_id from table_seats where table_id = $1 and seat_no = $2",
        [tableId, i],
      );
      if (!again?.member_id) await sitWhenReady(tableId, ids[i]!, i, 400);
    }
    await getTableView(tableId, null, { advance: true, trusted: true });
    await actHumans(tableId);
    await sql(
      `update table_runtime set state_json = jsonb_set(state_json::jsonb, '{endedAt}', '1'::jsonb)::text
       where table_id = $1 and phase = 'showdown'`,
      [tableId],
    );
    await getTableView(tableId, null, { advance: true, trusted: true });
    await actHumans(tableId);
    const [live] = await sql<{ state_json: string; hand_no: number; version: number }>(
      "select state_json, hand_no, version from table_runtime where table_id = $1",
      [tableId],
    );
    const dealt = JSON.parse(live!.state_json || "{}") as {
      handNo: number;
      board?: unknown[];
      seats: Array<{ seat: number; memberId: string; stack: number; hole: unknown[]; contributed: number }>;
      dealtIn: number[];
      result?: Record<string, unknown>;
    };
    if (!dealt.seats || dealt.seats.length < 4 || !dealt.board) {
      const seatedNow = await sql<{ seat_no: number; member_id: string | null; stack: string }>(
        "select seat_no, member_id, stack from table_seats where table_id = $1 order by seat_no",
        [tableId],
      );
      const [phaseNow] = await sql<{ phase: string; hand_no: number }>(
        "select phase, hand_no from table_runtime where table_id = $1",
        [tableId],
      );
      record(
        "jackpot payout and duplicate prevention",
        false,
        `could not stage a four-player showdown: seats ${dealt.seats?.length ?? 0}, phase ${phaseNow?.phase}, hand ${phaseNow?.hand_no}, table ${seatedNow.map((s) => `${s.seat_no}:${s.member_id ?? "-"}:${s.stack}`).join(" ")}`,
      );
    } else {
    const freshHand = Number(live!.hand_no) + 40;
    dealt.handNo = freshHand;
    const pool = (await sql<{ balance: string }>("select balance from bbjp_settings where club_id = $1", [DEFAULT_CLUB_ID]))[0];
    const poolAmt = Number(pool?.balance ?? 0);
    const hitState = {
      ...dealt,
      street: "showdown",
      toAct: null,
      endedAt: Date.now(),
      result: {
        ...(dealt.result ?? {}),
        bbjpHit: {
          loserSeat: dealt.seats[1]!.seat,
          winnerSeat: dealt.seats[0]!.seat,
          loserShare: 0.5,
          winnerShare: 0.25,
          othersShare: 0.25,
          others: dealt.seats.slice(2).map((s) => s.seat),
          loserHand: "Full House",
          winnerHand: "Four of a Kind",
        },
      },
    };
    await sql(
      `update table_runtime set state_json = $2, phase = 'showdown', hand_no = $3, settled_hand_no = 0, economy_hand_no = 0
       where table_id = $1`,
      [tableId, JSON.stringify(hitState), freshHand],
    );
    await sql("delete from hand_economy where table_id = $1 and hand_no = $2", [tableId, freshHand]).catch(() => undefined);
    const stacksBefore = dealt.seats.reduce((a, s) => a + Number(s.stack), 0);
    const walletBefore = await balance(ids[0]!);
    await getTableView(tableId, ids[0]!, { advance: true });
    const [pollRt] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tableId]);
    const pollState = JSON.parse(pollRt!.state_json) as { seats?: Array<{ stack: number }> };
    const stacksAfterPoll = (pollState.seats ?? []).reduce((a, s) => a + Number(s.stack), 0);
    const [pollRuntime] = await sql<{ phase: string; hand_no: number; settled_hand_no: number }>(
      "select phase, hand_no, settled_hand_no from table_runtime where table_id = $1",
      [tableId],
    );
    record(
      "unsettled showdown recovered by poll",
      Math.abs(stacksAfterPoll - stacksBefore - poolAmt) < 0.02,
      `poll stacks ${stacksBefore} -> ${stacksAfterPoll}, phase ${pollRuntime?.phase}, hand ${pollRuntime?.hand_no}, settled ${pollRuntime?.settled_hand_no}, expected jackpot ${poolAmt} if the poll settled the hand`,
    );
    if (Math.abs(stacksAfterPoll - stacksBefore - poolAmt) >= 0.02) {
      await leaveTable(tableId, ids[0]!);
    }
    const seatRows = await sql<{ member_id: string | null; stack: string }>(
      "select member_id, stack from table_seats where table_id = $1",
      [tableId],
    );
    const tableAfter = seatRows.reduce((a, s) => a + Number(s.stack), 0);
    const cashout = cents((await balance(ids[0]!)) - walletBefore);
    const stacksAfter = cents(tableAfter + cashout);
    const hits = await sql<{ n: string; paid: string }>(
      `select count(*)::text as n,
              coalesce(sum(loser_pay + winner_pay + others_pay),0)::text as paid
       from bbjp_hits where table_id = $1 and hand_no = $2`,
      [tableId, freshHand],
    );
    await getTableView(tableId, ids[1]!, { advance: true });
    await leaveTable(tableId, ids[0]!).catch(() => undefined);
    const hitsAgain = await sql<{ n: string }>(
      "select count(*)::text as n from bbjp_hits where table_id = $1 and hand_no = $2",
      [tableId, freshHand],
    );
    const jpAfterPay = await jackpot();
    const loserPay = Math.floor(poolAmt * 0.5 * 100) / 100;
    const winnerPay = Math.floor(poolAmt * 0.25 * 100) / 100;
    const othersPay = cents(poolAmt - loserPay - winnerPay);
    record(
      "jackpot payout and duplicate prevention",
      poolAmt > 0 &&
        Math.abs(stacksAfter - stacksBefore - Number(hits[0]?.paid ?? 0)) < 0.05 &&
        Number(hits[0]?.n ?? 0) === 1 &&
        Number(hitsAgain[0]?.n ?? 0) === 1,
      `pool ${poolAmt} paid as ${loserPay}+${winnerPay}+${othersPay}, hit rows paid ${hits[0]?.paid}, chips ${stacksBefore} -> ${stacksAfter}, cashout ${cashout}, hits ${hits[0]?.n} then ${hitsAgain[0]?.n}, jackpot after ${jpAfterPay}`,
    );
    }
  }

  const failed = findings.filter((f) => !f.ok);
  const result = {
    finished: new Date().toISOString(),
    commit: "7442113",
    passed: findings.length - failed.length,
    failed: failed.length,
    findings,
  };
  writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(`wrote ${OUT} (${result.passed} passed, ${result.failed} failed)`);
  await closeDatabase();
  // Findings are recorded for the report. A failed conservation check is evidence, not a script crash.
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
