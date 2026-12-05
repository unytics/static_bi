---
title: 8 · The selection in the address
search:
  exclude: true
robots: noindex, nofollow
---

# 8 · The selection in the address

Priority 8 of the [roadmap](index.md). Size: S. Needs [item 1](01-agent-reference.md), which is merged.

## Why

A viewer filters on a region and a quarter, then wants to send that view to a colleague. Today the selection lives in memory (`state` in `src/dashboard.js`): a reload or a shared link shows the dashboard as it starts. Evidence keeps its inputs in the address, Streamlit has `st.query_params`.

## Goal

A static page or a page on your backend:

```html
<url-state></url-state>
```

A Host, for a sandboxed dashboard (the frame cannot read or write the address):

```js
import { embedDashboard, readUrlState, writeUrlState } from 'bi-components';

embedDashboard(container, {
  html,
  resolveQuery,
  state: readUrlState(),
  onStateChange: writeUrlState,
});
```

In both cases the address looks like this, and opening it restores the view:

```
/dashboard?f.region=North&f.channel=Web&f.channel=Store&from=2026-01-01&to=2026-03-31&o.exclude_discounts=true
```

## Design

### The format

A new pure module `src/url_state.js` with two functions, no DOM:

- `encodeState({ filters, dateRange, options }, { prefix = '' } = {}) -> URLSearchParams`
- `decodeState(searchParams, { prefix = '' } = {}) -> { filters, dateRange, options }`

Rules:

- A filter is `f.<dimension>=<value>`, repeated for a list of values. A list of one value decodes to that value, not a list.
- The period is `from` and `to`, both `YYYY-MM-DD`. One without the other is ignored.
- An option is `o.<name>=<value>`.
- Values are strings unless they start with `json:`. A number, a boolean or a string that itself starts with `json:` is written `json:` followed by its JSON (`f.year=json:2026`, `o.exclude_discounts=json:true`). Everything decoded round-trips: `decodeState(encodeState(x))` deep-equals `x`.
- `prefix` puts several dashboards in one page: `prefix: 'sales'` gives `sales.f.region=North`.
- Parameters that are not of this format are left alone, in both directions.
- Decoding is defensive. The address is written by anyone: at most 100 filters, 1000 values per filter, 256 characters per value (the limits of `sanitizeFilters` in `src/connectors/host-bridge.js`), dates must match `YYYY-MM-DD`. What does not fit is dropped silently. The state then goes through the usual checks: in the sandbox the Host validates every query, on your backend the server does. The address never gives a viewer more than a click would.

### `<url-state>` for a page

A new `src/components/url_state.js`, imported by `src/bi-components.js` only on the non-embedded branch (next to `source_tables.js`): in a sandboxed frame it must do nothing.

- When connected, it waits for the dashboard (`followDashboard` in `src/components/base_chart.js`), decodes `location.search` and applies it with `dashboard.sync({ filters, dateRange, options })`, only for the keys present in the address.
- Order matters. Filters with a `default` attribute apply their default "when the dashboard has none" (`FilterElement.connectedCallback` in `src/components/filters.js`). The address must win over defaults: apply it before, whatever the position of `<url-state>` in the page. Check how `<source-api>` gets installed first "wherever it is in the page" (the comment in `whenDashboard`) and use the same technique. A browser test with `<url-state>` at the end of the page and a filter with `default` proves it.
- It subscribes to the dashboard and, on a `filters`, `dateRange` or `options` change, rewrites the address with `history.replaceState` (no new history entry, no reload), keeping the other parameters and the hash.
- Attributes: `prefix`, and `mode="hash"` to use the fragment (`#f.region=North`) for sites where the query string reaches a server that rejects unknown parameters.
- It renders nothing.

### `readUrlState` and `writeUrlState` for a Host

In `src/url_state.js`, two small functions over the pure ones, exported by `src/bi-components-host.js`:

