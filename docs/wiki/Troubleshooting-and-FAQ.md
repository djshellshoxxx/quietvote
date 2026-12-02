# Troubleshooting and FAQ

## Does the demo record a real vote?

No. It changes fictional sample data in the current page only. It has no election server, account system, or persistent ballot storage.

## Are ballots encrypted or cryptographically verified?

No. The concept demo performs neither operation. The specifications describe candidate approaches and unresolved decisions; they are not implemented guarantees.

## Why do my changes disappear?

The demo intentionally keeps temporary changes in page memory. Reloading or using **Reset demo** restores the original sample data.

## Can I host or use this for a real election?

No. QuietVote is experimental and not ready for real, consequential, or legally binding elections. Do not rely on it for ballot secrecy, eligibility, tally integrity, or audit evidence.

## The browser checks cannot find Chromium. What should I do?

Install the Playwright-managed browser with `node demo/node_modules/playwright/cli.js install chromium`. On Linux, install the required system libraries as described by Playwright, then rerun `npm test --prefix demo`.

## Where are the specifications and source?

Browse the [specification index](https://github.com/djshellshoxxx/quietvote/blob/main/docs/SPEC-INDEX.md) and the [QuietVote repository](https://github.com/djshellshoxxx/quietvote). The [GitHub Wiki](https://github.com/djshellshoxxx/quietvote/wiki) may be updated separately from these version-controlled page sources.

[Project guides](Home.md) · [Circuit Drift Labs](https://djshellshoxxx.github.io/circuitdriftlabs/) · [Source repository](https://github.com/djshellshoxxx/quietvote)
