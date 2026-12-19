// Page: ranking, slider, map drawing. The computing happens in worker.js.
const LAYERS = {
  commuting: "Trajets domicile-travail", moving: "Déménagements", roads: "Routes qui traversent la limite", trains: "Trains qui desservent les deux",
  alliances: "Intercommunalités partagées", friends: "Amitiés Facebook", school: "Trajets domicile-école", votes: "Votes semblables",
};
// Province colour = its own cohesion score, five fixed classes (same breaks whatever the ranking, so maps compare).
// Poster palette (red = weak, dark blue = strong), drawn at 82 % opacity over white.
const CLASS_COLOURS = ["#b2182b", "#ef8a62", "#f3e3d9", "#92c5de", "#2166ac"];
// Classes follow the map on screen: quantile breaks of its province scores (weakest fifth red … strongest fifth dark blue),
// rounded to whole numbers; two breaks that round to the same number merge, and the remaining classes spread over the palette.
function classes(scores) {
  const v = scores.filter((x) => !Number.isNaN(x)).sort((a, b) => a - b), n = v.length, br = [];
  for (const q of [.2, .4, .6, .8]) { const b = Math.round(v[Math.min(n - 1, Math.floor(q * n))]); if (!br.length || b > br[br.length - 1]) br.push(b); }
  const idx = br.map((_, i) => i).concat(br.length).map((i) => (br.length ? Math.round(i * 4 / br.length) : 0));
  const labels = [`moins de ${br[0]} %`, ...br.slice(1).map((b, i) => `${br[i]} à ${b} %`), `${br[br.length - 1]} % et plus`];
  return { of: (x) => (Number.isNaN(x) ? -1 : idx[br.filter((b) => x >= b).length]), idx, labels };
}
const NODATA = [232, 232, 232];
const FILL = CLASS_COLOURS.map((c) => [1, 3, 5].map((i) => Math.round(255 - 0.82 * (255 - parseInt(c.slice(i, i + 2), 16)))));
const BORDER = [18, 18, 18], INK = "#121212";
const FONT = '"Lato", system-ui, sans-serif';
const WORKER_TEXT = { "Building the network…": "Construction du réseau…" };
const fr = (x, d = 1) => x.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
const CHEV = (up) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${up ? "M5 15l7-7 7 7" : "M5 9l7 7 7-7"}"/></svg>`;

const $ = (s) => document.querySelector(s);
const worker = new Worker("worker.js?v=20261219b", { type: "module" });
const state = { order: [], maps: {}, shown: "v2", meta: null, pixels: null, mine: null, drawnWith: null, ourOrder: [], off: new Set() };
const DEFAULT_COUNT = 29;
// TODO(owner): Substack URL of the "Comment ça marche" article. Empty = the link is shown but goes nowhere yet.
const SUBSTACK_URL = "";
let msgId = 0;

// ---- ranking ----
// Layers switched off weigh 0 and sit below the active ones; the active ones, ranked 1..n, weigh n..1.
const active = () => state.order.filter((k) => !state.off.has(k));
function weights() { const w = {}, a = active(); state.order.forEach((k) => (w[k] = 0)); a.forEach((k, r) => (w[k] = a.length - r)); return w; }
function renderRanking() {
  const ol = $("#ranking"), a = active(), n = a.length; ol.innerHTML = "";
  state.order.forEach((k, r) => {
    const on = !state.off.has(k), li = document.createElement("li");
    li.style.setProperty("--w", on ? n - r : 0); li.classList.toggle("off", !on);
    li.innerHTML = `<span class="w">${on ? n - r : "–"}</span><span class="name">${LAYERS[k]}</span>
      <label class="sw"><input type="checkbox" ${on ? "checked" : ""} ${on && n === 1 ? "disabled" : ""} aria-label="Utiliser « ${LAYERS[k]} »"><span class="track"></span></label>
      <button aria-label="Monter « ${LAYERS[k]} »" ${!on || r === 0 ? "disabled" : ""}>${CHEV(true)}</button><button aria-label="Descendre « ${LAYERS[k]} »" ${!on || r === n - 1 ? "disabled" : ""}>${CHEV(false)}</button>`;
    const [up, down] = li.querySelectorAll("button");
    up.onclick = () => move(r, -1); down.onclick = () => move(r, 1);
    li.querySelector("input").onchange = () => toggle(k);
    ol.append(li);
  });
}
function move(r, d) {
  [state.order[r], state.order[r + d]] = [state.order[r + d], state.order[r]];
  renderRanking(); rescore(); dirty();
}
function toggle(k) {
  const was = state.order.indexOf(k); state.order.splice(was, 1);
  if (state.off.has(k)) { state.off.delete(k); state.order.splice(active().length, 0, k); } // back on: last of the active ones
  else { state.off.add(k); state.order.push(k); }
  renderRanking(); rescore(); dirty();
  $("#ranking").querySelectorAll("li")[state.order.indexOf(k)].querySelector("input").focus();
}
const isDefault = () => state.shown === "v2" && state.off.size === 0 && JSON.stringify(state.order) === JSON.stringify(state.ourOrder) && +$("#count").value === DEFAULT_COUNT;
function dirty() {
  const same = state.drawnWith === JSON.stringify([weights(), +$("#count").value]);
  $("#draw").disabled = !state.ready || same || $("#draw").classList.contains("busy");
  if (!$("#draw").classList.contains("busy")) $("#draw").textContent = state.ready ? "Dessiner mes provinces" : "Chargement des données…";
  $("#reset").disabled = isDefault();
}

