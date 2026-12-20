// The v2 method, ported from Python (layers.py, runs.py, communities.clean, layers.scores_pct).
// Used by worker.js in the browser and by check.mjs in Node (which compares it with the Python numbers).
// Leiden = networkanalysis-ts, the TypeScript port of the Leiden authors' own Java code (CWTS).

export const LAYERS = ["commuting", "moving", "roads", "trains", "alliances", "friends", "school", "votes"];

// ---- data: meta.json + gzipped little-endian arrays; getBuffer(file) returns the decompressed ArrayBuffer ----
export async function loadData(meta, getBuffer) {
  const T = { int32: Int32Array, float32: Float32Array, uint16: Uint16Array };
  const get = async (f) => new T[f.type](await getBuffer(f.file));
  const D = { meta, n: meta.n, layers: {} };
  for (const k of LAYERS) {
    const [a, b, v] = await Promise.all(meta.files[k].map(get));
    D.layers[k] = { a, b, v, self: meta.flows_with_self.includes(k) };
  }
  [D.adjA, D.adjB] = await Promise.all(meta.files.adj.map(get));
  D.people = await get(meta.files.people);
  [D.mg, D.mc, D.mp] = await Promise.all(meta.files.members.map(get));
  D.W = await get(meta.files.friends_W);
  D.cd = await get(meta.files.friends_dep);
  D.voteRows = await get(meta.files.vote_rows);
  D.voteW = await get(meta.files.vote_w);
  D.voteS = await get(meta.files.vote_s);
  if (meta.insee) { // census 2023 counts (one row of n per column) and Filosofi means, see web_insee.py
    const I = meta.insee, c = new Uint32Array(await getBuffer(I.counts.file)), m = new Float32Array(await getBuffer(I.means.file));
    D.insee = { c: {}, med: m.subarray(0, D.n), pov: m.subarray(D.n, 2 * D.n) };
    I.columns.forEach((name, i) => (D.insee.c[name] = c.subarray(i * D.n, (i + 1) * D.n)));
  }
  D.maps = {};
  for (const [key, m] of Object.entries(meta.maps)) D.maps[key] = { names: m.names, lab: await get(m) };
  return D;
}

// ---- graph: every layer as row-normalised shares on one shared list of commune pairs (Data8.network) ----
export function buildGraph(D) {
  const n = D.n, key = new Map(), lo = [], hi = [];
  for (const k of LAYERS) {
    const { a, b, v } = D.layers[k];
    for (let t = 0; t < a.length; t++) {
      if (a[t] === b[t] || !(v[t] > 0)) continue;
      const x = Math.min(a[t], b[t]), y = Math.max(a[t], b[t]), h = x * n + y;
      if (!key.has(h)) { key.set(h, lo.length); lo.push(x); hi.push(y); }
    }
  }
  const E = lo.length, tmp = new Float64Array(E), parts = {};
  for (const k of LAYERS) {
    const { a, b, v } = D.layers[k], rs = new Float64Array(n), used = [];
    for (let t = 0; t < a.length; t++) {
      if (a[t] === b[t] || !(v[t] > 0)) continue; // zero links (no shared body...) count for nothing, as in Python
      const e = key.get(Math.min(a[t], b[t]) * n + Math.max(a[t], b[t]));
      if (tmp[e] === 0) used.push(e);
      tmp[e] += v[t]; rs[a[t]] += v[t]; rs[b[t]] += v[t];
    }
    const eid = Int32Array.from(used), toLo = new Float64Array(eid.length), toHi = new Float64Array(eid.length);
    eid.forEach((e, q) => { toLo[q] = tmp[e] / rs[lo[e]]; toHi[q] = tmp[e] / rs[hi[e]]; tmp[e] = 0; });
    parts[k] = { eid, toLo, toHi, has: rs.map((s) => (s > 0 ? 1 : 0)) };
  }
  // CSR layout for the Leiden network: each pair sits in both its communes' rows
  const deg = new Int32Array(n + 1);
  for (let e = 0; e < E; e++) { deg[lo[e] + 1]++; deg[hi[e] + 1]++; }
  for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
  const fill = deg.slice(0, n), neighbors = new Int32Array(2 * E), slotLo = new Int32Array(E), slotHi = new Int32Array(E);
  for (let e = 0; e < E; e++) {
    slotLo[e] = fill[lo[e]]++; neighbors[slotLo[e]] = hi[e];
    slotHi[e] = fill[hi[e]]++; neighbors[slotHi[e]] = lo[e];
  }
  // each commune's say grows with its people, but only as the square root (a city 100 times bigger has 10 times more say):
  // big flows count more, so the drawn maps keep more people's links inside, and Paris still cannot swallow the rest.
  // Test 2026-12-20 (owner: "yes run the test", "it seems ok"): the 0-to-1 score rises at 13, 22, 29, 47 and 96 provinces.
  const say = Float64Array.from(D.people, (p) => Math.sqrt(Math.max(p, 1))), mean = say.reduce((x, y) => x + y, 0) / n;
  for (let i = 0; i < n; i++) say[i] /= mean;
  return { n, E, lo: Int32Array.from(lo), hi: Int32Array.from(hi), parts, first: deg, neighbors, slotLo, slotHi, say };
}

