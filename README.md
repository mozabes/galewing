# Galewing

Vertical toon shmup with a storybook look. One full stage: "Windward Vale" (sea, coast,
village, river forest, highlands, sea of clouds), midboss THISTLEDOWN, boss ARK HALCYON.
Raymarched toon world plus SDF actors. Chrome/Edge only (WebGPU).

Lives at `~/Yggdrasil/Projects/ygg-games/galewing`, public repo [mozabes/galewing](https://github.com/mozabes/galewing).

Runs on [ygg-engine](../../ygg-engine) (`file:../../ygg-engine`): clone it beside `ygg-games/`
and `npm run build` it first.

```bash
npm install
npm run dev        # http://localhost:5184 (also on the LAN)
npm run typecheck
npm run build
```

## Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Move | Arrows / WASD | LS / D-pad |
| Shoot | Z / J / Space | A / RT |
| Focus | Shift | X / LT / LB |
| Gale bomb | X / K | B / RB |
| Pause | Esc / P | Start |

## Scripts

Headless helpers drive `window.__gale` against the running dev server
(Chromium with `--use-angle=vulkan`, via puppeteer-core):

- `scripts/shots.mjs` screenshots
- `scripts/playthrough.mjs` autopilot full run
- `scripts/bench.mjs` GPU ms per frame

## Layout

`src/game.ts` fixed 60 Hz sim, `src/level.ts` stage timeline, `src/boss.ts` boss,
`src/audio.ts` synth SFX and music, `src/shaders/` world/edges/actors/composite.
See `../CLAUDE.md`.

Live: https://mozabes.github.io/galewing/ (GitHub Pages, deployed by `.github/workflows/pages.yml`).