// ---- worker ----
const pending = {};
const ask = (m) => new Promise((ok) => { m.id = ++msgId; pending[m.id] = ok; worker.postMessage(m); });
worker.onmessage = ({ data: m }) => {
  if (m.type === "status") $("#status").textContent = WORKER_TEXT[m.text] || m.text;
  if (m.type === "ready") { state.ready = true; $("#status").textContent = ""; dirty(); rescore(); }
  if (m.type === "progress") $("#status").textContent = `Essai ${m.tries} : ${m.k} provinces…`;
  if (pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
};

// The map on screen is the visitor's (after a draw) or the default one; both are re-scored under the current ranking.
async function rescore() {
  if (!state.ready) return;
  const r = await ask({ type: "score", weights: weights(), mine: state.mine?.lab });
  for (const key of ["v2", "mine"]) if (r.out[key]) state.maps[key] = { ...state.maps[key], ...r.out[key] };
  const m = state.maps[state.shown], ref = state.maps.v2;
  $("#scoreLabel").textContent = state.shown === "mine" ? "Score de votre carte" : "Score de la carte par défaut";
  $("#scoreBig").textContent = Number.isFinite(m.score) ? fr(m.score) : "–";
  $("#scoreRef").textContent = state.shown === "mine" ? `Carte par défaut, avec votre classement : ${fr(ref.score)} (${ref.names.length} provinces)` : "";
  draw();
}

$("#count").oninput = () => { $("#countOut").textContent = $("#count").value; dirty(); };
$("#draw").onclick = async () => {
  const target = +$("#count").value, key = JSON.stringify([weights(), target]);
  $("#draw").disabled = true; $("#draw").classList.add("busy"); $("#draw").textContent = "Calcul en cours…"; $("#status").textContent = "Dessin en cours…";
  const t0 = performance.now();
  const r = await ask({ type: "draw", weights: weights(), target });
  state.mine = { lab: r.lab, names: r.names, score: r.score };
  state.maps.mine = state.mine; state.drawnWith = key; state.shown = "mine";
  $("#status").textContent = (r.k === target ? `${r.k} provinces` : `${r.k} provinces, le plus proche de ${target} que Leiden ait donné`) +
    ` en ${((performance.now() - t0) / 1000).toFixed(0)} s.`;
  $("#draw").classList.remove("busy");
  $("#map").classList.add("fresh");
  await rescore(); dirty();
  if (matchMedia("(max-width: 899px)").matches) $("#map").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};
$("#reset").onclick = () => {
  state.order = [...state.ourOrder]; state.off = new Set(); state.mine = null; delete state.maps.mine; state.drawnWith = null; state.shown = "v2";
  $("#count").value = DEFAULT_COUNT; $("#countOut").textContent = DEFAULT_COUNT; $("#status").textContent = "";
  renderRanking(); rescore(); dirty();
};

// ---- legend ----
if (SUBSTACK_URL) $("#howto").href = SUBSTACK_URL; else $("#howto").addEventListener("click", (e) => e.preventDefault());
const SVGL = (cls, w) => `<svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true"><path d="M1 6h20" stroke="#2b2b2b" stroke-width="${w}" stroke-opacity="${cls ? .75 : .45}" stroke-linecap="round"/></svg>`;
$("#legend2").innerHTML = `<li>${SVGL(1, 2.2)}autoroute</li><li>${SVGL(0, .9)}liaison principale</li><li><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="3.8" fill="#fff" stroke="#121212" stroke-width=".9"/></svg>ville de 50 000 habitants ou plus</li>`;


// ---- map ----
// Province borders and label anchors are worked out once per map; the colours are applied at each draw.
const geomCache = new WeakMap();
function geometry(lab, r) {
  let g = geomCache.get(lab); if (!g) { g = { r: {} }; geomCache.set(lab, g); }
  const { width: W, height: H } = state.meta, px = state.pixels;
  if (!g.sn) {
    g.sx = new Float64Array(state.meta.n); g.sy = new Float64Array(state.meta.n); g.sn = new Float64Array(state.meta.n);
    const edge = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = px[y * W + x]; if (!a) continue;
      g.sx[a - 1] += x; g.sy[a - 1] += y; g.sn[a - 1]++;
      const rt = x + 1 < W ? px[y * W + x + 1] : 0, dn = y + 1 < H ? px[(y + 1) * W + x] : 0;
      if ((rt && lab[rt - 1] !== lab[a - 1]) || (dn && lab[dn - 1] !== lab[a - 1])) edge.push(y * W + x);
    }
    g.edge = edge;
  }
  if (!g.r[r]) { // borders get thicker as the map is shrunk, so they stay visible on a phone
    const mask = new Uint8Array(W * H);
    for (const i of g.edge) { const x = i % W, y = (i - x) / W;
      for (let dy = -r + 1; dy <= r; dy++) for (let dx = -r + 1; dx <= r; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && px[Y * W + X]) mask[Y * W + X] = 1; } }
    const bc = document.createElement("canvas"); bc.width = W; bc.height = H;
    const bctx = bc.getContext("2d"), bi = bctx.createImageData(W, H);
    for (let i = 0; i < W * H; i++) if (mask[i]) { const o = 4 * i; bi.data[o] = BORDER[0]; bi.data[o + 1] = BORDER[1]; bi.data[o + 2] = BORDER[2]; bi.data[o + 3] = 255; }
    bctx.putImageData(bi, 0, 0);
    g.r[r] = bc;
  }
  return g;
}

