// Generates PWA / Apple icons from an inline SVG. Run: node scripts/make-icons.mjs
import sharp from "sharp";
import { writeFileSync } from "node:fs";

const hat = `
  <path d="M10 11v5"/><path d="M14 11v5"/>
  <path d="M6 12.65c0-.457-.316-.844-.727-1.041A4 4 0 017.52 4.034a1.53 1.53 0 001.367-.547 4 4 0 016.225 0 1.53 1.53 0 001.367.547 4 4 0 012.248 7.575c-.411.197-.727.584-.727 1.04V19a2 2 0 01-2 2H8a2 2 0 01-2-2z"/>
  <path d="M6 16h12"/>`;

// pad = fraction of canvas kept clear around the glyph (maskable needs ~20% safe zone)
function svg({ size, radius, pad }) {
  const g = size * (1 - pad * 2);
  const off = size * pad;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f97316"/><stop offset="1" stop-color="#ea580c"/></linearGradient></defs>
    <rect width="${size}" height="${size}" rx="${radius}" fill="url(#g)"/>
    <g transform="translate(${off} ${off}) scale(${g / 24})" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${hat}</g>
  </svg>`;
}

const out = [
  ["public/icons/icon-192.png", { size: 192, radius: 42, pad: 0.18 }],
  ["public/icons/icon-512.png", { size: 512, radius: 112, pad: 0.18 }],
  ["public/icons/maskable-512.png", { size: 512, radius: 0, pad: 0.26 }],
  ["app/apple-icon.png", { size: 180, radius: 0, pad: 0.2 }], // iOS rounds corners itself
  ["app/icon.png", { size: 64, radius: 14, pad: 0.14 }],
];
for (const [file, opts] of out) {
  await sharp(Buffer.from(svg(opts))).png().toFile(file);
  console.log("wrote", file);
}
writeFileSync("public/icons/icon.svg", svg({ size: 512, radius: 112, pad: 0.18 }));
