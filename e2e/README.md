# Workbench browser test

From the repository root, use a Node.js version supported by Vite and run:

```sh
npm ci
npx playwright install chromium --only-shell
npm run test:e2e
```

On Linux runners that need Chromium system libraries, use `npx playwright install --with-deps chromium --only-shell` during environment setup.

To use an existing Chromium executable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` and skip the browser download.

The test builds the production bundle and starts Vite preview on `127.0.0.1:4173`. It runs the seeded Events overview query, checks both pages of retained rows against the downloaded CSV and JSONL, then reloads and checks the original receipt. It uses local demo data.
