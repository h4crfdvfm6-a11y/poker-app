import type { clubData } from "./club-fees";

type ClubData = Awaited<ReturnType<typeof clubData>>;

/**
 * One cell of a spreadsheet file. Numbers stay plain so sums work. Text that a
 * spreadsheet would run as a formula (= + - @, even after spaces) gets a ' in front.
 */
export function csvCell(value: string | number): string {
  if (typeof value === "number") return String(value);
  const text = /^[\s\u0000-\u001f\u00a0\ufeff]*[=+\-@\uff1d\uff0b\uff0d\uff20]/.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",;\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const HEADINGS = [
  "Day (UTC)",
  "Start (UTC)",
  "Table",
  "Game",
  "Status",
  "Small blind",
  "Big blind",
  "Buy-in",
  "Hands",
  "Profit & Loss",
  "Fee",
];

/** The Club Data page as a CSV file: one line for each game, then the totals at the top of the page. */
export function clubDataCsv(data: ClubData): string {
  const rows: Array<Array<string | number>> = [HEADINGS];
  let hands = 0;
  for (const { day, games } of data.byDay) {
    for (const g of games) {
      hands += g.hands;
      rows.push([
        day,
        g.startedAt.slice(11, 16),
        g.title,
        g.tag,
        g.running ? "Running" : "Closed",
        g.sb,
        g.bb,
        g.buyin,
        g.hands,
        g.pnl,
        g.fee,
      ]);
    }
  }
  rows.push(["Total", "", `${data.games} ${data.games === 1 ? "game" : "games"}`, "", "", "", "", "", hands, data.pnl, data.fee]);
  // The mark at the start tells Excel the file is UTF-8, so accents and symbols survive.
  return `\ufeff${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export function clubDataFileName(data: Pick<ClubData, "from" | "to">) {
  return data.from === data.to ? `club-data-${data.to}.csv` : `club-data-${data.from}-to-${data.to}.csv`;
}
