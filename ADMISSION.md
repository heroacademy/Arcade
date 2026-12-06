# Mandatory game intake checklist

1. Identify upstream repo and immutable revision, original creator, SPDX code licence, complete notices and exact licence evidence. Check dependencies, images, fonts, music, sounds and maps individually. Reject missing or unclear rights and paid/proprietary dependencies.
2. Build a pinned revision to local static files. No server, external iframe, paid API, remote assets, account requirement or runtime downloads. Keep corresponding source and build instructions where required; archive source locally for every third-party title.
3. Review source and all asset provenance; check trackers, network access, storage, browser permissions, age suitability, trademark and content concerns. Test with external network blocked. Check keyboard, touch and supported browser/device claims. Record manual evidence.
4. Add a complete record to catalogue.json and sync catalogue.js. Required third-party fields include upstreamRevision, assetEvidence, reviewEvidence, modifications and local sourceArchive. Keep full licence(s) and notices in dist/licenses/<game>/; credit exact upstream URL. Admission permission states why redistribution is permitted and the conditions fulfilled. The validator only checks structure and local files, not truth of evidence.
5. Open a review PR, get human approval, then deploy. No bulk importing based only on repository-level licence. Never add unreviewed candidates to the public catalogue.

## Candidate backlog (not cleared)
- 2048 — https://github.com/gabrielecirulli/2048 — upstream MIT notice exists; asset review required.
- Simon Tatham's Portable Puzzle Collection — https://www.chiark.greenend.org.uk/~sgtatham/puzzles/
- Widelands — https://github.com/widelands/widelands
- OpenTTD — https://github.com/OpenTTD/OpenTTD
- Overdrive City — https://github.com/appleweiping/overdrive-city
- Warzone 2100 — https://github.com/Warzone2100/warzone2100
- SuperTuxKart — https://github.com/supertuxkart/stk-code
- Freeciv — https://github.com/freeciv/freeciv
- Micropolis — https://github.com/commercial-game-sources/micropolis_core

Original commercial Settlers II and GTA II are excluded absent explicit redistribution permission for all game files. Freeware is not sufficient.
