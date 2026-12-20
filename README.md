# Dessinez vos propres provinces

Page en ligne : https://kimzed.github.io/provinces/

Les 34 788 communes de France regroupées selon leurs liens réels. Classez les liens, choisissez le nombre de provinces : la page relance la détection de communautés (Leiden) dans le navigateur et redessine la carte.

Sources : Insee (trajets domicile-travail, déménagements, trajets domicile-école), IGN (BD TOPO, ROUTE 500), SNCF, Île-de-France Mobilités et réseaux régionaux (GTFS), BANATIC 2026, Meta Social Connectedness Index, ministère de l'Intérieur (présidentielle 2022), communes Etalab 2025.

Calcul : [networkanalysis-ts](https://github.com/CWTSLeiden/networkanalysis-ts) (MIT). Typographie : Lato (SIL Open Font License, `fonts/OFL-Lato.txt`).

## Cartes fixes et classements prêts à l’emploi (v2)

- Régions actuelles (13), régions d’avant 2016 (22) et départements (96) : calculés dans `fixed.js` à partir des deux premiers caractères du code de chaque commune ; chacun est noté avec le classement choisi. Lisnard : `data/map_lisnard.bin.gz`. Mélenchon : les 13 écorégions de la carte montrée par LFI en juillet 2026 (reproduite dans La Grande Conversation, 26 août 2026, p. 2), départements entiers, dans `fixed.js` ; pas un découpage arrêté.
- Classements (les autres liens sont décochés) : **Économie** = trajets domicile-travail, intercommunalités, routes, trains ; **Humain** = amitiés, déménagements, trajets domicile-école, votes ; **Transports** = trains, routes, trajets domicile-travail.

## Chiffres par province (v2)

Un clic sur une province ouvre une fiche : revenus, emploi, population, logement et trajets, avec la valeur de la France. Données : Insee, recensement 2023 et Filosofi 2023 (`data/insee_counts.bin.gz`, `data/insee_means.bin.gz`, produits par `web_insee.py` dans le dépôt 30-map-challenge). Les parts sont exactes (somme des effectifs puis division) ; le niveau de vie médian et le taux de pauvreté ne se somment pas : moyenne des communes où l’Insee les publie, pondérée par la population (pauvreté : communes de 2 000 habitants et plus).
