import assert from "node:assert/strict";
import test from "node:test";
import { lateEntryLevel, lateSecondsLeft, prizesReached } from "./late-entry";
import { lateEntryWords } from "./late-entry-words";
import { optionDefs, withDefaults } from "./play-options";

// Each test file runs in its own Node worker. Never use a deployment database,
// except a throwaway one on this machine, to try many phones at once for real.
const local = process.env.LATE_ENTRY_TEST_PG ?? "";
process.env.DATABASE_URL = /@(localhost|127\.0\.0\.1)[:/]/.test(local) ? local : "";

void test("late entry: off by default, and never in Spin & Gold", () => {
  const none = withDefaults(optionDefs("tournament"), null);
  assert.equal(lateEntryLevel(none, "mtt"), 0);
  assert.equal(lateEntryLevel({ lateEntryLevel: 6 }, "mtt"), 6);
  assert.equal(lateEntryLevel({ lateEntryLevel: 6 }, "spin"), 0);
  assert.equal(lateEntryWords(null, true), "");
});

void test("late entry: the time left follows the blinds clock", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  const t = { blind_level: 2, blind_minutes: 10, level_started_at: "2027-01-02T11:55:00Z", paused_at: null };
  assert.equal(lateSecondsLeft(t, 2, now), 300);
  assert.equal(lateSecondsLeft(t, 4, now), 1500);
  assert.equal(lateSecondsLeft(t, 1, now), 0);
  // nobody looked at a table for a while, so the saved level is old
  assert.equal(lateSecondsLeft({ ...t, level_started_at: "2027-01-02T11:00:00Z" }, 4, now), 0);
  // paused: the clock stands still
  assert.equal(lateSecondsLeft({ ...t, paused_at: "2027-01-02T11:56:00Z" }, 2, now + 3_600_000), 540);
  assert.equal(lateSecondsLeft({ ...t, level_started_at: null }, 4, now), 0);

  assert.equal(lateEntryWords({ untilLevel: 4, open: false, secondsLeft: null }, false), "Late entry until the end of level 4");
  assert.equal(lateEntryWords({ untilLevel: 4, open: true, secondsLeft: 1441 }, true), "Late entry is open until the end of level 4 · 25 min left");
  assert.equal(lateEntryWords({ untilLevel: 4, open: true, secondsLeft: 3900 }, true), "Late entry is open until the end of level 4 · 1 h 05 min left");
  assert.equal(lateEntryWords({ untilLevel: 4, open: true, secondsLeft: null }, true), "Late entry is open until the end of level 4");
  assert.equal(lateEntryWords({ untilLevel: 4, open: false, secondsLeft: null }, true), "Late entry is closed");
});

void test("late entry closes before the first prize, and never leaves a paid place to someone already out", () => {
  // 9 players pay 3 places
  assert.equal(prizesReached({ entries: 9, stillIn: 9 }), false);
  assert.equal(prizesReached({ entries: 9, stillIn: 4 }), false);
  assert.equal(prizesReached({ entries: 9, stillIn: 3 }), true);
  // the club pays 3 places but only 3 have come so far: nobody is out, so more can come
  assert.equal(prizesReached({ entries: 3, stillIn: 3, payoutsJson: "[50,30,20]" }), false);
  assert.equal(prizesReached({ entries: 3, stillIn: 2, payoutsJson: "[50,30,20]" }), true);
  // 36 players pay 6 places, 37 pay 9: whoever is out in 9th must not turn into a paid place
  assert.equal(prizesReached({ entries: 36, stillIn: 8 }), true);
  assert.equal(prizesReached({ entries: 36, stillIn: 9 }), false);
});

