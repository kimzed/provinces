// Page: ranking, slider, map drawing. The computing happens in worker.js.
import { fixedMaps } from "./fixed.js?v=20261220v";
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
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
const worker = new Worker("worker.js?v=20261220v", { type: "module" });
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
function renderRanking(focus) {
  const ol = $("#ranking"), a = active(), n = a.length;
  // before the rebuild, remember where each row is and how long its bar is, so the new rows can slide and grow from there
  const was = {};
  ol.querySelectorAll("li").forEach((li) => { was[li.dataset.k] = { top: li.getBoundingClientRect().top, w: li.style.getPropertyValue("--w") }; });
  ol.innerHTML = "";
  state.order.forEach((k, r) => {
    const on = !state.off.has(k), li = document.createElement("li");
    li.dataset.k = k; li.style.setProperty("--w", on ? n - r : 0); li.classList.toggle("off", !on);
    const open = state.def === k;
    li.innerHTML = `<span class="w">${on ? n - r : "–"}</span><span class="name">${LAYERS[k]}<button class="info" aria-label="Qu’est-ce que « ${LAYERS[k]} » ?" aria-expanded="${open}">i</button></span>
      <label class="sw"><input type="checkbox" ${on ? "checked" : ""} ${on && n === 1 ? "disabled" : ""} aria-label="Utiliser « ${LAYERS[k]} »"><span class="track"></span></label>
      <button class="mv" aria-label="Monter « ${LAYERS[k]} »" ${!on || r === 0 ? "disabled" : ""}>${CHEV(true)}</button><button class="mv" aria-label="Descendre « ${LAYERS[k]} »" ${!on || r === n - 1 ? "disabled" : ""}>${CHEV(false)}</button><div class="defw${open ? " open" : ""}"><div class="defi"><p class="def">${DEFS[k]}</p></div></div>`;
    const [up, down] = li.querySelectorAll("button.mv");
    li.querySelector(".info").onclick = () => { // opened and closed in place, so the reveal can play
      state.def = state.def === k ? null : k;
      ol.querySelectorAll("li").forEach((x) => { const o = x.dataset.k === state.def; x.querySelector(".defw").classList.toggle("open", o); x.querySelector(".info").setAttribute("aria-expanded", o); });
    };
    up.onclick = () => move(r, -1); down.onclick = () => move(r, 1);
    li.querySelector("input").onchange = () => toggle(k);
    ol.append(li);
  });
  if (focus) { // keep the keyboard on the button that was pressed, now in its new row
    const li = ol.querySelectorAll("li")[focus.row], b = li && li.querySelectorAll("button.mv");
    (b && (!b[focus.btn].disabled ? b[focus.btn] : b[1 - focus.btn]))?.focus({ preventScroll: true });
  }
  if (reduced() || !Object.keys(was).length) return;
  const rows = [...ol.querySelectorAll("li")], grow = [];
  for (const li of rows) {
    const o = was[li.dataset.k]; if (!o) continue;
    const dy = o.top - li.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) li.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 200, easing: EASE });
    if (o.w !== li.style.getPropertyValue("--w")) { grow.push([li, li.style.getPropertyValue("--w")]); li.style.setProperty("--w", o.w); }
  }
  if (grow.length) { ol.offsetWidth; requestAnimationFrame(() => grow.forEach(([li, w]) => li.style.setProperty("--w", w))); }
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
    b.onclick = () => { if (key !== state.shown) state.fade = 250; state.shown = key; closeCard(false); renderMaps(); rescore(); dirty(); };
    box.append(b);
  }
}
function move(r, d) {
  [state.order[r], state.order[r + d]] = [state.order[r + d], state.order[r]];
  renderRanking({ row: r + d, btn: d < 0 ? 0 : 1 }); rescore(); dirty();
}
function toggle(k) {
  const was = state.order.indexOf(k); state.order.splice(was, 1);
  if (state.off.has(k)) { state.off.delete(k); state.order.splice(active().length, 0, k); } // back on: last of the active ones
  else { state.off.add(k); state.order.push(k); }
  renderRanking(); rescore(); dirty();
  $("#ranking").querySelectorAll("li")[state.order.indexOf(k)].querySelector("input").focus();
}
function dirty() {
  const same = state.drawnWith === JSON.stringify([weights(), +$("#count").value]);
  $("#draw").disabled = !state.ready || same || $("#draw").classList.contains("busy");
  if (!$("#draw").classList.contains("busy")) $("#draw").textContent = state.ready ? "Dessiner mes provinces" : "Chargement des données…";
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
// Crossfade: the old pixels are copied onto a canvas laid over the map, the new map is drawn underneath, the copy fades out.
let ghostAnim = null;
function snapshot() {
  const cv = $("#map"), g = $("#ghost"); if (!state.painted) return false;
  g.width = cv.width; g.height = cv.height; const c = g.getContext("2d");
  c.fillStyle = "#fff"; c.fillRect(0, 0, g.width, g.height); // opaque, so the new map cannot show through outside the old one
  c.globalAlpha = +getComputedStyle(cv).opacity; c.drawImage(cv, 0, 0); // the busy dim is baked in: the fade starts exactly from what was on screen
  ghostAnim?.cancel(); g.style.opacity = 1; g.hidden = false; return true;
}
function fadeGhost(ms) {
  const g = $("#ghost"), from = +g.style.opacity || 1;
  ghostAnim?.cancel(); ghostAnim = g.animate([{ opacity: from }, { opacity: 0 }], { duration: ms, easing: EASE, fill: "forwards" });
  const a = ghostAnim; a.onfinish = () => { if (ghostAnim === a) { g.hidden = true; ghostAnim = null; } };
}
// The big score counts from its old value to the new one (only the end value stays in the page once it stops).
let countRaf = 0;
function showScore(to, ms) {
  const el = $("#scoreBig"), from = state.score; state.score = to; cancelAnimationFrame(countRaf);
  if (!Number.isFinite(to)) { el.textContent = "–"; return; }
  if (!Number.isFinite(from) || reduced() || !ms || from === to) { el.textContent = fr(to, 2); return; }
  const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / ms); el.textContent = fr(from + (to - from) * (1 - Math.pow(1 - k, 3)), 2);
    if (k < 1) countRaf = requestAnimationFrame(step); else el.textContent = fr(to, 2); };
  countRaf = requestAnimationFrame(step);
}
async function rescore() {
  if (!state.ready) return;
  const shown = state.shown, mine = shown === "mine";
  const r = await ask({ type: "score", weights: weights(), keys: [mine ? REF : shown], mine: mine ? state.mine.lab : undefined });
  if (shown !== state.shown) return; // another map was picked meanwhile
  for (const key of Object.keys(r.out)) state.maps[key] = { ...state.maps[key], ...r.out[key] };
  const m = state.maps[shown], ref = state.maps[REF];
  $("#scoreLabel").textContent = `Score : ${mapInfo(shown)[2].toLowerCase()}`;
  const ms = state.fade, snap = ms && snapshot(); state.fade = 0;
  if (state.reveal) { state.reveal = false; $("#map").classList.remove("fresh"); } // the dim ends as the new map goes in
  // The score from 0 to 1: of the links that a distance-only cut with as many provinces leaves outside (worker.js, baseline),
  // the share this map keeps inside. 0 = no better than plain geography, 1 = every link kept. Fair whatever the number of provinces.
  const fair = (x) => (x.score - x.base) / (100 - x.base);
  showScore(fair(m), ms ? 500 : 300);
  $("#scoreRef").textContent = mine ? `Régions actuelles, avec votre classement : ${fr(fair(ref), 2)}` : "";
  renderCard(); draw();
  if (snap) { const t = reduced() ? Math.min(ms, 150) : ms; fadeGhost(t); $("#legend").animate([{ opacity: 0 }, { opacity: 1 }], { duration: t, easing: EASE }); }
}

