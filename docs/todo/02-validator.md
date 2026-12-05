---
title: 2 · A validator
search:
  exclude: true
robots: noindex, nofollow
---

# 2 · A validator

Priority 2 of the [roadmap](index.md). Size: M. Needs the manifest of [item 1](01-agent-reference.md).

## Why

A dashboard written by a model can be wrong in ways nobody sees before a viewer does:

- a tag that does not exist (`<scatter-chart>`): the browser shows nothing, without any error;
- a self-closed tag (`<bar-chart measure="revenue" />`): HTML does not close custom elements this way, so the rest of the page ends up inside the chart and disappears;
- an attribute that does not exist (`group-by`, `metric`): ignored silently;
- a measure the server does not know: a red box in the place of the chart, once displayed.

Evidence has `evidence validate`, nao has `nao test`, Streamlit has `AppTest`, Mosaic has a JSON Schema. The four comparison pages list this gap. With a validator, the application that asks a model for a dashboard can loop: generate, validate, give the errors back to the model, show only what passes.

## Goal

```js
import { validateDashboard } from 'bi-components/validate';

const { ok, errors, warnings } = validateDashboard(html, {
  setup: 'sandbox',                                             // 'page' | 'backend' | 'sandbox'
  dictionary: { metrics: ['revenue'], dimensions: ['region'], attributes: ['city'] },
  tables: { sales: ['date', 'region', 'revenue'] },
});
```

```bash
npx bi-components validate dashboard.html --setup sandbox --dictionary dictionary.json
```

Each error says where, what and how to fix it, in words a model can act on:

```json
{
  "code": "unknown-attribute",
  "line": 12,
  "tag": "bar-chart",
  "attribute": "group-by",
  "message": "<bar-chart> has no \"group-by\" attribute. Did you mean \"by\"?"
}
```

## Design

A new pure module `src/validate.js`: no DOM, no network, runs in Node and in a browser. It imports `MANIFEST` from `src/manifest.js`, `buildQuerySpec` from `src/query_spec.js`, and `checkTableSpec` and `validateTableSpec` from `src/connectors/sql_compiler.js`.

### Reading the HTML

No parser dependency, and `DOMParser` does not exist in Node. Write a small scanner that only finds what the validator needs: the opening tags whose name has a hyphen (custom elements), their attributes (double quotes, single quotes, no quotes, no value), their closing tags, and `<script>`, `<link>`, `<img>`, `<iframe>` with their `src` or `href`. Skip comments and the content of `<script>` and `<style>`. Keep the offset of each tag to give a line number.

### The checks

Errors (`ok` is false):

| Code | Case |
|---|---|
| `unknown-tag` | A custom element that is not in the manifest. Suggest the closest name (edit distance of 2 or less). |
| `self-closed-tag` | `<bar-chart ... />`. Message: write `<bar-chart ...></bar-chart>`. |
| `unclosed-tag` | An opening tag of the manifest without its closing tag. |
| `unknown-attribute` | Not in the manifest for this tag. `param-*`, `class`, `style`, `id`, `hidden`, `slot`, `role`, `tabindex`, `data-*` and `aria-*` are always accepted (same list as `IGNORED_ATTRIBUTES` in `src/components/base_chart.js`). Suggest the closest name. |
| `invalid-value` | An `enum` attribute with another value, an `integer` that is not one, a `json` that does not parse. |
| `missing-attribute` | None of the attributes of a `requires` group of the tag in the manifest is present: `requires: [['measure', 'value']]` on a chart, `[['dimension', 'option']]` on a `<ui-filter>`. The rule lives in the manifest, never in the validator: an item that adds another way to give a measure (`measures` on charts, `measure-option`) only extends the group. |
| `several-measures` | `measures="a, b"` or a comma at top level in `measure` on a tag whose manifest type is `measure`. Use `splitList` to split. |
| `wrong-mode` | An attribute marked `only: 'table'` without `table`, or `only: 'semantic'` with `table`. |
| `unknown-measure`, `unknown-dimension` | With `dictionary`, on tags without `table`: a name of `measure`, `measures`, `by`, `breakdown-by`, `attributes`, `sort-by` or `dimension` that is not in it. List the allowed names in the message when there are fewer than 30. |
| `invalid-table-query` | On tags with `table`: build the query with `buildQuerySpec(attrs)`, then call `validateTableSpec(spec, tables)` when `tables` is given, `checkTableSpec(spec)` otherwise. Report the message it throws. |
| `not-allowed-in-sandbox` | With `setup: 'sandbox'`: a `where` attribute (the Host refuses it, see `sanitizeSpec` in `src/connectors/host-bridge.js`), `<source-table>`, `<source-view>`, `<source-api>`. |

