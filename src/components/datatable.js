import { ChartElement, escapeHtml, formatValue, t } from './base_chart.js';
import { formatDelta, parseFormats, readDelta } from '../format.js';
import { displayName } from '../query_spec.js';
import { barOf, columnScale, pageOf, pickColumns, searchRows, shareOf, totalsSpec } from './table_helpers.js';


// <data-table by="store_code" attributes="city, brand" measures="revenue, gross_margin" formats="revenue:eur">
// - columns are always displayed in the declared order: dimensions, attributes, measures
// - click on a column header to sort, click on a row to filter the other components
//   (Ctrl / Cmd + click to select several rows)
// - totals: a total row, computed by the engine with a second query
// - search: a search box, which filters the rows already loaded
// - page-size: the rows loaded are shown by pages
// - bars, heatmap, deltas: measures drawn as a bar behind the number, a shade of the cell, a signed and colored value
// - compare (named measures): a column "Δ" next to each measure, its variation versus the comparison period

// A flag is on when the attribute is there, unless it says "false"
const on = (value) => value !== undefined && value !== 'false';


class DataTable extends ChartElement {

  get multi_measures() {
    return true;
  }

  get css() {
    // With a search box or pages, the table scrolls between them: they stay in view
    return `
      ${this.has_tools ? '.bic-scroll' : '.bic-content'} { overflow: auto; max-height: ${this.getAttribute('max-height') || 'none'}; }
      table { width: 100%; border-collapse: collapse; font-size: .9em; }
      th, td { border-bottom: 1px solid var(--bic-border, #ddd); padding: .45em .6em; text-align: left; overflow-wrap: anywhere; vertical-align: top; }
      th { position: sticky; top: 0; background: var(--bic-bg, #fff); cursor: pointer; user-select: none; white-space: nowrap; }
      th:hover { color: var(--bic-primary, #00bdd6); }
      th:not([data-column]) { cursor: default; color: inherit; }
      td.number, th.number { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      tbody tr[data-value] { cursor: pointer; }
      tbody tr:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
      tbody tr.selected { background: color-mix(in srgb, var(--bic-primary, #00bdd6) 22%, transparent); }
      /* (a line drawn as a shadow: the border of a sticky cell does not follow it when borders are collapsed) */
      /* Only theme variables: the cells follow light and dark themes */
      td.bar {
        --bar: linear-gradient(to right, transparent var(--bar-from), var(--bar-color) var(--bar-from), var(--bar-color) var(--bar-to), transparent var(--bar-to));
        --bar-color: color-mix(in srgb, var(--bic-primary, #00bdd6) 25%, transparent);
        --bar-line: color-mix(in srgb, currentColor 35%, transparent);
        /* (as wide as the text of the cell, which has .6em of padding on each side) */
        background: var(--bar) center / calc(100% - 1.2em) 1.5em no-repeat;
        min-width: 7em;  /* room for a bar next to a short number */
      }
      td.bar.centered { background: linear-gradient(var(--bar-line), var(--bar-line)) center / 1px 100% no-repeat, var(--bar) center / calc(100% - 1.2em) 1.5em no-repeat; }
      td.up { color: var(--bic-success, #15803d); }
      td.down { color: var(--bic-error, #b91c1c); }
      td.bic-none { text-align: center; opacity: .6; }
      .bic-tools { margin-bottom: .5em; }
      .bic-search {
        box-sizing: border-box; width: 100%; max-width: 20em; padding: .35em .6em; font: inherit; font-size: .9em;
        color: inherit; background: transparent; border: 1px solid var(--bic-border, #ddd); border-radius: .4em;
      }
      .bic-search:focus-visible { outline: 2px solid var(--bic-primary, #00bdd6); outline-offset: -1px; }
      .bic-foot { display: flex; align-items: center; gap: 1em; margin-top: .5em; font-size: .85em; }
      .bic-note { opacity: .7; }
      .bic-pager { display: flex; align-items: center; gap: .6em; margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
      .bic-pager button {
        padding: .3em .7em; font: inherit; line-height: 1; color: inherit; background: transparent;
        border: 1px solid var(--bic-border, #ddd); border-radius: .4em; cursor: pointer;
      }
      .bic-pager button:hover:not(:disabled) { color: var(--bic-primary, #00bdd6); border-color: currentColor; }
      .bic-pager button:disabled { opacity: .4; cursor: default; }
      .bic-tools[hidden], .bic-foot[hidden], .bic-pager[hidden] { display: none; }
      tfoot td { position: sticky; bottom: 0; background: var(--bic-bg, #fff); font-weight: 600; border-bottom: 0; box-shadow: inset 0 1px 0 var(--bic-border, #ddd); }
    `;
  }

