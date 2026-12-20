// Page: ranking, slider, map drawing. The computing happens in worker.js.
import { fixedMaps } from "./fixed.js?v=20261220i";
const LAYERS = {
  commuting: "Trajets domicile-travail", moving: "Déménagements", roads: "Routes", trains: "Trains",
  alliances: "Intercommunalités partagées", friends: "Amitiés Facebook", school: "Trajets domicile-école", votes: "Votes semblables",
};
// What each link is, behind the ⓘ button (same wording as the Substack's method section).
const DEFS = {
  commuting: "Personnes qui habitent une commune et travaillent dans l’autre. Insee, 2023.",
  moving: "Personnes qui ont déménagé d’une commune à l’autre dans l’année. Insee, 2023.",
  school: "Élèves et étudiants qui habitent une commune et étudient dans l’autre. Insee, 2023.",
  alliances: "Communes membres d’un même groupement (intercommunalité, syndicat). BANATIC, 2026.",
  friends: "Amitiés Facebook entre départements (Meta) : chaque commune reçoit celles de son département.",
  votes: "Communes voisines qui ont voté de la même façon au 1er tour de la présidentielle 2022.",
  roads: "Routes entre communes voisines. Les routes importantes comptent plus ; les autoroutes ne comptent pas. IGN, BD TOPO.",
  trains: "Nombre de trains par jour entre deux communes desservies, d’après les horaires (SNCF, Transilien, réseaux régionaux).",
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
// Maps one can look at: [key, button, title, unit].
const MAPS = [["regions", "Régions actuelles", "Régions actuelles", "régions"], ["old", "Régions avant 2016", "Régions d’avant 2016", "régions"],
  ["depts", "Départements", "Départements", "départements"], ["lisnard", "Lisnard", "Carte Lisnard", "provinces"],
  ["melenchon", "Mélenchon", "Écorégions LFI (carte montrée en juillet 2026)", "écorégions"], ["mine", "Ma carte", "Votre carte", "provinces"]];
// Rankings ready to use: layers in order, the others switched off. The reasons are in README.md.
const PRESETS = [["Économie", ["commuting", "alliances", "roads", "trains"]], ["Humain", ["friends", "moving", "school", "votes"]],
  ["Transports", ["trains", "roads", "commuting"]]];
const NODATA = [232, 232, 232];
const FILL = CLASS_COLOURS.map((c) => [1, 3, 5].map((i) => Math.round(255 - 0.82 * (255 - parseInt(c.slice(i, i + 2), 16)))));
const BORDER = [18, 18, 18], INK = "#121212";
const FONT = '"Lato", system-ui, sans-serif';
const WORKER_TEXT = { "Building the network…": "Construction du réseau…" };
const fr = (x, d = 1) => x.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
const CHEV = (up) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${up ? "M5 15l7-7 7 7" : "M5 9l7 7 7-7"}"/></svg>`;

const $ = (s) => document.querySelector(s);
const worker = new Worker("worker.js?v=20261220i", { type: "module" });
const state = { order: [], maps: {}, shown: "regions", meta: null, pixels: null, mine: null, drawnWith: null, ourOrder: [], off: new Set() };
const DEFAULT_COUNT = 29;
const REF = "regions"; // a drawn map is compared with this one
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
    const open = state.def === k;
    li.innerHTML = `<span class="w">${on ? n - r : "–"}</span><span class="name">${LAYERS[k]}<button class="info" aria-label="Qu’est-ce que « ${LAYERS[k]} » ?" aria-expanded="${open}">i</button></span>
      <label class="sw"><input type="checkbox" ${on ? "checked" : ""} ${on && n === 1 ? "disabled" : ""} aria-label="Utiliser « ${LAYERS[k]} »"><span class="track"></span></label>
      <button class="mv" aria-label="Monter « ${LAYERS[k]} »" ${!on || r === 0 ? "disabled" : ""}>${CHEV(true)}</button><button class="mv" aria-label="Descendre « ${LAYERS[k]} »" ${!on || r === n - 1 ? "disabled" : ""}>${CHEV(false)}</button><p class="def" ${open ? "" : "hidden"}>${DEFS[k]}</p>`;
    const [up, down] = li.querySelectorAll("button.mv");
    li.querySelector(".info").onclick = () => { state.def = open ? null : k; renderRanking(); };
    up.onclick = () => move(r, -1); down.onclick = () => move(r, 1);
    li.querySelector("input").onchange = () => toggle(k);
    ol.append(li);
  });
}
function renderPresets() {
  const box = $("#presets"); box.innerHTML = "<span class=\"hint\">Départ rapide :</span>";
  for (const [name, on] of PRESETS) {
    const b = document.createElement("button"); b.textContent = name;
    b.onclick = () => { state.order = [...on, ...state.ourOrder.filter((k) => !on.includes(k))]; state.off = new Set(state.order.slice(on.length)); renderRanking(); rescore(); dirty(); };
    box.append(b);
  }
}
function renderMaps() {
  const box = $("#maps"); box.innerHTML = "";
  for (const [key, label] of MAPS) {
    const b = document.createElement("button"); b.textContent = label; b.setAttribute("aria-pressed", state.shown === key);
    b.onclick = () => { state.shown = key; closeCard(false); renderMaps(); rescore(); dirty(); };
    box.append(b);
  }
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
const isDefault = () => state.shown === REF && state.off.size === 0 && JSON.stringify(state.order) === JSON.stringify(state.ourOrder) && +$("#count").value === DEFAULT_COUNT;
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
  if (m.type === "ready") { state.ready = true; state.france = m.france; $("#status").textContent = ""; dirty(); rescore(); }
  if (m.type === "progress") $("#status").textContent = `Essai ${m.tries} : ${m.k} provinces…`;
  if (pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
};

// "Ma carte" starts as our 29-province map until the visitor draws their own.
const START_TITLE = "Notre carte de départ";
const mapInfo = (key) => { const x = MAPS.find((m) => m[0] === key); return key === "mine" && !state.drawnWith ? [x[0], x[1], START_TITLE, x[3]] : x; };
const startMine = () => { state.mine = { lab: state.maps.v2.lab }; state.maps.mine = state.mine; };
// The map on screen is the visitor's (after a draw) or the default one; both are re-scored under the current ranking.
async function rescore() {
  if (!state.ready) return;
  const shown = state.shown, mine = shown === "mine";
  const r = await ask({ type: "score", weights: weights(), keys: [mine ? REF : shown], mine: mine ? state.mine.lab : undefined });
  if (shown !== state.shown) return; // another map was picked meanwhile
  for (const key of Object.keys(r.out)) state.maps[key] = { ...state.maps[key], ...r.out[key] };
  const m = state.maps[shown], ref = state.maps[REF];
  $("#scoreLabel").textContent = `Score : ${mapInfo(shown)[2].toLowerCase()}`;
  $("#scoreBig").textContent = Number.isFinite(m.score) ? fr(m.score) : "–";
  $("#scoreRef").textContent = mine ? `Régions actuelles, avec votre classement : ${fr(ref.score)}` : "";
  renderCard(); draw();
}

$("#count").oninput = () => { $("#countOut").textContent = $("#count").value; dirty(); };
$("#draw").onclick = async () => {
  const target = +$("#count").value, key = JSON.stringify([weights(), target]);
  $("#draw").disabled = true; $("#draw").classList.add("busy"); $("#draw").textContent = "Calcul en cours…"; $("#status").textContent = "Dessin en cours…";
  const t0 = performance.now();
  const r = await ask({ type: "draw", weights: weights(), target });
  closeCard(false); state.mine = { lab: r.lab, names: r.names, score: r.score };
  state.maps.mine = state.mine; state.drawnWith = key; state.shown = "mine"; renderMaps();
  $("#status").textContent = (r.k === target ? `${r.k} provinces` : `${r.k} provinces, le plus proche de ${target} que l’algorithme ait donné`) +
    ` en ${((performance.now() - t0) / 1000).toFixed(0)} s.`;
  $("#draw").classList.remove("busy");
  $("#map").classList.add("fresh");
  await rescore(); dirty();
  if (matchMedia("(max-width: 899px)").matches) $("#map").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};
$("#reset").onclick = () => {
  state.order = [...state.ourOrder]; state.off = new Set(); state.drawnWith = null; closeCard(false); startMine(); state.shown = REF;
  $("#count").value = DEFAULT_COUNT; $("#countOut").textContent = DEFAULT_COUNT; $("#status").textContent = "";
  renderRanking(); renderMaps(); rescore(); dirty();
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
  const ctx = cv.getContext("2d"), img = ctx.createImageData(W, H), sel = state.sel?.key === state.shown ? state.sel.u : -1;
  for (let i = 0; i < W * H; i++) {
    const a = px[i]; if (!a) continue;
    const u = m.lab[a - 1], c = FILL[cls[u]] || NODATA, o = 4 * i, f = u === sel ? .8 : 1; // the province whose card is open is a little darker
    img.data[o] = c[0] * f; img.data[o + 1] = c[1] * f; img.data[o + 2] = c[2] * f; img.data[o + 3] = 255;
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
  // labels: every province gets its name, biggest first. A name that would overlap is moved (up, down, aside) to a free spot;
  // if none is free it is still written, smaller, up to 50 provinces; beyond (départements) it is left out. Hover or click always gives the name.
  // The population line is optional (checkbox "Plus de détails").
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round";
  const placed = [], hit = (r) => placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
  const fn = (w, s) => `${w} ${px1(s)}px ${FONT}`, showPop = $("#showPop").checked;
  for (const u of m.names.map((_, i) => i).sort((a, b) => m.names[b].people - m.names[a].people)) {
    const p = m.names[u], i = p.seat; if (!g.sn[i]) continue;
    const x0 = g.sx[i] / g.sn[i], y0 = g.sy[i] / g.sn[i], dark = cls[u] === 0 || cls[u] === 4;
    const pop = `${fr(p.people / 1e6)}\u202fM`;
    let done = null;
    for (const scale of [1, .8]) {
      const nameS = (small ? 10.5 : 13) * scale, popS = (small ? 9.5 : 12) * scale;
      ctx.font = fn(700, nameS); const wn = ctx.measureText(p.name).width;
      ctx.font = fn(400, popS); const wp = ctx.measureText(pop).width;
      const half = Math.max(wn, showPop ? wp : 0) / 2 + px1(4), W = ctx.canvas.width, H = ctx.canvas.height;
      for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const x = Math.min(Math.max(x0 + dx * (half + px1(2)), half), W - half), y = Math.min(Math.max(y0 + dy * px1(nameS + 4), px1(nameS + 2)), H - px1(popS + 16));
        const w = half - px1(2.5), r = [x - w, y - px1(nameS), x + w, y + (showPop ? px1(popS + 3) : px1(2))];
        if (!hit(r)) { done = { x, y, r, nameS, popS }; break; }
      }
      if (done || scale < 1 || m.names.length > 50) break;
    }
    if (!done) { if (m.names.length > 50) continue; // forced (fits nowhere): the small size at its own spot
      const nameS = (small ? 10.5 : 13) * .8; done = { x: x0, y: y0, r: [0, 0, 0, 0], nameS, popS: (small ? 9.5 : 12) * .8 }; }
    placed.push(done.r);
    ctx.fillStyle = dark ? "#fff" : INK; ctx.strokeStyle = dark ? "rgba(18,18,18,.9)" : "rgba(255,255,255,.92)"; ctx.lineWidth = px1(dark ? 2.5 : 3);  // white names get a dark halo, as on the poster
    ctx.font = fn(700, done.nameS); ctx.strokeText(p.name, done.x, done.y); ctx.fillText(p.name, done.x, done.y);
    if (showPop) { const dy = px1(done.nameS + 1.5); ctx.font = fn(400, done.popS); ctx.strokeText(pop, done.x, done.y + dy); ctx.fillText(pop, done.x, done.y + dy); }
  }
  const [, , title, unit] = mapInfo(state.shown);
  $("#mapTitle").textContent = `${title} : ${U} ${unit}`;
  cv.classList.remove("fresh");
  cv.setAttribute("aria-label", `${title} : la France en ${U} ${unit}, colorées selon leur indice de cohésion`);
}
// hover (mouse) or click/tap: name, population and score of the province under the pointer
const tip = $("#tip");
function showTip(e) {
  const m = state.maps[state.shown], cv = $("#map"); if (!m?.names || !m.lab || !state.pixels) return;
  const box = cv.getBoundingClientRect(), x = Math.floor((e.clientX - box.left) * state.meta.width / box.width), y = Math.floor((e.clientY - box.top) * state.meta.height / box.height);
  const a = x >= 0 && y >= 0 && x < state.meta.width && y < state.meta.height ? state.pixels[y * state.meta.width + x] : 0;
  if (!a) { tip.hidden = true; return; }
  if (e.pointerType === "mouse") { // hover fills the details card (beside or below the map) instead of a tooltip
    tip.hidden = true; const u = m.lab[a - 1];
    if (!state.sel || state.sel.key !== state.shown || state.sel.u !== u) { state.sel = { key: state.shown, u }; renderCard(); draw(); }
    return;
  }
  const p = m.names[m.lab[a - 1]];
  tip.innerHTML = `<b>${p.name}</b>Population : ${fr(p.people / 1e6)}\u202fM<br>Score : ${Number.isFinite(p.score) ? fr(p.score) + " %" : "–"}` +
    (Number.isFinite(p.work) ? `<br>Travaillent dans leur province : ${fr(p.work, 0)}\u00a0%` : "");
  tip.hidden = false;
  const stage = cv.parentElement.getBoundingClientRect(), tw = tip.offsetWidth;
  tip.style.left = Math.min(Math.max(e.clientX - stage.left + 12, 0), stage.width - tw) + "px"; tip.style.top = (e.clientY - stage.top + 14) + "px";
}
$("#map").addEventListener("pointermove", showTip);
$("#map").addEventListener("click", (e) => { // a click or tap opens the details card of the province under the pointer
  const m = state.maps[state.shown], cv = $("#map"); if (!m?.names || !m.lab || !state.pixels) return;
  const box = cv.getBoundingClientRect(), W = state.meta.width, x = Math.floor((e.clientX - box.left) * W / box.width), y = Math.floor((e.clientY - box.top) * state.meta.height / box.height);
  const a = x >= 0 && y >= 0 && x < W && y < state.meta.height ? state.pixels[y * W + x] : 0;
  if (!a) return closeCard();
  tip.hidden = true; openCard(m.lab[a - 1], e);
});
$("#map").addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") tip.hidden = true; });
$("#showPop").onchange = () => draw();
let lastW = 0;
new ResizeObserver(() => { const w = $("#map").clientWidth; if (Math.abs(w - lastW) > 8) { lastW = w; draw(); } }).observe($("#map"));
document.fonts?.ready.then(() => draw());

// ---- details card: always there; filled by hovering (mouse) or tapping a province ----
const JOBS = [["Cadres", "#1f4e79"], ["Intermédiaires", "#5b8fc4"], ["Employés", "#a9c4e2"], ["Ouvriers", "#c8693a"],
  ["Artisans", "#d9a441"], ["Agriculteurs", "#6b9a4b"]];
const pct = (x, d = 1) => (Number.isFinite(x) ? `${fr(x, d)}\u00a0%` : "–");
const eur = (x) => (Number.isFinite(x) ? `${fr(Math.round(x / 10) * 10, 0)}\u00a0€` : "–");
function figure(label, value, ref, note) { // note: a footnote mark (*, **), explained at the bottom
  return `<div class="fig"><span class="l">${label}${note ? `<sup>${note}</sup>` : ""}</span><span class="v">${value}</span><span class="r">${ref || ""}</span></div>`;
}
function jobBar(vals, cls) {
  const ok = vals.every(Number.isFinite);
  return `<div class="bar ${cls}" role="img" aria-label="${ok ? JOBS.map(([n], i) => `${n} ${fr(vals[i], 0)} %`).join(", ") : "sans donnée"}">` +
    (ok ? vals.map((v, i) => `<i style="width:${v}%;background:${JOBS[i][1]}"></i>`).join("") : "") + "</div>";
}
function cardHTML(p) {
  const s = p.stats, f = state.france; if (!s || !f) return "";
  const cover = Number.isFinite(s.povertyCover) && s.povertyCover < 60 ? ` (ici ${fr(s.povertyCover, 0)}\u00a0% de la population)` : "";
  return `<button class="close" aria-label="Fermer le détail">${'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'}</button>
    <h3 id="cardTitle">${p.name}</h3>
    <p class="sub">${fr(p.people / 1e6)}\u202fM d’habitants${Number.isFinite(p.score) ? ` · score ${fr(p.score)}\u00a0%` : ""}</p>
    <div class="fig head"><span></span><span class="v">Ici</span><span class="r">France</span></div>
    <section><h4>Revenus</h4>
      ${figure("Niveau de vie médian", eur(s.income), eur(f.income), "*")}
      ${figure("Taux de pauvreté", pct(s.poverty), pct(f.poverty), "**")}</section>
    <section><h4>Emploi</h4>
      ${figure("Travaillent dans la province", pct(p.work, 0), "")}
      ${figure("Chômage", pct(s.unemployed), pct(f.unemployed), "***")}
      ${figure("Diplômés bac+3 ou plus", pct(s.graduates), pct(f.graduates))}
      <div class="jobs"><div class="jt">Métiers <span>(barre fine : France)</span></div>${jobBar(s.jobs, "main")}${jobBar(f.jobs, "ref")}
      <ul>${JOBS.map(([n, c], i) => `<li><i style="background:${c}"></i>${n}<b>${pct(s.jobs[i], 0)}</b></li>`).join("")}</ul></div></section>
    <section><h4>Population et logement</h4>
      ${figure("65 ans ou plus", pct(s.over65), pct(f.over65))}
      ${figure("Propriétaires", pct(s.owners), pct(f.owners))}
      ${figure("Logement social", pct(s.social), pct(f.social))}</section>
    <section><h4>Trajets domicile-travail</h4>
      ${figure("En voiture", pct(s.car), pct(f.car))}
      ${figure("En transports en commun", pct(s.transit), pct(f.transit))}</section>
    <p class="src">* moyenne des communes · ** communes de 2\u202f000 habitants et plus${cover} · *** au sens du recensement. Source : Insee, recensement et Filosofi 2023.</p>`;
}
function renderCard() {
  const card = $("#card"), sel = state.sel, p = sel && sel.key === state.shown ? state.maps[state.shown]?.names?.[sel.u] : null;
  if (!p) { card.innerHTML = `<p class="hint">${matchMedia("(hover: hover)").matches ? "Passez la souris sur une province" : "Touchez une province"} pour voir ses chiffres.</p>`; return; }
  card.innerHTML = cardHTML(p) || `<h3 id="cardTitle">${p.name}</h3><p class="hint">Chiffres en cours de chargement…</p>`;
  const x = card.querySelector(".close"); if (x) x.onclick = () => closeCard();
}
function openCard(u, e) {
  const first = $("#card").hidden;
  state.sel = { key: state.shown, u }; renderCard(); draw();
  if (first && matchMedia("(max-width: 1099px)").matches) $("#card").scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}
function closeCard(redraw = true) { if (!state.sel) return; state.sel = null; renderCard(); if (redraw) draw(); }
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.sel) closeCard(); });

// ---- start ----
(async () => {
  state.meta = await (await fetch("data/meta.json?v=20261220i")).json();
  const our = state.meta.our_weights;
  state.order = Object.keys(our).sort((a, b) => our[b] - our[a]); state.ourOrder = [...state.order];
  renderRanking(); renderPresets(); renderMaps(); dirty();
  const gz = async (f) => new Response((await fetch(`data/${f}`)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  state.pixels = new Uint16Array(await gz(state.meta.files.pixels.file));
  fetch("data/background.json.gz").then(async (r) => { state.background = JSON.parse(new TextDecoder().decode(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())); draw(); }).catch(() => {});
  for (const [key, f] of Object.entries(fixedMaps(state.meta.codes))) state.maps[key] = { lab: f.lab };
  for (const key of ["v2", "lisnard"]) state.maps[key] = { lab: new Int32Array(await gz(state.meta.maps[key].file)) };
  startMine(); renderMaps(); renderCard();
  $("#status").textContent = "Chargement des huit couches (environ 12 Mo)…";
  worker.postMessage({ type: "init" });
})();
