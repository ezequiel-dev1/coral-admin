import QRCode from "qrcode";
/** Badge size in design units; the PNGs are drawn at SCALE times this. */
const W = 657;
const H = 1015;
const SCALE = 2;
const BLUE = "#3D4F9B";
const CORAL = "#E48664";
const PALE = "#DDE3F8";
const HEADING = '700 {size}px "Barlow Condensed Badge", "Arial Narrow", sans-serif';
const BODY = '700 {size}px "DM Sans Badge", "Helvetica Neue", Arial, sans-serif';
const BODY_MEDIUM = '500 {size}px "DM Sans Badge", "Helvetica Neue", Arial, sans-serif';
/** Restaurant contact details printed on the back of every badge. */
const RESTAURANT_ADDRESS = ["Gobernador Ibarra 9806, America,", "22044 Tijuana, B.C."];
const RESTAURANT_PHONE = "664 800 7789";
const font = (tpl: string, size: number) => tpl.replace("{size}", String(size));
export type BadgeData = {
  fullName: string;
  position: string;
  /** Printed as the folio on the back. */
  employeeNumber: string;
  /** Encoded in the QR. */
  badgeId: string;
  /** Presigned URL of the employee photo. */
  photoUrl: string;
};
let fontsReady: Promise<void> | null = null;
function loadFonts(): Promise<void> {
  fontsReady ??= (async () => {
    const faces = [
      new FontFace("Barlow Condensed Badge", "url(/fonts/BarlowCondensed-Bold.ttf)", { weight: "700" }),
      new FontFace("DM Sans Badge", "url(/fonts/DMSans-Variable.ttf)", { weight: "100 1000" }),
    ];
    await Promise.all(faces.map((f) => f.load().then((loaded) => document.fonts.add(loaded))));
  })().catch((err) => {
    fontsReady = null;
    throw err;
  });
  return fontsReady;
}
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load image ${src.slice(0, 60)}`));
    img.src = src;
  });
}
/** The photo is fetched as a blob first so drawing it does not taint the canvas. */
async function loadPhoto(url: string): Promise<{ img: HTMLImageElement; release: () => void }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Photo request failed: ${res.status}`);
  const objectUrl = URL.createObjectURL(await res.blob());
  return { img: await loadImage(objectUrl), release: () => URL.revokeObjectURL(objectUrl) };
}
function newCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = BLUE;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  return { canvas, ctx };
}
function trackedWidth(ctx: CanvasRenderingContext2D, text: string, spacing: number): number {
  return [...text].reduce((sum, ch) => sum + ctx.measureText(ch).width + spacing, -spacing);
}
/** Centered text with letter spacing, shrunk to fit maxWidth. */
function drawTracked(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, tpl: string, size: number, spacing: number, maxWidth: number) {
  let s = size;
  ctx.font = font(tpl, s);
  while (s > 12 && trackedWidth(ctx, text, spacing * (s / size)) > maxWidth) {
    s -= 1;
    ctx.font = font(tpl, s);
  }
  const sp = spacing * (s / size);
  let x = cx - trackedWidth(ctx, text, sp) / 2;
  ctx.textAlign = "left";
  for (const ch of text) {
    ctx.fillText(ch, x, y);
    x += ctx.measureText(ch).width + sp;
  }
  ctx.textAlign = "center";
}
/** Name in one line, or two balanced lines when it would shrink too much. */
function drawName(ctx: CanvasRenderingContext2D, name: string, cx: number, baseline: number, maxWidth: number) {
  const fit = (text: string, size: number, min: number) => {
    let s = size;
    ctx.font = font(HEADING, s);
    while (s > min && ctx.measureText(text).width > maxWidth) {
      s -= 1;
      ctx.font = font(HEADING, s);
    }
    return s;
  };
  const single = fit(name, 76, 52);
  ctx.font = font(HEADING, single);
  const words = name.split(/\s+/);
  if (ctx.measureText(name).width <= maxWidth || words.length < 2) {
    ctx.fillText(name, cx, baseline);
    return 1;
  }
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const diff = Math.abs(ctx.measureText(words.slice(0, i).join(" ")).width - ctx.measureText(words.slice(i).join(" ")).width);
    if (diff < bestDiff) {
      best = i;
      bestDiff = diff;
    }
  }
  const lines = [words.slice(0, best).join(" "), words.slice(best).join(" ")];
  const size = Math.min(fit(lines[0], 60, 30), fit(lines[1], 60, 30));
  ctx.font = font(HEADING, size);
  ctx.fillText(lines[0], cx, baseline - size * 0.55);
  ctx.fillText(lines[1], cx, baseline + size * 0.5);
  return 2;
}
function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
export async function renderBadgeFront(data: BadgeData): Promise<string> {
  const [, logo, photo] = await Promise.all([loadFonts(), loadImage("/badge/coral-logo-light.png"), loadPhoto(data.photoUrl)]);
  try {
    const { canvas, ctx } = newCanvas();
    const logoW = 257;
    ctx.drawImage(logo, (W - logoW) / 2, 62, logoW, (logoW * logo.height) / logo.width);
    // Photo, cropped to fill the card and biased toward the top so faces stay in frame.
    const [px, py, pw, ph] = [80, 329, 497, 404];
    ctx.save();
    roundedRect(ctx, px, py, pw, ph, 24);
    ctx.clip();
    const k = Math.max(pw / photo.img.width, ph / photo.img.height);
    const dw = photo.img.width * k;
    const dh = photo.img.height * k;
    ctx.drawImage(photo.img, px + (pw - dw) / 2, py - (dh - ph) * 0.25, dw, dh);
    ctx.restore();
    ctx.fillStyle = "#fff";
    const lines = drawName(ctx, data.fullName.trim(), W / 2, 836, 540);
    const lineY = lines === 2 ? 892 : 877;
    ctx.fillStyle = CORAL;
    ctx.fillRect(266, lineY, 125, 4);
    ctx.fillStyle = "#fff";
    drawTracked(ctx, data.position.trim().toUpperCase(), W / 2, lineY + 56, BODY, 28, 4, 520);
    return canvas.toDataURL("image/png");
  } finally {
    photo.release();
  }
}
export async function renderBadgeBack(data: BadgeData): Promise<string> {
  const [, icon, sprig, qr] = await Promise.all([
    loadFonts(),
    loadImage("/badge/coral-icon.png"),
    loadImage("/coral-sprig-white.png"),
    QRCode.toDataURL(data.badgeId, { errorCorrectionLevel: "M", margin: 0, width: 220 * SCALE, color: { dark: BLUE, light: "#FFFFFF" } }).then(loadImage),
  ]);
  const { canvas, ctx } = newCanvas();
  // Faint coral watermark in the lower right corner.
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.drawImage(sprig, 240, 560, 560, (560 * sprig.height) / sprig.width);
  ctx.restore();
  ctx.drawImage(icon, (W - 118) / 2, 72, 118, (118 * icon.height) / icon.width);
  ctx.fillStyle = "#fff";
  ctx.font = font(HEADING, 76);
  ctx.fillText("Identificación", W / 2, 262);
  drawTracked(ctx, "DEL PERSONAL", W / 2, 314, BODY, 24, 4, 520);
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  ctx.fillRect(96, 351, 465, 2);
  ctx.fillStyle = PALE;
  drawTracked(ctx, `FOLIO  ·  ${data.employeeNumber || "----"}`, W / 2, 412, BODY, 28, 4, 520);
  ctx.fillStyle = "#fff";
  roundedRect(ctx, 193, 447, 272, 272, 24);
  ctx.fill();
  ctx.drawImage(qr, 193 + 26, 447 + 26, 220, 220);
  ctx.fillStyle = "#fff";
  drawTracked(ctx, data.badgeId, W / 2, 763, BODY, 22, 2, 520);
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  ctx.fillRect(96, 799, 465, 2);
  ctx.fillStyle = "#fff";
  ctx.font = font(BODY_MEDIUM, 18);
  RESTAURANT_ADDRESS.forEach((line, i) => ctx.fillText(line, W / 2, 866 + i * 28));
  ctx.fillText(RESTAURANT_PHONE, W / 2, 952);
  return canvas.toDataURL("image/png");
}