// weighted sum; a layer a commune has no link in is left out of its sum (weights rescaled), times the commune's say, then made symmetric
export function edgeWeights(G, weights) {
  const have = new Float64Array(G.n), w = new Float64Array(G.E);
  for (const k of LAYERS) { const h = G.parts[k].has; for (let i = 0; i < G.n; i++) have[i] += weights[k] * h[i]; }
  for (const k of LAYERS) {
    const { eid, toLo, toHi } = G.parts[k], wk = weights[k];
    if (!wk) continue;
    for (let q = 0; q < eid.length; q++) {
      const e = eid[q];
      w[e] += wk * (G.say[G.lo[e]] * toLo[q] / have[G.lo[e]] + G.say[G.hi[e]] * toHi[q] / have[G.hi[e]]);
    }
  }
  return w;
}

export function network(NA, G, w) {
  if (w.includes(0)) return sparseNetwork(NA, G, w);
  const ew = new Float64Array(2 * G.E);
  for (let e = 0; e < G.E; e++) { ew[G.slotLo[e]] = w[e]; ew[G.slotHi[e]] = w[e]; }
  return new NA.Network({ nNodes: G.n, setNodeWeightsToTotalEdgeWeights: true, firstNeighborIndices: Array.from(G.first),
    neighbors: Array.from(G.neighbors), edgeWeights: Array.from(ew), checkIntegrity: false });
}

// Same network without the pairs whose weight is 0 (a layer switched off, or pairs only linked in off layers): Leiden
// then skips them, which makes sparse cases (e.g. votes alone) much faster. Neighbour order is kept.
function sparseNetwork(NA, G, w) {
  const n = G.n, first = new Int32Array(n + 1), nb = [], ew = [];
  const slotW = new Float64Array(2 * G.E);
  for (let e = 0; e < G.E; e++) { slotW[G.slotLo[e]] = w[e]; slotW[G.slotHi[e]] = w[e]; }
  for (let i = 0; i < n; i++) {
    for (let s = G.first[i]; s < G.first[i + 1]; s++) if (slotW[s] > 0) { nb.push(G.neighbors[s]); ew.push(slotW[s]); }
    first[i + 1] = nb.length;
  }
  return new NA.Network({ nNodes: n, setNodeWeightsToTotalEdgeWeights: true, firstNeighborIndices: Array.from(first),
    neighbors: nb, edgeWeights: ew, checkIntegrity: false });
}

// one Leiden run, modularity at resolution gamma (gamma 1 = v2's setting). Two iterations, not "until stable":
// 1 s instead of 3 s, same 29 provinces with our ranking, score 84.28 instead of 84.33 (notes.md, 2026-12-19)
export function leiden(NA, net, gamma, seed, iterations = 2) {
  const alg = new NA.LeidenAlgorithm();
  alg.initializeBasedOnResolutionAndNIterationsAndRandomnessAndRandom(gamma / net.getTotalNodeWeight(), iterations, 0.01, new NA.Random(seed));
  const cl = new NA.Clustering({ nNodes: net.getNNodes() });
  alg.improveClustering(net, cl);
  return Int32Array.from(cl.getClusters());
}

