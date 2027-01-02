import { avatarsAtTable, myAvatar } from "@/lib/avatars";
import { flagsAtTable, myFlag } from "@/lib/player-flags";
import { getPlayerId } from "@/lib/session";

/** Avatars and flags the players at this table chose, plus yours. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const playerId = await getPlayerId();
  const [bySeat, mine, flagsBySeat, myFlagCode] = await Promise.all([
    avatarsAtTable(id).catch(() => ({})),
    playerId ? myAvatar(playerId).catch(() => null) : Promise.resolve(null),
    flagsAtTable(id).catch(() => ({})),
    playerId ? myFlag(playerId).catch(() => null) : Promise.resolve(null),
  ]);
  return Response.json({ bySeat, mine, flagsBySeat, myFlag: myFlagCode });
}
