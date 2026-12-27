import assert from "node:assert/strict";
import { test } from "node:test";
import { shareWhatIsLeft } from "./stop-refunds";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

const cents = (n: number) => Math.round(n * 100) / 100;

void test("what is left is shared to the penny", () => {
  /** each player as [paid in, chips] */
  const give = (left: number, players: Array<[number, number]>, lowest: number | null = null) => [
    ...shareWhatIsLeft(left, players.map(([paid, chips], i) => ({ memberId: `p${i}`, paid, chips })), lowest).values(),
  ];
  // before the prizes
  assert.deepEqual(give(300, [[100, 5], [100, 1], [100, 0]]), [100, 100, 100], "nobody out: buy-ins back, chips don't matter");
  assert.deepEqual(give(500, [[100, 2500], [100, 1000], [100, 1000], [100, 500]]), [137.5, 122.5, 122.5, 117.5]);
  assert.deepEqual(give(400, [[200, 1], [100, 1]]), [250, 150], "a rebuy comes back too");
  assert.deepEqual(give(200, [[100, 1], [0, 1]]), [150, 50], "a bot has no buy-in to get back");
  assert.deepEqual(give(100, [[100, 9], [100, 1], [100, 1]]), [33.33, 33.33, 33.34], "too little left: in proportion");
  // in the prizes: 2nd place is 270, and 180 more goes by chips
  assert.deepEqual(give(720, [[100, 3000], [100, 1000]], 270), [405, 315]);
  assert.deepEqual(give(100, [[100, 3], [100, 1]], 80), [50, 50], "never more than there is");
  assert.deepEqual(give(0, [[100, 1], [100, 1]]), [0, 0]);
  for (let i = 0; i < 5000; i++) {
    const n = 1 + Math.floor(Math.random() * 12);
    const players = Array.from({ length: n }, (): [number, number] => [
      Math.random() < 0.3 ? 0 : Math.floor(Math.random() * 30_000) / 100,
      Math.random() < 0.1 ? 0 : Math.floor(Math.random() * 5000),
    ]);
    const left = Math.floor(Math.random() * 200_000) / 100;
    const lowest = Math.random() < 0.5 ? null : Math.floor(Math.random() * 30_000) / 100;
    const parts = give(left, players, lowest);
    assert.ok(parts.every((x) => x >= 0));
    assert.equal(cents(parts.reduce((x, y) => x + y, 0)), left, JSON.stringify({ left, players, lowest }));
  }
});

