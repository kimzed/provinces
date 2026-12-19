// Loads the data once, then draws provinces and scores maps on request, off the page's main thread.
import * as NA from "./vendor/networkanalysis.js?v=20261219b";
import * as E from "./engine.js?v=20261219b";

let D, G;
const gunzip = async (file) =>
  new Response((await fetch(`data/${file}`)).body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();

const describe = (lab, weights) => {
  const s = E.score(D, lab, weights);
  const names = E.provinceNames(D, lab).map((p, u) => ({ ...p, score: s.province[u] }));
  return { score: s.mean, names };
};

onmessage = async ({ data: m }) => {
  if (m.type === "init") {
    const meta = await (await fetch("data/meta.json")).json();
    D = await E.loadData(meta, gunzip);
    postMessage({ type: "status", text: "Building the network…" });
    G = E.buildGraph(D);
    postMessage({ type: "ready" });
  } else if (m.type === "score") { // the reference maps under the visitor's ranking
    const out = {};
    for (const key of Object.keys(D.maps)) out[key] = describe(D.maps[key].lab, m.weights);
    if (m.mine) out.mine = describe(m.mine, m.weights);
    postMessage({ type: "scores", id: m.id, out });
  } else if (m.type === "draw") {
    const r = E.drawProvinces(NA, D, G, m.weights, m.target, 1, (p) => postMessage({ type: "progress", ...p }));
    postMessage({ type: "drawn", id: m.id, lab: r.lab, k: r.k, ...describe(r.lab, m.weights) }, [r.lab.buffer]);
  }
};
