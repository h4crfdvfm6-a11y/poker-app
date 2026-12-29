import assert from "node:assert/strict";
import { test } from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

void test("lists of games and their results", { timeout: 120_000 }, async (t) => {
  const { sql, closeDatabase } = await import("./db");
  t.after(closeDatabase);
  const { ensureClubSeeded, DEFAULT_CLUB_ID } = await import("./club");
  const { gameGroup } = await import("./game-groups");
  const { clubGames, gameResult, myGames, readGroup, readOffset } = await import("./games");
  const { myHands } = await import("./hand-history");
  await ensureClubSeeded();
  await sql("insert into clubs (id, name, invite_code) values ('club_b', 'B', 'BBBB')");

  async function member(id: string, club = DEFAULT_CLUB_ID, role = "player") {
    await sql("insert into members (id, club_id, display_name, role, chip_balance) values ($1, $2, $3, $4, 0)", [
      id, club, `Name ${id}`, role,
    ]);
    return id;
  }
  const [me, ann, stranger] = [await member("me"), await member("ann"), await member("stranger", "club_b")];
  const bot = await member("bot_1", DEFAULT_CLUB_ID, "bot");

  async function table(id: string, gameType = "NLH", o: { status?: string; club?: string; priv?: boolean } = {}) {
    await sql(
      `insert into cash_tables (id, club_id, title, game_type, format, sb, bb, seats, buyin_min, buyin_max, status, is_private)
       values ($1, $2, $1, $3, 'ring', 1, 2, 6, 100, 400, $4, $5)`,
      [id, o.club ?? DEFAULT_CLUB_ID, gameType, o.status ?? "closed", o.priv ?? false],
    );
  }
  let handNo = 0;
  async function hand(tableId: string, hoursAgo: number, nets: Record<string, number>) {
    const [f] = await sql<{ id: string }>(
      `insert into hand_fees (club_id, table_id, hand_no, game_type, title, sb, bb, pot, created_at)
       select club_id, id, $2, game_type, title, sb, bb, 10, now() - $3::float8 * interval '1 hour'
       from cash_tables where id = $1 returning id`,
      [tableId, ++handNo, hoursAgo],
    );
    for (const [m, net] of Object.entries(nets)) {
      await sql(
        `insert into member_fees (hand_fee_id, club_id, member_id, net) select $1, club_id, $2, $3 from cash_tables where id = $4`,
        [f!.id, m, net, tableId],
      );
    }
    return String(f!.id);
  }
  async function tourney(id: string, o: { status?: string; max?: number; kind?: string; club?: string } = {}) {
    await sql(
      `insert into tournaments (id, club_id, title, buy_in, fee, max_players, status, kind, game_type, prize_pool)
       values ($1, $2, $1, 100, 10, $3, $4, $5, 'PLO', 300)`,
      [id, o.club ?? DEFAULT_CLUB_ID, o.max ?? 9, o.status ?? "finished", o.kind ?? "mtt"],
    );
  }
  async function entry(id: string, m: string, hoursAgo: number | null, place: number | null, prize = 0, bounties = 0) {
    await sql(
      `insert into tournament_entries (tournament_id, member_id, finish_place, prize, bounties_won, busted_at)
       values ($1, $2, $3, $4, $5, now() - $6::float8 * interval '1 hour')`,
      [id, m, place, prize, bounties, hoursAgo],
    );
  }

  await table("reef", "NLH", { status: "open" });
  const h1 = await hand("reef", 30, { [me]: 5, [ann]: -5 });
  const h2 = await hand("reef", 29.9, { [me]: -2.5, [ann]: 2.5 });
  await hand("reef", 29.8, { [ann]: 1, [bot]: -1 }); // I was not in this hand
  const h3 = await hand("reef", 2, { [me]: 10, [bot]: -10 }); // a new game after a long break
  await table("omaha", "PLO5");
  await hand("omaha", 10, { [me]: -7, [ann]: 7 });
  await table("secret", "NLH", { priv: true });
  await hand("secret", 11, { [ann]: 3, [bot]: -3 });
  await table("empty");
  await table("gone", "NLH", { status: "deleted" });
  await hand("gone", 1, { [ann]: 1 });
  await table("other", "NLH", { club: "club_b" });
  await hand("other", 1, { [stranger]: 1 });

  await tourney("sng");
  await entry("sng", me, 5, 2, 90, 20);
  await entry("sng", ann, 4.9, 1, 210);
  await sql("insert into tournament_rebuys (tournament_id, member_id, hand_no) values ('sng', $1, 3)", [me]);
  await tourney("big", { max: 100, status: "running" });
  await entry("big", me, null, null);
  await entry("big", ann, 1, 2);
  await tourney("halted", { max: 50, status: "cancelled" });
  await entry("halted", me, 6, null, 122.5);
  await entry("halted", ann, 7, 2);
  await tourney("called_off", { status: "cancelled" });

  await t.test("my games: newest first, long breaks split a table, tournaments count everything paid", async () => {
    const { games, more } = await myGames(me, null);
    assert.equal(more, false);
    assert.deepEqual(
      games.map((g) => [g.title, g.group, g.hands, g.net]),
      [
        ["reef", "NLH", 1, 10],
        ["sng", "SNG", 0, 90 + 20 - 220], // entry and one rebuy at 110
        ["halted", "MTT", 0, 12.5],
        ["omaha", "PLO", 1, -7],
        ["reef", "NLH", 2, 2.5],
      ],
      "a tournament still being played is not there yet",
    );
    assert.equal(games[1]!.place, 2);
    assert.equal(games[1]!.players, 2);
    assert.equal(games[1]!.rebuys, 1);
    assert.equal(games[2]!.stopped, true);
    assert.equal(games[3]!.tag, "PLO5");
    assert.equal((await myGames(stranger, null)).games.length, 1);
    assert.equal((await myGames("nobody", null)).games.length, 0);
  });

  await t.test("a game opens only its own hands", async () => {
    const { games } = await myGames(me, null);
    const ids = async (i: number) => {
      const g = games[i]!;
      return (await myHands(me, undefined, 50, { tableId: g.tableId!, from: g.from!, to: g.to! })).map((h) => h.id);
    };
    assert.deepEqual(await ids(0), [h3]);
    assert.deepEqual(await ids(4), [h2, h1]);
    // someone else's range gives nothing
    assert.deepEqual(await myHands(stranger, undefined, 50, { tableId: "reef", from: h1, to: h3 }), []);
    assert.equal((await myHands(me)).length, 4, "without a game it is every hand, as before");
  });

  await t.test("the filter and the pages", async () => {
    assert.deepEqual((await myGames(me, "PLO")).games.map((g) => g.title), ["omaha"]);
    assert.deepEqual((await myGames(me, "MTT")).games.map((g) => g.title), ["halted"]);
    assert.equal((await myGames(me, "OFC")).games.length, 0);
    const all = (await myGames(me, null)).games.map((g) => g.key);
    const paged: string[] = [];
    for (let at = 0, more = true; more; ) {
      const page = await myGames(me, null, at, 2);
      paged.push(...page.games.map((g) => g.key));
      at += page.games.length;
      more = page.more;
    }
    assert.deepEqual(paged, all);
    assert.equal(readGroup("PLO"), "PLO");
    assert.equal(readGroup("x' or 1=1"), null);
    for (const bad of [null, "-1", "1.5", "x", "1e9"]) assert.equal(readOffset(bad), 0);
  });

  await t.test("the query sorts game types the same way as the rest of the app", async () => {
    const types = ["NLH", "PLO", "PLO5", "PLO6", "PLO_HILO", "SHORT_DECK", "AOF_NLH", "AOF_PLO", "OFC_PINEAPPLE", "BOMB_NLH"];
    for (const g of types) {
      await table(`type_${g}`, g);
      await hand(`type_${g}`, 100, { [ann]: 0 });
    }
    const { games } = await myGames(ann, null, 0, 100);
    for (const g of types) assert.equal(games.find((x) => x.title === `type_${g}`)!.group, gameGroup(g), g);
    for (const g of types) await sql("update cash_tables set status = 'deleted' where id = $1", [`type_${g}`]);
  });

  const player = { memberId: me, clubId: DEFAULT_CLUB_ID, admin: false };
  const boss = { memberId: null, clubId: DEFAULT_CLUB_ID, admin: true };

  await t.test("club games: playing now first, and only what this viewer may see", async () => {
    const titles = async (v: typeof player | typeof boss) => (await clubGames(v, null)).games.map((g) => g.title);
    assert.deepEqual((await titles(player)).slice(0, 2).sort(), ["big", "reef"]);
    assert.deepEqual((await titles(player)).slice(2), ["sng", "halted", "omaha"]);
    assert.ok((await titles(boss)).includes("secret"));
    assert.ok((await titles({ ...player, memberId: ann })).includes("secret"), "Ann played there");
    assert.deepEqual((await clubGames({ ...player, memberId: stranger, clubId: "club_b" }, null)).games.map((g) => g.title), ["other"]);
  });

  await t.test("a cash result shows a player only their own numbers", async () => {
    const mine = await gameResult(player, "reef");
    assert.deepEqual(mine, { kind: "cash", hands: 4, mine: { hands: 3, net: 12.5 }, players: null });
    assert.equal(JSON.stringify(mine).includes("ann"), false);
    const all = await gameResult(boss, "reef");
    assert.ok(all?.kind === "cash");
    assert.deepEqual(all.players!.map((p) => [p.name, p.net]), [["Name me", 12.5], ["Name ann", -1.5], ["Name bot_1", -11]]);
    for (const id of ["secret", "other", "gone", "nope"]) assert.equal(await gameResult(player, id), null, id);
  });

  await t.test("a tournament result shows places and prizes, and no ids", async () => {
    const r = await gameResult(player, "sng");
    assert.deepEqual(r, {
      kind: "tournament",
      prizePool: 300,
      players: 2,
      left: 0,
      places: [
        { place: 1, name: "Name ann", prize: 210, bounties: 0, me: false },
        { place: 2, name: "Name me", prize: 90, bounties: 20, me: true },
      ],
      gotBack: null,
    });
    const halted = await gameResult(player, "halted");
    assert.ok(halted?.kind === "tournament");
    assert.equal(halted.gotBack, 122.5);
    const seenByAnn = await gameResult({ ...player, memberId: ann }, "halted");
    assert.ok(seenByAnn?.kind === "tournament" && seenByAnn.gotBack === null);
    assert.equal(await gameResult(player, "called_off"), null);
    assert.equal(await gameResult({ memberId: stranger, clubId: "club_b", admin: true }, "sng"), null, "another club");
  });
});