// ---- clean-up as communities.clean: each province keeps its biggest piece (people); cut-off pieces join a neighbour ----
function factorize(lab) {
  const m = new Map(); return Int32Array.from(lab, (x) => { if (!m.has(x)) m.set(x, m.size); return m.get(x); });
}
function pieces(D, lab) {
  const n = D.n, parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < D.adjA.length; t++) {
    const a = D.adjA[t], b = D.adjB[t];
    if (lab[a] === lab[b]) { const x = find(a), y = find(b); if (x !== y) parent[x] = y; }
  }
  return Int32Array.from({ length: n }, (_, i) => find(i));
}
// `free` (optional): communes with no link in the active layers. They get one shared label that never owns a province,
// so the same fix_pieces loop hands them to the neighbouring province they touch most (instead of one tiny province each).
export function clean(D, raw, free = null) {
  let orphan = -1;
  if (free) { raw = Int32Array.from(raw); orphan = Math.max(...raw) + 1; for (let i = 0; i < raw.length; i++) if (free[i]) raw[i] = orphan; }
  const lab = factorize(raw), n = D.n;
  if (free) { const f = free.indexOf(1); orphan = f < 0 ? -1 : lab[f]; }
  let piece = pieces(D, lab);
  const pp = new Map();
  for (let i = 0; i < n; i++) pp.set(piece[i], (pp.get(piece[i]) || 0) + D.people[i] + 1e-6);
  const main = new Map(); // label -> its biggest piece
  for (let i = 0; i < n; i++) { if (lab[i] === orphan) continue; const m = main.get(lab[i]); if (m === undefined || pp.get(piece[i]) > pp.get(m)) main.set(lab[i], piece[i]); }
  const capOf = new Map(); for (let i = 0; i < n; i++) if (main.get(lab[i]) === piece[i] && !capOf.has(lab[i])) capOf.set(lab[i], i);
  const caps = [...capOf.values()];
  for (let round = 0; round < 1000; round++) { // fix_pieces
    piece = pieces(D, lab);
    const good = new Set(caps.map((c) => piece[c]));
    const votes = new Map(); // bad piece -> Map(label -> edges)
    let bad = 0;
    for (let i = 0; i < n; i++) if (!good.has(piece[i])) bad++;
    if (!bad) break;
    for (let t = 0; t < D.adjA.length; t++) for (const [r, c] of [[D.adjA[t], D.adjB[t]], [D.adjB[t], D.adjA[t]]]) {
      if (good.has(piece[r]) && !good.has(piece[c])) continue;
      if (!good.has(piece[r]) && good.has(piece[c])) {
        const v = votes.get(piece[r]) || new Map(); v.set(lab[c], (v.get(lab[c]) || 0) + 1); votes.set(piece[r], v);
      }
    }
    if (!votes.size) break;
    const best = new Map();
    for (const [p, v] of votes) best.set(p, [...v].sort((x, y) => y[1] - x[1])[0][0]);
    for (let i = 0; i < n; i++) if (best.has(piece[i])) lab[i] = best.get(piece[i]);
  }
  return factorize(lab);
}

// ---- real provinces only: one under `minPeople` is merged into the province it shares most adjacent pairs with ----
export function merge(D, lab, minPeople) {
  lab = Int32Array.from(lab);
  for (let round = 0; round < 500; round++) {
    const U = Math.max(...lab) + 1, pop = new Float64Array(U), touch = Array.from({ length: U }, () => new Map());
    for (let i = 0; i < D.n; i++) pop[lab[i]] += D.people[i];
    for (let t = 0; t < D.adjA.length; t++) {
      const a = lab[D.adjA[t]], b = lab[D.adjB[t]]; if (a === b) continue;
      touch[a].set(b, (touch[a].get(b) || 0) + 1); touch[b].set(a, (touch[b].get(a) || 0) + 1);
    }
    let small = -1;
    for (let u = 0; u < U; u++) if (pop[u] < minPeople && touch[u].size && (small < 0 || pop[u] < pop[small])) small = u;
    if (small < 0) break;
    const into = [...touch[small]].sort((x, y) => y[1] - x[1])[0][0];
    for (let i = 0; i < D.n; i++) if (lab[i] === small) lab[i] = into;
  }
  return factorize(lab);
}

