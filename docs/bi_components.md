# BI Components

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


<br>

## Controls

### Date Range

Quick presets and start / end dates. Applies to the tables declaring a `date-column` on their `<source-table>`.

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
    ```



<input id="email_input"></input>
<button id="email_input_submit_button">Submit</button>

<script>
document.getElementById('email_input_submit_button').onclick = async (event) => {
    alert('hello!');
    const email = document.getElementById('email_input_submit_button').value;
    alert(email);
    const google_form_url = 'https://docs.google.com/forms/d/e/1FAIpQLSe03sAb8y_h4YWTNujH3vFpYFkgAAsGeH8l3kK6wOygIqV08w/viewform?usp=pp_url&entry.1010327462=';
    const submission_url = google_form_url + email;
    const response = await fetch(
        submission_url,
        {
            method: 'POST',
            mode: 'no-cors',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
        }
    );
    alert('Thanks');
</script>


<script type="module" src="../../src/connectors/duckdb.js"></script>
<script type="module" src="../../src/components/source_tables.js"></script>
<script type="module" src="../../src/components/echarts.js"></script>
<script type="module" src="../../src/components/datatable.js"></script>
<script type="module" src="../../src/components/score_cards.js"></script>
<script type="module" src="../../src/components/filters.js"></script>
