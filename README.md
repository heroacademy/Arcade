# Hero Academy Arcade

A buildless static arcade with 20 original browser games and 8 imported MIT-licensed retro games and Neon Bay, a desktop WebGL driving game, a searchable catalogue, category filters, local favourites, random selection, sandboxed player, full-screen control and visible per-game licence and source credits. No runtime game backend, paid API, external media or required account.

Run `npm test` with Node 22. Run `npm run serve` to preview `dist/` locally. Original starter code uses MIT (brand identity excluded); see ADMISSION.md for the mandatory third-party review policy.

## Hosting
GitHub Pages is the intended production host. In Settings > Pages select GitHub Actions as the source. The `pages.yml` workflow validates the catalogue and games before publishing `dist/`. Run the workflow manually if the first deployment ran before Pages was enabled.

Custom domain: `arcade.heroacademy.app`. Set this in GitHub Pages settings (not just a CNAME file). Verify the organisation owns the domain in GitHub; then change the existing Cloudflare DNS record to a DNS-only CNAME pointing to `heroacademy.github.io`. Verify the GitHub Pages deployment and HTTPS before removing the previous Cloudflare Pages deployment. Do not switch DNS before claiming the domain at GitHub.

The central Hero Academy account and points system is not connected yet. Never pass account tokens into imported game frames. Advanced third-party ports remain unpublished until reviewed. Physical-device accessibility and browser rendering tests remain outstanding. Automated validation checks structure, not actual legal provenance.

## Installable arcade
Manifest and service worker enable home-screen installation on supported Android/iOS browsers. Original first-party games can be cached individually or together; third-party games remain in opaque-origin sandboxed frames and are online-only. First-party original game frames use same-origin sandbox permissions to enable service-worker caching; never grant this to imported games. Cache storage may be evicted. Desktop-only games still require appropriate input and GPU. Deep links use `?game=ID`. The official downloads directory is link-only; it never hosts installers or ROMs. No native store apps or separate individual PWA manifests yet.

New original strategy/simulation games: Kingdom Builder, City Planner, Frontier Kingdoms, Runway Approach and Robot Street Rumble. These are small original browser games, not ports of the named commercial titles.

## Experimental local-ROM handheld
`retro.html` provides a sandboxed Gameboy.js player with touch, keyboard and standard gamepad controls for original monochrome Game Boy ROMs. MIT upstream notice and exact original bundle are retained. No commercial ROMs or BIOS are bundled; files stay local. Session RAM only. Other consoles and physical-device tests remain outstanding.

The experimental Mega Drive / Genesis player uses the MIT mdcore WASM build pinned at 3db92517338179ea7797af1559255ccecaffb237. The original bytes are embedded to avoid network access within the opaque-origin sandbox. Local ROM selection, touch/keyboard controls and session-only save states; audio and real-device compatibility remain outstanding.
