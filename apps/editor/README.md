# Demo of version 2

One page to try version 2 of Vats Editor on. It saves in the browser and needs no server. The website, [`apps/web`](../web), still shows version 1.

Compile the engine first, as [its README](../../packages/engine/README.md#setup) describes. Then:

```bash
pnpm --filter vats-editor-demo serve
```

The page is at http://localhost:3300. `dist/one-file.html` holds all of it in a single file, to open on a phone or without a network.

| Command | What it does |
|---|---|
| `build:page` | Builds `dist`. |
| `serve` | Builds it and serves it. `DEMO_PORT` changes the port. |
| `test:browser` | Runs the tests of the interface, and those of version 1 against version 2. `BROWSERS=chromium,phone` limits it to those. |
| `size` | Checks the download budgets. `--parts` lists what takes the most room. |
| `speed` | Measures typing in a long page, at normal speed and on a simulated slow phone. |

Tests with `desktop` in their name need a mouse and those with `phone` a touch screen. All others run on both.