$("#count").oninput = () => { $("#countOut").textContent = $("#count").value; dirty(); };
$("#draw").onclick = async () => {
  const target = +$("#count").value, key = JSON.stringify([weights(), target]);
  $("#map").classList.add("fresh");
  $("#draw").disabled = true; $("#draw").classList.add("busy"); $("#draw").textContent = "Calcul en cours…"; $("#status").textContent = "Dessin en cours…";
  const t0 = performance.now();
  const r = await ask({ type: "draw", weights: weights(), target });
  closeCard(false); state.mine = { lab: r.lab, names: r.names, score: r.score };
  state.maps.mine = state.mine; state.drawnWith = key; state.shown = "mine"; renderMaps();
  $("#status").textContent = (r.k === target ? `${r.k} provinces` : `${r.k} provinces, le plus proche de ${target} que l’algorithme ait donné`) +
    ` en ${((performance.now() - t0) / 1000).toFixed(0)} s.`;
  $("#draw").classList.remove("busy");
  state.fade = 400; state.reveal = true;
  await rescore(); dirty();
  if (matchMedia("(max-width: 899px)").matches) $("#map").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};

// ---- legend ----
if (SUBSTACK_URL) $("#howto").href = SUBSTACK_URL; else $("#howto").addEventListener("click", (e) => e.preventDefault());