// ---- score as layers.scores_pct: per province, each layer's share of links kept inside (votes: how alike), in %,
// weighted (a layer a province lacks is left out); the map's score = mean over provinces ----
export function score(D, lab, weights) {
  const U = Math.max(...lab) + 1, res = {};
  const nan = () => new Float64Array(U).fill(NaN);
  for (const k of ["commuting", "moving", "school", "roads", "trains"]) {
    const { a, b, v } = D.layers[k], ins = new Float64Array(U), tot = new Float64Array(U);
    const add = (o, d, x) => { tot[lab[o]] += x; if (lab[o] === lab[d]) ins[lab[o]] += x; };
    for (let t = 0; t < a.length; t++) { add(a[t], b[t], v[t]); if (!D.layers[k].self) add(b[t], a[t], v[t]); }
    res[k] = Float64Array.from(ins, (x, u) => (tot[u] > 0 ? x / tot[u] : NaN));
  }
  { // alliances: each member's people, times the share of its group's people in the same province
    const same = new Map(), total = new Map(), kept = new Float64Array(U), all = new Float64Array(U);
    for (let t = 0; t < D.mg.length; t++) {
      const g = D.mg[t], u = lab[D.mc[t]], p = D.mp[t], h = g * U + u;
      same.set(h, (same.get(h) || 0) + p); total.set(g, (total.get(g) || 0) + p);
    }
    for (let t = 0; t < D.mg.length; t++) {
      const g = D.mg[t], u = lab[D.mc[t]], p = D.mp[t], tg = total.get(g);
      kept[u] += p * (tg > 0 ? same.get(g * U + u) / tg : 1); all[u] += p;
    }
    res.alliances = Float64Array.from(kept, (x, u) => (all[u] > 0 ? x / all[u] : NaN));
  }
  { // friends: départements' Facebook ties, split by where each département's people live
    const nd = Math.round(Math.sqrt(D.W.length)), S = new Float64Array(nd * U), depTot = new Float64Array(nd);
    for (let i = 0; i < D.n; i++) if (D.cd[i] >= 0) { S[D.cd[i] * U + lab[i]] += D.people[i]; depTot[D.cd[i]] += D.people[i]; }
    for (let d = 0; d < nd; d++) for (let u = 0; u < U; u++) S[d * U + u] /= Math.max(depTot[d], 1e-9);
    const rowSum = new Float64Array(nd);
    for (let d = 0; d < nd; d++) for (let e = 0; e < nd; e++) rowSum[d] += D.W[d * nd + e];
    const ins = new Float64Array(U), tot = new Float64Array(U);
    for (let d = 0; d < nd; d++) for (let e = 0; e < nd; e++) {
      const wde = D.W[d * nd + e]; if (!wde) continue;
      for (let u = 0; u < U; u++) ins[u] += S[d * U + u] * wde * S[e * U + u];
    }
    for (let d = 0; d < nd; d++) for (let u = 0; u < U; u++) tot[u] += S[d * U + u] * rowSum[d];
    res.friends = Float64Array.from(ins, (x, u) => (tot[u] > 0 ? x / tot[u] : NaN));
  }
  { // votes: 1 - average gap between each commune's vote and its province's
    const R = D.voteRows.length, C = D.voteS.length / R, prof = new Float64Array(U * C), wsum = new Float64Array(U);
    for (let r = 0; r < R; r++) { const u = lab[D.voteRows[r]], w = D.voteW[r]; wsum[u] += w; for (let c = 0; c < C; c++) prof[u * C + c] += D.voteS[r * C + c] * w; }
    for (let u = 0; u < U; u++) for (let c = 0; c < C; c++) prof[u * C + c] /= wsum[u];
    const gap = new Float64Array(U);
    for (let r = 0; r < R; r++) {
      const u = lab[D.voteRows[r]]; let g = 0;
      for (let c = 0; c < C; c++) g += Math.abs(D.voteS[r * C + c] - prof[u * C + c]);
      gap[u] += (g / 2) * D.voteW[r];
    }
    res.votes = Float64Array.from(gap, (x, u) => (wsum[u] > 0 ? 1 - x / wsum[u] : NaN));
  }
  const province = new Float64Array(U);
  for (let u = 0; u < U; u++) {
    let s = 0, w = 0;
    for (const k of LAYERS) if (!Number.isNaN(res[k][u])) { s += 100 * res[k][u] * weights[k]; w += weights[k]; }
    province[u] = s / w;
  }
  const ok = province.filter((x) => !Number.isNaN(x)); // a province with no link at all in the active layers has no score
  const mean = ok.reduce((x, y) => x + y, 0) / ok.length;
  const layers = {}; for (const k of LAYERS) layers[k] = Array.from(res[k], (x) => 100 * x);
  return { mean, province: Array.from(province), layers };
}

