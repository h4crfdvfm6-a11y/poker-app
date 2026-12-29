import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_URL = "";

void test("My Data rates read the right rows from the database", async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { cashRates, tournamentRates } = await import("./my-rates");
  await ensureClubSeeded();

  let n = 0;
  async function newMember() {
    const memberId = `rates_${Date.now()}_${++n}`;
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance)
       values ($1, $2, $1, 'player', 10000)`,
      [memberId, DEFAULT_CLUB_ID],
    );
    return memberId;
  }

  async function hand(memberId: string, bb: number, net: number, daysAgo = 0) {
    const [fee] = await sql<{ id: string }>(
      `insert into hand_fees (club_id, table_id, hand_no, game_type, title, sb, bb, pot, rake)
       values ($1, 'rates_table', $2, 'NLH', 'Rates table', $3, $4, 100, 0) returning id`,
      [DEFAULT_CLUB_ID, ++n, bb / 2, bb],
    );
    await sql(
      `insert into member_fees (hand_fee_id, club_id, member_id, fee, net, created_at)
       values ($1, $2, $3, 0, $4, now() - $5 * interval '1 day')`,
      [fee!.id, DEFAULT_CLUB_ID, memberId, net, daysAgo],
    );
  }

  /** `finishedDaysAgo` null means still playing. */
  async function entry(
    memberId: string,
    e: { registeredDaysAgo: number; finishedDaysAgo: number | null; prize?: number; bountiesWon?: number; rebuys?: number },
  ) {
    const key = `rates_mtt_${++n}`;
    await sql(
      "insert into tournaments (id, club_id, title, buy_in, fee, status) values ($1, $2, $1, 10, 1, 'running')",
      [key, DEFAULT_CLUB_ID],
    );
    await sql(
      `insert into tournament_entries
         (tournament_id, member_id, registered_at, finish_place, busted_at, prize, bounties_won)
       values ($1, $2, now() - $3 * interval '1 day', case when $4::float8 is null then null else 1 end,
               now() - $4::float8 * interval '1 day', $5, $6)`,
      [key, memberId, e.registeredDaysAgo, e.finishedDaysAgo, e.prize ?? 0, e.bountiesWon ?? 0],
    );
    for (let i = 1; i <= (e.rebuys ?? 0); i++) {
      await sql("insert into tournament_rebuys (tournament_id, member_id, hand_no) values ($1, $2, $3)", [key, memberId, i]);
    }
  }

  await t.test("no history gives dashes, not zeros", async () => {
    const me = await newMember();
    assert.deepEqual(await cashRates(me, 7), { hands: 0, bbPer100: null });
    const rates = await tournamentRates(me, 7);
    assert.equal(rates.finished, 0);
    assert.equal(rates.itm, null);
    assert.equal(rates.roi, null);
  });

  await t.test("a tournament entered nine days ago and finished today counts in the last 7 days", async () => {
    const me = await newMember();
    await entry(me, { registeredDaysAgo: 9, finishedDaysAgo: 0, prize: 33 });
    await entry(me, { registeredDaysAgo: 1, finishedDaysAgo: 1 });
    // staked 2 x 11, returned 33
    assert.deepEqual(await tournamentRates(me, 7), { finished: 2, itm: 50, roi: 50, staked: 22, returned: 33 });
  });

  await t.test("a tournament finished before the chosen days is left out, but is in all time", async () => {
    const me = await newMember();
    await entry(me, { registeredDaysAgo: 9, finishedDaysAgo: 8, prize: 22 });
    assert.equal((await tournamentRates(me, 7)).finished, 0);
    assert.equal((await tournamentRates(me, 7)).roi, null);
    assert.equal((await tournamentRates(me, 30)).finished, 1);
    assert.equal((await tournamentRates(me, 0)).roi, 100);
  });

  await t.test("rebuys and bounties count, an unfinished tournament and other players do not", async () => {
    const me = await newMember();
    const other = await newMember();
    await entry(me, { registeredDaysAgo: 0, finishedDaysAgo: 0, bountiesWon: 11, rebuys: 1 });
    await entry(me, { registeredDaysAgo: 0, finishedDaysAgo: null });
    await entry(other, { registeredDaysAgo: 0, finishedDaysAgo: 0, prize: 500 });
    // staked 11 + one rebuy of 11, returned 11 in bounties
    assert.deepEqual(await tournamentRates(me, 7), { finished: 1, itm: 0, roi: -50, staked: 22, returned: 11 });
  });

  await t.test("BB/100 uses each hand's own big blind, the chosen days, and only your hands", async () => {
    const me = await newMember();
    const other = await newMember();
    await hand(me, 2, 10); // +5 big blinds
    await hand(me, 20, -20); // -1 big blind
    await hand(me, 0, 50); // no big blind: left out
    await hand(me, 2, 100, 9); // +50, too old for 7 days
    await hand(other, 2, 1000);
    assert.deepEqual(await cashRates(me, 7), { hands: 2, bbPer100: 200 });
    assert.deepEqual(await cashRates(me, 30), { hands: 3, bbPer100: 1800 });
  });
});
