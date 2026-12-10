import { DEFAULT_CLUB_ID, joinByInvite } from "./club";
import { createClub } from "./clubs";
import { sql, withTransaction } from "./db";
import { id } from "./ids";

/**
 * Many clubs on one app (stage 3): a login can belong to several clubs (one
 * members row per club, each with its own chips), switch between them, ask to
 * join a club with its club ID, and ask to open a new club.
 */

const MAX_LOGO_BYTES = 150_000;
const LOGO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_PENDING_JOINS = 5;
const MAX_MEMBERS = 1000;

export type MyClub = {
  memberId: string;
  clubId: string;
  name: string;
  clubCode: string;
  role: string;
  chips: string;
  hasLogo: boolean;
  isSharkClub: boolean;
  /** paused by the app owners: can't play there until it's restored */
  paused: boolean;
};

export async function accountOf(memberId: string): Promise<string | null> {
  const [m] = await sql<{ account_id: string | null; status: string }>(
    "select account_id, status from members where id = $1",
    [memberId],
  );
  return m && m.status !== "removed" ? m.account_id : null;
}

export async function myClubs(accountId: string): Promise<MyClub[]> {
  const rows = await sql<{
    member_id: string;
    club_id: string;
    name: string;
    invite_code: string;
    role: string;
    chip_balance: string;
    has_logo: boolean;
    status: string;
  }>(
    `select m.id as member_id, c.id as club_id, c.name, c.invite_code, m.role, m.chip_balance,
            (c.logo is not null) as has_logo, c.status
     from members m join clubs c on c.id = m.club_id
     where m.account_id = $1 and m.status <> 'removed' and c.status in ('active', 'suspended')
     order by (c.id = $2) desc, m.created_at asc`,
    [accountId, DEFAULT_CLUB_ID],
  );
  return rows.map((r) => ({
    memberId: r.member_id,
    clubId: r.club_id,
    name: r.club_id === DEFAULT_CLUB_ID ? "Shark Club" : r.name,
    // Shark Club's invite stays private
    clubCode: r.club_id === DEFAULT_CLUB_ID ? "" : r.invite_code,
    role: r.role,
    chips: r.chip_balance,
    hasLogo: Boolean(r.has_logo),
    isSharkClub: r.club_id === DEFAULT_CLUB_ID,
    paused: r.status === "suspended",
  }));
}

/** The member to play as after switching club — only one of this login's own clubs. */
export async function memberForSwitch(accountId: string, memberId: string) {
  const mine = await myClubs(accountId);
  const club = mine.find((c) => c.memberId === memberId);
  if (!club) throw new Error("That isn't one of your clubs");
  if (club.paused) throw new Error("This club is paused by the Shark Club team");
  return memberId;
}

function cleanLogo(logo: unknown): string | null {
  if (logo == null || logo === "") return null;
  const text = String(logo);
  if (text.length > MAX_LOGO_BYTES || !LOGO_RE.test(text)) {
    throw new Error("Logo must be a small picture (PNG or JPG)");
  }
  return text;
}

/** Ask the app owners to open a new club. One waiting application per login. */
export async function applyForClub(input: {
  accountId: string;
  ownerName: string;
  clubName: string;
  logo?: unknown;
  note?: string;
}) {
  const clubName = String(input.clubName ?? "").trim().slice(0, 40);
  if (clubName.length < 2) throw new Error("Club name: at least 2 letters");
  const logo = cleanLogo(input.logo);
  const taken = await sql("select 1 from clubs where lower(name) = lower($1)", [clubName]);
  if (taken.length || clubName.toLowerCase() === "shark club") throw new Error("That club name is taken");
  const rows = await sql<{ id: string }>(
    `insert into club_applications (id, account_id, owner_name, club_name, logo, note)
     values ($1, $2, $3, $4, $5, $6) on conflict do nothing returning id`,
    [
      id("capp"),
      input.accountId,
      String(input.ownerName ?? "").trim().slice(0, 40) || "Owner",
      clubName,
      logo,
      String(input.note ?? "").trim().slice(0, 300),
    ],
  );
  if (!rows.length) throw new Error("You already asked to open a club — wait for the answer");
  return rows[0]!;
}

export async function myApplications(accountId: string) {
  return sql<{ id: string; club_name: string; status: string; created_at: string }>(
    `select id, club_name, status, created_at from club_applications
     where account_id = $1 order by created_at desc limit 5`,
    [accountId],
  );
}

export async function listApplications() {
  const pending = await sql<{
    id: string;
    owner_name: string;
    username: string;
    club_name: string;
    logo: string | null;
    note: string;
    created_at: string;
  }>(
    `select a.id, a.owner_name, ac.username, a.club_name, a.logo, a.note, a.created_at
     from club_applications a join accounts ac on ac.id = a.account_id
     where a.status = 'pending' order by a.created_at asc`,
  );
  const clubs = await sql<{ id: string; name: string; invite_code: string; status: string; members: number }>(
    `select c.id, c.name, c.invite_code, c.status,
            (select count(*)::int from members m where m.club_id = c.id and m.role in ('player','owner','manager','admin')
               and m.status <> 'removed') as members
     from clubs c where c.id <> $1 order by c.created_at desc`,
    [DEFAULT_CLUB_ID],
  );
  return { pending, clubs };
}