  init_html() {
    super.init_html();
    this.contentElement.addEventListener('click', (event) => {
      const header = event.target.closest('th');
      const row = event.target.closest('tbody tr');
      const pager = event.target.closest('.bic-pager button');
      if (pager) {
        this.page = (this.page || 0) + (pager.classList.contains('bic-next') ? 1 : -1);
        this.redraw();
        this.contentElement.querySelector('.bic-scroll').scrollTop = 0;
      }
      else if (header?.dataset.column !== undefined) {
        // Same column again: reverse the order
        const ascending = this.sort?.sort_by === header.dataset.column ? !this.sort.sort_ascending : false;
        this.sort = { sort_by: header.dataset.column, sort_ascending: ascending };
        this.page = 0;
        this.render();
      }
      else if (row && this.by && this.row_values?.[row.dataset.index] !== undefined) {
        const value = this.row_values[row.dataset.index];
        this.dashboard.filters.toggle(this.by, value, { multi: event.ctrlKey || event.metaKey });
      }
    });
    // The search text is local to the table: it is not a filter of the page, and nothing is asked again
    this.contentElement.addEventListener('input', (event) => {
      if (event.target.matches('.bic-search')) {
        this.search_text = event.target.value;
        this.page = 0;
        this.redraw();
      }
    });
  }

  // Draws the last answer again, without asking the engine
  redraw() {
    if (this.drawn) {
      this.generate_html(...this.drawn);
    }
  }

  build_spec() {
    return { ...super.build_spec(), ...(this.sort || {}) };
  }

  get has_totals() {
    return on(this.attr('totals'));
  }

  get has_search() {
    return on(this.attr('search'));
  }

  // 0: every row on one page
  get page_size() {
    const size = parseInt(this.getAttribute('page-size'), 10);
    return size > 0 ? size : 0;
  }

  // What is drawn around the table
  get has_tools() {
    return this.has_search || this.page_size > 0;
  }

  // The rows, and with `totals` the total row: two queries sent together (one request with <source-api>).
  // The second has its own key: a connector drops the previous query of a key when a new one arrives, so
  // with the key of the component the two would cancel each other.
  async get_data(spec) {
    const rows = this.dashboard.query(spec, { key: this.uid });
    const totals_spec = this.has_totals ? totalsSpec(spec) : null;
    if (!totals_spec) {
      return rows;
    }
    // A total that fails does not hide the rows: the table is drawn without its total row
    const totals = this.dashboard.query(totals_spec, { key: `${this.uid}:totals` }).catch(() => null);
    const [result, total] = await Promise.all([rows, totals]);
    return { ...result, totals: total?.rows?.[0] ? total : undefined };
  }

  on_attributes_change(names) {
    // A new order given by the page replaces the one chosen by clicking a column
    if (names.some((name) => /sort|order/.test(name))) {
      this.sort = undefined;
    }
    // The total row is not part of the query of the rows: without this, `render` would draw the last answer again
    if (names.includes('totals')) {
      this.last_result = undefined;
    }
    super.on_attributes_change(names);
  }

