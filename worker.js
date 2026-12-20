// Loads the data once, then draws provinces and scores maps on request, off the page's main thread.
import * as NA from "./vendor/networkanalysis.js?v=20261220w";
import * as E from "./engine.js?v=20261220w";
import { fixedMaps } from "./fixed.js?v=20261220w";

let D, G, P; const blobCache = new Map(); // k -> 5 distance-only maps with k provinces
const gunzip = async (file) =>
  new Response((await fetch(`data/${file}`)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();

const describe = (lab, weights, official) => { // official: names of fixed maps (regions, départements), else the biggest city
  const s = E.score(D, lab, weights);
  const st = E.provinceStats(D, lab, Math.max(...lab) + 1);
  const names = E.provinceNames(D, lab).map((p, u) => ({ ...p, name: official ? official[u] : p.name, score: s.province[u],
    work: s.layers.commuting[u], stats: st && st[u] })); // work: share of the province's workers who work inside it
  return { score: s.mean, names };
};
const baseline = (lab, weights) => { // mean score of 5 distance-only maps with as many provinces as `lab`
  const k = Math.max(...lab) + 1;
  if (!blobCache.has(k)) blobCache.set(k, [1, 2, 3, 4, 5].map((i) => E.blobs(D, P, k, i * 7919)));
  return blobCache.get(k).reduce((t, b) => t + E.score(D, b, weights).mean, 0) / 5;
};

onmessage = async ({ data: m }) => {
  if (m.type === "init") {
    const meta = await (await fetch("data/meta.json?v=20261220w")).json();
    D = await E.loadData(meta, gunzip);
    D.official = {}; // regions, pre-2016 regions, départements: from the commune codes
    for (const [key, f] of Object.entries(fixedMaps(meta.codes))) { D.maps[key] = { lab: f.lab }; D.official[key] = f.names; }
    postMessage({ type: "status", text: "Building the network…" });
    G = E.buildGraph(D);
    P = E.centresFromPixels(D, new Uint16Array(await gunzip(meta.files.pixels.file)), meta.width);
    postMessage({ type: "ready", france: E.provinceStats(D, new Int32Array(D.n), 1)?.[0] });
  } else if (m.type === "score") { // the reference maps under the visitor's ranking
    const out = {};
    for (const key of m.keys) out[key] = describe(D.maps[key].lab, m.weights, D.official[key]);
    if (m.mine) out.mine = describe(m.mine, m.weights);
    for (const key of m.keys) out[key].base = baseline(D.maps[key].lab, m.weights);
    if (m.mine) out.mine.base = baseline(m.mine, m.weights);
    postMessage({ type: "scores", id: m.id, out });
  } else if (m.type === "draw") {
    const r = E.drawProvinces(NA, D, G, m.weights, m.target, 1, (p) => postMessage({ type: "progress", ...p }));
    postMessage({ type: "drawn", id: m.id, lab: r.lab, k: r.k, ...describe(r.lab, m.weights) }, [r.lab.buffer]);
  }
};