// ---- fair comparison: "dumb" maps with the same number of provinces, blobs of nearby communes cut by distance only
// (k-means on the communes' centres, then made whole by clean). A map's score minus theirs = what it gains over plain geography. ----
export function centresFromPixels(D, px, W) {
  const n = D.n, sx = new Float64Array(n), sy = new Float64Array(n), c = new Float64Array(n), X = new Float64Array(n), Y = new Float64Array(n), has = new Uint8Array(n);
  for (let k = 0; k < px.length; k++) { const a = px[k]; if (a) { sx[a - 1] += k % W; sy[a - 1] += (k / W) | 0; c[a - 1]++; } }
  for (let i = 0; i < n; i++) if (c[i]) { X[i] = sx[i] / c[i]; Y[i] = sy[i] / c[i]; has[i] = 1; }
  for (let r = 0, left = 1; r < 50 && left; r++) { left = 0; // a commune too small for a pixel takes a neighbour's place
    for (let t = 0; t < D.adjA.length; t++) { const a = D.adjA[t], b = D.adjB[t];
      if (!has[a] && has[b]) { X[a] = X[b]; Y[a] = Y[b]; has[a] = 1; } else if (!has[b] && has[a]) { X[b] = X[a]; Y[b] = Y[a]; has[b] = 1; } else if (!has[a] || !has[b]) left = 1; } }
  return { X, Y };
}
export function blobs(D, P, k, seed) {
  const { X, Y } = P, n = D.n; let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const cx = [], cy = [], d2 = new Float64Array(n).fill(Infinity), f = (rnd() * n) | 0; cx.push(X[f]); cy.push(Y[f]);
  while (cx.length < k) { // k-means++ start
    let tot = 0; const lx = cx[cx.length - 1], ly = cy[cy.length - 1];
    for (let i = 0; i < n; i++) { const d = (X[i] - lx) ** 2 + (Y[i] - ly) ** 2; if (d < d2[i]) d2[i] = d; tot += d2[i]; }
    let r = rnd() * tot, i = 0; for (; i < n - 1; i++) { r -= d2[i]; if (r <= 0) break; } cx.push(X[i]); cy.push(Y[i]);
  }
  const lab = new Int32Array(n);
  for (let it = 0; it < 40; it++) {
    for (let i = 0; i < n; i++) { let b = 0, bd = Infinity; for (let j = 0; j < k; j++) { const d = (X[i] - cx[j]) ** 2 + (Y[i] - cy[j]) ** 2; if (d < bd) { bd = d; b = j; } } lab[i] = b; }
    const ax = new Float64Array(k), ay = new Float64Array(k), m = new Float64Array(k);
    for (let i = 0; i < n; i++) { ax[lab[i]] += X[i]; ay[lab[i]] += Y[i]; m[lab[i]]++; }
    for (let j = 0; j < k; j++) if (m[j]) { cx[j] = ax[j] / m[j]; cy[j] = ay[j] / m[j]; }
  }
  return clean(D, lab);
}

