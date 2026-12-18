# Manual & Interactive Verification Scripts (`tests/manual/`)

Scripts in this directory require a **local graphical browser (Chrome / Edge CDP)** or a **live running server instance**, so they are intentionally separated from the headless `npm run check` CI matrix (`tests/test-*.mjs`).

| Script | Requirements | Purpose |
| :--- | :--- | :--- |
| `test-desktop-ui-e2e.mjs` | Local Chrome / Edge (CDP) | Interactive Desktop renderer UI & persistence walkthrough |
| `test-mobile-ui-e2e.mjs` | Local Chrome / Edge (CDP) | Interactive Mobile WebView UI walkthrough |
| `test-mobile-contacts-local.mjs` | Local Chrome / Edge (CDP) | Mobile local contacts & P2P drawer visual check |
| `test-mobile-polish-local.mjs` | Local Chrome / Edge (CDP) | Mobile UI layout & polish visual check |
| `test-mesh-e2e-users.mjs` | Live running server (`CFW_TEST_API`) | Live multi-user mesh connectivity stress test |
| `test-stability-live.mjs` | Live running server (`CFW_TEST_API`) | Long-running live stability soak probe |

All headless, cross-platform automated suites live directly in `tests/test-*.mjs` and are 100% registered in `scripts/cfw.mjs` (`npm run check`) and GitHub Actions CI.