void test("joining a tournament that is being played", { timeout: 10 * 60_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const { saveOptions } = await import("./option-store");
  const { startTournament } = await import("./tournament");
  const { stopRunningTournament } = await import("./tournament-stop");
  const { tournamentInfo } = await import("./tournament-info");
  const { lateEntries, tournamentSeat } = await import("./late-entry");
  const { getTableView } = await import("./table-play");
  await club.ensureClubSeeded();
  const mine = club.DEFAULT_CLUB_ID;
  let n = 0;
  const player = async (chips = 1000) => (await club.addMember(`Late ${++n}`, chips)).id;

  async function running(opts: { players: number; max?: number; level?: number; bountyPct?: number }) {
    const x = await club.createTournament({
      title: `Late cup ${++n}`, buyIn: 100, fee: 10, startingStack: 1000, maxPlayers: opts.max ?? 30, blindMinutes: 10,
    });
    if (opts.bountyPct) await sql("update tournaments set bounty_pct = $2 where id = $1", [x.id, opts.bountyPct]);
    if (opts.level) await saveOptions("tournament", x.id, mine, { lateEntryLevel: opts.level });
    const ids: string[] = [];
    for (let i = 0; i < opts.players; i++) {
      const p = await player();
      await club.registerForTournament(x.id, p);
      ids.push(p);
    }
    await startTournament(x.id);
    return { id: x.id, ids };
  }
  const chips = async (id: string) =>
    Number((await sql<{ c: string }>("select chip_balance as c from members where id = $1", [id]))[0]!.c);
  const rake = async () =>
    Number((await sql<{ c: string }>("select total_rake as c from club_rake where club_id = $1", [mine]))[0]!.c);
  const tour = async (id: string) => (await sql<Record<string, never>>("select * from tournaments where id = $1", [id]))[0]! as unknown as {
    prize_pool: string; status: string; table_id: string; blind_level: number;
  };
  const tables = (id: string) =>
    sql<{ id: string; title: string; seats: number; sb: string; bb: string; n: number }>(
      `select c.id, c.title, c.seats, c.sb, c.bb,
         (select count(*)::int from table_seats s where s.table_id = c.id and s.member_id is not null) as n
       from cash_tables c where c.tournament_id = $1 and c.status = 'open' order by c.title`, [id]);
  const view = async (id: string) =>
    (await lateEntries((await club.listTournaments(mine)).filter((x) => x.id === id) as never)).get(id) ?? null;
  const entries = (id: string) =>
    sql<{ member_id: string; finish_place: number | null; prize: string; bounty: string; bounties_won: string }>(
      "select * from tournament_entries where tournament_id = $1 order by finish_place", [id]);
  const bust = async (id: string, member: string) => {
    const [{ unplaced }] = (await sql<{ unplaced: number }>(
      "select count(*)::int as unplaced from tournament_entries where tournament_id = $1 and finish_place is null", [id])) as [{ unplaced: number }];
    await sql("update tournament_entries set finish_place = $3, busted_at = now() where tournament_id = $1 and member_id = $2", [id, member, unplaced]);
    await sql("update table_seats set member_id = null, display_name = '', stack = 0 where member_id = $1", [member]);
  };

  await t.test("without the option everything is as before", async () => {
    const x = await running({ players: 3 });
    const [table] = await tables(x.id);
    assert.equal(table!.seats, 3);
    assert.match(table!.title, /final table/);
    assert.equal(await view(x.id), null);
    const p = await player();
    await assert.rejects(club.registerForTournament(x.id, p), /not open for registration/);
    assert.equal(await chips(p), 1000);
  });

  await t.test("a late player pays once and gets a seat, a full stack and a bounty, however often they tap", async () => {
    const x = await running({ players: 3, level: 4, bountyPct: 50 });
    const before = await rake();
    const late = await view(x.id);
    assert.equal(late!.open, true);
    assert.ok(late!.secondsLeft! > 39 * 60 && late!.secondsLeft! <= 40 * 60);
    const p = await player();
    const taps = await Promise.allSettled(Array.from({ length: 8 }, () => club.registerForTournament(x.id, p)));
    assert.equal(taps.filter((r) => r.status === "fulfilled").length, 1);
    for (const r of taps) if (r.status === "rejected") assert.match(String(r.reason), /Already registered/);
    assert.equal(await chips(p), 890);
    assert.equal((await rake()) - before, 10);
    assert.equal(Number((await tour(x.id)).prize_pool), 200, "4 players, half of each buy-in");
    const seats = await sql<{ table_id: string; stack: string; sitting_out: boolean }>("select * from table_seats where member_id = $1", [p]);
    assert.equal(seats.length, 1);
    assert.equal(Number(seats[0]!.stack), 1000);
    assert.equal(seats[0]!.sitting_out, false);
    assert.equal(await tournamentSeat(x.id, p), seats[0]!.table_id);
    assert.equal(Number((await entries(x.id)).find((e) => e.member_id === p)!.bounty), 50);
    assert.equal((await tournamentInfo(x.id, p))!.averageStack, 1000);
    const lines = await sql<{ amount: string }>("select amount from chip_ledger where member_id = $1 and reason = $2", [p, `mtt_register:${x.id}`]);
    assert.deepEqual(lines.map((l) => Number(l.amount)), [-110]);
  });

  await t.test("refused without moving a chip: no chips, another club, over the limit, too late", async () => {
    const x = await running({ players: 3, max: 5, level: 2 });
    const poor = await player(109);
    await assert.rejects(club.registerForTournament(x.id, poor), /Insufficient chips/);
    assert.equal(await chips(poor), 109);
    await sql("insert into clubs (id, name, invite_code) values ($1, 'Other', $1) on conflict do nothing", [`club_${x.id}`]);
    const stranger = (await club.addMember("Stranger", 1000, `club_${x.id}`)).id;
    await assert.rejects(club.registerForTournament(x.id, stranger), /another club/);
    // six phones, two places
    const six = await Promise.all(Array.from({ length: 6 }, () => player()));
    const got = await Promise.allSettled(six.map((p) => club.registerForTournament(x.id, p)));
    assert.equal(got.filter((r) => r.status === "fulfilled").length, 2);
    const paid = (await Promise.all(six.map(chips))).filter((c) => c === 890).length;
    assert.equal(paid, 2);
    assert.equal((await entries(x.id)).length, 5);
    assert.equal(Number((await tour(x.id)).prize_pool), 500);
    assert.equal((await view(x.id))!.open, false);

    const y = await running({ players: 3, level: 2 });
    await sql("update tournaments set level_started_at = now() - interval '21 minutes' where id = $1", [y.id]);
    const p = await player();
    assert.equal((await view(y.id))!.open, false);
    await assert.rejects(club.registerForTournament(y.id, p), /Late entry is closed/);
    // the same moment, but the club paused it after 15 minutes: still open
    await sql("update tournaments set paused_at = now() - interval '6 minutes' where id = $1", [y.id]);
    assert.deepEqual(await view(y.id), { untilLevel: 2, open: true, secondsLeft: null });
    await club.registerForTournament(y.id, p);
    assert.equal(await chips(p), 890);
  });

  await t.test("places of players already out move down, and it closes when a prize is next", async () => {
    const x = await running({ players: 5, level: 9 }); // 5 players pay 2 places
    await bust(x.id, x.ids[0]!);
    await bust(x.id, x.ids[1]!);
    const p = await player();
    await club.registerForTournament(x.id, p);
    const places = new Map((await entries(x.id)).map((e) => [e.member_id, e.finish_place]));
    assert.equal(places.get(x.ids[0]!), 6);
    assert.equal(places.get(x.ids[1]!), 5);
    assert.equal(places.get(p), null);
    await bust(x.id, x.ids[2]!);
    await bust(x.id, x.ids[3]!);
    assert.equal((await view(x.id))!.open, false, "2 left, 2 paid");
    await assert.rejects(club.registerForTournament(x.id, await player()), /Late entry is closed/);
  });

  await t.test("nobody can join once one player has all the chips", async () => {
    const x = await running({ players: 2, level: 9 });
    await sql("update table_seats set stack = case when member_id = $1 then 2000 else 0 end where member_id = any($2)", [x.ids[0], x.ids]);
    await assert.rejects(club.registerForTournament(x.id, await player()), /Late entry is closed/);
  });

  await t.test("a late entry and a rebuy at the same moment: each pays once, and the prizes get both", async () => {
    const { offerTournamentRebuys, rebuyTournament } = await import("./tournament-rebuy");
    const x = await running({ players: 2, level: 4, bountyPct: 50 });
    const [out, other] = x.ids as [string, string];
    await sql("update tournaments set rebuy_until_level = 4 where id = $1", [x.id]);
    const { table_id: table } = await tour(x.id);
    // hand 1 is over: one player lost everything to the other and may rebuy
    await sql("update table_seats set stack = case when member_id = $2 then 0 else 2000 end where table_id = $1 and member_id is not null", [table, out]);
    const seats = [out, other].map((memberId, seat) => ({ seat, memberId, stack: seat * 2000, hole: ["As", "Kd"] }));
    await sql("update table_runtime set phase = 'showdown', hand_no = 1, settled_hand_no = 1, state_json = $2 where table_id = $1", [table, JSON.stringify({ seats })]);
    await offerTournamentRebuys(table);
    assert.equal((await view(x.id))!.open, true);
    const p = await player();
    await Promise.all([
      club.registerForTournament(x.id, p),
      rebuyTournament(table, out, 1),
      rebuyTournament(table, out, 1),
    ]);
    assert.equal(await chips(p), 890);
    assert.equal(await chips(out), 780, "one entry and one rebuy");
    assert.equal(Number((await tour(x.id)).prize_pool), 200, "3 entries and a rebuy, half of each buy-in");
    const bounties = new Map((await entries(x.id)).map((e) => [e.member_id, Number(e.bounty)]));
    assert.deepEqual([out, other, p].map((m) => bounties.get(m)), [100, 50, 50]);
    const stacks = new Map((await sql<{ member_id: string; stack: string }>(
      "select member_id, stack from table_seats where table_id = $1 and member_id is not null", [table])).map((r) => [r.member_id, Number(r.stack)]));
    assert.deepEqual([out, other, p].map((m) => stacks.get(m)), [1000, 2000, 1000]);
    await sql("update tournaments set level_started_at = now() - interval '1 minute' where id = $1", [x.id]);
    await stopRunningTournament(x.id);
    for (const m of [out, other, p]) assert.equal(await chips(m), 1000, "stop & refund gives back both");
  });

  await t.test("stop & refund pays a late player back what they paid", async () => {
    const x = await running({ players: 3, level: 4, bountyPct: 50 });
    const p = await player();
    await club.registerForTournament(x.id, p);
    await sql("update tournaments set level_started_at = now() - interval '1 minute' where id = $1", [x.id]);
    await stopRunningTournament(x.id);
    for (const m of [...x.ids, p]) assert.equal(await chips(m), 1000);
  });

  await t.test("a full table opens a second one, and it all plays down to one winner with every chip paid", async () => {
    const x = await running({ players: 8, level: 3, bountyPct: 50 });
    assert.deepEqual((await tables(x.id)).map((c) => c.seats), [9]);
    const late = [await player(), await player(), await player()];
    await Promise.all(late.map((p) => club.registerForTournament(x.id, p)));
    const open = await tables(x.id);
    assert.deepEqual(open.map((c) => c.n), [9, 2]);
    assert.match(open[0]!.title, /Table 1$/);
    assert.match(open[1]!.title, /Table 2$/);
    assert.equal(new Set(open.map((c) => `${c.sb}/${c.bb}`)).size, 1);
    const all = [...x.ids, ...late];
    const total = Number((await tour(x.id)).prize_pool);
    assert.equal(total, 550);
    await sql("update table_seats set is_bot = true where member_id = any($1)", [all]);
    let joined: string | null = null;
    const fund = async () =>
      Number((await sql<{ c: string }>("select bot_float as c from club_rake where club_id = $1", [mine]))[0]!.c);
    const fundBefore = await fund();
    for (let round = 0; (await tour(x.id)).status === "running"; round++) {
      assert.ok(round < 4000, "it must finish");
      // one more in the middle of a hand, if it is still open
      if (round === 3) {
        const p = await player();
        await club.registerForTournament(x.id, p);
        await sql("update table_seats set is_bot = true where member_id = $1", [p]);
        joined = p;
      }
      const now = await tables(x.id);
      const [sum] = await sql<{ n: number }>(
        `select count(*)::int as n from (select member_id from table_seats s join cash_tables c on c.id = s.table_id
         where c.tournament_id = $1 and s.member_id is not null group by member_id having count(*) > 1) d`, [x.id]);
      assert.equal(sum!.n, 0, "a player is on two tables");
      for (const tb of now) {
        const [row] = await sql<{ state_json: string }>("select state_json from table_runtime where table_id = $1", [tb.id]);
        const st = JSON.parse(row?.state_json || "{}");
        if (st.endedAt) st.endedAt -= 60_000;
        await sql("update table_runtime set updated_at = now() - interval '60 seconds', state_json = $2 where table_id = $1", [tb.id, JSON.stringify(st)]);
        await sql("update tournaments set level_started_at = level_started_at - interval '200 seconds' where id = $1", [x.id]);
        await getTableView(tb.id, null, { advance: true });
      }
    }
    assert.ok(joined);
    const res = await entries(x.id);
    assert.deepEqual(res.map((r) => r.finish_place), Array.from({ length: 12 }, (_, i) => i + 1));
    const cents = (v: number) => Math.round(v * 100) / 100;
    assert.equal(cents(res.reduce((a, r) => a + Number(r.prize), 0)), Number((await tour(x.id)).prize_pool));
    assert.equal(cents(res.reduce((a, r) => a + Number(r.prize) + Number(r.bounties_won), 0)), 1200, "12 buy-ins, all paid out");
    assert.equal(cents((await fund()) - fundBefore), 1200);
    assert.deepEqual(res.slice(3).filter((r) => Number(r.prize) > 0), [], "12 players pay 3 places");
  });
});