function draw() {
  const m = state.maps[state.shown]; if (!m?.lab || !m.names) return;
  const { width: W, height: H } = state.meta, px = state.pixels, U = m.names.length;
  const cv = $("#map"); cv.width = W; cv.height = H;
  const k = W / Math.max(240, cv.clientWidth), px1 = (n) => n * k, small = cv.clientWidth < 560;
  const g = geometry(m.lab, Math.max(1, Math.round(k * 0.4)));
  const borders = g.r[Math.max(1, Math.round(k * 0.4))];
  const sc = classes(m.names.map((p) => p.score)), cls = m.names.map((p) => sc.of(p.score));
  $("#legend").innerHTML = sc.labels.map((t, i) => `<li><i style="background:${CLASS_COLOURS[sc.idx[i]]}"></i>${t}</li>`).join("") + (cls.includes(-1) ? `<li><i style="background:#e8e8e8"></i>sans donnée</li>` : "");
  const ctx = cv.getContext("2d"), img = ctx.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const a = px[i]; if (!a) continue;
    const c = FILL[cls[m.lab[a - 1]]] || NODATA, o = 4 * i;
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // order: fills, roads (only over land), province borders, city dots, labels
  const bg = state.background;
  const trace = (list) => { ctx.beginPath(); for (const l of list) { ctx.moveTo(l[0], l[1]); for (let j = 2; j < l.length; j += 2) ctx.lineTo(l[j], l[j + 1]); } ctx.stroke(); };
  if (bg) {
    ctx.save(); ctx.globalCompositeOperation = "source-atop"; ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = `rgba(43,43,43,${small ? .25 : .4})`; ctx.lineWidth = px1(.45); trace(bg.p);
    ctx.strokeStyle = `rgba(43,43,43,${small ? .5 : .7})`; ctx.lineWidth = px1(.9); trace(bg.a);
    ctx.restore();
  }
  ctx.drawImage(borders, 0, 0);
  if (bg) {
    ctx.fillStyle = "#fff"; ctx.strokeStyle = INK; ctx.lineWidth = px1(.9);
    for (const [x, y, sz] of bg.c) { ctx.beginPath(); ctx.arc(x, y, px1([1.8, 2.6, 3.6][sz] * (small ? .8 : 1)), 0, 7); ctx.fill(); ctx.stroke(); }
  }
  // labels, biggest provinces first; one that would overlap loses its population line, then is dropped
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round";
  const placed = [], hit = (r) => placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
  const fn = (w, s) => `${w} ${px1(s)}px ${FONT}`;
  for (const u of m.names.map((_, i) => i).sort((a, b) => m.names[b].people - m.names[a].people)) {
    const p = m.names[u], i = p.seat; if (!g.sn[i]) continue;
    let x = g.sx[i] / g.sn[i], y = g.sy[i] / g.sn[i]; const dark = cls[u] === 0 || cls[u] === 4;
    const nameS = small ? 10.5 : 13, popS = small ? 9.5 : 12, pop = `${fr(p.people / 1e6)}\u202fM`;
    ctx.font = fn(700, nameS); const wn = ctx.measureText(p.name).width;
    ctx.font = fn(400, popS); const wp = ctx.measureText(pop).width;
    // keep the label inside the canvas (Strasbourg, Ajaccio, Lille sit on the edge)
    const half = Math.max(wn, wp) / 2 + px1(4), W = ctx.canvas.width, H = ctx.canvas.height;
    x = Math.min(Math.max(x, half), W - half); y = Math.min(Math.max(y, px1(nameS + 2)), H - px1(popS + 16));
    const box = (withPop) => { const w = Math.max(wn, withPop ? wp : 0) / 2 + px1(1.5); return [x - w, y - px1(nameS), x + w, y + (withPop ? px1(popS + 3) : px1(2))]; };
    let withPop = true, r = box(true);
    if (hit(r)) { withPop = false; r = box(false); if (hit(r)) continue; }
    placed.push(r);
    ctx.fillStyle = dark ? "#fff" : INK; ctx.strokeStyle = dark ? "rgba(18,18,18,.9)" : "rgba(255,255,255,.92)"; ctx.lineWidth = px1(dark ? 2.5 : 3);  // white names get a dark halo, as on the poster
    ctx.font = fn(700, nameS); ctx.strokeText(p.name, x, y); ctx.fillText(p.name, x, y);
    if (withPop) { const dy = px1(small ? 11 : 14); ctx.font = fn(400, popS); ctx.strokeText(pop, x, y + dy); ctx.fillText(pop, x, y + dy); }
  }
  const title = state.shown === "mine" ? "Votre carte" : "Carte par défaut";
  $("#mapTitle").textContent = `${title} : ${U} provinces`;
  cv.classList.remove("fresh");
  cv.setAttribute("aria-label", `${title} : la France en ${U} provinces, colorées selon leur indice de cohésion`);
}
let lastW = 0;
new ResizeObserver(() => { const w = $("#map").clientWidth; if (Math.abs(w - lastW) > 8) { lastW = w; draw(); } }).observe($("#map"));
document.fonts?.ready.then(() => draw());

// ---- start ----
(async () => {
  state.meta = await (await fetch("data/meta.json")).json();
  const our = state.meta.our_weights;
  state.order = Object.keys(our).sort((a, b) => our[b] - our[a]); state.ourOrder = [...state.order];
  renderRanking(); dirty();
  const gz = async (f) => new Response((await fetch(`data/${f}`)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  state.pixels = new Uint16Array(await gz(state.meta.files.pixels.file));
  fetch("data/background.json.gz").then(async (r) => { state.background = JSON.parse(new TextDecoder().decode(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())); draw(); }).catch(() => {});
  state.maps.v2 = { lab: new Int32Array(await gz(state.meta.maps.v2.file)) };
  $("#status").textContent = "Chargement des huit couches (environ 12 Mo)…";
  worker.postMessage({ type: "init" });
})();
