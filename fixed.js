// Fixed reference maps, built from the commune codes in meta.json (first two characters = département):
// départements, regions before 2016 (22) and current regions (13). The département → region tables are public administrative facts.
const DEPTS = "01 Ain|02 Aisne|03 Allier|04 Alpes-de-Haute-Provence|05 Hautes-Alpes|06 Alpes-Maritimes|07 Ardèche|08 Ardennes|09 Ariège|10 Aube|11 Aude|12 Aveyron|13 Bouches-du-Rhône|14 Calvados|15 Cantal|16 Charente|17 Charente-Maritime|18 Cher|19 Corrèze|2A Corse-du-Sud|2B Haute-Corse|21 Côte-d’Or|22 Côtes-d’Armor|23 Creuse|24 Dordogne|25 Doubs|26 Drôme|27 Eure|28 Eure-et-Loir|29 Finistère|30 Gard|31 Haute-Garonne|32 Gers|33 Gironde|34 Hérault|35 Ille-et-Vilaine|36 Indre|37 Indre-et-Loire|38 Isère|39 Jura|40 Landes|41 Loir-et-Cher|42 Loire|43 Haute-Loire|44 Loire-Atlantique|45 Loiret|46 Lot|47 Lot-et-Garonne|48 Lozère|49 Maine-et-Loire|50 Manche|51 Marne|52 Haute-Marne|53 Mayenne|54 Meurthe-et-Moselle|55 Meuse|56 Morbihan|57 Moselle|58 Nièvre|59 Nord|60 Oise|61 Orne|62 Pas-de-Calais|63 Puy-de-Dôme|64 Pyrénées-Atlantiques|65 Hautes-Pyrénées|66 Pyrénées-Orientales|67 Bas-Rhin|68 Haut-Rhin|69 Rhône|70 Haute-Saône|71 Saône-et-Loire|72 Sarthe|73 Savoie|74 Haute-Savoie|75 Paris|76 Seine-Maritime|77 Seine-et-Marne|78 Yvelines|79 Deux-Sèvres|80 Somme|81 Tarn|82 Tarn-et-Garonne|83 Var|84 Vaucluse|85 Vendée|86 Vienne|87 Haute-Vienne|88 Vosges|89 Yonne|90 Territoire de Belfort|91 Essonne|92 Hauts-de-Seine|93 Seine-Saint-Denis|94 Val-de-Marne|95 Val-d’Oise";
// régions d'avant 2016 → départements
const OLD = {
  "Alsace": "67 68", "Aquitaine": "24 33 40 47 64", "Auvergne": "03 15 43 63", "Basse-Normandie": "14 50 61",
  "Bourgogne": "21 58 71 89", "Bretagne": "22 29 35 56", "Centre": "18 28 36 37 41 45", "Champagne-Ardenne": "08 10 51 52",
  "Corse": "2A 2B", "Franche-Comté": "25 39 70 90", "Haute-Normandie": "27 76", "Île-de-France": "75 77 78 91 92 93 94 95",
  "Languedoc-Roussillon": "11 30 34 48 66", "Limousin": "19 23 87", "Lorraine": "54 55 57 88",
  "Midi-Pyrénées": "09 12 31 32 46 65 81 82", "Nord-Pas-de-Calais": "59 62", "Pays de la Loire": "44 49 53 72 85",
  "Picardie": "02 60 80", "Poitou-Charentes": "16 17 79 86", "Provence-Alpes-Côte d’Azur": "04 05 06 13 83 84",
  "Rhône-Alpes": "01 07 26 38 42 69 73 74",
};
// régions actuelles → régions d'avant 2016
const NEW = {
  "Auvergne-Rhône-Alpes": ["Auvergne", "Rhône-Alpes"], "Bourgogne-Franche-Comté": ["Bourgogne", "Franche-Comté"], "Bretagne": ["Bretagne"],
  "Centre-Val de Loire": ["Centre"], "Corse": ["Corse"], "Grand Est": ["Alsace", "Champagne-Ardenne", "Lorraine"],
  "Hauts-de-France": ["Nord-Pas-de-Calais", "Picardie"], "Île-de-France": ["Île-de-France"], "Normandie": ["Basse-Normandie", "Haute-Normandie"],
  "Nouvelle-Aquitaine": ["Aquitaine", "Limousin", "Poitou-Charentes"], "Occitanie": ["Languedoc-Roussillon", "Midi-Pyrénées"],
  "Pays de la Loire": ["Pays de la Loire"], "Provence-Alpes-Côte d’Azur": ["Provence-Alpes-Côte d’Azur"],
};

// Écorégions on the map LFI showed in July 2026 (La Grande Conversation, 26 Aug 2026, p. 2), read from the map: not a final plan.
const LFI = {
  "Nord-Somme": "59 62 80", "Seine-Manche": "02 10 14 27 50 51 60 61 75 76 77 78 89 91 92 93 94 95", "Bretagne": "22 29 35 56",
  "Loire aval": "37 44 49 53 72 79 85 86", "Loire amont": "03 18 23 28 36 41 42 43 45 58 63",
  "Rhin-Meuse": "08 52 54 55 57 67 68 88", "Saône": "21 25 39 69 70 71 90", "Rhône-Isère": "01 07 13 26 38 73 74 84",
  "Dordogne-Charente": "15 16 17 19 24 46 87", "Adour-Garonne": "09 12 31 32 33 40 47 64 65 81 82",
  "Ouest méditerranéen": "11 30 34 48 66", "Est méditerranéen": "04 05 06 83", "Corse": "2A 2B",
};

// codes (meta.codes) → { depts, old, regions }, each { lab: Int32Array, names: [group name per label] }
export function fixedMaps(codes) {
  const deptName = Object.fromEntries(DEPTS.split("|").map((s) => [s.slice(0, 2), s.slice(3)]));
  const oldOf = {}; for (const [r, ds] of Object.entries(OLD)) for (const d of ds.split(" ")) oldOf[d] = r;
  const lfiOf = {}; for (const [r, ds] of Object.entries(LFI)) for (const d of ds.split(" ")) lfiOf[d] = r;
  const newOf = {}; for (const [r, olds] of Object.entries(NEW)) for (const o of olds) newOf[o] = r;
  const by = (group) => {
    const names = [], idx = new Map();
    const lab = Int32Array.from(codes, (c) => { const g = group(c.slice(0, 2)); if (!idx.has(g)) { idx.set(g, names.length); names.push(g); } return idx.get(g); });
    return { lab, names };
  };
  return { depts: by((d) => deptName[d]), old: by((d) => oldOf[d]), regions: by((d) => newOf[oldOf[d]]), melenchon: by((d) => lfiOf[d]) };
}
