# Security

BI Components is meant to display dashboards written by someone else (a language model, another user) inside your application. The [security model](https://unytics.io/bi-components/architecture/#security-model-a-dashboard-written-by-someone-else) describes what the sandbox guarantees and what remains your application's responsibility.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use **[Report a vulnerability](https://github.com/unytics/bi-components/security/advisories/new)** (GitHub private advisories). You will get an answer within a few days, and credit in the release notes if you wish.

Useful in a report: the browser and its version, the HTML of the dashboard, and what it managed to read, send or display.

## What counts

- A dashboard in the sandboxed frame that reads or changes anything in the hosting page (DOM, cookies, storage, tokens).
- A dashboard that sends data to another server.
- A query that gets past the validation of `embedDashboard`: something else than plain names and values, SQL outside the allowed expressions, rows outside what `restrictFilters` allows.

## Try it

The playground has a conversation named ["Stress test: a hostile dashboard"](https://unytics.io/bi-components/examples/playground/?c=stress-test), and the [semantic layer sandbox](https://unytics.io/bi-components/examples/sandbox-semantic-layer/host.html) lets you edit a hostile page. Finding a way out is a welcome contribution.

## Supported versions

Fixes are released on the latest `1.x` version.