Warnings (`ok` stays true):

| Code | Case |
|---|---|
| `external-resource` | With `setup: 'sandbox'`: a `<script src>`, `<link href>`, `<img src>` or `<iframe>` with an address. The frame cannot load it. |
| `deprecated` | A tag or attribute marked `deprecated`, or an alias. Give the current name. |
| `no-component` | The document has no tag of the manifest at all. |

Without `dictionary` or `tables`, the checks that need them are skipped. Without `setup`, the sandbox checks are skipped.

`dictionary` has the shape the playground already uses (`SemanticEngine.dictionary` in `docs/examples/playground/core/semantic_engine.py`): `{ metrics, dimensions, attributes }`, each a list of names.

### The command

A new `bin/bi-components.mjs` with one command for now:

```
bi-components validate <file.html | -> [--setup page|backend|sandbox] [--dictionary file.json] [--tables file.json] [--json]
```

- `-` reads the standard input.
- Human output by default, one line per problem: `dashboard.html:12  error  unknown-attribute  <bar-chart> has no "group-by" attribute. Did you mean "by"?`
- `--json` prints `{ ok, errors, warnings }`.
- Exit code 1 when there is an error, 2 for a wrong usage.
- No dependency: read the arguments by hand.

### Where it is exposed

- `package.json`: `"bin": { "bi-components": "bin/bi-components.mjs" }`, `"bin"` added to `files`, `"./validate": "./src/validate.js"` in `exports`.
- `src/bi-components-host.js`: `export { validateDashboard }`, so a Host has it next to `embedDashboard`.

## Files

| File | Change |
|---|---|
| `src/validate.js` | New |
| `bin/bi-components.mjs` | New |
| `tests/validate.test.mjs` | New: one test per code, with the smallest HTML that triggers it |
| `tests/validate_examples.test.mjs` | New: every dashboard of `docs/examples/` and every HTML block of `docs/components.md` validates without error |
| `src/bi-components-host.js`, `package.json` | Exports |
| `docs/guides/generative-ai.md` | New section "Check before you show": the loop, with ten lines of code |
| `docs/guides/api.md` | `validateDashboard(html, options)` and the list of codes |
| `README.md` | One sentence and the command |
| `CHANGELOG.md` | One entry under "Added" |

## Steps

1. The scanner, with its tests (quotes, attributes without value, comments, a `>` inside an attribute value, uppercase tag names).
2. The checks that only need the manifest.
3. The checks that need `dictionary` and `tables`.
4. The sandbox checks.
5. The command.
6. Run it on every example of the repository. Each false error is a bug of the validator or of the manifest: fix it there, never by loosening the example.
7. The documentation.

## Out of scope

- Checking the code of `<script>` blocks.
- Running the dashboard. The validator reads text.
- A Python version. A Python application can call the command, or validate in the browser before display.
- Retrying inside the playground. Worth doing after this, in `docs/examples/playground/frontend/playground_ui.js`.

## Done when

- The four cases of "Why" each give one error, with the line and a suggestion.
- Every example of the repository validates without error.
- `echo '<bar-chart measure="revenue" group-by="region"/>' | npx bi-components validate - --json` prints two errors and exits with 1.
- `validateDashboard` can be imported in Node without any global (`node -e "import('./src/validate.js')"`).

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