  generate_html(result, spec) {
    const { rows, meta = {}, totals } = result;
    if (result !== this.drawn?.[0]) {
      this.page = 0;  // another answer (a filter, another order): back to its first page
    }
    this.drawn = [result, spec];
    const declared = [...(spec.dimensions || []), ...(spec.attributes || []), ...(spec.metrics || [])];
    const names = declared.length ? declared : Object.keys(rows[0]);
    const formats = { ...(meta.formats || {}), ...parseFormats(this.getAttribute('formats')) };
    // The scales of bars and colors are measured on every row loaded (not on a page, never on the total row)
    const picked = (attribute) => pickColumns(attribute, names);
    const [bars, heatmap, deltas] = [picked(this.getAttribute('bars')), picked(this.getAttribute('heatmap')), picked(this.getAttribute('deltas'))];
    const columns = names.flatMap((name) => [{
      name,
      label: meta.labels?.[name] || displayName(name),
      format: formats[name] ?? formats[displayName(name)],
      number: rows.some((row) => typeof row[name] === 'number'),
      bars: bars.includes(name) ? columnScale(rows, name) : null,
      heatmap: heatmap.includes(name) ? columnScale(rows, name) : null,
      delta: deltas.includes(name),
    },
    // With `compare`, the answer names the column that holds the comparison value of a measure: its
    // variation is shown next to it. The engine cannot sort on it: its header has no `data-column`.
    ...(typeof meta.comparisons?.[name] === 'string' && spec.metrics?.includes(name) ? [{ variation_of: name, label: 'Δ', number: true, delta: true }] : []),
    ]);
    const by = this.by;
    const selection = [].concat(by ? (this.dashboard.filters.get(by) ?? []) : []).map(String);
    // (the total row is another answer, with its own `meta`)
    const value = (row, column, answer = meta) => (column.variation_of ? readDelta(row, answer, column.variation_of) : row[column.name]);
    // A delta is written with its sign: +4.2%
    const signed = (number) => typeof number === 'number' && number > 0;
    const text = (row, column, answer) => {
      const number = value(row, column, answer);
      if (column.variation_of) {
        return number === null ? '—' : formatDelta(number);
      }
      return (column.delta && signed(number) ? '+' : '') + formatValue(number, column.format);
    };
    // Pages are made here, from the rows loaded: `limit` still bounds what is asked from the engine
    // The text of the rows is read once per answer, not at each key pressed in the search box
    const stamp = JSON.stringify([names, formats, deltas]);
    if (this.search_cache?.result !== result || this.search_cache.stamp !== stamp) {
      this.search_cache = { result, stamp, texts: new Map() };
    }
    const found = this.has_search ? searchRows(rows, columns, this.search_text, text, this.search_cache.texts) : rows;
    const page = pageOf(found, this.page, this.page_size);
    const shown = page.rows;
    this.page = page.page;
    // The index of a row is its place among the rows drawn: a click finds the right value once the rows are
    // searched and paged
    this.row_values = shown.map((row) => (by ? row[by] : undefined));

    const cell = (row, column) => `<td${this.cell_look(value(row, column), column)}>${escapeHtml(text(row, column))}</td>`;
    const arrow = (column) => (spec.sort_by !== column.name ? '' : spec.sort_ascending ? ' ▲' : ' ▼');
    const header = columns.map((column) => (column.variation_of ? `<th class="number">${escapeHtml(column.label)}</th>` : `
      <th class="${column.number ? 'number' : ''}" data-column="${escapeHtml(column.name)}">${escapeHtml(column.label)}${arrow(column)}</th>
    `)).join('');
    const body = shown.map((row, index) => `
      <tr data-index="${index}" ${by ? 'data-value' : ''} class="${by && selection.includes(String(row[by])) ? 'selected' : ''}">
        ${columns.map((column) => cell(row, column)).join('')}
      </tr>
    `).join('') || `<tr><td class="bic-none" colspan="${columns.length}">${escapeHtml(t('Aucune ligne ne correspond', 'No matching row'))}</td></tr>`;
    const total_cell = (column) => `<td${this.cell_look(value(totals.rows[0], column, totals.meta), column, { total: true })}>${escapeHtml(text(totals.rows[0], column, totals.meta))}</td>`;
    const table = `<table><thead><tr>${header}</tr></thead><tbody>${body}</tbody>${this.total_row(totals, columns, spec, total_cell)}</table>`;
    if (!this.has_tools) {
      this.contentElement.innerHTML = table;
      return;
    }
    const parts = this.tools();
    parts.scroll.innerHTML = table;
    parts.tools.hidden = !this.has_search;
    // The search only sees the rows loaded: say so when `limit` cut the result
    const cut = this.has_search && spec.limit && rows.length >= spec.limit;
    parts.note.textContent = cut ? t(`La recherche porte sur les ${formatValue(rows.length)} premières lignes`, `Search covers the first ${formatValue(rows.length)} rows`) : '';
    parts.pager.hidden = !this.page_size;
    const count = (value) => formatValue(value);
    parts.range.textContent = `${page.total ? `${count(page.from)}–${count(page.to)}` : '0'} ${t('sur', 'of')} ${count(page.total)}`;
    parts.previous.disabled = page.page === 0;
    parts.next.disabled = page.page >= page.pages - 1;
    parts.foot.hidden = !cut && !this.page_size;
  }

