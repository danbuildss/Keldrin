// Product pages (/guard, /terminal, /requests) rendered from /products.json, the one product catalog
// (founder-approved structure, 2026-12-26). Names, stages and contents come only from the catalog, so the menu,
// product pages and /ecosystem never disagree. A planned product is always labelled "Planned".
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const STAGE = { live: "Live", planned: "Planned", "data-live": "Data live in Core" };
export const chip = (s) => `<span class="st st-${esc(s)}">${esc(STAGE[s] ?? s)}</span>`;

export async function catalog() {
  const r = await fetch("/products.json");
  if (!r.ok) throw new Error("catalog unavailable");
  return r.json();
}

export async function renderProduct(el) {
  const id = el.dataset.id;
  let c;
  try { c = await catalog(); } catch { el.innerHTML = `<div class="wrap"><p class="pp-err">This page could not load. Try again in a moment.</p></div>`; return; }
  const p = c.products.find((x) => x.id === id);
  if (!p) { el.innerHTML = `<div class="wrap"><p class="pp-err">This page could not load. Try again in a moment.</p></div>`; return; }
  const others = c.products.filter((x) => x.id !== id);
  el.innerHTML = `
<header class="pp-hero"><div class="wrap">
  <div class="pp-kick">keldrin products ${chip(p.stage)}</div>
  <h1>${esc(p.name)}</h1>
  <p class="pp-line">${esc(p.line)}</p>
  <p class="pp-for"><b>For</b> ${esc(p.for)}</p>
  <div class="pp-btns"><a class="b p" href="${esc(p.cta.href)}">${esc(p.cta.label)}</a>${p.tools.map(([t, h]) => `<a class="b" href="${esc(h)}">${esc(t)}</a>`).join("")}</div>
</div></header>
<section class="pp-sec"><div class="wrap pp-grid">
  <div><h2>The problem</h2><p class="pp-prob">${esc(p.problem)}</p>
    ${p.boundaries.length ? `<h3>What it is not</h3><ul class="pp-bd">${p.boundaries.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}</div>
  <div><h2>What's inside</h2><ul class="pp-in">${p.inside.map((i) => `<li><span>${esc(i.t)}</span>${chip(i.s)}</li>`).join("")}</ul>
    ${p.stage === "planned" ? `<p class="pp-note">${esc(p.name)} is planned and not available yet. Items marked "Live" are on the site today; "Data live in Core" means the checks already run in keldrin Core and the product around them is being built.</p>` : ""}</div>
</div></section>
<section class="pp-sec"><div class="wrap"><h2>One Core, six products</h2>
  <div class="pp-others">${others.map((o) => `<a href="${esc(o.url)}"><b>${esc(o.name)}</b><span>${esc(o.line)}</span>${chip(o.stage)}</a>`).join("")}</div>
  <p class="pp-note"><a href="/ecosystem">See the whole keldrin ecosystem →</a></p>
</div></section>`;
}
