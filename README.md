# DeadSplit

A [sculptr](https://github.com/QuentinJanuel/sculptr) mod in the spirit of DeadSplit, the death counter and boss attack splitter for I Wanna fangames.

- **Room**: the room you are in, the time spent there and its deaths, this session and all time.
- **Session**: deaths and play time since the game started. A restart (`R`) can count as a death.
- **Bosses**: in a game with a layout, a boss panel opens when the fight starts and splits it into attacks, with the deaths and best time of each, the way DeadSplit does.

Deaths are counted when the game's player object disappears without a room change, so they work in any game whose player the mod can find, layout or not.

## Layouts

A layout describes a game's bosses and attacks and what starts and ends each one. It is DeadSplit's `layout.xml`, converted to JSON. The mod recognises a game by a key computed from the names of its objects and scripts (`src/fingerprint.ts`), and fetches `<key>.json` from the community layouts site, [sculptr-deadsplit-layouts](https://github.com/QuentinJanuel/sculptr-deadsplit-layouts) (https://sculptr-deadsplit-layouts.pages.dev). A game without a layout still gets the room and session counters.

Some DeadSplit triggers read the game's memory, which a mod cannot do: those splits never fire, and the panel says when a boss is only partly supported. To add or fix a layout, see that repository.

## Develop

```sh
npm ci
npm run dev    # builds on change and serves dist/ on http://localhost:8083 with CORS
npm test
npm run typecheck
```

`npm run dev` builds with `.env.development`, which fetches layouts from `http://localhost:8083/layouts` and icons from `/icons`, that is from your own `public/layouts` and `public/icons` (git-ignored, so put the layouts you are testing there). To use the published ones instead, override the bases:

```sh
VITE_LAYOUTS_BASE=https://sculptr-deadsplit-layouts.pages.dev/layouts VITE_ICONS_BASE=https://sculptr-deadsplit-layouts.pages.dev/icons npm run dev
```

`npm run build` uses the published site. `scripts/layouts.ts` converts a DeadSplit `layout.xml` to JSON, and `scripts/icons.ts` points a layout's icons at real files.

## Licence

MIT. DeadSplit's layout format and the test fixtures in `scripts/fixtures` come from DeadSplit v1.0, MIT, Copyright 2017 Alexey Nikiforov a.k.a. Redire: see [NOTICE](NOTICE).
