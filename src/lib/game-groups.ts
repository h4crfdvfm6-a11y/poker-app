/** ClubGG-style game groups and short tags (safe to use in the browser). */
export const GAME_GROUPS = ["NLH", "PLO", "6+", "AoF", "OFC", "SNG", "MTT"] as const;
export type GameGroup = (typeof GAME_GROUPS)[number];

export function gameGroup(gameType: string): GameGroup {
  if (gameType.startsWith("AOF")) return "AoF";
  if (gameType.startsWith("OFC")) return "OFC";
  if (gameType === "SHORT_DECK") return "6+";
  if (gameType.startsWith("PLO")) return "PLO";
  return "NLH";
}

/** The short label on the coloured strip of a game card (NLH, PLO, PLO5 …). */
export function gameTag(gameType: string): string {
  switch (gameType) {
    case "SHORT_DECK":
      return "6+";
    case "PLO_HILO":
      return "PLO8";
    case "AOF_NLH":
    case "AOF_PLO":
      return "AoF";
    case "BOMB_NLH":
      return "NLH";
    case "OFC_PINEAPPLE":
    case "OFC_JOKER_ULTIMATE":
      return "OFC";
    default:
      return gameType;
  }
}