void test("stopping a tournament that is being played", { timeout: 10 * 60_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID, registerForTournament } = await import("./club");
  const { startTournament } = await import("./tournament");
  const { stopRunningTournament } = await import("./tournament-stop");
  const { getTableView } = await import("./table-play");
  const { movedTableFor } = await import("./mtt");
  const { chipCheck } = await import("./admin-tools");
  await ensureClubSeeded();

  /** Every chip outside a tournament: players, club rake and bot fund. */
  async function outside() {
    const [r] = await sql<{ n: string }>(
      `select (select sum(chip_balance) from members where club_id = $1)
            + (select total_rake + bot_float from club_rake where club_id = $1) as n`,
      [DEFAULT_CLUB_ID],
    );
    return cents(Number(r!.n));
  }
  const balance = async (m: string) =>
    Number((await sql<{ b: string }>("select chip_balance as b from members where id = $1", [m]))[0]!.b);
  const botFund = async () =>
    Number((await sql<{ b: string }>("select bot_float as b from club_rake where club_id = $1", [DEFAULT_CLUB_ID]))[0]!.b);

  async function make(
    key: string,
    humans: number,
    o: { kind?: string; max?: number; bots?: boolean; bountyPct?: number; rebuys?: number } = {},
  ) {
    await sql(
      `insert into tournaments (id, club_id, title, buy_in, fee, starting_stack, max_players, blind_minutes,
         status, kind, bots_enabled, bounty_pct, rebuy_until_level)
       values ($1, $2, $1, 100, 10, 1000, $3, 10, 'scheduled', $4, $5, $6, $7)`,
      [key, DEFAULT_CLUB_ID, o.max ?? 9, o.kind ?? "mtt", o.bots ?? false, o.bountyPct ?? 0, o.rebuys ?? 0],
    );
    const ids = Array.from({ length: humans }, (_, i) => `${key}_p${i}`);
    for (const m of ids) {
      await sql(
        `insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $1, 'player', 1000)`,
        [m, DEFAULT_CLUB_ID],
      );
      await sql(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by) values ($1, $2, $1, 1000, 'test', 'test')`,
        [m, DEFAULT_CLUB_ID],
      );
    }
    const before = await outside();
    for (const m of ids) await registerForTournament(key, m);
    const [now] = await sql<{ status: string }>("select status from tournaments where id = $1", [key]);
    if (now!.status === "scheduled") await startTournament(key);
    return { ids, before };
  }
  const settleIn = (key: string) =>
    sql("update tournaments set level_started_at = now() - interval '1 minute' where id = $1", [key]);
  const tableOf = async (key: string) =>
    (await sql<{ id: string }>("select id from cash_tables where tournament_id = $1 order by id limit 1", [key]))[0]!.id;
  /** Take this player's chips as if a finished hand had knocked them out. */
  const bust = (m: string) => sql("update table_seats set stack = 0 where member_id = $1", [m]);

  await t.test("in the middle of the first hand everyone gets the buy-in and fee back, once", async () => {
    const { ids, before } = await make("s1", 3);
    const table = await tableOf("s1");
    await getTableView(table, null, { advance: true });
    const [rt] = await sql<{ phase: string }>("select phase from table_runtime where table_id = $1", [table]);
    assert.equal(rt!.phase, "hand");
    await assert.rejects(stopRunningTournament("s1"), /only just started/);
    await settleIn("s1");

    // two taps at the same moment
    const taps = await Promise.allSettled([stopRunningTournament("s1"), stopRunningTournament("s1")]);
    assert.deepEqual(taps.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
    for (const m of ids) assert.equal(await balance(m), 1000, "buy-in and fee back");
    assert.equal(await outside(), before, "no chip made or lost");
    await assert.rejects(stopRunningTournament("s1"), /being played/);

    // closed for good: a late table update can't deal again
    await assert.rejects(getTableView(table, null, { advance: true }), /Table not open/);
    const seated = await sql("select 1 from table_seats where table_id = $1 and member_id is not null", [table]);
    assert.equal(seated.length, 0);

    const seen = await movedTableFor(table, ids[0]!);
    assert.deepEqual(seen.stopped, { title: "s1", refund: 110 });
    assert.equal(seen.running, false);
    assert.equal(seen.result, null);
    const check = await chipCheck();
    assert.ok(ids.every((m) => check.players.find((p) => p.memberId === m)!.diff === 0), "every chip has a record");
  });

  await t.test("a player already out keeps their place, and their buy-in is shared, half equally and half by chips", async () => {
    const { ids, before } = await make("s2", 5);
    await settleIn("s2");
    await bust(ids[4]!);
    await sql("update table_seats set stack = 2000 where member_id = $1", [ids[0]]);
    const out = await stopRunningTournament("s2");
    assert.equal(out.players, 4);
    assert.equal(out.feesBack, 40);
    assert.equal(out.toPlayers, 540);
    // 100 over: 12.50 each, and 50 by chips (2000 of 5000 is 20)
    assert.equal(await balance(ids[0]!), 1032.5);
    for (const m of ids.slice(1, 4)) assert.equal(await balance(m), 1022.5);
    assert.equal(await balance(ids[4]!), 890);
    const seen = await movedTableFor(await tableOf("s2"), ids[4]!);
    assert.equal(seen.result?.place, 5);
    assert.equal(seen.stopped, null);
    assert.equal(await outside(), before);
  });

  await t.test("in the prizes: what is paid stays paid, the smallest prize left for each, the rest by chips", async () => {
    const { ids, before } = await make("s3", 9); // pays 50 / 30 / 20
    await settleIn("s3");
    for (const m of ids.slice(2)) await bust(m); // seven out at once: 9th to 3rd
    await sql("update table_seats set stack = 3000 where member_id = $1", [ids[0]]);
    const out = await stopRunningTournament("s3");
    assert.equal(out.toPlayers, 740, "900 less the 180 for 3rd place, and two fees");
    assert.equal(await balance(ids[0]!), 890 + 10 + 270 + 135);
    assert.equal(await balance(ids[1]!), 890 + 10 + 270 + 45);
    const paid = await sql<{ prize: string }>(
      "select prize from tournament_entries where tournament_id = 's3' and finish_place = 3",
    );
    assert.equal(Number(paid[0]!.prize), 180);
    assert.equal(await outside(), before);
  });

  await t.test("bounties: you keep the one on your own head, and rebuys come back", async () => {
    const { ids, before } = await make("s4", 4, { bountyPct: 50, rebuys: 5 });
    await settleIn("s4");
    // p0 has bought in again: 110 paid, 50 to the pool, 50 on their head, 10 fee
    await sql("update members set chip_balance = chip_balance - 110 where id = $1", [ids[0]]);
    await sql("insert into tournament_rebuys (tournament_id, member_id, hand_no) values ('s4', $1, 1)", [ids[0]]);
    await sql("update tournaments set prize_pool = prize_pool + 50 where id = 's4'");
    await sql("update tournament_entries set bounty = bounty + 50 where tournament_id = 's4' and member_id = $1", [ids[0]]);
    await sql("update club_rake set total_rake = total_rake + 10 where club_id = $1", [DEFAULT_CLUB_ID]);
    // p3 walked out: no place, and the bounty is still on their head
    await sql("update table_seats set member_id = null, stack = 0 where member_id = $1", [ids[3]]);
    await stopRunningTournament("s4");
    // left: pool 250 + p3's bounty 50 = 300; paid in 100 + 50 + 50, so 100 over, a third each
    assert.equal(await balance(ids[0]!), cents(780 + 20 + 100 + 100 + 33.33));
    assert.equal(await balance(ids[1]!), cents(890 + 10 + 50 + 50 + 33.34));
    assert.equal(await balance(ids[2]!), cents(890 + 10 + 50 + 50 + 33.33));
    assert.equal(await balance(ids[3]!), 890);
    assert.equal(await outside(), before);
  });

  await t.test("bots: players get their own buy-ins back, a bot's part goes to the bot fund", async () => {
    const { ids, before } = await make("s5", 2, { max: 6, bots: true });
    const fund = await botFund();
    await settleIn("s5");
    await bust(ids[1]!);
    const out = await stopRunningTournament("s5");
    // 200 left: 100 back to p0, the other 100 shared by p0 and four bots
    assert.equal(out.players, 5);
    assert.equal(cents(out.toPlayers + out.toBotFund), 210);
    assert.equal(await balance(ids[0]!), 1000 + 20);
    assert.equal(out.toBotFund, 80);
    assert.equal(cents((await botFund()) - fund), out.toBotFund);
    assert.equal(await outside(), before);
  });

  await t.test("Spin & Gold gives back buy-ins and fees whatever the multiplier was", async () => {
    for (let i = 0; i < 25; i++) {
      const { ids, before } = await make(`spin${i}`, 3, { kind: "spin", max: 3 });
      await settleIn(`spin${i}`);
      await stopRunningTournament(`spin${i}`);
      for (const m of ids) assert.equal(await balance(m), 1000);
      assert.equal(await outside(), before);
    }
  });

  await t.test("down to one player it finishes and pays the winner instead", async () => {
    const { ids, before } = await make("s6", 2);
    await settleIn("s6");
    await bust(ids[1]!);
    const out = await stopRunningTournament("s6");
    assert.equal(out.finished, true);
    assert.equal(await balance(ids[0]!), 1090);
    const [row] = await sql<{ status: string }>("select status from tournaments where id = 's6'");
    assert.equal(row!.status, "finished");
    assert.equal(await outside(), before);
  });

  await t.test("the last player is paid even if the last hand never reached their seat", async () => {
    const { ids, before } = await make("s10", 2);
    await settleIn("s10");
    // the last hand is over but was never settled: the seat still says 0, and the loser has left
    await sql("update table_seats set stack = 0 where member_id = $1", [ids[0]]);
    await sql("update table_seats set member_id = null, stack = 0 where member_id = $1", [ids[1]]);
    await sql("update table_runtime set phase = 'showdown', hand_no = 5, settled_hand_no = 4, state_json = $2 where table_id = $1", [
      await tableOf("s10"),
      JSON.stringify({ street: "showdown", seats: [{ seat: 0, memberId: ids[0], stack: 2000 }] }),
    ]);
    assert.equal((await stopRunningTournament("s10")).finished, true);
    assert.equal(await balance(ids[0]!), 1090);
    assert.equal(await outside(), before);
  });

  await t.test("with nobody left at a table nothing is changed", async () => {
    await make("s11", 3);
    await settleIn("s11");
    await sql("update cash_tables set status = 'closed' where tournament_id = 's11'");
    await assert.rejects(stopRunningTournament("s11"), /nobody to pay/);
    const [row] = await sql<{ status: string }>("select status from tournaments where id = 's11'");
    assert.equal(row!.status, "running");
  });

  await t.test("one that has not started, and one that does not exist, are refused", async () => {
    await sql(
      `insert into tournaments (id, club_id, title, buy_in, status) values ('s7', $1, 's7', 100, 'scheduled')`,
      [DEFAULT_CLUB_ID],
    );
    await assert.rejects(stopRunningTournament("s7"), /being played/);
    await assert.rejects(stopRunningTournament("nope"), /not found/);
  });

  await t.test("Club Data still counts the fees the club kept", async () => {
    const { clubAdminStats } = await import("./club-fees");
    const before = await clubAdminStats(DEFAULT_CLUB_ID);
    const { ids } = await make("s8", 5);
    await settleIn("s8");
    await bust(ids[4]!);
    await stopRunningTournament("s8");
    const after = await clubAdminStats(DEFAULT_CLUB_ID);
    assert.equal(cents(after.groups.MTT.fee - before.groups.MTT.fee), 10, "one player was out, four fees went back");
  });

  await t.test("chips already bet in a dropped hand count for the player who bet them", async () => {
    const { ids, before } = await make("s9", 5);
    await settleIn("s9");
    await sql("update tournament_entries set finish_place = 5, busted_at = now() where tournament_id = 's9' and member_id = $1", [ids[4]]);
    await sql("update table_seats set member_id = null, display_name = '', stack = 0 where member_id = $1", [ids[4]]);
    await sql("update table_seats set stack = 1250 where member_id = any($1)", [ids.slice(0, 4)]);
    const table = await tableOf("s9");
    await getTableView(table, null, { advance: true });
    const [rt] = await sql<{ phase: string; state_json: string }>("select phase, state_json from table_runtime where table_id = $1", [table]);
    assert.equal(rt!.phase, "hand");
    const st = JSON.parse(rt!.state_json) as { seats: Array<{ stack: number }> };
    assert.ok(st.seats.some((x) => x.stack < 1250), "the blinds are in");
    await stopRunningTournament("s9");
    for (const m of ids.slice(0, 4)) assert.equal(await balance(m), 1025);
    assert.equal(await outside(), before);
  });

  await t.test("stopped at any moment of a real tournament, chips add up", async () => {
    let stopped = 0;
    for (let run = 0; run < 12; run++) {
      const key = `r${run}`;
      const { before } = await make(key, 12, { max: 12 });
      // let the bots play every seat; their prizes then go to the bot fund
      await sql(
        `update table_seats set is_bot = true where member_id is not null
         and table_id in (select id from cash_tables where tournament_id = $1)`,
        [key],
      );
      await sql("update tournaments set blind_level = 9, level_started_at = now() - interval '1 minute' where id = $1", [key]);
      const steps = 5 + run * 14;
      const play = async () => {
        const tables = await sql<{ id: string }>(
          "select id from cash_tables where tournament_id = $1 and status = 'open'",
          [key],
        );
        await Promise.all(
          tables.map(async (tb) => {
            await sql(
              `update table_runtime set updated_at = now() - interval '60 seconds',
                 state_json = case when state_json like '%"endedAt":%'
                   then regexp_replace(state_json, '"endedAt":[0-9]+', '"endedAt":1') else state_json end
               where table_id = $1`,
              [tb.id],
            );
            await getTableView(tb.id, null, { advance: true }).catch((e: Error) => {
              if (!/not open/.test(e.message)) throw e;
            });
          }),
        );
      };
      for (let i = 0; i < steps; i++) await play();
      // stop while the tables are still being played
      const [, out] = await Promise.all([
        play(),
        stopRunningTournament(key).catch((e: Error) => {
          assert.match(e.message, /being played/); // it had finished by itself
          return null;
        }),
      ]);
      await play();
      if (out && !out.finished) stopped++;
      assert.equal(await outside(), before, `run ${run}`);
      const open = await sql("select 1 from cash_tables where tournament_id = $1 and status = 'open'", [key]);
      if (out) assert.equal(open.length, 0);
    }
    assert.ok(stopped >= 4, `only ${stopped} runs were stopped while playing`);
  });
});
