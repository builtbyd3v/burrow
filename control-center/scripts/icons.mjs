// Renders the Burrow 09C vector and raster icons into public/. Run: node scripts/icons.mjs
import { writeFileSync } from "node:fs";
import sharp from "sharp";

const MARK_PATH =
  "M70 100.4L348.4 28.1C382.6 19.2 416 45 416 80.3L416 161.3C416 177.3 408.9 192.4 396.7 202.7L389.3 208.9C385.3 212.3 387.5 218.9 392.8 219.2C423.7 220.8 448 246.5 448 277.5L448 351.8C448 379.1 429.5 403 403.1 409.8L74 495.4C68.9 496.7 64 492.9 64 487.7L64 108.2C64 104.5 66.5 101.4 70 100.4ZM163 160.3L295 125.9C307.6 122.7 320 132.2 320 145.3L320 170C320 179.1 313.8 187 305 189.3L165 225.7C162.5 226.4 160 224.5 160 221.9L160 164.1C160 162.3 161.2 160.7 163 160.3ZM163 322.3L327 279.6C339.6 276.3 352 285.9 352 299L352 323.7C352 332.8 345.8 340.7 337 343L165 387.7C162.5 388.4 160 386.5 160 383.9L160 326.1C160 324.3 161.2 322.7 163 322.3Z";

const markSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="#4f9fe8" fill-rule="evenodd" d="${MARK_PATH}"/></svg>\n`;

// Optically centered 09C mark on solid #0a0a0a tile (matches iOS squircle and Android maskable safe zone).
const tileSvg = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0a0a0a"/><path fill="#4f9fe8" fill-rule="evenodd" transform="translate(256 256) scale(0.72) translate(-256 -261)" d="${MARK_PATH}"/></svg>`,
);

writeFileSync("public/icon.svg", markSvg);

const render = (src, size) => sharp(src, { density: 384 }).resize(size, size).png().toBuffer();
for (const [file, size] of [
  ["apple-touch-icon.png", 180],
  ["icon-192.png", 192],
  ["icon-512.png", 512],
]) {
  writeFileSync(`public/${file}`, await render(tileSvg, size));
}

// ICO = 6-byte header + one 16-byte directory entry + the transparent 32x32 PNG.
const ico = await render(Buffer.from(markSvg), 32);
const head = Buffer.alloc(22);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(1, 4);
head.writeUInt8(32, 6);
head.writeUInt8(32, 7);
head.writeUInt16LE(1, 10);
head.writeUInt16LE(32, 12);
head.writeUInt32LE(ico.length, 14);
head.writeUInt32LE(22, 18);
writeFileSync("public/favicon.ico", Buffer.concat([head, ico]));