// ---- map ----
// The view is the part of the map on screen: its top-left corner (ox, oy) in grid pixels and the zoom z (1 = all of France).
// The colours are painted once per change onto an off-screen W×H canvas (paintColours); render() then only composites it,
// draws the lines and the names for the current view, so panning and zooming stay cheap.
const ZMAX = 8, view = { z: 1, ox: 0, oy: 0 };
const zoomed = () => view.z > 1;
function clampView() {
  const { width: W, height: H } = state.meta;
  view.z = Math.min(ZMAX, Math.max(1, view.z)); if (view.z < 1.015) view.z = 1;
  view.ox = Math.min(Math.max(view.ox, 0), W - W / view.z); view.oy = Math.min(Math.max(view.oy, 0), H - H / view.z);
}
// Centre of each commune's pixels, worked out once.
function centres() {
  if (state.centres) return state.centres;
  const { width: W, height: H, n } = state.meta, px = state.pixels, x = new Float64Array(n), y = new Float64Array(n), c = new Uint32Array(n);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const a = px[j * W + i]; if (a) { x[a - 1] += i + .5; y[a - 1] += j + .5; c[a - 1]++; } }
  for (let i = 0; i < n; i++) if (c[i]) { x[i] /= c[i]; y[i] /= c[i]; }
  return (state.centres = { x, y, n: c });
}
// Towns of 1 000 people or more, biggest first, each at the centre of its pixels; a big city sits on its dot of the background map when there is one.
function towns() {
  if (state.towns) return state.towns;
  if (!state.people || !state.bgDone || !state.pixels) return null;
  const c = centres(), P = state.people, codes = state.meta.codes, dots = state.background?.c || [], used = new Set();
  // Paris, Lyon and Marseille come as arrondissements, each named after the city: one town each, its people summed, placed at their weighted centre.
  const city = (k) => (k.startsWith("751") ? "Paris" : k.startsWith("6938") ? "Lyon" : /^132(0|1)/.test(k) ? "Marseille" : null), groups = new Map(), list = [];
  for (let i = 0; i < P.length; i++) {
    if (!c.n[i]) continue; const g = city(codes[i]);
    if (!g) { if (P[i] >= 1000) list.push({ i, p: P[i], x: c.x[i], y: c.y[i] }); continue; }
    const o = groups.get(g) || (groups.set(g, { i, p: 0, x: 0, y: 0, top: 0 }), groups.get(g));
    o.p += P[i]; o.x += c.x[i] * P[i]; o.y += c.y[i] * P[i]; if (P[i] > o.top) { o.top = P[i]; o.i = i; }
  }
  for (const o of groups.values()) if (o.p) list.push({ i: o.i, p: o.p, x: o.x / o.p, y: o.y / o.p });
  list.sort((a, b) => b.p - a.p);
  const n = list.length, x = new Float32Array(n), y = new Float32Array(n), r = new Float32Array(n), pop = new Float32Array(n);
  list.forEach((o, t) => {
    x[t] = o.x; y[t] = o.y; pop[t] = o.p; let best = -1, bd = 16;
    dots.forEach((d, k) => { const dd = (d[0] - o.x) ** 2 + (d[1] - o.y) ** 2; if (dd < bd && !used.has(k)) { bd = dd; best = k; } });
    if (best >= 0) { used.add(best); x[t] = dots[best][0]; y[t] = dots[best][1]; r[t] = [1.8, 2.6, 3.6][dots[best][2]]; }
  });
  return (state.towns = { i: Int32Array.from(list.map((o) => o.i)), x, y, r, pop });
}
// Smallest town named at a given zoom: big cities from about 2×, 10 000 and more from about 4×, then smaller ones as there is room.
const townMin = (z) => (z < 1.9 ? Infinity : z < 3.8 ? 50000 : z < 5.5 ? 20000 : z < 7.2 ? 10000 : 5000);
// Four sizes of town, so the eye sees the hierarchy: 100 000+, 50 000+, 20 000+, smaller. Size, weight, ink and dot all step down together.
const townTier = (pop) => (pop >= 100000 ? 0 : pop >= 50000 ? 1 : pop >= 20000 ? 2 : 3);
const TIER = [{ fs: 12.5, wt: 600, ink: "#161616", dot: 2.6 }, { fs: 11.5, wt: 600, ink: "#262626", dot: 2.1 }, { fs: 10.5, wt: 400, ink: "#333", dot: 1.8 }, { fs: 9.5, wt: 400, ink: "#555", dot: 1.4 }];