// ---- province statistics: counts are summed per province then divided (exact); the two Filosofi figures cannot be
// summed, so they are the mean of the communes where Insee publishes them, weighted by population ----
export function provinceStats(D, lab, U) {
  const I = D.insee; if (!I) return null;
  const sum = {}; for (const k of Object.keys(I.c)) sum[k] = new Float64Array(U);
  const med = new Float64Array(U), pov = new Float64Array(U), wm = new Float64Array(U), wp = new Float64Array(U);
  for (let i = 0; i < D.n; i++) {
    const u = lab[i]; for (const k in sum) sum[k][u] += I.c[k][i];
    const p = I.c.pop[i];
    if (I.med[i] === I.med[i]) { med[u] += I.med[i] * p; wm[u] += p; }
    if (I.pov[i] === I.pov[i]) { pov[u] += I.pov[i] * p; wp[u] += p; }
  }
  const pc = (a, b) => (b > 0 ? 100 * a / b : NaN);
  return Array.from({ length: U }, (_, u) => {
    const x = (k) => sum[k][u], jobs = ["managers", "inter", "clerical", "workers", "craft", "farmers"].map((k) => x(k)), nj = jobs.reduce((a, b) => a + b, 0);
    const homes = x("owners") + x("tenants") + x("free"), trips = x("t_none") + x("t_walk") + x("t_bike") + x("t_moto") + x("t_car") + x("t_pt");
    return {
      income: wm[u] > 0 ? med[u] / wm[u] : NaN, poverty: wp[u] > 0 ? pov[u] / wp[u] : NaN, povertyCover: pc(wp[u], x("pop")),
      unemployed: pc(x("unemployed"), x("active_15_64")), graduates: pc(x("bac3_4") + x("bac5p"), x("educ_den")),
      jobs: jobs.map((j) => pc(j, nj)), // managers, intermediate, clerical/service, manual, craftsmen, farmers
      over65: pc(x("age_65_79") + x("age_80p"), x("pop")), owners: pc(x("owners"), homes), social: pc(x("social"), homes),
      car: pc(x("t_car"), trips), transit: pc(x("t_pt"), trips),
    };
  });
}

// ---- province names: its biggest city (Paris, Lyon, Marseille: all arrondissements together) ----
export function provinceNames(D, lab) {
  // a city = its arrondissements for Paris, Lyon, Marseille, else the commune itself (several communes share a name)
  const label = D.meta.label, codes = D.meta.codes, PLM = ["751", "6938", "132"];
  const cityKey = (i) => PLM.find((p) => codes[i].startsWith(p)) || codes[i];
  const city = new Map();
  for (let i = 0; i < D.n; i++) city.set(cityKey(i), (city.get(cityKey(i)) || 0) + D.people[i]);
  const U = Math.max(...lab) + 1, best = new Array(U).fill(-1), people = new Float64Array(U);
  for (let i = 0; i < D.n; i++) {
    const u = lab[i]; people[u] += D.people[i];
    if (best[u] < 0 || city.get(cityKey(i)) > city.get(cityKey(best[u]))) best[u] = i;
  }
  return best.map((i, u) => ({ name: label[i], seat: i, people: people[u] }));
}

// ---- a map with about `target` provinces: one Leiden run per try, moving the zoom knob (gamma) ----
// With our ranking the number of provinces grows like gamma^0.7 (gamma 0.25: 11, 1: 29, 3: 60), so the first
// guess is usually off by a few; then the knob is moved along that curve, or between the two closest tries.
export function drawProvinces(NA, D, G, weights, target, seed = 1, progress = () => {}) {
  const ew = edgeWeights(G, weights), net = network(NA, G, ew), tried = [], A = 0.7;
  const linked = new Uint8Array(G.n); // a commune with a positive-weight link in at least one active layer
  for (let e = 0; e < G.E; e++) if (ew[e] > 0) { linked[G.lo[e]] = 1; linked[G.hi[e]] = 1; }
  const floor = 0.15 * D.people.reduce((a, b) => a + b, 0) / target; // a province smaller than this is a crumb, not a province
  const free = linked.includes(0) ? Uint8Array.from(linked, (x) => 1 - x) : null;
  let gamma = Math.pow(target / 29, 1 / A);
  for (let t = 0; t < 8; t++) {
    const lab = merge(D, clean(D, leiden(NA, net, gamma, seed), free), floor), k = Math.max(...lab) + 1;
    tried.push({ gamma, k, lab }); progress({ tries: tried.length, gamma, k });
    if (k === target) break;
    const below = tried.filter((x) => x.k < target).sort((x, y) => y.gamma - x.gamma)[0];
    const above = tried.filter((x) => x.k > target).sort((x, y) => x.gamma - y.gamma)[0];
    if (below && above) {
      if (above.gamma / below.gamma < 1.01) break;
      const f = (Math.log(target) - Math.log(below.k)) / (Math.log(above.k) - Math.log(below.k));
      gamma = Math.exp(Math.log(below.gamma) + f * (Math.log(above.gamma) - Math.log(below.gamma)));
    } else gamma *= Math.pow(target / k, 1 / A);
  }
  tried.sort((x, y) => Math.abs(x.k - target) - Math.abs(y.k - target));
  tried[0].tries = tried.length; return tried[0];
}
