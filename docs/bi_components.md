# Components

## Bar Chart

### Simple Bar Chart

=== "UI"
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="company"
      limit="10"
      order_by="max(stock_value) desc">
    </bar-chart>

=== "Code"
    ``` html
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="company"
      limit="10"
      order_by="max(stock_value) desc">
    </bar-chart>
    ```

### Horizontal Bar Chart

=== "UI"
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="company"
      limit="10"
      order_by="max(stock_value) desc"
      horizontal>
    </bar-chart>

=== "Code"
    ``` html
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="company"
      limit="10"
      order_by="max(stock_value) desc"
      horizontal>
    </bar-chart>
    ```


### Multi Bar Chart

=== "UI"
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10">
    </bar-chart>

=== "Code"
    ``` html
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10">
    </bar-chart>
    ```


### Multi Horizontal Bar Chart

=== "UI"
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10"
      horizontal>
    </bar-chart>

=== "Code"
    ``` html
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10"
      horizontal>
    </bar-chart>
    ```



### Stacked Bar Chart

=== "UI"
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10"
      stacked>
    </bar-chart>

=== "Code"
    ``` html
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10"
      stacked>
    </bar-chart>
    ```


### Stacked Horizontal Bar Chart

=== "UI"
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10"
      stacked
      horizontal>
    </bar-chart>

=== "Code"
    ``` html
    <bar-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10"
      stacked
      horizontal>
    </bar-chart>
    ```


<br>

## Line Chart

### Simple Line Chart

=== "UI"
    <line-chart
      table="stocks"
      measure="max(stock_value)"
      by="company"
      limit="10"
      order_by="max(stock_value) desc">
    </line-chart>

=== "Code"
    ``` html
    <line-chart
      table="stocks"
      measure="max(stock_value)"
      by="company"
      limit="10"
      order_by="max(stock_value) desc">
    </line-chart>
    ```

### Multi Line Chart

=== "UI"
    <line-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10">
    </line-chart>

=== "Code"
    ``` html
    <line-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10">
    </line-chart>
    ```



### Stacked Line Chart

=== "UI"
    <line-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10"
      stacked>
    </line-chart>

=== "Code"
    ``` html
    <line-chart
      table="stocks"
      measure="max(stock_value)"
      by="year"
      breakdown_by="company"
      limit="10"
      stacked>
    </line-chart>
    ```




<br>

## Data

### Simple Value

=== "UI"
    <simple-value
      table="stocks"
      value="count(distinct company)">
    </simple-value>

=== "Code"
    ``` html
    <simple-value
      table="stocks"
      value="count(distinct company)">
    </simple-value>
    ```



### Score Card

=== "UI"
    <score-card
      title="Nb companies"
      table="stocks"
      value="count(distinct company)">
    </score-card>

=== "Code"
    ``` html
    <score-card
      title="Nb companies"
      table="stocks"
      value="count(distinct company)">
    </score-card>
    ```


### Table Chart

=== "UI"
    <table-chart
      table="stocks"
      measures="sum(volume), sum(close)"
      by="date, company"
      limit="10"
      order_by="date desc">
    </table-chart>

=== "Code"
    ``` html
    <table-chart
      table="stocks"
      measures="sum(volume), sum(close)"
      by="date, company"
      limit="10"
      order_by="date desc">
    </table-chart>
    ```


### Tables List

=== "UI"
    <tables-list-chart></tables-list-chart>

=== "Code"
    ``` html
    <tables-list-chart></tables-list-chart>
    ```


### Table Schema

=== "UI"
    <table-description-chart table="stocks"></table-description-chart>

=== "Code"
    ``` html
    <table-description-chart table="stocks"></table-description-chart>
    ```



### Data Table

Several measures (`measures="..."`), columns always shown in the declared order (dimensions, attributes, measures).
Click a column header to sort, click a row to filter the other components (`Ctrl` / `Cmd` + click to select several rows).

=== "UI"
    <data-table
      table="stocks"
      by="company"
      measures="max(stock_value), round(avg(stock_value), 2), count(*)"
      formats="max(stock_value):dec, count(*):int"
      order_by="max(stock_value) desc">
    </data-table>

=== "Code"
    ``` html
    <data-table
      table="stocks"
      by="company"
      measures="max(stock_value), round(avg(stock_value), 2), count(*)"
      formats="max(stock_value):dec, count(*):int"
      order_by="max(stock_value) desc">
    </data-table>
    ```


<br>

## Source Table

=== "UI"
    > Source Table component is invisible on the page. The data is downloaded in the background and loaded into a DuckDB table.
    <source-table
      name="stocks"
      url="https://idl.uw.edu/mosaic/data/stocks.parquet"
      columns="*, Symbol as company, Close as stock_value, date_trunc('month', Date) as month, strftime(date, '%Y') as year">
    </source-table>

=== "Code"
    ``` html
    <source-table
      name="stocks"
      url="https://idl.uw.edu/mosaic/data/stocks.parquet"
      columns="*, Symbol as company, Close as stock_value, date_trunc('month', Date) as month, strftime(date, '%Y') as year">
    </source-table>
    ```


## Source API

Sends the queries of the page to your backend, one `POST` per batch, instead of DuckDB-WASM: the components name the measures and dimensions it knows (no `table` attribute). See [Connector 3: `http-api.js`](architecture.md#connector-3-http-apijs).

``` html
<source-api url="/api/queries" body='{"profile": "global_hq"}'></source-api>

<score-card title="Revenue" measure="revenue" compare="yoy"></score-card>
<bar-chart measure="revenue" by="country"></bar-chart>
```

| Attribute | |
|---|---|
| `url` | Where the queries go, relative to the page. |
| `body` | A JSON object added to every request. |
| `credentials` | `same-origin` (default) or `include`. |


<br>

## Controls

### Date Range

Quick presets and start / end dates. Applies to the tables declaring a `date-column` on their `<source-table>`. `default` gives the period at start: a preset (`default="90d"`) or two dates (`default="2026-06-01, 2026-11-29"`).

=== "UI"
    <date-range-filter presets="all,30d,90d,365d,ytd"></date-range-filter>

=== "Code"
    ``` html
    <date-range-filter presets="all,30d,90d,365d,ytd"></date-range-filter>
    ```

### Dimension Filter

=== "UI"
    <ui-filter dimension="company" type="select" table="stocks" label="Company"></ui-filter>

=== "Code"
    ``` html
    <ui-filter dimension="company" type="select" table="stocks" label="Company"></ui-filter>
    <ui-filter dimension="company" type="segmented" options="AAPL, AMZN, GOOG"></ui-filter>
    <ui-filter dimension="region"></ui-filter>  <!-- semantic mode: the values are asked to the Host -->
    <ui-filter option="date_granularity" type="segmented" options="week:Week, month:Month"></ui-filter>
    <ui-filter option="period_comparison_method" type="segmented" options="yoy, prev_period" default="yoy"></ui-filter>
    ```

`default` gives the value at start: an option (`"true"` / `"false"` for a toggle), or the selected values of a dimension (`default="Web"`, `default="Web, Store"`). A default applies when the dashboard has no value yet: on each page with a `<source-api>`, which starts a new dashboard, including after an instant navigation.



<script type="module" src="../src/connectors/duckdb.js"></script>
<script type="module" src="../src/components/source_tables.js"></script>
<script type="module" src="../src/components/echarts.js"></script>
<script type="module" src="../src/components/datatable.js"></script>
<script type="module" src="../src/components/score_cards.js"></script>
<script type="module" src="../src/components/filters.js"></script>
