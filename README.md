# QuietVote

<a href="https://djshellshoxxx.github.io/circuitdriftlabs/"><img src="demo/site/assets/cdl-mark.svg" alt="Circuit Drift Labs" width="48" height="48"></a>

**Software artwork:** an experimental software and documentation project exploring private, verifiable decision-making for voluntary groups.

**Studio credit:** QuietVote is a Circuit Drift Labs development project.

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

## Candidate and main branch

The default `main` branch serves the specification framework and concept demo. This candidate includes the separate experimental application under [draft PR #71](https://github.com/djshellshoxxx/quietvote/pull/71); it is not deployed by the demo. Neither is ready for real, consequential, or legally binding elections.

## Project overview

QuietVote is a proposed platform for organizations that want members to make collective decisions without publishing each person's ballot. It is intended for groups such as cooperatives, member associations, unions, collectives, and online communities. The project explores how a group can verify that eligible members participated, prevent duplicate voting, and audit the result while keeping individual choices private.

This branch contains a **consolidated experimental prototype** across eight TypeScript packages and a separate Python verifier. The specifications remain drafts. Security, protocol and authority-policy review are still required; this is **unaudited software, not for real elections**.

The existing [stacked PR #97](https://github.com/djshellshoxxx/quietvote/pull/97) adds [portable protocol and SDK contracts](docs/sdk/INDEX.md) and a private [Rust reference workspace](rust/README.md). Rust currently supplies registry types, provider traits and vector-file digest checks; it does not implement an election or proof verifier. Its mock is explicitly test-only, and unavailable operations remain unsupported. The [current integration receipt](docs/engineering/INTEGRATION.md), [proposed dependency ADR](docs/adr/rust-conformance-dependencies.md) and [owner decision packet](docs/decisions/DR-SDK-STACK-20261219.md) record evidence and remaining limits. No SDK production, licensing or protocol approval is implied.

## Product direction

QuietVote aims to support voluntary governance where:

- A group defines its own membership and decision rules.
- Members can participate under real names, pseudonyms, or privacy-preserving credentials, according to the group's chosen policy.
- Ballot choices are private from other members and, where the selected protocol permits, from administrators.
- The group can verify eligibility, enforce its configured participation rules, and validate the tally.
- Groups can choose a hosted service or a self-hosted deployment as the product matures.

The design should favor user-controlled disclosure, minimal data collection, transparent rules, accessible interfaces, and verifiable outcomes. The exact trust model and cryptographic protocol remain open.

## Cryptography and technology

QuietVote uses **cryptography as a trust-reduction tool**, not necessarily cryptocurrency. Candidate design elements include encrypted ballots, zero-knowledge eligibility and ballot-validity proofs, decision-scoped nullifiers to prevent duplicate voting, threshold tally keys, digital signatures, and tamper-evident audit records. The byte-level draft is [Cryptographic protocol (QV-16)](docs/16-crypto-protocol.md). The older [Cryptography and Technical Design](docs/15-cryptography-and-technical-design.md) is a retained, non-authoritative draft.

A token or public blockchain is not a core requirement. The prototype implements the draft QV-16 protocol; implementation does not establish approval or security. See the [Future Ideas backlog](IDEAS.md) for optional extensions such as portable credentials, federated group decisions, and forkable governance rules.

## Intended users

- Cooperatives and member associations
- Unions and worker collectives
- Online communities and open-source organizations
- Voluntary clubs, federations, and mutual-aid groups

## Initial scope

The first release should focus on member proposals, private ballots, configurable voting rules, auditable tallies, and a clear record of how each decision was conducted. The first target setting, supported voting methods, membership model, identity model, and deployment model require explicit decisions in the specifications.

QuietVote is initially scoped for **internal decisions in voluntary organizations**. The project does not currently target public governmental elections, legally binding corporate shareholder elections, or other settings with specialized certification requirements.

## Documentation framework

Start with the [specification index](docs/SPEC-INDEX.md), which tracks each specification, dependencies, status, and open decisions. The [project charter](docs/00-project-charter.md) records the current product intent. The [capability map](docs/01-capability-map.md) proposes module boundaries and build order. Use the [spec template](docs/templates/SPEC-TEMPLATE.md) when expanding a module into an implementation-ready contract.

Web translation contributors can use the [translation workflow and review checklist](docs/TRANSLATING.md).

For the current consolidation and next work, use the [comprehensive report](docs/audits/CONSOLIDATION_REPORT.md) and [unfinished-work ledger](docs/audits/UNFINISHED_WORK.md). The [November 17 review](docs/reports/consolidation-review-20261117.md) and its [publication receipt](docs/reports/consolidation-publication-20261117.md) describe an earlier checkpoint. Earlier implementation evidence is in [the parallel teams checkpoint](docs/handoffs/QUIETVOTE-TEAMS-CONTINUATION-20261116.md), its [feature and branch ledger](docs/reports/quietvote-teams-feature-ledger-20261116.md) and milestone review handoffs. The [earlier 2026-11-16 checkpoint](docs/handoffs/QUIETVOTE-RESUME-20261116.md) preserves prior evidence. The previous checkpoint is [the 2026-11-11 consolidation and discovery handoff](docs/handoffs/QUIETVOTE-COMPLETION-20261111.md). An earlier checkpoint is [the 2026-11-09 integration checkpoint](docs/handoffs/QUIETVOTE-MILESTONE-20261109.md). For earlier source refs, branch/PR accounting, validation and remaining gates, use the [consolidation handoff](docs/handoffs/QUIETVOTE-CONSOLIDATED-NEXT.md) and [integration ledger](docs/plan/CONSOLIDATION.md). The [restart entry](docs/handoffs/QUIETVOTE-NEXT.md) preserves earlier checkpoint receipts. These status documents are not approved specifications or an independent audit.

The [wiki](wiki/) provides voter, organizer, trustee, auditor and developer guides. The screenshots above show the separately published concept demo. The experimental application build and reproducible browser checks are described in the handoff.

## Current status

**Experimental — not for binding elections**

The [comprehensive consolidation report](docs/audits/CONSOLIDATION_REPORT.md)
records the current branch recovery and source composition. Its
[branch inventory](docs/audits/BRANCH_INVENTORY.md),
[unfinished-work ledger](docs/audits/UNFINISHED_WORK.md),
[security review](docs/audits/SECURITY_REVIEW.md) and
[verification receipt](docs/audits/FINAL_VERIFICATION.md) distinguish implemented
behavior from remaining contracts and qualification. The
[November 17 publication receipt](docs/reports/consolidation-publication-20261117.md)
describes an earlier snapshot and its then-current PR count.

**Stage:** Experimental prototype; core workflows and qualification remain incomplete<br>
**Implementation:** Code exists in all eight packages (`crypto`, `protocol`, `board`, `server`, `trustee`, `verifier`, `cli`, `web`) and in `verifier-py/`. Modern web/API/CLI voter enrollment, the connected organizer ceremony/open/close/tally console, executable election workflows and offline recovery are implemented. The accepted ADR-027/028 decisions supersede the old registration and report-parity holds. The [continuation handoff](docs/handoffs/QUIETVOTE-TEAMS-CONTINUATION-20261116.md) records source-specific validation and its limits.<br>
**Specification status:** Drafted; decisions and acceptance criteria remain to be completed  
**Use:** **Not for real elections.** Do not rely on this software for any real decision.  
**Release status:** No release

Do not treat placeholder requirements or proposed capability boundaries as approved product decisions.

Public verification requires authenticated append and witness evidence by default; an explicit content-only mode reports its narrower scope. The independent Python verifier includes board/receipt checks, approved detailed-report parity and a bounded JSON Lines adapter. These implemented capabilities do not establish complete conformance or an independent security audit.

Signed GroupRules provides an isolated pinned-history core and offline CLI. Governed manifest binding and ratification, proposal versions/review, group membership/rotation/recovery, and disputes/finality remain unfinished core work. Authenticated pinned-roll enrollment, prover nonce hedging including trustee-index separation, runtime rollback floors and recorded public exports are implemented in this candidate. Newer terminal control effects and remaining verifier semantics still need the contracts and evidence listed in the current ledger.

Independent security/protocol review, witness/WAL activation and backup custody, supported-platform qualification, native translation review and assistive-technology qualification still need evidence. All five translated catalogs remain unreviewed and unoffered. Automated browser checks are not WCAG or screen-reader acceptance. The experimental application remains under review in PR #71. The separate concept demo has been merged to main and does not implement the election backend or cryptographic guarantees.

Use the [current unfinished-work ledger](docs/audits/UNFINISHED_WORK.md) for source status and the [remaining-contracts review](docs/handoffs/QUIETVOTE-REMAINING-CONTRACTS-20261116.md) for its decision provenance. The broader backlog is in [docs/plan/TODO.md](docs/plan/TODO.md), the roadmap and decisions are in [docs/plan/](docs/plan/), and simple summaries are in [wiki/](wiki/). Older receipts describe their named snapshots; later accepted decisions and implementation handoffs supersede their obsolete holds.

## Guiding principles

1. **Private by design:** collect and expose only the information needed for a decision.
2. **Verifiable outcomes:** describe what participants and observers can independently verify.
3. **Honest guarantees:** state who can learn what, including administrators, hosting providers, and colluding participants.
4. **Member-defined governance:** make rules explicit and understandable before a ballot opens.
5. **Choice of deployment:** evaluate hosted and self-hosted operation without making decentralization claims the system cannot support.
6. **Accessible participation:** accommodate assistive technology, low-bandwidth use, and different devices.
7. **Incremental assurance:** do not claim anonymity or election integrity until the protocol and implementation have been independently reviewed.

## Demo guides

- [Demo setup and publishing](demo/README.md)
- [Concept-demo project guides](docs/wiki/Home.md)

QuietVote is part of [Circuit Drift Labs](https://djshellshoxxx.github.io/circuitdriftlabs/). CDL affiliation is not a certification or endorsement for real-world elections.

## Contributing

Implementation and specification work continue together. Contributions should identify assumptions, tradeoffs, threat-model effects, and testable acceptance criteria, and preserve existing signed-byte compatibility and verification gates. See [CONTRIBUTING.md](CONTRIBUTING.md) for DCO sign-off and the development workflow.

## Repository description

Suggested GitHub description: **Private, verifiable decision-making for cooperatives, collectives, and other voluntary groups.**

## License

QuietVote is licensed under the **GNU Affero General Public License v3.0 or later** (AGPL-3.0-or-later). See [`LICENSE`](LICENSE). The software is unaudited and not for real elections.
