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

- `site/` is the complete static website and the only directory uploaded to
  GitHub Pages. HTML, CSS, and JavaScript are served directly; no application
  build or backend is required.
- `tests/demo.test.cjs` exercises the demo in Chromium.
- `package.json` and `package-lock.json` pin the browser-testing dependencies.
- `../.github/workflows/demo-pages.yml` tests and publishes this website.

## Preview locally

From the repository root, serve the static files with Python 3:

```sh
python3 -m http.server 8000 --directory demo/site
```

Open `http://localhost:8000/`. The site loads its assets locally; no remote
fonts, analytics, or election servers are needed.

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

## Publish to GitHub Pages

The repository's **Settings → Pages → Build and deployment → Source** should be
set to **GitHub Actions**. The workflow runs browser checks when the demo or its
workflow changes in a pull request or on `main`. Only a successful `main` run
uploads `demo/site` and deploys it. The workflow can also be run manually from
the Actions tab on `main`.

The intended public URL is <https://djshellshoxxx.github.io/quietvote/>. Treat the
site as published only after the deployment job succeeds and the live URL has
been checked. Pull-request runs never receive Pages deployment permissions and
never publish a preview.

Actions are pinned to exact commits. The test job has read-only repository
access; only the deployment job receives Pages write and OIDC permissions.
No personal token or repository secret is needed. Existing `github-pages`
environment protection rules continue to apply.

To roll back a later demo update, revert its demo commit on `main` and let this
workflow test and deploy the restored files. A revert of the initial demo
addition removes the workflow itself and does not automatically unpublish an
already deployed site; unpublishing that first release is a separate operation
in the repository's Pages settings.
