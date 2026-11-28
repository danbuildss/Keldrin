const { chromium } = require('playwright'); const fs = require('fs');
const [,, html, outDir, w, h, fps, dur] = process.argv;
(async () => { fs.mkdirSync(outDir, { recursive: true });
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
await p.goto('file://' + html); await p.evaluate(() => document.fonts.ready);
const n = Math.round(+fps * +dur);
for (let i = 0; i < n; i++) { await p.evaluate((t) => window.seek(t), i / +fps); await p.screenshot({ path: `${outDir}/f${String(i).padStart(5, '0')}.png` }); }
await b.close(); console.log('frames', n); })();
