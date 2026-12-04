# Get started

A dashboard is an HTML page with a few tags. There is nothing to install and nothing to build.

## 1. Write an HTML file

Create `my_first_dashboard.html` with this content:

``` html title="my_first_dashboard.html"
<source-table
  name="orders"
  url="https://unytics.io/bi-components/examples/data/orders.csv"
  date-column="date">
</source-table>

<date-range-filter presets="all,90d,365d,ytd"></date-range-filter>

<score-card title="Revenue" table="orders" measure="sum(revenue)" format="eur"></score-card>

<bar-chart
  table="orders"
  measure="sum(revenue)"
  by="country">
</bar-chart>

<line-chart
  table="orders"
  measure="sum(revenue)"
  by="date_trunc('month', date)">
</line-chart>

<script src="https://unytics.io/bi-components/dist/bi-components.js" defer></script>
```

What each part does:

- `<source-table>` loads a Parquet, CSV or JSON file into an in-browser database and names it.
- Each component describes what it shows: a `measure` (any SQL aggregate), split `by` a column.
- The `<script>` loads BI Components, a single file with no code to write: it makes the tags work, and runs the queries in the browser with DuckDB-WASM (downloaded from jsDelivr when the first table loads). The tag can also go in the `<head>`.

## 2. Open it in a browser

Open the file in any recent browser. This is the same page, live:

<source-table
  name="orders"
  url="../examples/data/orders.csv"
  date-column="date">
</source-table>

<date-range-filter presets="all,90d,365d,ytd"></date-range-filter>

<score-card title="Revenue" table="orders" measure="sum(revenue)" format="eur"></score-card>

<bar-chart table="orders" measure="sum(revenue)" by="country"></bar-chart>

<line-chart table="orders" measure="sum(revenue)" by="date_trunc('month', date)"></line-chart>

## 3. Play with it

The dashboard is interactive without any code:

- **Click** a bar: the other components are filtered on that country. Click it again to remove the filter.
- **`Ctrl` / `Cmd` + click** selects several values.
- The **period** applies to every table that declares a `date-column`.

## 4. Put it anywhere

The page is static, so any host works: your own website or web app, GitHub Pages, Cloudflare Pages, Netlify, an S3 or Cloud Storage bucket, a documentation site (this site is made with mkdocs).

Two things to know:

- **Data files must be reachable by the browser.** A file on another domain needs to allow cross-origin requests (CORS).
- **The file can be self-hosted.** Download `bi-components.js` (from the address above, or `npm install bi-components`, in `dist/`) and load it from your own server. It contains ECharts; DuckDB-WASM still comes from jsDelivr, see [Customization](customization.md#serving-the-libraries-yourself) to serve it yourself.

## Pin a version

The address above always serves the latest version. For a page that must keep working as it is, load a fixed version instead, from npm through the jsDelivr CDN:

``` html
<script src="https://cdn.jsdelivr.net/npm/bi-components@1.3.0/dist/bi-components.js" defer></script>
```

Versions and their changes are listed in the [changelog](https://github.com/unytics/bi-components/blob/main/CHANGELOG.md). Until 2.0.0 the API is still settling, and a minor version may change it: its changelog says what to change. From 2.0.0, only a new major version will break a page.

## Your own script

The components put [`window.dashboard`](architecture.md#windowdashboard) and `window.echarts` in the page. A `<script type="module">` runs after the deferred script above, so both are there:

``` html
<script type="module">
  const { rows } = await window.dashboard.query({ table: 'orders', metrics: ['count(*)'], dimensions: ['channel'] });
</script>
```

See [Custom charts](customization.md#custom-charts).

## Without the built file

`src/bi-components.js` is the same file before the build: a plain ES module, used as it is, which loads the components from the modules next to it. This is how the pages of this site load them.

``` html
<script type="module" src="https://unytics.io/bi-components/src/bi-components.js"></script>
```

To pin a version this way: `https://cdn.jsdelivr.net/gh/unytics/bi-components@v1.3.0/src/bi-components.js`.

## Next steps

- [All the components](bi_components.md) and their attributes.
- [Examples](examples/README.md), from a static page to a chat that generates dashboards.
- [Generative AI](generative_ai.md): let a model write the dashboards.
- [Embed in your app](integrations.md): run them on your own data engine, with your access rules.

<script type="module" src="../src/bi-components.js"></script>
