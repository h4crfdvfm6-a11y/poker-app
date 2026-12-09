import { randomBytes } from "node:crypto";
import { sql, withTransaction } from "./db";
import { id } from "./ids";

/** A club ID players can type: 6 digits, like ClubGG / PPPoker. */
function newInviteCode() {
  return String(100000 + (randomBytes(4).readUInt32BE(0) % 900000));
}

/**
 * Create a club with everything it needs to run on its own: its own jackpot
 * (BBJP) settings, its own rake total and an empty bot float.
 */
export async function createClub(name: string, inviteCode?: string) {
  const clean = name.trim().slice(0, 40);
  if (clean.length < 2) throw new Error("Club name: at least 2 letters");
  return withTransaction(async (q) => {
    const clubId = id("club");
    let code = inviteCode?.trim().slice(0, 32) || newInviteCode();
    for (let tries = 0; tries < 5; tries++) {
      const taken = await q("select 1 from clubs where upper(invite_code) = upper($1)", [code]);
      if (!taken.length) break;
      if (inviteCode) throw new Error("That club ID is taken");
      code = newInviteCode();
    }
    await q("insert into clubs (id, name, invite_code) values ($1, $2, $3)", [clubId, clean, code]);
    await q(
      `insert into bbjp_settings (club_id, balance, enabled, trigger_hand, cycle_collections)
       values ($1, 0, false, 'AAAKK', 0)`,
      [clubId],
    );
    await q("insert into club_rake (club_id, total_rake, bot_float) values ($1, 0, 0)", [clubId]);
    return { id: clubId, name: clean, invite_code: code };
  });
}

export async function getClub(clubId: string) {
  const [club] = await sql<{ id: string; name: string; invite_code: string }>(
    "select id, name, invite_code from clubs where id = $1",
    [clubId],
  );
  return club ?? null;
}