// Province borders as segments along the pixel edges, worked out once per map (a line keeps its width at any zoom).
// Middle of each province's area (pixel centre), worked out once per map. Zoomed in, a province's name goes there,
// so it no longer sits on its capital and the capital gets its own town name.
const midCache = new WeakMap();
function middles(lab, U) {
  let g = midCache.get(lab); if (g) return g;
  const px = state.pixels, W = state.meta.width, sx = new Float64Array(U), sy = new Float64Array(U), n = new Float64Array(U);
  for (let k = 0; k < px.length; k++) { const a = px[k]; if (!a) continue; const u = lab[a - 1]; sx[u] += k % W; sy[u] += (k / W) | 0; n[u]++; }
  g = { x: Array.from(sx, (v, u) => v / n[u] + .5), y: Array.from(sy, (v, u) => v / n[u] + .5), n };
  midCache.set(lab, g); return g;
}
const geomCache = new WeakMap();
function geometry(lab) {
  let g = geomCache.get(lab); if (g) return g;
  const { width: W, height: H } = state.meta, px = state.pixels, seg = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = px[y * W + x]; if (!a) continue;
    const rt = x + 1 < W ? px[y * W + x + 1] : 0, dn = y + 1 < H ? px[(y + 1) * W + x] : 0;
    if (rt && lab[rt - 1] !== lab[a - 1]) seg.push(x + 1, y, x + 1, y + 1);
    if (dn && lab[dn - 1] !== lab[a - 1]) seg.push(x, y + 1, x + 1, y + 1);
  }
  geomCache.set(lab, (g = Float32Array.from(seg))); return g;
}
function paintColours(m, cls, sel) {
  const { width: W, height: H } = state.meta, px = state.pixels;
  let c = state.col;
  if (!c) { const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const ctx = cv.getContext("2d"); c = state.col = { cv, ctx, img: ctx.createImageData(W, H) }; }
  const d = c.img.data; // outside France stays transparent
  for (let i = 0; i < W * H; i++) {
    const a = px[i]; if (!a) continue;
    const u = m.lab[a - 1], f = FILL[cls[u]] || NODATA, o = 4 * i, k = u === sel ? .8 : 1; // the province whose card is open is a little darker
    d[o] = f[0] * k; d[o + 1] = f[1] * k; d[o + 2] = f[2] * k; d[o + 3] = 255;
  }
  c.ctx.putImageData(c.img, 0, 0);
}

function draw() {
  const m = state.maps[state.shown]; if (!m?.lab || !m.names) return;
  const U = m.names.length, cv = $("#map");
  const sc = classes(m.names.map((p) => p.score)), cls = m.names.map((p) => sc.of(p.score));
  $("#legend").innerHTML = sc.labels.map((t, i) => `<li><i style="background:${CLASS_COLOURS[sc.idx[i]]}"></i>${t}</li>`).join("") + (cls.includes(-1) ? `<li><i style="background:#e8e8e8"></i>sans donnée</li>` : "");
  paintColours(m, cls, state.sel?.key === state.shown ? state.sel.u : -1);
  state.cur = { m, cls }; render();
  const [, , title, unit] = mapInfo(state.shown);
  $("#mapTitle").textContent = `${title} : ${U} ${unit}`;
  state.painted = true;
  if (cv.classList.contains("waiting")) { cv.classList.remove("waiting"); $("#loading").classList.add("done"); }
  cv.setAttribute("aria-label", `${title} : la France en ${U} ${unit}, colorées selon leur indice de cohésion`);
}

