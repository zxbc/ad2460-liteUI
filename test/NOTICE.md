# Test fixtures — game modules

`fx.js` and `dom.js` used by the fx-path harnesses (`run-test.cjs`,
`run-frame-test.cjs`) are **AD2460's own client JavaScript modules**, fetched
from the live site (`https://www.ad2460.com/javascript/fx.js`, `.../dom.js`)
by `fetch-fixtures.cjs`.

They are copyright the game's operator and are intentionally **not committed**
to this repository (see `.gitignore`). Run:

```bash
node test/fetch-fixtures.cjs
```

to download them locally before running the harnesses. This repo itself
contains no game assets — only the userscript, docs, and test scaffolding.