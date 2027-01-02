import { verifyPassword } from "./accounts";
import { DEFAULT_CLUB_ID } from "./club";
import { sql, withTransaction } from "./db";
import type { RecordPlayer } from "./hand-history";
import { id } from "./ids";

/**
 * A player deletes their own account. The login goes, and every club membership
 * of that login loses its name. Chip and hand records stay for the club's totals,
 * under "Deleted player".
 */

export const DELETED_NAME = "Deleted player";

type Q = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

export class DeleteAccountError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: "login" | "password" | "blocked" | "missing",
  ) {
    super(message);
  }
}

type MemberRow = {
  id: string;
  club_id: string;
  club_name: string;
  display_name: string;
  alias: string | null;
  role: string;
  status: string;
  chip_balance: string | number;
};

const MEMBERS = `select m.id, m.club_id, c.name as club_name, m.display_name, m.alias, m.role, m.status, m.chip_balance
  from members m join clubs c on c.id = m.club_id
  where m.account_id = $1 order by m.id`;

const clubName = (m: MemberRow) => (m.club_id === DEFAULT_CLUB_ID ? "Shark Club" : m.club_name);

/** Why this account can't be deleted right now, or null. */
async function blockedReason(q: Q, members: MemberRow[]): Promise<string | null> {
  const ids = members.map((m) => m.id);
  if (members.some((m) => m.role === "bot" || m.role === "system")) {
    return "This account can't be deleted here. Email support for help.";
  }
  const [seat] = await q<{ title: string }>(
    `select t.title from table_seats s join cash_tables t on t.id = s.table_id
     where s.member_id = any($1::text[]) limit 1`,
    [ids],
  );
  if (seat) {
    return `You're still sitting at ${seat.title}. Leave the table and wait for that hand to finish, then try again.`;
  }
  const [entry] = await q<{ title: string; status: string }>(
    `select t.title, t.status from tournament_entries e join tournaments t on t.id = e.tournament_id
     where e.member_id = any($1::text[]) and t.status in ('scheduled', 'running')
     order by (t.status = 'running') desc limit 1`,
    [ids],
  );
  if (entry) {
    return entry.status === "scheduled"
      ? `You're entered in ${entry.title}. Unregister from that tournament first, then try again.`
      : `You're entered in ${entry.title}, which is still running. You can delete your account once it has finished.`;
  }
  for (const m of members) {
    if (m.role !== "owner" || m.status === "removed" || m.club_id === DEFAULT_CLUB_ID) continue;
    const others = await q(
      `select 1 from members where club_id = $1 and role = 'owner' and status <> 'removed'
         and not (id = any($2::text[])) limit 1`,
      [m.club_id, ids],
    );
    if (!others.length) {
      return `You own ${clubName(m)}. Email support to hand the club over or close it, then delete your account.`;
    }
  }
  return null;
}

export type DeleteAccountInfo = {
  username: string | null;
  clubs: Array<{ name: string; chips: number }>;
  blocked: string | null;
};

/** What the delete form shows before the player confirms. */
export async function deleteAccountInfo(memberId: string): Promise<DeleteAccountInfo | null> {
  const [me] = await sql<{ account_id: string | null; status: string; username: string | null }>(
    `select m.account_id, m.status, a.username from members m
     left join accounts a on a.id = m.account_id where m.id = $1`,
    [memberId],
  );
  if (!me || me.status === "removed") return null;
  if (!me.account_id) return { username: null, clubs: [], blocked: null };
  const members = await sql<MemberRow>(MEMBERS, [me.account_id]);
  return {
    username: me.username,
    clubs: members
      .filter((m) => m.status !== "removed")
      .map((m) => ({ name: clubName(m), chips: Number(m.chip_balance) || 0 })),
    blocked: await blockedReason(sql, members),
  };
}