const textW = new Map();
function render() {
  const cur = state.cur; if (!cur || !state.col) return;
  const { m, cls } = cur, { width: W, height: H } = state.meta, cv = $("#map"), ctx = cv.getContext("2d");
  clampView();
  const z = view.z, ox = view.ox, oy = view.oy;
  // All of France: the W×H backing store as before. Zoomed in: the size on screen × devicePixelRatio, so text and lines stay sharp.
  const cssW = Math.max(240, cv.clientWidth), BW = z > 1 ? Math.min(3200, Math.round(cssW * devicePixelRatio)) : W, BH = Math.round(BW * H / W);
  if (cv.width !== BW || cv.height !== BH) { cv.width = BW; cv.height = BH; }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, BW, BH);
  const u = BW / cssW, S = BW * z / W, small = cv.clientWidth < 560, px1 = (n) => n * u;
  // colours: smoothed while a grid pixel is smaller than a screen pixel (shrinking), crisp squares (nearest neighbour) once it is bigger
  ctx.imageSmoothingEnabled = S < 1; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(state.col.cv, ox, oy, W / z, H / z, 0, 0, BW, BH);
  // order: roads (only over land), province borders, city dots, labels. Lines are drawn in grid units, widths given in screen px.
  ctx.setTransform(S, 0, 0, S, -ox * S, -oy * S);
  const w = (css) => css * u / S, bg = state.background;
  const trace = (list) => { ctx.beginPath(); for (const l of list) { ctx.moveTo(l[0], l[1]); for (let j = 2; j < l.length; j += 2) ctx.lineTo(l[j], l[j + 1]); } ctx.stroke(); };
  if (bg) {
    ctx.save(); ctx.globalCompositeOperation = "source-atop"; ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = `rgba(43,43,43,${small ? .25 : .4})`; ctx.lineWidth = w(.45); trace(bg.p);
    ctx.strokeStyle = `rgba(43,43,43,${small ? .5 : .7})`; ctx.lineWidth = w(.9); trace(bg.a);
    ctx.restore();
  }
  const seg = geometry(m.lab), x1 = ox + W / z + 1, y1 = oy + H / z + 1;
  ctx.strokeStyle = `rgb(${BORDER})`; ctx.lineWidth = w(1); ctx.lineCap = "square"; ctx.beginPath();
  for (let j = 0; j < seg.length; j += 4) if (seg[j] >= ox - 1 && seg[j] <= x1 && seg[j + 1] >= oy - 1 && seg[j + 1] <= y1) { ctx.moveTo(seg[j], seg[j + 1]); ctx.lineTo(seg[j + 2], seg[j + 3]); }
  ctx.stroke();
  if (bg) {
    ctx.fillStyle = "#fff"; ctx.strokeStyle = INK; ctx.lineWidth = w(.9);
    for (const [x, y, sz] of bg.c) { ctx.beginPath(); ctx.arc(x, y, w([1.8, 2.6, 3.6][sz] * (small ? .8 : 1)), 0, 7); ctx.fill(); ctx.stroke(); }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // labels: every province gets its name, biggest first. A name that would overlap is moved (up, down, aside) to a free spot;
  // if none is free it is still written, smaller, up to 50 provinces; beyond (départements) it is left out. Hover or click always gives the name.
  // Names only on the map: population and the rest are in the card on hover.
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round";
  const placed = [], hit = (r) => placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
  const fn = (wt, s) => `${wt} ${px1(s)}px ${FONT}`, cen = centres(), shown = new Set();
  for (const q of m.names.map((_, i) => i).sort((a, b) => m.names[b].people - m.names[a].people)) {
    const p = m.names[q], i = p.seat, mid = z >= 1.9 && middles(m.lab, m.names.length); if (mid ? !mid.n[q] : !cen.n[i]) continue;
    const x0 = ((mid ? mid.x[q] : cen.x[i]) - ox) * S, y0 = ((mid ? mid.y[q] : cen.y[i]) - oy) * S, dark = cls[q] === 0 || cls[q] === 4;
    if (z > 1 && (x0 < -px1(40) || x0 > BW + px1(40) || y0 < -px1(20) || y0 > BH + px1(20))) continue; // anchor out of view
    let done = null;
    for (const scale of [1, .8]) {
      const nameS = (small ? 10.5 : 13) * scale;
      ctx.font = fn(700, nameS); const wn = ctx.measureText(p.name).width;
      const half = wn / 2 + px1(4);
      for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const x = Math.min(Math.max(x0 + dx * (half + px1(2)), half), BW - half), y = Math.min(Math.max(y0 + dy * px1(nameS + 4), px1(nameS + 2)), BH - px1(small ? 9.5 * scale + 16 : 12 * scale + 16));
        const wd = half - px1(2.5), r = [x - wd, y - px1(nameS), x + wd, y + px1(2)];
        if (!hit(r)) { done = { x, y, r, nameS }; break; }
      }
      if (done || scale < 1 || m.names.length > 50) break;
    }
    if (!done) { if (m.names.length > 50) continue; // forced (fits nowhere): the small size at its own spot
      done = { x: x0, y: y0, r: [0, 0, 0, 0], nameS: (small ? 10.5 : 13) * .8 }; }
    placed.push(done.r); shown.add(p.name);
    ctx.fillStyle = dark ? "#fff" : INK; ctx.strokeStyle = dark ? "rgba(18,18,18,.9)" : "rgba(255,255,255,.92)"; ctx.lineWidth = px1(dark ? 2.5 : 3);  // white names get a dark halo, as on the poster
    ctx.font = fn(700, done.nameS); ctx.strokeText(p.name, done.x, done.y); ctx.fillText(p.name, done.x, done.y);
  }
  // towns: lighter and smaller than the provinces' names, a small dot beside each. The biggest first; one that would overlap anything is dropped.
  const T = z >= 1.9 && towns();
  if (T) {
    const min = townMin(z), names = state.meta.label, list = [];
    if (textW.size > 6000) textW.clear();
    for (let t = 0; t < T.i.length && list.length < 400; t++) {
      const i = T.i[t], pop = T.pop[t]; if (pop < min) break;
      const x = (T.x[t] - ox) * S, y = (T.y[t] - oy) * S; if (x < 0 || y < 0 || x > BW || y > BH) continue;
      const tr = TIER[townTier(pop)], fs = px1(tr.fs * (small ? .92 : 1)), r = T.r[t] ? px1(T.r[t] * (small ? .8 : 1)) : px1(tr.dot);
      const key = tr.wt + "|" + fs + names[i]; let wt = textW.get(key); if (wt === undefined) { ctx.font = `${tr.wt} ${fs}px ${FONT}`; textW.set(key, (wt = ctx.measureText(names[i]).width)); }
      const gx = px1(7), gy = px1(4); // breathing room around each name: fewer names, easier to read
      for (const side of [1, -1]) {
        const tx = x + side * (r + px1(3)), q = side > 0 ? [x - r - px1(1), y - fs * .6, tx + wt + px1(2), y + fs * .6] : [tx - wt - px1(2), y - fs * .6, x + r + px1(1), y + fs * .6];
        if (q[0] < 0 || q[2] > BW || q[1] < 0 || q[3] > BH || hit(q)) continue;
        placed.push([q[0] - gx, q[1] - gy, q[2] + gx, q[3] + gy]); list.push({ x, y, tx, side, r, own: !T.r[t], name: names[i], tr, fs }); break;
      }
    }
    ctx.textBaseline = "middle"; ctx.lineWidth = px1(2.4);
    for (const t of list) {
      if (t.own) { ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, 7); ctx.fillStyle = "#3a3a3a"; ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = px1(.8); ctx.fill(); ctx.stroke(); ctx.lineWidth = px1(2.4); }
      ctx.textAlign = t.side > 0 ? "left" : "right"; ctx.font = `${t.tr.wt} ${t.fs}px ${FONT}`;
      ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.fillStyle = t.tr.ink;
      ctx.strokeText(t.name, t.tx, t.y); ctx.fillText(t.name, t.tx, t.y);
    }
  }
}

