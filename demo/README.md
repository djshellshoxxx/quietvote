# QuietVote interactive demo

This directory contains a standalone concept demo for the QuietVote GitHub
Pages site. It illustrates the voting experience with fictional sample data.
Choices and changes exist only in the current page's memory; reloading the page
starts over. There is no election API, account service, cryptographic ballot
processing, or real election behind this demo.

The demo does not establish ballot secrecy, eligibility, duplicate-vote
prevention, receipt authenticity, or election integrity. It is suitable for
exploring the interface, not conducting a real decision. Publishing these files
does not deploy or merge the implementation candidate in pull request #71.

## Files

- `site/` is the complete static demo. HTML, CSS, and JavaScript are served
  directly; no application build or backend is required.
- `../index.html` sends the Pages homepage to `demo/site/` with a zero-second
  redirect and a visible fallback link. The demo has one maintained copy.
- `tests/demo.test.cjs` exercises the demo in Chromium.
- `package.json` and `package-lock.json` pin the browser-testing dependencies.
- `../.github/workflows/demo-pages.yml` runs browser checks; it does not publish.

## Preview locally

From the repository root, serve the publishing layout with Python 3:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://localhost:8000/` and follow the automatic redirect to
`http://localhost:8000/demo/site/`. To preview only the demo files, use
`python3 -m http.server 8000 --bind 127.0.0.1 --directory demo/site` instead.
The site loads its assets locally; no remote fonts, analytics, or election
servers are needed.

## Run the browser checks

With Node.js 24 and npm installed, run these commands from the repository root:

```sh
npm ci --prefix demo --ignore-scripts
node demo/node_modules/playwright/cli.js install chromium
npm test --prefix demo
```

The tests start their own local HTTP server. On a Linux machine missing browser
system dependencies, use `install --with-deps chromium` instead of
`install chromium`.

## Capture documentation screenshots

From the repository root, after installing the dependencies and Chromium above:

```sh
node demo/scripts/capture-screenshots.cjs
```

The script opens the locally checked-out demo, reviews a fictional ballot, and
writes the overview and ballot images to `docs/assets/`. Set
`QV_DEMO_CHROMIUM` to use an existing Chromium executable.

## Publish to GitHub Pages

The existing repository configuration is **Deploy from a branch**, using
`main` and **/(root)**. The [Pages build job](https://github.com/djshellshoxxx/quietvote/actions/runs/46628658940/job/142577053470)
verified checkout of `main`, Jekyll source `.`, and inclusion of
`demo/site/index.html` with its assets. Keep this publishing source; no settings
change, personal token, or repository secret is needed for demo updates.

The homepage <https://djshellshoxxx.github.io/quietvote/> redirects to the demo
at <https://djshellshoxxx.github.io/quietvote/demo/site/>. The repository-root
redirect prevents GitHub's branch build from using the project README as the
homepage. The browser checks exercise the homepage and the nested demo path.

For an update, open a pull request and merge it only after the **QuietVote demo
checks / Test demo** job passes for the exact source to be merged. That workflow
runs when the root redirect, demo, or workflow changes in a pull request or on
`main`, and can also be run manually. Its actions are pinned to exact commits
and its only repository permission is `contents: read`.

After merging, GitHub's separate **pages build and deployment** workflow
publishes the branch source. It runs independently of the browser checks and
does not wait for a successful main-branch test job. This is why passing checks
before merge is required. Do not add a second custom Pages deployment workflow:
competing publishers can replace the homepage with different artifacts.

Treat an update as published only after the Pages deployment succeeds and both
the homepage redirect and the live demo have been checked. To roll back a later
update, revert its commit through a tested pull request, merge it, and verify
the resulting Pages deployment. Removing all demo files does not by itself
unpublish an already deployed website; unpublishing is a separate operation in
the repository's Pages settings.
