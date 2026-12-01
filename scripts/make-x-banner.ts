// Builds docs/brand/keldrin-x-banner-1500x500.png (X profile header). Re-run after the message changes:
//   node scripts/make-x-banner.ts
// X covers the bottom-left with the avatar and crops the edges on phones, so text sits in the upper middle.
import { writeFileSync } from "node:fs";
import { svgToPng } from "../src/api/stockid.ts";

let dots = "";
for (let y = 12; y < 500; y += 24) for (let x = 12; x < 1500; x += 24) dots += `<circle cx="${x}" cy="${y}" r="1.3"/>`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="500" viewBox="0 0 1500 500">
<rect width="1500" height="500" fill="#0000FF"/>
<g fill="#fff" fill-opacity="0.13">${dots}</g>
<path transform="translate(1150 70) scale(10)" fill="#fff" fill-opacity="0.08" fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/>
<text x="420" y="150" font-family="Inter" font-weight="700" font-size="64" letter-spacing="-2.4" fill="#fff">Know a tokenized stock is real</text>
<text x="420" y="226" font-family="Inter" font-weight="700" font-size="64" letter-spacing="-2.4" fill="#fff">before you act on it.</text>
<text x="420" y="290" font-family="Inter" font-size="27" fill="#fff" fill-opacity="0.92">Verified data for tokenized stocks on Base, built for agents.</text>
<text x="1440" y="470" text-anchor="end" font-family="JetBrains Mono" font-size="20" fill="#fff" fill-opacity="0.85">usekeldrin.co</text>
</svg>`;

writeFileSync(new URL("../docs/brand/keldrin-x-banner-1500x500.png", import.meta.url), await svgToPng(svg));
console.log("wrote docs/brand/keldrin-x-banner-1500x500.png");
