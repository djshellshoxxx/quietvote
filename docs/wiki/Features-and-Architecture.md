# Features and Architecture

## Current Pages demo

The deployed Pages app is a concept demo implemented in plain HTML, CSS, and JavaScript under `demo/site/`.

- Browse three fictional sample decisions.
- Filter decisions by open/completed status and search the sample list.
- Review, record, and change a temporary sample ballot choice.
- View illustrative sample results.
- Create a temporary decision with duplicate-option validation.
- Reset or reload the page to discard changes.
- Use keyboard-accessible dialogs and responsive layouts, including 320 px and 390 px viewport checks.

The app has no account service, election API, persistent storage, ballot encryption, cryptographic verification, or live tally. The demo's sample voting state is held in page memory and resets on reload.

## Repository framework

The default branch contains draft specifications and product decisions in `docs/`, plus the interactive concept demo. It does not contain an operational election system. The experimental implementation in [PR #71](https://github.com/djshellshoxxx/quietvote/pull/71) is a separate unmerged candidate and is not deployed on GitHub Pages.

![Illustrative QuietVote sample ballot](https://raw.githubusercontent.com/djshellshoxxx/quietvote/main/docs/assets/quietvote-demo-ballot.png)

Candidate future topics include eligibility, privacy, cryptographic verification, governance policy, auditing, accessibility, and deployment. Treat the specifications as drafts until their decision status and acceptance criteria say otherwise.

[Project guides](Home.md) · [Circuit Drift Labs](https://djshellshoxxx.github.io/circuitdriftlabs/) · [Source repository](https://github.com/djshellshoxxx/quietvote)
