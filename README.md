# Dessinez vos propres provinces

Page en ligne : https://kimzed.github.io/provinces/

Les 34 788 communes de France regroupées selon leurs liens réels. Classez les liens, choisissez le nombre de provinces : la page relance la détection de communautés (Leiden) dans le navigateur et redessine la carte.

Sources : Insee (trajets domicile-travail, déménagements, trajets domicile-école), IGN (BD TOPO, ROUTE 500), SNCF, Île-de-France Mobilités et réseaux régionaux (GTFS), BANATIC 2026, Meta Social Connectedness Index, ministère de l'Intérieur (présidentielle 2022), communes Etalab 2025.

Calcul : [networkanalysis-ts](https://github.com/CWTSLeiden/networkanalysis-ts) (MIT). Typographie : Lato (SIL Open Font License, `fonts/OFL-Lato.txt`).

## Cartes fixes et classements prêts à l’emploi (v2)

- Régions actuelles (13), régions d’avant 2016 (22) et départements (96) : calculés dans `fixed.js` à partir des deux premiers caractères du code de chaque commune ; chacun est noté avec le classement choisi. Lisnard : `data/map_lisnard.bin.gz`. Mélenchon : bouton désactivé, la carte n’est pas dans les données.
- Classements (les autres liens sont décochés) : **Économie** = trajets domicile-travail, intercommunalités, routes, trains ; **Humain** = amitiés, déménagements, trajets domicile-école, votes ; **Transports** = trains, routes, trajets domicile-travail.
