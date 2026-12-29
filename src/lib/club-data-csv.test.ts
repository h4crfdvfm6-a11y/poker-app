import assert from "node:assert/strict";
import test from "node:test";

// Each test file runs in its own Node worker. Never use a deployment database.
process.env.DATABASE_URL = "";

/* Club Data as a spreadsheet file (issue #175). */

/** A small reader, so the test checks what a spreadsheet would see. */
function readCsv(csv: string) {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i]!;
    const row = rows[rows.length - 1]!;
    if (quoted) {
      if (ch !== '"') row[row.length - 1] += ch;
      else if (csv[i + 1] === '"') row[row.length - 1] += csv[++i];
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") row.push("");
    else if (ch === "\r" && csv[i + 1] === "\n") {
      i++;
      rows.push([""]);
    } else row[row.length - 1] += ch;
  }
  rows.pop(); // the file ends with a line break
  return rows;
}

void test("text that looks like a formula can't run, and numbers stay numbers", async () => {
  const { csvCell } = await import("./club-data-csv");
  for (const bad of ["=1+1", "+44", "-5", "@SUM(A1)", "\t=1+1", "\r=1", "  =1+1", "\u00a0=1", "＝1+1"]) {
    const cell = csvCell(bad);
    assert.ok(cell.replace(/^"/, "").startsWith("'"), `${JSON.stringify(bad)} became ${JSON.stringify(cell)}`);
  }
  assert.equal(csvCell("Friday 1/2"), "Friday 1/2");
  assert.equal(csvCell('The "Big", one'), '"The ""Big"", one"');
  assert.equal(csvCell(-12.5), "-12.5");
  assert.equal(csvCell(1250), "1250");
});

void test("the file matches the Club Data page, for that club only", { timeout: 120_000 }, async (t) => {
  const { closeDatabase, sql } = await import("./db");
  t.after(closeDatabase);
  const club = await import("./club");
  const fees = await import("./club-fees");
  const { clubDataCsv, clubDataFileName } = await import("./club-data-csv");
  await club.ensureClubSeeded();
  await sql("insert into clubs (id, name, invite_code) values ('club_other', 'Other', 'OTHER1')");
  const base = { gameType: "PLO", sb: 1, bb: 2, seats: 6, buyinMin: 100, buyinMax: 400, rakePercent: 5, rakeCapBb: 3, bbjpEnabled: false, isPrivate: false };
  const hand = (handNo: number) =>
    ({
      handNo,
      gameType: "PLO",
      seats: [
        { seat: 0, memberId: "m_a", contributed: 60 },
        { seat: 1, memberId: "m_b", contributed: 40 },
      ],
      result: { winners: [{ seat: 0, amount: 94 }], rake: 5, bbjpFee: 1 },
    }) as never;
  const title = '=HYPERLINK("x"), night';
  const mine = await club.createTable({ ...base, title, clubId: club.DEFAULT_CLUB_ID } as never);
  const second = await club.createTable({ ...base, title: "Late table", clubId: club.DEFAULT_CLUB_ID } as never);
  const theirs = await club.createTable({ ...base, title: "Secret table", clubId: "club_other" } as never);
  await fees.recordHandFees(mine.id, club.DEFAULT_CLUB_ID, hand(1));
  await fees.recordHandFees(mine.id, club.DEFAULT_CLUB_ID, hand(2));
  await fees.recordHandFees(second.id, club.DEFAULT_CLUB_ID, hand(1));
  await fees.recordHandFees(theirs.id, "club_other", hand(1));
  await sql("update hand_fees set created_at = now() - interval '3 days' where table_id = $1", [second.id]);

  for (const days of [1, 7]) {
    const data = await fees.clubData(club.DEFAULT_CLUB_ID, days);
    const csv = clubDataCsv(data);
    assert.ok(csv.startsWith("\ufeff"));
    assert.ok(!csv.includes("Secret table"));
    const [head, ...lines] = readCsv(csv.slice(1));
    const total = lines.pop()!;
    const games = data.byDay.flatMap((d) => d.games.map((g) => ({ day: d.day, ...g })));
    assert.equal(lines.length, days === 1 ? 1 : 2);
    assert.equal(lines.length, data.games);
    const col = (row: string[], name: string) => row[head!.indexOf(name)];
    lines.forEach((row, i) => {
      const g = games[i]!;
      assert.equal(row.length, head!.length);
      assert.equal(col(row, "Day (UTC)"), g.day);
      assert.equal(col(row, "Table"), g.title.startsWith("=") ? `'${g.title}` : g.title);
      assert.equal(Number(col(row, "Hands")), g.hands);
      assert.equal(Number(col(row, "Fee")), g.fee);
      assert.equal(Number(col(row, "Profit & Loss")), g.pnl);
    });
    assert.equal(Number(col(total, "Fee")), data.fee);
    assert.equal(Number(col(total, "Profit & Loss")), data.pnl);
    assert.match(clubDataFileName(data), /^club-data-[\d-]+(to-[\d-]+)?\.csv$/);
  }
});
