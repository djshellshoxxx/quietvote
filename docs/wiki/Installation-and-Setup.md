# Installation and Setup

## Try the hosted demo

Open <https://djshellshoxxx.github.io/quietvote/>. No installation or account is required. The demo uses fictional data in the browser and is not for real votes.

## Run locally

The demo is static HTML, CSS, and JavaScript; it has no build step or backend. From the repository root, start Python's built-in HTTP server:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Visit <http://127.0.0.1:8000/>. To serve only the demo directory, run:

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory demo/site
```

## Run browser checks

Use Node.js 24 and npm:

```sh
npm ci --prefix demo --ignore-scripts
node demo/node_modules/playwright/cli.js install chromium
npm test --prefix demo
```

If Linux reports missing browser libraries, install Playwright's Chromium system dependencies and rerun the checks. The test server binds to loopback and the browser checks reject external/API requests.

## Publishing

The current GitHub Pages source is `main` at the repository root. The root [`index.html`](https://github.com/djshellshoxxx/quietvote/blob/main/index.html) redirects to the nested demo. The `demo-pages.yml` workflow checks behavior; GitHub's Pages publisher deploys the branch separately. See [`demo/README.md`](https://github.com/djshellshoxxx/quietvote/blob/main/demo/README.md) for the tested update and rollback process.

[Project guides](Home.md) · [Circuit Drift Labs](https://djshellshoxxx.github.io/circuitdriftlabs/) · [Source repository](https://github.com/djshellshoxxx/quietvote)