const ACTION =
  /^(?:folds$|checks$|calls -?\d|pots -?\d|bets to -?\d|raises to -?\d|all-in -?\d|straddles -?\d|posts a Mississippi straddle -?\d|wins (?:squid pot )?-?\d|earns a squid \(|sets · )/;

/** One hand log line with this player's name swapped for "Deleted player". */
export function scrubLogLine(line: string, name: string): string {
  if (!name || typeof line !== "string") return line;
  if (line.startsWith(`${name} `) && ACTION.test(line.slice(name.length + 1))) {
    return DELETED_NAME + line.slice(name.length);
  }
  if (line.startsWith("Hand #")) {
    const at = line.indexOf(" — SB ");
    if (at < 0) return line;
    const head = line.slice(0, at + 6);
    const rest = line.slice(at + 6);
    if (rest.startsWith(`${name}, BB `)) return `${head}${DELETED_NAME}${rest.slice(name.length)}`;
    if (rest.endsWith(`, BB ${name}`)) return `${head}${rest.slice(0, rest.length - name.length)}${DELETED_NAME}`;
    return line;
  }
  if (line.startsWith("BBJP trigger: ")) {
    const rest = line.slice(14);
    if (rest.startsWith(`${name} (`) && rest.includes(") loses to ")) {
      return `BBJP trigger: ${DELETED_NAME}${rest.slice(name.length)}`;
    }
    if (rest.endsWith(`) loses to ${name}`)) return `${line.slice(0, line.length - name.length)}${DELETED_NAME}`;
    return line;
  }
  const paid = /^BBJP paid (\d+(?:\.\d+)?) to (.*) · ladder reset$/.exec(line);
  if (paid) {
    const [, amount, rest] = paid;
    const first = rest!.slice(name.length);
    if (rest!.startsWith(name) && /^, \d+(?:\.\d+)? to /.test(first)) {
      return `BBJP paid ${amount} to ${DELETED_NAME}${first} · ladder reset`;
    }
    if (rest!.endsWith(` to ${name}`)) {
      const before = rest!.slice(0, rest!.length - name.length);
      if (/, \d+(?:\.\d+)? to $/.test(before)) return `BBJP paid ${amount} to ${before}${DELETED_NAME} · ladder reset`;
    }
  }
  return line;
}

/** One admin log line without this player's name. `actor` also covers lines they wrote as a club admin. */
export function scrubAuditLine(action: string, detail: string, name: string, actor: boolean): string {
  if (!name) return detail;
  let out = detail;
  const starts = (after: RegExp) => {
    if (out.startsWith(name) && after.test(out.slice(name.length))) out = DELETED_NAME + out.slice(name.length);
  };
  switch (action) {
    case "Add chips":
    case "Remove chips":
      starts(/^ [+-]?\d+(?:\.\d+)? → /);
      break;
    case "Add player":
      starts(/^ · -?\d+(?:\.\d+)? chips$/);
      break;
    case "Change job":
      starts(/^: \w+ → \w+$/);
      break;
    case "Player joined":
    case "Join refused":
      if (out === name) out = DELETED_NAME;
      break;
    case "Reset club for a test":
      starts(/^ keeps -?\d/);
      break;
    case "Void hand": {
      const at = out.indexOf(" · ", out.indexOf(" · hand #") + 1);
      if (at < 0 || !out.includes(" · hand #")) break;
      const parts = out.slice(at + 3).split(", ");
      const fixed = parts.map((p) =>
        p.startsWith(`${name} +`) && /^ \+-?\d+(?:\.\d+)?$/.test(p.slice(name.length))
          ? DELETED_NAME + p.slice(name.length)
          : p,
      );
      out = out.slice(0, at + 3) + fixed.join(", ");
      break;
    }
    case "Notifications on":
      if (actor && out === name) out = DELETED_NAME;
      break;
  }
  if (
    actor &&
    ["Add chips", "Remove chips", "Chip request sent", "Chip request declined", "Counter top up", "Counter send out", "Counter claim back"].includes(action) &&
    out.endsWith(` · by ${name}`)
  ) {
    out = out.slice(0, out.length - name.length) + DELETED_NAME;
  }
  return out;
}

function parse<T>(text: string | null | undefined, fallback: T): T {
  try {
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

async function scrubHands(q: Q, m: MemberRow, names: Set<string>) {
  let after = "0";
  for (;;) {
    const rows = await q<{ id: string; players_json: string; log_json: string }>(
      `select r.hand_fee_id::text as id, r.players_json, r.log_json
       from hand_fees f join hand_records r on r.hand_fee_id = f.id
       where f.club_id = $1 and f.id > $3::bigint and strpos(r.players_json, $2) > 0
       order by f.id limit 500 for update of r`,
      [m.club_id, `"memberId":${JSON.stringify(m.id)}`, after],
    );
    if (!rows.length) return;
    after = rows[rows.length - 1]!.id;
    const ids: string[] = [];
    const players: string[] = [];
    const logs: string[] = [];
    for (const r of rows) {
      const list = parse<RecordPlayer[]>(r.players_json, []);
      if (!Array.isArray(list)) continue;
      const me = list.find((p) => p.memberId === m.id);
      if (!me || me.name === DELETED_NAME) continue;
      const old = me.name;
      names.add(old);
      me.name = DELETED_NAME;
      const shared = list.some((p) => p !== me && p.name === old);
      const log = parse<string[]>(r.log_json, []);
      ids.push(r.id);
      players.push(JSON.stringify(list));
      logs.push(shared || !Array.isArray(log) ? r.log_json : JSON.stringify(log.map((l) => scrubLogLine(l, old))));
    }
    if (ids.length) {
      await q(
        `update hand_records r set players_json = v.players, log_json = v.log
         from unnest($1::bigint[], $2::text[], $3::text[]) as v(id, players, log)
         where r.hand_fee_id = v.id`,
        [ids, players, logs],
      );
    }
  }
}

async function scrubJackpots(q: Q, m: MemberRow, unique: Set<string>) {
  const hits = await q<{ id: string; loser_name: string; winner_name: string; players_json: string | null }>(
    `select h.id::text as id, h.loser_name, h.winner_name, r.players_json
     from bbjp_hits h
     left join hand_fees f on f.table_id = h.table_id and f.hand_no = h.hand_no
     left join hand_records r on r.hand_fee_id = f.id
     where h.club_id = $1`,
    [m.club_id],
  );
  for (const h of hits) {
    const list = h.players_json ? parse<RecordPlayer[]>(h.players_json, []) : null;
    const me = list?.find((p) => p.memberId === m.id);
    const mine = (n: string) => (list ? Boolean(me && me.name === n) : unique.has(n));
    const loser = mine(h.loser_name) ? DELETED_NAME : h.loser_name;
    const winner = mine(h.winner_name) ? DELETED_NAME : h.winner_name;
    if (loser !== h.loser_name || winner !== h.winner_name) {
      await q("update bbjp_hits set loser_name = $2, winner_name = $3 where id = $1::bigint", [h.id, loser, winner]);
    }
  }
}

async function scrubAudit(q: Q, m: MemberRow, names: Set<string>, actor: boolean) {
  const rows = await q<{ id: string; action: string; detail: string }>(
    `select id, action, detail from admin_audit where coalesce(club_id, $2) = $1`,
    [m.club_id, DEFAULT_CLUB_ID],
  );
  const alias = m.alias?.trim();
  for (const r of rows) {
    let out = r.detail;
    if (r.action === "Player note") {
      if (alias && out === alias) out = "(removed)";
    } else {
      for (const n of names) out = scrubAuditLine(r.action, out, n, actor);
    }
    if (out !== r.detail) await q("update admin_audit set detail = $2 where id = $1", [r.id, out]);
  }
}

type Scrubbed = { id: string; clubId: string; names: string[] };

async function scrubMember(q: Q, m: MemberRow, extraNames: string[]): Promise<Scrubbed> {
  const names = new Set([m.display_name, ...extraNames].filter((n) => n && n !== DELETED_NAME));
  const taken = new Set(
    (
      await q<{ display_name: string }>(
        `select distinct display_name from members
         where club_id = $1 and id <> $2 and status <> 'removed' and role <> 'system'`,
        [m.club_id, m.id],
      )
    ).map((r) => r.display_name),
  );
  const uniqueNow = () => new Set([...names].filter((n) => !taken.has(n)));

  await scrubJackpots(q, m, uniqueNow());
  await scrubHands(q, m, names);
  const unique = uniqueNow();

  const jobChanges = await q<{ detail: string }>(
    `select detail from admin_audit where coalesce(club_id, $2) = $1 and action = 'Change job'`,
    [m.club_id, DEFAULT_CLUB_ID],
  );
  const actor =
    m.role === "owner" ||
    m.role === "manager" ||
    jobChanges.some((j) => [...unique].some((n) => j.detail.startsWith(`${n}: `) && /owner|manager/.test(j.detail.slice(n.length))));

  await scrubAudit(q, m, unique, actor);
  if (actor && unique.size) {
    const list = [...unique];
    await q(`update counter_trades set by_name = $3 where club_id = $1 and by_name = any($2::text[])`, [
      m.club_id,
      list,
      DELETED_NAME,
    ]);
    await q(
      `update chip_ledger set created_by = $3
       where club_id = $1 and reason in ('counter_send', 'counter_claim') and created_by = any($2::text[])`,
      [m.club_id, list, DELETED_NAME],
    );
    // Shark Club's own phones carry the app owners' names, so they are left alone.
    if (m.club_id !== DEFAULT_CLUB_ID) {
      await q(`delete from push_devices where club_id = $1 and label = any($2::text[])`, [m.club_id, list]);
    }
  }

  const balance = Number(m.chip_balance) || 0;
  await q(
    `update members set display_name = $2, alias = '', account_id = null, status = 'removed', role = 'player',
       chip_balance = 0, gem_balance = 0, equipped_avatar = 'avatar_default', equipped_felt = 'felt_classic',
       equipped_card_back = 'back_navy'
     where id = $1`,
    [m.id, DELETED_NAME],
  );
  if (balance !== 0) {
    await q(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1, $2, $3, $4, 'account_deleted', 'player')`,
      [id("led"), m.club_id, m.id, -balance],
    );
  }
  return { id: m.id, clubId: m.club_id, names: [...unique] };
}

type RuntimeState = {
  seats?: Array<{ seat: number; memberId: string; name: string; isBot?: boolean }>;
  startStacks?: Array<{ seat: number; memberId: string }>;
  history?: Array<{ seat: number; memberId: string }>;
  log?: string[];
  result?: { bbjpHit?: { loserSeat: number; winnerSeat: number; loserName?: string; winnerName?: string } } | null;
};

/**
 * The last hand on a table still shows the name of a player who left it.
 * Runs after the deletion, one table at a time, in the same lock order as play.
 */
async function scrubTables(s: Scrubbed) {
  if (!s.names.length) return;
  const tables = await sql<{ table_id: string }>(
    `select r.table_id from table_runtime r join cash_tables t on t.id = r.table_id
     where t.club_id = $1 and (
       strpos(r.state_json, $2) > 0
       or exists (select 1 from unnest($3::text[]) n where strpos(r.state_json, n) > 0 or strpos(r.squid_json, n) > 0)
     )`,
    [s.clubId, s.id, s.names.map((n) => JSON.stringify(n).slice(1, -1))],
  );
  for (const { table_id } of tables) {
    await withTransaction(async (q) => {
      await q("select id from cash_tables where id = $1 for update", [table_id]);
      const [rt] = await q<{ phase: string; state_json: string; squid_json: string }>(
        "select phase, state_json, squid_json from table_runtime where table_id = $1 for update",
        [table_id],
      );
      // A hand being played is left alone: the next deal drops this name.
      if (!rt || rt.phase === "hand") return;
      const state = parse<RuntimeState>(rt.state_json, {});
      const seats = state.seats ?? [];
      const known = new Set(
        [...(state.startStacks ?? []), ...(state.history ?? [])].filter((e) => e.memberId === s.id).map((e) => e.seat),
      );
      const played = await q(
        `select 1 from chip_ledger where member_id = $1 and reason in ($2, $3) limit 1`,
        [s.id, `table_buyin:${table_id}`, `table_cashout:${table_id}`],
      );
      const mine = seats.find(
        (x) =>
          x.memberId === s.id ||
          (!x.memberId && !x.isBot && s.names.includes(x.name) && (known.has(x.seat) || (played.length > 0 && !state.startStacks))),
      );
      let changed = false;
      if (mine) {
        const old = mine.name;
        mine.name = DELETED_NAME;
        changed = true;
        if (!seats.some((x) => x !== mine && x.name === old) && Array.isArray(state.log)) {
          state.log = state.log.map((l) => scrubLogLine(l, old));
        }
        const hit = state.result?.bbjpHit;
        if (hit?.loserSeat === mine.seat && hit.loserName) hit.loserName = DELETED_NAME;
        if (hit?.winnerSeat === mine.seat && hit.winnerName) hit.winnerName = DELETED_NAME;
      }
      const squid = parse<{ lastEvent?: string; scores?: Record<string, number> }>(rt.squid_json, {});
      const event = squid.lastEvent;
      if (typeof event === "string" && (mine || played.length || squid.scores?.[s.id])) {
        const n = s.names.find((x) => event.startsWith(`${x} `) && /^(?:claimed squid pot|squid \d+\/\d+)$/.test(event.slice(x.length + 1)));
        if (n) {
          squid.lastEvent = DELETED_NAME + event.slice(n.length);
          await q("update table_runtime set squid_json = $2 where table_id = $1", [table_id, JSON.stringify(squid)]);
        }
      }
      if (changed) {
        await q("update table_runtime set state_json = $2, version = version + 1 where table_id = $1", [
          table_id,
          JSON.stringify(state),
        ]);
      }
    });
  }
}

/** Delete the account this member logs in with, after checking its password. */
export async function deleteAccount(memberId: string, password: string) {
  const [acc] = await sql<{ id: string | null; password_hash: string | null; status: string }>(
    `select a.id, a.password_hash, m.status from members m
     left join accounts a on a.id = m.account_id where m.id = $1`,
    [memberId],
  );
  if (!acc || acc.status === "removed") throw new DeleteAccountError("Log in first", 401, "missing");
  if (!acc.id || !acc.password_hash) {
    throw new DeleteAccountError("Set a username and password in the lobby first, or email support.", 400, "login");
  }
  if (!password || password.length > 128 || !(await verifyPassword(password, acc.password_hash))) {
    throw new DeleteAccountError("Wrong password", 403, "password");
  }
  const accountId = acc.id;

  const scrubbed = await withTransaction(async (q) => {
    // Same order as the rest of the app: join requests, clubs, members, then the account.
    const joins = await q<{ club_id: string; display_name: string }>(
      "select club_id, display_name from club_join_requests where account_id = $1 order by id for update",
      [accountId],
    );
    // FOR UPDATE would also block FOR KEY SHARE. Every chip_ledger insert takes
    // FOR KEY SHARE on the club row (club_id references clubs), so nobody in the
    // club could sit, leave or be paid until this deletion finished.
    // FOR NO KEY UPDATE still stops two deletions, or a club row change, from
    // racing, and lets those ledger inserts go through.
    await q(
      `select id from clubs where owner_account_id = $1
         or id in (select club_id from members where account_id = $1)
       order by id for no key update`,
      [accountId],
    );
    await q("select id from members where account_id = $1 order by id for update", [accountId]);
    const [locked] = await q<{ username_key: string; password_hash: string }>(
      "select username_key, password_hash from accounts where id = $1 for update",
      [accountId],
    );
    if (!locked || locked.password_hash !== acc.password_hash) {
      throw new DeleteAccountError("Log in first", 401, "missing");
    }
    const members = await q<MemberRow>(MEMBERS, [accountId]);
    if (!members.some((m) => m.id === memberId && m.status !== "removed")) {
      throw new DeleteAccountError("Log in first", 401, "missing");
    }
    const reason = await blockedReason(q, members);
    if (reason) throw new DeleteAccountError(reason, 409, "blocked");

    const ids = members.map((m) => m.id);
    const optional = await q<{ t: string }>(
      `select table_name as t from information_schema.tables
       where table_schema = current_schema() and table_name = any($1::text[])`,
      [["member_avatars", "member_flags", "hand_shows", "seat_leaves"]],
    );
    for (const table of ["chip_requests", "member_inventory", "member_time_bank", "table_addons", ...optional.map((o) => o.t)]) {
      await q(`delete from ${table} where member_id = any($1::text[])`, [ids]);
    }
    await q("delete from player_blocks where blocker_id = any($1::text[]) or blocked_id = any($1::text[])", [ids]);
    await q("delete from player_reports where reporter_id = any($1::text[]) or reported_id = any($1::text[])", [ids]);

    const done: Scrubbed[] = [];
    for (const m of members) {
      const extra = joins.filter((j) => j.club_id === m.club_id).map((j) => j.display_name);
      done.push(await scrubMember(q, m, extra));
    }
    // join requests that never became a membership can still be named in a club's log
    for (const j of joins) {
      if (members.some((m) => m.club_id === j.club_id)) continue;
      await q(
        `update admin_audit set detail = $3
         where coalesce(club_id, $4) = $1 and action in ('Player joined', 'Join refused') and detail = $2
           and not exists (select 1 from members where club_id = $1 and display_name = $2 and status <> 'removed')`,
        [j.club_id, j.display_name, DELETED_NAME, DEFAULT_CLUB_ID],
      );
    }

    await q("delete from club_join_requests where account_id = $1", [accountId]);
    await q("delete from club_applications where account_id = $1", [accountId]);
    await q("update clubs set owner_account_id = null where owner_account_id = $1", [accountId]);
    await q("delete from security_throttle where key = any($1::text[])", [
      [`login-user:${locked.username_key}`, deleteThrottleKey(accountId)],
    ]);
    await q("delete from accounts where id = $1", [accountId]);
    return done;
  });

  for (const s of scrubbed) {
    await scrubTables(s).catch((error) => console.error("deleteAccount tables", error));
  }
}

export const deleteThrottleKey = (accountId: string) => `delete-account:${accountId}`;