- `readUrlState({ prefix, mode } = {})` returns what `state` of `embedDashboard` takes. Only the keys present.
- `writeUrlState(state, { prefix, mode } = {})` has the signature of `onStateChange`. It ignores `variables` and `theme`: who is looking and how is never put in the address.

### Period presets

The address holds two dates. "Last 30 days" opened a month later still shows the dates of the day it was shared. That is the behaviour a person who shares a view expects, and `<date-range-filter>` shows "Custom" when no preset matches. Say it in the documentation.

## Files

| File | Change |
|---|---|
| `src/url_state.js` | New: `encodeState`, `decodeState`, `readUrlState`, `writeUrlState` |
| `src/components/url_state.js` | New: `<url-state>` |
| `src/bi-components.js`, `src/bi-components-host.js` | Import and exports |
| `tests/url_state.test.mjs` | Round trips (strings, numbers, booleans, lists, a value with `&`, `=`, `json:`), limits, prefix, foreign parameters kept |
| `tests/e2e/pages/url_state.html`, `tests/e2e/run.mjs` | Open with a query string and read the charts; click a bar and read `location.search`; the address wins over a `default` |
| `src/manifest.js` | The tag. Required: `tests/manifest.test.mjs` fails when a component reads an attribute the manifest does not list |
| `docs/components.md` | A short section "Selection in the address" under "Filters" |
| `docs/guides/sandbox.md`, `docs/guides/api.md` | The two functions for a Host |
| `docs/examples/sales-dashboard/` | Add `<url-state></url-state>` |
| `CHANGELOG.md` | One entry under "Added" |

## Out of scope

- The sort order of a table, the page of a table, the measure chosen with a custom script: local state of a component.
- A short link stored on a server.
- Back and forward buttons moving through selections. `replaceState` is deliberate: one click on a chart must not add a history entry.

## Done when

- Filtering in `docs/examples/sales-dashboard/`, copying the address and opening it in another tab shows the same view.
- The Host example of "Goal" does the same for a sandboxed dashboard.
- An address with 5,000 parameters or a 1 MB value does not freeze the page and sets nothing.
- In an embedded frame, `<url-state>` is not defined.

## Rules of the repository

Read `CONTRIBUTING.md` first. What matters most for this task:

- Vanilla ES modules in `src/`, no build step needed to run them, no new runtime dependency. `npm run build` (esbuild, `scripts/build.mjs`) only bundles `src/` into `dist/`.
- A component never builds SQL and never imports a connector. It turns its attributes into a query (`buildQuerySpec` in `src/query_spec.js`), asks `window.dashboard.query(spec)`, and draws `{ rows, meta }`. Keep it that way.
- The same dashboard must work in the three setups: a static page (DuckDB-WASM, `src/connectors/duckdb-wasm.js`), your backend (`<source-api>`, `src/connectors/http-api.js`) and the sandbox (`embedDashboard`, `src/connectors/host-bridge.js` and `iframe-bridge.js`).
- A field added to the query must be accepted by `sanitizeSpec` in `src/connectors/host-bridge.js`, which builds a clean copy and drops what it does not know. Anything that touches the sandboxed frame or the validation of its queries must say which threat it addresses.
- Existing dashboards keep working: new attributes only, no change of a default.
- Code that can be tested without a browser goes in a pure module (no DOM, no CDN import), as `src/query_spec.js` and `src/format.js` do. `src/components/echarts.js` imports ECharts from a CDN and cannot be imported in Node.
- A change in behaviour comes with a test and a line in `CHANGELOG.md` (a new section above `## 1.4.0`).
- Documentation is in English, in short plain sentences. Every tag and attribute is listed in `docs/components.md`.

Checks to run before you finish:

```bash
npm test
```

```bash
npm install && npm install --no-save playwright && npx playwright install chromium && npm run test:e2e
```

```bash
pip install mkdocs-material mkdocs-redirects && mkdocs build --strict
```

[Back to the list](index.md)