/** App owners approve: the club is made and the applicant becomes its owner. */
export async function approveApplication(applicationId: string) {
  const [app] = await sql<{
    id: string;
    account_id: string;
    owner_name: string;
    club_name: string;
    logo: string | null;
  }>(
    `update club_applications set status = 'approving' where id = $1 and status = 'pending'
     returning id, account_id, owner_name, club_name, logo`,
    [applicationId],
  );
  if (!app) throw new Error("Already answered");
  try {
    const club = await createClub(app.club_name);
    await withTransaction(async (q) => {
      await q("update clubs set logo = $2, owner_account_id = $3 where id = $1", [club.id, app.logo, app.account_id]);
      await q(
        `insert into members (id, club_id, display_name, role, chip_balance, account_id)
         values ($1, $2, $3, 'owner', 0, $4)`,
        [id("mem"), club.id, app.owner_name, app.account_id],
      );
      await q(
        "update club_applications set status = 'approved', club_id = $2, handled_at = now() where id = $1",
        [applicationId, club.id],
      );
    });
    return club;
  } catch (error) {
    await sql("update club_applications set status = 'pending' where id = $1 and status = 'approving'", [
      applicationId,
    ]);
    throw error;
  }
}

export async function declineApplication(applicationId: string) {
  const rows = await sql<{ club_name: string }>(
    `update club_applications set status = 'declined', handled_at = now()
     where id = $1 and status = 'pending' returning club_name`,
    [applicationId],
  );
  if (!rows.length) throw new Error("Already answered");
  return rows[0]!;
}

/**
 * Ask to join a club with its club ID. Shark Club's private invite still lets
 * you straight in; any other club's owner has to accept you.
 */
export async function requestToJoin(accountId: string, code: string, displayName: string) {
  const name = String(displayName ?? "").trim().slice(0, 40);
  if (name.length < 2) throw new Error("Name at the table: at least 2 letters");
  const [club] = await sql<{ id: string; name: string; status: string }>(
    "select id, name, status from clubs where upper(invite_code) = upper($1)",
    [String(code ?? "").trim()],
  );
  if (!club || club.status !== "active") throw new Error("No club has that club ID");
  const already = await sql(
    "select 1 from members where club_id = $1 and account_id = $2 and status <> 'removed'",
    [club.id, accountId],
  );
  if (already.length) throw new Error("You're already in this club");
  if (club.id === DEFAULT_CLUB_ID) {
    const member = await joinByInvite(code, name);
    await sql("update members set account_id = $2 where id = $1", [member.id, accountId]);
    return { joined: true as const, memberId: member.id, club: "Shark Club" };
  }
  const [waiting] = await sql<{ n: number }>(
    "select count(*)::int as n from club_join_requests where account_id = $1 and status = 'pending'",
    [accountId],
  );
  if (Number(waiting?.n ?? 0) >= MAX_PENDING_JOINS) throw new Error("You have too many requests waiting");
  const rows = await sql(
    `insert into club_join_requests (id, club_id, account_id, display_name)
     values ($1, $2, $3, $4) on conflict do nothing returning id`,
    [id("cjr"), club.id, accountId, name],
  );
  if (!rows.length) throw new Error("You already asked to join — wait for the club to answer");
  return { joined: false as const, club: club.name };
}

export async function myJoinRequests(accountId: string) {
  return sql<{ id: string; club_name: string; status: string; created_at: string }>(
    `select r.id, c.name as club_name, r.status, r.created_at
     from club_join_requests r join clubs c on c.id = r.club_id
     where r.account_id = $1 and (r.status = 'pending' or r.handled_at > now() - interval '3 days')
     order by r.created_at desc limit 10`,
    [accountId],
  );
}

export async function listJoinRequests(clubId: string) {
  return sql<{ id: string; display_name: string; username: string; created_at: string }>(
    `select r.id, r.display_name, a.username, r.created_at
     from club_join_requests r join accounts a on a.id = r.account_id
     where r.club_id = $1 and r.status = 'pending' order by r.created_at asc`,
    [clubId],
  );
}

/** A club owner / manager lets a player in (with 0 chips) or says no. */
export async function answerJoinRequest(requestId: string, accept: boolean, clubId: string) {
  return withTransaction(async (q) => {
    const [req] = await q<{ club_id: string; account_id: string; display_name: string; status: string }>(
      "select club_id, account_id, display_name, status from club_join_requests where id = $1 for update",
      [requestId],
    );
    if (!req || req.club_id !== clubId) throw new Error("Request not found");
    if (req.status !== "pending") throw new Error("Already answered");
    await q("update club_join_requests set status = $2, handled_at = now() where id = $1", [
      requestId,
      accept ? "accepted" : "declined",
    ]);
    if (!accept) return { accepted: false, name: req.display_name };
    await q("select id from clubs where id = $1 for update", [clubId]);
    const [count] = await q<{ n: number }>(
      "select count(*)::int as n from members where club_id = $1 and role = 'player' and status = 'active'",
      [clubId],
    );
    if (Number(count?.n ?? 0) >= MAX_MEMBERS) throw new Error("Club is full");
    const [old] = await q<{ id: string }>(
      "select id from members where club_id = $1 and account_id = $2",
      [clubId, req.account_id],
    );
    if (old) {
      // a player the club removed before comes back with 0 chips
      await q("update members set status = 'active', role = 'player', display_name = $2 where id = $1", [
        old.id,
        req.display_name,
      ]);
    } else {
      await q(
        `insert into members (id, club_id, display_name, role, chip_balance, account_id)
         values ($1, $2, $3, 'player', 0, $4)`,
        [id("mem"), clubId, req.display_name, req.account_id],
      );
    }
    return { accepted: true, name: req.display_name };
  });
}

/** The club's logo as bytes, or null. */
export async function clubLogo(clubId: string) {
  const [row] = await sql<{ logo: string | null }>(
    "select logo from clubs where id = $1 and status in ('active', 'suspended')",
    [clubId],
  );
  const m = row?.logo?.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (!m) return null;
  return { type: m[1]!, bytes: Buffer.from(m[2]!, "base64") };
}
