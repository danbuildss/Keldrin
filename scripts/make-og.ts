// Builds public/og.png, the link-preview image shown when usekeldrin.co is shared (1200 × 630).
// Re-run after the homepage message changes:  node scripts/make-og.ts
import { writeFileSync } from "node:fs";
import { svgToPng } from "../src/api/stockid.ts";

const dots = (() => {
  let d = "";
  for (let y = 12; y < 630; y += 24) for (let x = 12; x < 1200; x += 24) d += `<circle cx="${x}" cy="${y}" r="1.3"/>`;
  return d;
})();

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#0000FF"/>
<g fill="#fff" fill-opacity="0.13">${dots}</g>
<path transform="translate(80 86) scale(1.6)" fill="#fff" fill-rule="evenodd" d="M3 4h26l-5 24H8L3 4zm11 6v12h4V10h-4z"/>
<text x="140" y="138" font-family="Inter" font-weight="700" font-size="48" letter-spacing="-1.5" fill="#fff">keldrin</text>
<text x="80" y="270" font-family="Inter" font-weight="700" font-size="66" letter-spacing="-2.4" fill="#fff">Know a tokenized stock is real</text>
<text x="80" y="346" font-family="Inter" font-weight="700" font-size="66" letter-spacing="-2.4" fill="#fff">before you act on it.</text>
<text x="80" y="416" font-family="Inter" font-size="27" fill="#fff" fill-opacity="0.92">Agents and apps trade tokenized stocks on Base.</text>
<text x="80" y="454" font-family="Inter" font-size="27" fill="#fff" fill-opacity="0.92">keldrin checks every fact first, with proof.</text>
<line x1="80" y1="512" x2="1120" y2="512" stroke="#fff" stroke-opacity="0.35"/>
<text x="80" y="562" font-family="JetBrains Mono" font-size="20" fill="#fff" fill-opacity="0.85">real token · fresh price · upcoming dividends · MCP for agents</text>
<text x="1120" y="562" text-anchor="end" font-family="JetBrains Mono" font-size="20" fill="#fff" fill-opacity="0.85">usekeldrin.co</text>
</svg>`;

writeFileSync(new URL("../public/og.png", import.meta.url), await svgToPng(svg));
console.log("wrote public/og.png");
