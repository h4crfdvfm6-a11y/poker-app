export type Award = {
  id: string; place: 1 | 2 | 3; name: string; title: string; date: string;
  players: number; duration: string; prize: number; bounties: number; cards: string[][];
};

const chips = (value: number) => value.toLocaleString("en-GB", { maximumFractionDigits: 2 });

export function drawAward(canvas: HTMLCanvasElement, a: Award, stage: CanvasImageSource, logo: CanvasImageSource, trophy: CanvasImageSource) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const c = ctx;
  canvas.width = 1080;
  canvas.height = 1920;
  c.imageSmoothingQuality = "high";
  const gold = "#ffda84", white = "#f8fbff", muted = "#acc1d9";
  function txt(str: string, x: number, y: number, size: number, col: string | CanvasGradient = white,
    face = "Montserrat, Arial, sans-serif", weight = 700, max = 960) {
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = weight + " " + size + "px " + face;
    c.fillStyle = col;
    c.fillText(str, x, y, max);
  }
  function rule(y: number) {
    const g = c.createLinearGradient(60, 0, 1020, 0);
    g.addColorStop(0, "transparent"); g.addColorStop(.5, "#c4a25b"); g.addColorStop(1, "transparent");
    c.fillStyle = g;
    c.fillRect(60, y, 960, 2);
  }
  function detail(x: number, label: string, value: string) {
    txt(label, x, 522, 26, gold);
    txt(value, x, 584, 49, white, '"Barlow Condensed", Arial, sans-serif', 700, 265);
    c.fillStyle = "#cbac6f";
    c.fillRect(x - 48, 637, 96, 2);
  }
  c.drawImage(stage, 0, 0, 1080, 1920);
  c.drawImage(logo, 167, 44, 746, 298);
  c.drawImage(trophy, 346, 314, 388, 776);
  detail(205, "FINISH", ["", "1st", "2nd", "3rd"][a.place] + " of " + a.players);
  if (a.duration) detail(875, "PLAY TIME", a.duration);
  const serif = "Georgia, serif";
  txt(["", "C H A M P I O N", "S E C O N D   P L A C E", "T H I R D   P L A C E"][a.place], 540, 1102, 42, gold, serif, 700, 620);
  txt(a.name, 540, 1216, 97, white, serif);
  txt(a.title, 540, 1310, 59, gold, serif, 400);
  txt(a.date, 540, 1380, 34, muted, "Montserrat, Arial, sans-serif", 400);
  rule(1435);
  const labels = ["Bad Beat", "Best Hand", "Last Hand"];
  const hands = a.cards.map((cards, i) => ({ cards, label: labels[i] })).filter(h => h.cards.length);
  const shift = hands.length ? 0 : 80;
  const money = c.createLinearGradient(0, 1520 + shift, 0, 1630 + shift);
  money.addColorStop(0, "#fff4bd"); money.addColorStop(.5, "#ffdb80"); money.addColorStop(1, "#dcaa45");
  txt("TOTAL PRIZE", 540, 1491 + shift, 27, muted);
  const total = (Math.round(a.prize * 100) + Math.round(a.bounties * 100)) / 100;
  txt(chips(total), 540, 1572 + shift, 105, money, serif, 700, 395);
  txt("CLUB CHIPS", 540, 1653 + shift, 24, gold);
  for (const [x, label, value] of [[201, "Prize", a.prize], [879, "Bounties", a.bounties]] as const) {
    txt(label, x, 1540 + shift, 33, muted, "Montserrat, Arial, sans-serif", 400);
    txt(chips(value), x, 1601 + shift, 47, white, serif, 700, 254);
  }
  if (!hands.length) return;
  rule(1700);
  hands.forEach(({cards, label}, i) => {
    const center = 540 + (i - (hands.length - 1) / 2) * 335;
    const step = Math.min(58, 234 / Math.max(1, cards.length - 1));
    cards.forEach((card, j) => {
      const offset = j - (cards.length - 1) / 2;
      c.save();
      c.translate(center + offset * step, 1786);
      c.rotate(offset * .17 / Math.max(1, cards.length - 1));
      c.fillStyle = "#f6f9ff";
      c.strokeStyle = "#a7b5c4";
      c.beginPath(); c.roundRect(-33, -47, 66, 94, 7); c.fill(); c.stroke();
      const ink = "hd".includes(card[1]) ? "#cb1231" : "#081323";
      const dx = cards.length > 2 ? -11 : 0;
      txt(card[0] === "T" ? "10" : card[0], dx, -21, 36, ink, "Arial, sans-serif", 700, 40);
      txt("♣♦♥♠"["cdhs".indexOf(card[1])], dx, 18, 38, ink, '"DejaVu Sans", serif');
      c.restore();
    });
    txt(label, center, 1870, 30, white, "Montserrat, Arial, sans-serif", 400);
  });
}
