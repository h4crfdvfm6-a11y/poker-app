import { gbp } from "./money";

/**
 * Hand logs and the admin log are saved as plain words ("Tester calls 3"). These add
 * the chip sign when a line is shown, so old lines get it too and nothing saved changes.
 */

const NUM = "(\\d+(?:\\.\\d+)?)";
const put = (_: string, before: string, n: string) => before + gbp(n);

/** One line of a cash hand. Don't use it for tournaments: their chips are plain numbers. */
export function handLine(line: string): string {
  // "BBJP paid 50 to Ann, 25 to Bob · ladder reset"
  if (line.startsWith("BBJP paid ")) {
    return line
      .replace(new RegExp(`^(BBJP paid )${NUM}`), put)
      .replace(new RegExp(`(, )${NUM}(?= to .* · ladder reset$)`), put);
  }
  if (/^(Squid ante|Ante) \d/.test(line)) return line.replace(new RegExp(`([Aa]nte |\\+)${NUM}`, "g"), put);
  if (line.startsWith("Hand #")) {
    return line.replace(new RegExp(`(· (?:CUCURUCHO|BOMB —) ante )${NUM}`), put);
  }
  // the amount is always last, or before "uncontested" or a hand name or count in brackets, so numbers in names are left alone
  return line.replace(
    new RegExp(
      `( (?:calls|pots|bets to|raises to|all-in|straddles|posts a Mississippi straddle|wins squid pot|wins) )${NUM}(?= uncontested$| \\([^()]*(?:\\([^()]*\\))?[^()]*\\)$|$)`,
    ),
    put,
  );
}

/** One line of the admin log. Only the kinds of line that hold chips are changed. */
export function adminLine(action: string, detail: string): string {
  const swap = (pattern: string, flags = "") => detail.replace(new RegExp(pattern, flags), put);
  switch (action) {
    case "Add chips":
    case "Remove chips":
      // "Tester +1000 → 1000.00 · by Ann"
      return detail.replace(
        new RegExp(`([+-]?)${NUM} → ${NUM}(?= · by |$)`),
        (_, sign: string, a: string, b: string) => `${sign}${gbp(a)} → ${gbp(b)}`,
      );
    case "Counter top up":
      return swap(`(^\\+)${NUM}`).replace(new RegExp(`( → )${NUM}`), put);
    case "Counter send out":
      return swap(`(^\\d+ players × )${NUM}`).replace(new RegExp(`( = )${NUM}`), put);
    case "Counter claim back":
      return swap(`(^\\d+ players, )${NUM}`);
    case "Top up bot fund":
      return swap(`(^\\+)${NUM}$`);
    case "Chip request sent":
    case "Chip request declined":
      return swap(`( · (?:asked|sent) )${NUM}`, "g");
    case "Create tournament":
      return detail.replace(
        new RegExp(`( · buy-in )${NUM} \\+ ${NUM}`),
        (_, before: string, a: string, b: string) => `${before}${gbp(a)} + ${gbp(b)}`,
      );
    case "Open table":
      return detail.replace(
        new RegExp(` ${NUM}/${NUM}(?= · rake )`),
        (_, a: string, b: string) => ` ${gbp(a)}/${gbp(b)}`,
      );
    case "BBJP":
      return swap(`(^Drops a level every |^Top-up \\+)${NUM}`);
    case "Void hand":
      return swap(`( \\+)${NUM}(?=, |$)`, "g");
    case "Add player":
      return swap(`( · )${NUM}(?= chips$)`);
    case "Reset club for a test":
      return swap(`( keeps )${NUM}(?= · )`).replace(new RegExp(`(players to 0 \\()${NUM}`), put);
    default:
      return detail;
  }
}