// ---- zoom and pan ----
// Wheel and pinch zoom towards the pointer; a drag moves the map; the buttons and keys do the same without a pointer.
// Wheel zoom eases towards its target on requestAnimationFrame; drag and pinch follow the fingers at once.
let anim = null, raf = 0, lastT = 0;
const kick = () => { if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(frame); } };
function frame(t) {
  raf = 0; const { width: W, height: H } = state.meta; let more = false;
  if (anim?.tween) { // back to all of France: 250 ms ease-out
    const k = Math.min(1, (t - anim.t0) / 250), e = 1 - Math.pow(1 - k, 3);
    view.z = Math.exp(Math.log(anim.z0) * (1 - e)); view.ox = anim.ox0 * (1 - e); view.oy = anim.oy0 * (1 - e);
    if (k < 1) more = true; else anim = null;
  } else if (anim) {
    const dt = Math.min(50, t - lastT); lastT = t;
    view.z *= Math.pow(anim.tz / view.z, 1 - Math.exp(-dt / 60));
    if (Math.abs(Math.log(anim.tz / view.z)) < .004) view.z = anim.tz; else more = true;
    view.ox = anim.gx - anim.fx * W / view.z; view.oy = anim.gy - anim.fy * H / view.z;
    if (!more) anim = null;
  }
  render(); syncZoomUi(); if (more) kick();
}
// factor around the point (fx, fy) of the frame, each 0..1; the map point under it stays under it
function zoomBy(factor, fx = .5, fy = .5) {
  if (!state.meta) return;
  const { width: W, height: H } = state.meta, tz = Math.min(ZMAX, Math.max(1, (anim && !anim.tween ? anim.tz : view.z) * factor));
  const gx = view.ox + fx * W / view.z, gy = view.oy + fy * H / view.z;
  if (reduced()) { anim = null; view.ox = gx - fx * W / tz; view.oy = gy - fy * H / tz; view.z = tz; kick(); return; }
  anim = { gx, gy, fx, fy, tz }; kick();
}
function resetView() {
  if (!zoomed()) return;
  if (reduced()) { anim = null; view.z = 1; view.ox = view.oy = 0; kick(); return; }
  anim = { tween: true, t0: performance.now(), z0: view.z, ox0: view.ox, oy0: view.oy }; kick();
}
function syncZoomUi() {
  const cv = $("#map"), z = anim && !anim.tween ? anim.tz : view.z;
  cv.classList.toggle("zoomed", zoomed()); $("#zreset").hidden = !zoomed();
  $("#zin").disabled = z >= ZMAX - .01; $("#zout").disabled = !zoomed() && !(anim && anim.tz > 1);
}
$("#zin").onclick = () => zoomBy(1.6); $("#zout").onclick = () => zoomBy(1 / 1.6); $("#zreset").onclick = resetView;
const frameAt = (e) => { const b = $("#map").getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; };
$("#map").addEventListener("wheel", (e) => {
  if (!state.meta || !state.pixels) return;
  if (e.deltaY > 0 && !zoomed() && !(anim && anim.tz > 1)) return; // all of France already: the page scrolls
  e.preventDefault();
  zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1) * (e.ctrlKey ? .01 : .0022)), ...frameAt(e));
}, { passive: false });
// pointers: one pointer drags (once zoomed in), two pinch. A move of more than a few px is a drag, not a click.
const pts = new Map(); let pinch = null, moved = false, startAt = null;
const panBy = (dx, dy) => { const b = $("#map").getBoundingClientRect(), { width: W, height: H } = state.meta; view.ox -= dx / b.width * W / view.z; view.oy -= dy / b.height * H / view.z; };
$("#map").addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 1) { moved = false; startAt = { x: e.clientX, y: e.clientY }; }
  if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; moved = true; }
  anim = null; $("#map").setPointerCapture?.(e.pointerId);
});
function onMove(e) {
  const p = pts.get(e.pointerId); if (!p || !state.meta) return showTip(e); // nothing pressed: hover
  if (pts.size >= 2 && pinch) {
    p.x = e.clientX; p.y = e.clientY; const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const bx = $("#map").getBoundingClientRect(), { width: W, height: H } = state.meta;
    const gx = view.ox + (pinch.x - bx.left) / bx.width * W / view.z, gy = view.oy + (pinch.y - bx.top) / bx.height * H / view.z;
    view.z = Math.min(ZMAX, Math.max(1, view.z * d / pinch.d)); // the point between the fingers follows them
    view.ox = gx - (mx - bx.left) / bx.width * W / view.z; view.oy = gy - (my - bx.top) / bx.height * H / view.z;
    pinch = { d, x: mx, y: my }; tip.hidden = true; kick(); return;
  }
  if (!zoomed()) { p.x = e.clientX; p.y = e.clientY; return showTip(e); }
  if (!moved && Math.hypot(e.clientX - startAt.x, e.clientY - startAt.y) < 6) return;
  moved = true; tip.hidden = true; $("#map").classList.add("dragging");
  panBy(e.clientX - p.x, e.clientY - p.y); p.x = e.clientX; p.y = e.clientY; kick();
}
const release = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) $("#map").classList.remove("dragging"); };
$("#map").addEventListener("pointerup", release); $("#map").addEventListener("pointercancel", release);
$("#map").addEventListener("keydown", (e) => {
  const k = e.key, v = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
  if (k === "+" || k === "=") zoomBy(1.6); else if (k === "-" || k === "_") zoomBy(1 / 1.6); else if (k === "0") resetView();
  else if (v && zoomed()) { anim = null; view.ox += v[0] * state.meta.width / view.z * .2; view.oy += v[1] * state.meta.height / view.z * .2; kick(); } else return;
  e.preventDefault();
});