  // The elements around the table. They are made once and kept from one drawing to the next: the search
  // box must keep its text and the focus while the rows change under it, the buttons of the pages too.
  tools() {
    const find = (name) => this.contentElement.querySelector(`.bic-${name}`);
    if (!find('scroll')) {
      const label = (french, english) => escapeHtml(t(french, english));
      this.contentElement.innerHTML = `
        <div class="bic-tools"><input class="bic-search" type="search" placeholder="${label('Rechercher', 'Search')}" aria-label="${label('Rechercher', 'Search')}"></div>
        <div class="bic-scroll"></div>
        <div class="bic-foot">
          <span class="bic-note"></span>
          <span class="bic-pager">
            <button type="button" class="bic-previous" aria-label="${label('Page précédente', 'Previous page')}">‹</button>
            <span class="bic-range"></span>
            <button type="button" class="bic-next" aria-label="${label('Page suivante', 'Next page')}">›</button>
          </span>
        </div>
      `;
      find('search').value = this.search_text || '';
    }
    return Object.fromEntries(['tools', 'scroll', 'foot', 'note', 'pager', 'previous', 'range', 'next'].map((name) => [name, find(name)]));
  }

  // The class and the style of a cell: ` class="number"` as ever, plus what bars, heatmap and deltas draw.
  // In the total row (`total`), only the color of a delta: a total is on another scale than the rows.
  cell_look(value, column, { total = false } = {}) {
    const classes = [column.number ? 'number' : ''];
    const styles = [];
    if (column.bars && !total) {
      const bar = barOf(value, column.bars);
      classes.push(bar.centered ? 'bar centered' : 'bar');
      styles.push(`--bar-from: ${bar.from}%; --bar-to: ${bar.to}%`);
    }
    if (column.heatmap && !total) {
      // From transparent (the smallest value) to 45 % of the primary color (the largest)
      styles.push(`background-color: color-mix(in srgb, var(--bic-primary, #00bdd6) ${Math.round(45 * shareOf(value, column.heatmap))}%, transparent)`);
    }
    if (column.delta && typeof value === 'number' && value !== 0) {
      classes.push(value > 0 ? 'up' : 'down');
    }
    return ` class="${classes.filter(Boolean).join(' ')}"${styles.length ? ` style="${styles.join('; ')}"` : ''}`;
  }

  // The total row: "Total" in the first column, nothing under the other dimensions and attributes
  total_row(totals, columns, spec, cell) {
    if (!totals) {
      return '';
    }
    const metrics = spec.metrics || [];
    const cells = columns.map((column, index) => (
      index === 0 ? `<td>${escapeHtml(t('Total', 'Total'))}</td>` :
      metrics.includes(column.variation_of ?? column.name) ? cell(column) :
      '<td></td>'
    ));
    return `<tfoot><tr>${cells.join('')}</tr></tfoot>`;
  }

}


// <table-description-chart table="stocks">: columns and types of a table
class TableDescriptionChart extends DataTable {

  build_spec() {
    return { mode: 'describe', table: this.getAttribute('table') };
  }

}


// <tables-list-chart>: every table known by the connector
class TablesListChart extends DataTable {

  build_spec() {
    return { mode: 'tables' };
  }

  on_change(change) {
    if (change.type === 'sourcesReady') {
      this.render({ force: true });
    }
  }

}


customElements.define('data-table', DataTable);
customElements.define('table-chart', class extends DataTable {});  // historical name
customElements.define('table-description-chart', TableDescriptionChart);
customElements.define('tables-list-chart', TablesListChart);
