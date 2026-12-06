// Renders the PWA icons into public/. Run: node scripts/icons.mjs
import { writeFileSync } from "node:fs";
import sharp from "sharp";

const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" fill="#111215"/>
<rect x="136" y="170" width="240" height="72" rx="36" fill="#4f9fe8"/>
<rect x="136" y="270" width="240" height="72" rx="36" fill="#4f9fe8" fill-opacity="0.38"/>
<circle cx="176" cy="206" r="12" fill="#111215"/>
<circle cx="176" cy="306" r="12" fill="#111215"/>
</svg>`);

const png = (size) => sharp(svg, { density: 384 }).resize(size, size).png().toBuffer();
for (const [file, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]]) {
  writeFileSync(`public/${file}`, await png(size));
}

// ICO = 6-byte header + one 16-byte directory entry + the PNG itself.
const ico = await png(32);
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
