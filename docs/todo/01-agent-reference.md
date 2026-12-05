---
title: 1 · A reference a model can read
search:
  exclude: true
robots: noindex, nofollow
---

# 1 · A reference a model can read

Priority 1 of the [roadmap](index.md). Size: S. Needs nothing. [Item 2](02-validator.md) uses its manifest.

## Why

BI Components is made for dashboards written by a model. A model learns the tags from a text someone gives it. Today that text is `docs/examples/playground/core/system_prompt.md`, written by hand, and the reference for people is `docs/components.md`, also written by hand. Nothing checks that either matches the code. Evidence, Mosaic, Streamlit and nao all publish something for agents (`llms.txt`, a JSON Schema, a documentation server).

## Goal

One description of every tag and attribute, in the code, checked by a test, and three files generated from it or from the site:

- `dist/bi-components.manifest.json`: the tags and attributes, for tools.
- `dist/components-reference.txt`: the same, as a short text to paste in a system prompt (`.txt`: the site publishes `dist/`, and mkdocs would take a Markdown file for a page).
- `llms.txt` and `llms-full.txt` at the root of the site.

## Design

### The manifest

A new pure module `src/manifest.js` (no DOM, no import from a CDN) exporting `MANIFEST`:

```js
export const MANIFEST = {
  tags: {
    'bar-chart': {
      summary: 'Compares a measure across the values of a dimension.',
      kind: 'chart',                       // chart | value | table | filter | source
      example: '<bar-chart measure="revenue" by="region"></bar-chart>',
      attributes: {
        measure: { type: 'measure', required: true, description: '...' },
        by: { type: 'dimension', description: '...' },
        'breakdown-by': { type: 'dimension', aliases: ['breakdown_by'], description: '...' },
        table: { type: 'table', description: '...' },
        where: { type: 'sql', only: 'table', description: '...' },
        compare: { type: 'enum', values: ['yoy', 'mom', 'prev_period', 'auto'], only: 'semantic', description: '...' },
        horizontal: { type: 'boolean', description: '...' },
        limit: { type: 'integer', description: '...' },
        height: { type: 'css-length', description: '...' },
      },
    },
  },
};
```

- `type` is one of `measure`, `measures` (a list), `dimension`, `dimensions`, `table`, `sql`, `enum`, `boolean`, `integer`, `css-length`, `format`, `text`, `json`, `url`.
- `only: 'table'` or `only: 'semantic'` when the attribute works in one of the two query modes (`table="..."` present or not). Read `buildQuerySpec` in `src/query_spec.js` to know which: `where`, `date-column`, `breakdown-limit` and `normalized` are read only with `table`; `granularity` and `compare` only without.
- `aliases` for the historical spellings the code still reads (`breakdown_by`, `sort_by`, `order-by`, `order_by`, `date_column`, `value` for `measure`...). Generated texts never show aliases.
- `deprecated: true` on historical tags (`table-chart`, `date-range-picker`, `unytics-app`) and `internal: true` on attributes that are read but not documented (`select_tool`, `style_value`). Generated texts skip both.
- Share the common attributes between tags with plain objects spread in each tag (`...QUERY_ATTRIBUTES`, `...CHART_ATTRIBUTES`), not with inheritance logic.
- `requires` on a tag: a list of groups, one attribute of each group must be present. `requires: [['measure', 'value']]` on a chart, `[['dimension', 'option']]` on `<ui-filter>`. The validator of [item 2](02-validator.md) reads it.
- `param-*` attributes are free: say so once, in a top-level `MANIFEST.patterns` entry.

Fill it from the code, not from the documentation. The tags are every `customElements.define` in `src/components/` and `src/connectors/http-api.js`. The attributes are what the classes read: `getAttribute`, `hasAttribute`, `this.attr(...)`, and `get`, `flag`, `choice` in `src/query_spec.js`.

### The test that keeps it true

A new `tests/manifest.test.mjs`, in the style of `tests/components_properties.test.mjs`, which already extracts every attribute name from the sources with a regular expression. Reuse that approach:

- every tag defined in the sources is in the manifest, and the reverse;
- every attribute name read in the sources is in the manifest for at least one tag (as a name or an alias), and the reverse;
- every tag and attribute that is not `deprecated` or `internal` appears in `docs/components.md`;
- every `example` uses only its own tag and attributes of the manifest.

The third check will find attributes missing from `docs/components.md`. Document them, or mark them `internal` when they should not be used.

### The generated files

In `scripts/build.mjs`, after the bundles:

- write `dist/bi-components.manifest.json` (the manifest plus `version` from `package.json`);
- write `dist/components-reference.txt` with a function `componentsReference(MANIFEST)` exported by `src/manifest.js`: one line of example per tag, then its attributes with allowed values. Keep it under 150 lines: it goes in a prompt. Take the "Components" section of `docs/examples/playground/core/system_prompt.md` as the model for tone and density.

`dist/` is published on npm, so both files get an address on jsDelivr.

### `llms.txt`

A hook of mkdocs, in a new `scripts/mkdocs_hooks.py`, declared in `mkdocs.yml` with `hooks:`. In `on_post_build`:

- `site/llms.txt`: the name of the project, the description (`site_description`), then one link per page of the navigation with its title, grouped as the navigation is. Follow the format of <https://llmstxt.org/>.
- `site/llms-full.txt`: the Markdown source of the pages of the navigation, one after the other, each under its title and address.

Only the pages of `nav`. The pages of `compare/` and `todo/` are not in it.

No new Python dependency: the two workflows of `.github/workflows/` install only `mkdocs`, `mkdocs-material` and `mkdocs-redirects`.

## Files

| File | Change |
|---|---|
| `src/manifest.js` | New: `MANIFEST`, `componentsReference()` |
| `tests/manifest.test.mjs` | New |
| `scripts/build.mjs` | Write the two files of `dist/` |
| `scripts/mkdocs_hooks.py` | New: `llms.txt`, `llms-full.txt` |
| `mkdocs.yml` | `hooks: [scripts/mkdocs_hooks.py]` |
| `docs/components.md` | The attributes the test finds missing |
| `docs/guides/generative-ai.md` | Section "The system prompt": link to `components-reference.md` on jsDelivr and to `llms.txt` |
| `package.json` | `"./manifest": "./src/manifest.js"` in `exports` |
| `CHANGELOG.md` | One entry under "Added" |

## Out of scope

- Generating `docs/components.md` from the manifest. The page has prose and live examples; the test is enough.
- Changing the prompt of the playground. It can read `dist/components-reference.txt` later.
- A documentation server (MCP). `llms.txt` covers the need for now.

## Done when

- `npm test` passes with the new test, and removing an attribute from the manifest makes it fail.
- `npm run build` writes `dist/bi-components.manifest.json` and `dist/components-reference.txt`.
- `mkdocs build --strict` writes `site/llms.txt` and `site/llms-full.txt`, and neither mentions `todo/` or `compare/`.
- A model given only `dist/components-reference.txt` and a list of measures can write a dashboard that renders: try it once and paste the result in the pull request.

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