// hover (mouse) or click/tap: name, population and score of the province under the pointer
const tip = $("#tip");
// the commune pixel under the pointer, through the zoom: 0 outside France
function pixelAt(e) {
  const { width: W, height: H } = state.meta, [fx, fy] = frameAt(e);
  const x = Math.floor(view.ox + fx * W / view.z), y = Math.floor(view.oy + fy * H / view.z);
  return x >= 0 && y >= 0 && x < W && y < H ? state.pixels[y * W + x] : 0;
}
function showTip(e) {
  const m = state.maps[state.shown], cv = $("#map"); if (!m?.names || !m.lab || !state.pixels) return;
  const a = pixelAt(e);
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
$("#map").addEventListener("pointermove", onMove);
$("#map").addEventListener("click", (e) => { // a click or tap opens the details card of the province under the pointer
  if (moved) { moved = false; return; } // it was a drag or a pinch
  const m = state.maps[state.shown]; if (!m?.names || !m.lab || !state.pixels) return;
  const a = pixelAt(e);
  if (!a) return closeCard();
  tip.hidden = true; openCard(m.lab[a - 1], e);
});
$("#map").addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") tip.hidden = true; });
let lastW = 0;
new ResizeObserver(() => { const w = $("#map").clientWidth; if (Math.abs(w - lastW) > 8) { lastW = w; render(); } }).observe($("#map"));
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
  state.meta = await (await fetch("data/meta.json?v=20261220v")).json();
  const our = state.meta.our_weights;
  state.order = Object.keys(our).sort((a, b) => our[b] - our[a]); state.ourOrder = [...state.order];
  renderRanking(); renderPresets(); renderMaps(); dirty();
  const gz = async (f) => new Response((await fetch(`data/${f}`)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  { const cv = $("#map"); cv.width = state.meta.width; cv.height = state.meta.height; } // reserves the map's space
  state.pixels = new Uint16Array(await gz(state.meta.files.pixels.file));
  { const cv = $("#map"), ctx = cv.getContext("2d"), img = ctx.createImageData(cv.width, cv.height), px = state.pixels; // France as a pale silhouette while the rest loads
    for (let i = 0; i < px.length; i++) if (px[i]) { img.data.set([232, 232, 232, 255], 4 * i); }
    ctx.putImageData(img, 0, 0); cv.classList.add("waiting"); $("#loading").classList.add("silhouette"); state.painted = true; state.fade = 300; }
  fetch("data/background.json.gz").then(async (r) => { state.background = JSON.parse(new TextDecoder().decode(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())); draw(); }).catch(() => {}).finally(() => { state.bgDone = true; render(); });
  gz(state.meta.files.people.file).then((b) => { state.people = new Float32Array(b); render(); }).catch(() => {}); // commune populations, for the town names when zoomed in
  for (const [key, f] of Object.entries(fixedMaps(state.meta.codes))) state.maps[key] = { lab: f.lab };
  for (const key of ["v2", "lisnard"]) state.maps[key] = { lab: new Int32Array(await gz(state.meta.maps[key].file)) };
  startMine(); renderMaps(); renderCard();
  $("#status").textContent = "Chargement des huit couches (environ 12 Mo)…";
  worker.postMessage({ type: "init" });
})();
