import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { DEFAULT_CLUB_ID, joinByInvite } from "./club";
import { sql, withTransaction } from "./db";
import { id } from "./ids";

/** Usernames: 3–20 letters, digits, dot, dash or underscore. Case doesn't matter for login. */
const USERNAME_RE = /^[A-Za-z0-9._-]{3,20}$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

function scrypt(password: string, salt: Buffer, opts: ScryptOptions, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export function usernameProblem(username: string): string | null {
  if (!USERNAME_RE.test(username.trim())) {
    return "Username: 3–20 letters or numbers (. - _ allowed, no spaces)";
  }
  return null;
}

export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Password: at least ${PASSWORD_MIN} characters`;
  if (password.length > PASSWORD_MAX) return "Password is too long";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, SCRYPT.keylen);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64!, "base64url");
  const key = await scrypt(
    password,
    Buffer.from(saltB64!, "base64url"),
    { N: Number(n), r: Number(r), p: Number(p) },
    expected.length,
  );
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A hash to compare against when the username doesn't exist, so a wrong name takes as long as a wrong password. */
let dummyHash: Promise<string> | null = null;

function cleanInput(username: string, password: string) {
  const u = username.trim();
  const problem = usernameProblem(u) ?? passwordProblem(password);
  if (problem) throw new Error(problem);
  return u;
}

async function usernameTaken(username: string): Promise<boolean> {
  const rows = await sql("select 1 from accounts where username_key = $1", [username.toLowerCase()]);
  return rows.length > 0;
}

/** Give a member who joined before logins existed a username and password. */
export async function createLoginForMember(memberId: string, username: string, password: string) {
  const u = cleanInput(username, password);
  const hash = await hashPassword(password);
  return withTransaction(async (q) => {
    const [m] = await q<{ account_id: string | null; status: string }>(
      "select account_id, status from members where id = $1 for update",
      [memberId],
    );
    if (!m || m.status === "removed") throw new Error("Player not found");
    if (m.account_id) throw new Error("You already have a login");
    const taken = await q("select 1 from accounts where username_key = $1", [u.toLowerCase()]);
    if (taken.length) throw new Error("That username is taken");
    const accountId = id("acc");
    await q(
      "insert into accounts (id, username, username_key, password_hash) values ($1, $2, $3, $4)",
      [accountId, u, u.toLowerCase(), hash],
    );
    await q("update members set account_id = $1 where id = $2", [accountId, memberId]);
    return { accountId, username: u };
  });
}

/**
 * New player: make their login and join a club at the same time. Shark Club's
 * invite lets you straight in; another club's club ID sends that club a request
 * to join (you can log in once its owner lets you in).
 */
export async function joinWithLogin(input: {
  inviteCode: string;
  displayName: string;
  username: string;
  password: string;
}): Promise<
  | { member: Awaited<ReturnType<typeof joinByInvite>>; loginError: string | null; pendingClub?: undefined }
  | { member: null; loginError: null; pendingClub: string }
> {
  const u = cleanInput(input.username, input.password);
  if (await usernameTaken(u)) throw new Error("That username is taken");
  const name = input.displayName.trim().slice(0, 40);
  const [other] = await sql<{ id: string; name: string }>(
    "select id, name from clubs where upper(invite_code) = upper($1) and id <> $2 and status = 'active'",
    [input.inviteCode.trim(), DEFAULT_CLUB_ID],
  );
  if (other) {
    if (name.length < 2) throw new Error("Name at the table: at least 2 letters");
    const hash = await hashPassword(input.password);
    await withTransaction(async (q) => {
      const accountId = id("acc");
      await q(
        "insert into accounts (id, username, username_key, password_hash) values ($1, $2, $3, $4)",
        [accountId, u, u.toLowerCase(), hash],
      );
      await q(
        "insert into club_join_requests (id, club_id, account_id, display_name) values ($1, $2, $3, $4)",
        [id("cjr"), other.id, accountId, name],
      );
    });
    return { member: null, loginError: null, pendingClub: other.name };
  }
  const member = await joinByInvite(input.inviteCode, input.displayName);
  try {
    await createLoginForMember(member.id, u, input.password);
  } catch (error) {
    // the seat in the club stays; they can set a login from the lobby
    const message = error instanceof Error ? error.message : "Could not save your login";
    return { member, loginError: message };
  }
  return { member, loginError: null };
}

/**
 * Check a username + password. Returns the member to sign in as (their Shark
 * Club membership first), "pending" when the login is right but no club has let
 * them in yet, or null when the details are wrong.
 */
export async function checkLogin(username: string, password: string): Promise<string | "pending" | null> {
  const u = username.trim().toLowerCase();
  const [acc] = await sql<{ id: string; password_hash: string }>(
    "select id, password_hash from accounts where username_key = $1",
    [u],
  );
  if (!acc) {
    dummyHash ??= hashPassword(randomBytes(12).toString("hex"));
    await verifyPassword(password, await dummyHash);
    return null;
  }
  if (!(await verifyPassword(password, acc.password_hash))) return null;
  const members = await sql<{ id: string; club_id: string }>(
    `select m.id, m.club_id from members m join clubs c on c.id = m.club_id
     where m.account_id = $1 and m.status <> 'removed'
     order by (c.status = 'active') desc, (m.club_id = $2) desc, m.created_at asc`,
    [acc.id, DEFAULT_CLUB_ID],
  );
  if (!members[0]) {
    const waiting = await sql(
      "select 1 from club_join_requests where account_id = $1 and status = 'pending' limit 1",
      [acc.id],
    );
    return waiting.length ? "pending" : null;
  }
  await sql("update accounts set last_login_at = now() where id = $1", [acc.id]);
  return members[0].id;
}

export async function loginNameFor(memberId: string): Promise<string | null> {
  const rows = await sql<{ username: string }>(
    `select a.username from members m join accounts a on a.id = m.account_id where m.id = $1`,
    [memberId],
  );
  return rows[0]?.username ?? null;
}
