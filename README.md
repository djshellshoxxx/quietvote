# QuietVote

<a href="https://djshellshoxxx.github.io/circuitdriftlabs/"><img src="demo/site/assets/cdl-mark.svg" alt="Circuit Drift Labs" width="48" height="48"></a>

**Private, verifiable decision-making for voluntary groups — an experimental project exploring how groups can make decisions with clear rules and auditable outcomes.**

> **Experimental concept demo — not for real votes.** The live demo uses fictional sample data in the browser. It has no election service, accounts, ballot encryption, or cryptographic verification. QuietVote has not selected or independently reviewed a production voting protocol.

## Try the demo

- [Open the live QuietVote demo](https://djshellshoxxx.github.io/quietvote/)
- [Read the project specifications](docs/SPEC-INDEX.md)
- [View the GitHub Wiki](https://github.com/djshellshoxxx/quietvote/wiki)
- [Visit Circuit Drift Labs](https://djshellshoxxx.github.io/circuitdriftlabs/)

The demo lets you explore fictional decisions, review and record a temporary sample choice, see illustrative tallies, filter and search decisions, and create a temporary decision. Changes exist only in the current page and reset when it reloads. No vote is sent to a server.

## Screenshots

Screenshots were captured from the Pages-ready demo at desktop size. All names, decisions, choices, and results shown are fictional.

![QuietVote overview with sample decisions](docs/assets/quietvote-demo-overview.png)

*The demo overview: fictional sample decisions, a local-only walkthrough, and an explicit experimental label.*

![QuietVote sample ballot](docs/assets/quietvote-demo-ballot.png)

*The ballot flow is illustrative. Review the fictional choice before recording it in the in-memory sample tally.*

## Run locally

The Pages demo is static HTML, CSS, and JavaScript. It requires no build step, account, or backend.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open <http://127.0.0.1:8000/>. The repository homepage redirects to `demo/site/`. To serve the demo directly, run:

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory demo/site
```

## Test the demo

Browser checks use Node.js 24 and Playwright. From the repository root:

```sh
npm ci --prefix demo --ignore-scripts
node demo/node_modules/playwright/cli.js install chromium
npm test --prefix demo
```

The checks cover the published root redirect, demo-only behavior, ballot review/record/edit flow, sample-result views, filtering and search, safe text rendering, reset/reload behavior, dialog keyboard access, and narrow mobile layouts. On Linux, install the browser system dependencies if needed; see [demo setup](demo/README.md).

## What this project is today

The default `main` branch is a **specification and concept-demo framework**, not an operational election product. The live demo has a self-contained browser interface with these exploratory behaviors:

- Browse three fictional group decisions and filter by status.
- Search decision questions and ballot options.
- Review and record a sample choice, then inspect the illustrative tally.
- Create a temporary decision with validated options.
- Reset or reload to discard all demo changes.
- Use the interface with keyboard navigation and narrow mobile viewports.

The separate experimental application under [draft PR #71](https://github.com/djshellshoxxx/quietvote/pull/71) is not deployed by the demo or included in `main`. It remains subject to outstanding hosted checks and review. Neither the demo nor draft application should be used for real, consequential, or legally binding elections.

## Product direction and architecture

QuietVote explores decision-making for cooperatives, member associations, unions, collectives, clubs, and online communities. Candidate design topics include membership and eligibility, ballot privacy, tally verification, governance rules, accessibility, and hosted or self-hosted operation. Those are research and specification topics; they are not claims that the current demo implements those capabilities.

The demo is served from GitHub Pages as static files in `demo/site/`. It has no build pipeline or backend. The page loads local HTML/CSS/JavaScript and makes no election-service requests. See [Cryptography and Technical Design](docs/15-cryptography-and-technical-design.md) for proposed protocol components and their open questions, and [the specification index](docs/SPEC-INDEX.md) for current draft status and dependencies.

## Documentation

- [Specification index](docs/SPEC-INDEX.md)
- [Project charter](docs/00-project-charter.md)
- [Capability map](docs/01-capability-map.md)
- [Cryptography and technical design](docs/15-cryptography-and-technical-design.md)
- [Demo setup and publishing](demo/README.md)
- [Project guides](docs/wiki/Home.md)
- [GitHub Wiki](https://github.com/djshellshoxxx/quietvote/wiki)

## Circuit Drift Labs

QuietVote is part of [Circuit Drift Labs](https://djshellshoxxx.github.io/circuitdriftlabs/). The project is an early experiment; CDL affiliation is not a certification or endorsement for real-world elections.

## Contributing and licensing

Contributions should identify assumptions, tradeoffs, threat-model effects, and testable acceptance criteria. See [CONTRIBUTING.md](CONTRIBUTING.md). **No license has been selected.** Until a license is added, this repository does not grant reuse permissions.
