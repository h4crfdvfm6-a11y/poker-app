export type Award = { id: string; place: 1 | 2 | 3; name: string; title: string; date: string };

export function drawAward(canvas: HTMLCanvasElement, award: Award, stage: CanvasImageSource, logo: CanvasImageSource, trophy: CanvasImageSource) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  canvas.width = 1080;
  canvas.height = 1920;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(stage, 0, 0, 1080, 1920);
  ctx.drawImage(logo, 167, 44, 746, 298);
  ctx.drawImage(trophy, 346, 314, 388, 776);
  const metal = ["", "#ffe08a", "#e4f1ff", "#ffba8e"][award.place];
  const rank = ["", "C H A M P I O N", "S E C O N D   P L A C E", "T H I R D   P L A C E"][award.place];
  function line(s: string, y: number, size: number, colour: string, weight = 700, font = "Georgia, serif") {
    if (!ctx) return;
    ctx.fillStyle = colour;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = weight + " " + size + "px " + font;
    const width = ctx.measureText(s).width;
    if (width > 944) ctx.font = weight + " " + Math.floor(size * 944 / width) + "px " + font;
    ctx.fillText(s, 540, y, 944);
  }
  line(rank, 1250, 58, metal);
  line(award.name, 1400, 118, "#ffffff");
  const rule = ctx.createLinearGradient(110, 0, 970, 0);
  rule.addColorStop(0, "transparent");
  rule.addColorStop(0.5, metal);
  rule.addColorStop(1, "transparent");
  ctx.fillStyle = rule;
  ctx.fillRect(110, 1520, 860, 2);
  line(award.title, 1640, 76, "#edf6ff", 400);
  line(award.date, 1780, 40, metal, 500, "Arial, sans-serif");
}
