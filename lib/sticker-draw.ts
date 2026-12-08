// Stiker QR objek inspeksi digambar di browser (canvas) → PNG 1200×760 px (≈ 60×38 mm pada 500 dpi: tajam saat
// dicetak). QR = tautan halaman unit (objectUnitUrl). HANYA client (canvas, document).
import QRCode from "qrcode";
import { APP_NAME } from "@/lib/app-config";
import { objectUnitUrl, stickerFileName, type StickerData } from "@/lib/objek-rules";

const W = 1200;
const H = 760;
const PAD = 44;
const ACCENT = "#0B4F7C";
const FONT = `"Inter", "Helvetica Neue", Arial, sans-serif`;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:/i.test(src)) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Gambar dalam kotak (w × h) dengan rasio terjaga; rata kiri/kanan, tengah vertikal. */
function drawFit(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, align: "left" | "right") {
  const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  ctx.drawImage(img, align === "left" ? x : x + w - dw, y + (h - dh) / 2, dw, dh);
  return dw;
}

/** Bungkus teks ke maks. `lines` baris selebar `w`; baris terakhir dipotong dengan "…". */
function wrap(ctx: CanvasRenderingContext2D, text: string, w: number, lines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = "";
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width <= w || !cur) cur = next;
    else {
      out.push(cur);
      cur = word;
    }
  }
  if (cur) out.push(cur);
  if (out.length <= lines) return out.map((l) => fitText(ctx, l, w));
  const kept = out.slice(0, lines);
  kept[lines - 1] = fitText(ctx, `${kept[lines - 1]} ${out.slice(lines).join(" ")}`, w);
  return kept;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, w: number): string {
  if (ctx.measureText(text).width <= w) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > w) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

const formatDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });

export async function drawSticker(d: StickerData): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.textBaseline = "alphabetic";

  // latar + bingkai potong
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#1f2937";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(2, 2, W - 4, H - 4, 28);
  ctx.stroke();

  // kepala: logo perusahaan (kiri), Safe Hub (kanan), garis aksen
  const [logo, appIcon] = await Promise.all([d.companyLogo ? loadImage(d.companyLogo) : Promise.resolve(null), loadImage("/icon.svg")]);
  if (logo) drawFit(ctx, logo, PAD, 24, 400, 96, "left");
  else {
    ctx.fillStyle = "#111827";
    ctx.font = `700 40px ${FONT}`;
    ctx.fillText(fitText(ctx, d.companyName, 560), PAD, 86);
  }
  ctx.font = `700 38px ${FONT}`;
  const appW = ctx.measureText(APP_NAME).width;
  let iconW = 0;
  if (appIcon) iconW = drawFit(ctx, appIcon, W - PAD - 64, 40, 64, 64, "right") + 14;
  ctx.fillStyle = ACCENT;
  ctx.fillText(APP_NAME, W - PAD - iconW - appW, 86);
  ctx.fillRect(PAD, 140, W - PAD * 2, 6);

  // QR (modul digambar langsung: tajam, tanpa interpolasi)
  const qr = QRCode.create(objectUnitUrl(d.id), { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const box = 520;
  const cell = Math.floor(box / n);
  const qrSize = cell * n;
  const qx = PAD + Math.floor((box - qrSize) / 2);
  const qy = 176 + Math.floor((box - qrSize) / 2);
  ctx.fillStyle = "#000000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.modules.get(r, c)) ctx.fillRect(qx + c * cell, qy + r * cell, cell, cell);
  ctx.fillStyle = "#4b5563";
  ctx.font = `500 24px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText("Pindai untuk data & riwayat unit", PAD + box / 2, H - 30);
  ctx.textAlign = "left";

  // kolom info
  const x = PAD + box + 40;
  const w = W - PAD - x;
  let y = 250;
  ctx.fillStyle = "#111827";
  let size = 96;
  do {
    ctx.font = `800 ${size}px ${FONT}`;
    size -= 4;
  } while (ctx.measureText(d.code).width > w && size > 40);
  ctx.fillText(d.code, x, y);
  y += 58;
  ctx.fillStyle = ACCENT;
  ctx.font = `700 38px ${FONT}`;
  ctx.fillText(fitText(ctx, d.kindLabel, w), x, y);
  y += 54;
  ctx.fillStyle = "#111827";
  ctx.font = `500 32px ${FONT}`;
  for (const line of wrap(ctx, d.name, w, 2)) {
    ctx.fillText(line, x, y);
    y += 42;
  }
  y += 8;
  ctx.fillStyle = "#4b5563";
  ctx.font = `400 29px ${FONT}`;
  for (const line of wrap(ctx, `${d.siteName} · ${d.areaName}`, w, 2)) {
    ctx.fillText(line, x, y);
    y += 38;
  }
  if (d.spec) {
    for (const line of wrap(ctx, d.spec, w, 1)) {
      ctx.fillText(line, x, y);
      y += 38;
    }
  }
  if (d.expiresOn) {
    y += 10;
    ctx.fillStyle = "#111827";
    ctx.font = `700 30px ${FONT}`;
    ctx.fillText(fitText(ctx, `Kedaluwarsa: ${formatDay(d.expiresOn)}`, w), x, Math.min(y, H - 70));
  }

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Gagal membuat gambar"))), "image/png"));
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function downloadSticker(d: StickerData) {
  saveBlob(await drawSticker(d), stickerFileName(d.code));
}

/** Banyak unit → satu ZIP berisi PNG per unit. `onProgress(selesai, total)`. */
export async function downloadStickersZip(list: StickerData[], zipName: string, onProgress?: (done: number, total: number) => void) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (let i = 0; i < list.length; i++) {
    zip.file(stickerFileName(list[i].code), await drawSticker(list[i]));
    onProgress?.(i + 1, list.length);
  }
  saveBlob(await zip.generateAsync({ type: "blob" }), zipName);
}
