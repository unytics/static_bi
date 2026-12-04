# GitHub Stars

<span class="setup__tag">1 · Static page</span>

[Source on GitHub](https://github.com/unytics/bi-components/blob/main/docs/examples/github-stars.md) · [Guide](../guides/static-page.md#load-your-data)

The stars history of any public GitHub repository. A script fetches the data from an API, gives it to a `<source-table>`, and the components query it in the browser.


<div style="display: flex">
    <input id="repo_input" placeholder="unytics/bigfunctions" value="unytics/bigfunctions" style="border: 1px #c2f0f0 solid; font-size: 0.8rem; padding: 0.5rem; line-height: 1.6;"></input>
    <button id="submit_button" class="md-button md-button--primary">Get Stars</button>
</div>


<source-table name="stars_history"></source-table>

<score-card
    table="stars_history"
    title="Nb Stars"
    measure="max(nb_stars)">
</score-card>

<line-chart
    table="stars_history"
    by="date"
    measure="nb_stars"
    sort-by="date">
</line-chart>


> The script sets `source_table.data` to the records it fetched, then calls `source_table.load(true)`: every component of the table is refreshed.


??? info "See the code"

    ``` html
    # GitHub Stars

    Show the Stars History of any public GitHub repository.

    <div>
        <input id="repo_input"></input>
        <button id="submit_button">Get Stars</button>
    </div>


    <source-table name="stars_history"></source-table>

    <score-card
        table="stars_history"
        title="Nb Stars"
        measure="max(nb_stars)">
    </score-card>

    <line-chart
        table="stars_history"
        by="date"
        measure="nb_stars"
        sort-by="date">
    </line-chart>


    <script>
        const source_table = document.querySelector("source-table");
        const repo_input = document.getElementById("repo_input");

        const load_data = async () => {
            const repo = repo_input.value;
            const response = await fetch(`https://unytics.io/github_star_history/?repo=${repo}`)
            source_table.data = await response.json();
            await source_table.load(true);
        }

        const submit_button = document.getElementById("submit_button");
        submit_button.onclick = load_data;
    </script>

    <script src="https://unytics.io/bi-components/dist/bi-components.js" defer></script>
    ```




<script type="module">

const source_table = document.querySelector("source-table");
const repo_input = document.getElementById("repo_input");
const submit_button = document.getElementById("submit_button");

const load_data = async () => {
    const repo = repo_input.value;
    if (!repo) {
        return;
    }
    const response = await fetch(`https://unytics.io/github_star_history/?repo=${repo}`)
    source_table.data = await response.json();
    await source_table.load(true);
}

submit_button.onclick = load_data;
repo_input.addEventListener("keyup", ({key}) => {
    if (key === "Enter") {
        load_data();
    }
});

customElements.whenDefined('source-table').then(load_data);

</script>





<script type="module" src="../../src/connectors/duckdb.js"></script>
<script type="module" src="../../src/components/source_tables.js"></script>
<script type="module" src="../../src/components/score_cards.js"></script>
<script type="module" src="../../src/components/echarts.js"></script>
<script type="module" src="../../src/components/bar_chart_grid.js"></script>
<script type="module" src="../../src/components/datatable.js"></script>
