// Global filter components, plugged on `window.dashboard.filters`.
import { followDashboard, watchAttributes, escapeHtml, t } from './base_chart.js';
import { splitList } from '../query_spec.js';

const CSS = `
  :host { display: inline-flex; align-items: center; gap: .4em; color: var(--bic-fg, inherit); font-size: .9em; vertical-align: middle; }
  label { opacity: .75; }
  select, input, button {
    font: inherit; color: inherit; background: var(--bic-bg, #fff); border: 1px solid var(--bic-border, #d1d5db);
    border-radius: .4em; padding: .35em .6em; min-height: 2.2em; box-sizing: border-box;
  }
  .segments { display: inline-flex; }
  .segments button { border-radius: 0; margin-left: -1px; cursor: pointer; }
  .segments button:first-child { border-radius: .4em 0 0 .4em; margin-left: 0; }
  .segments button:last-child { border-radius: 0 .4em .4em 0; }
  button[aria-pressed="true"] { background: var(--bic-primary, #00bdd6); border-color: var(--bic-primary, #00bdd6); color: #fff; }
  input[type="checkbox"] { min-height: 0; width: 1.1em; height: 1.1em; accent-color: var(--bic-primary, #00bdd6); }
  .problem { color: var(--bic-error, #b91c1c); font-size: .9em; }
`;

const iso = (date) => date.toISOString().slice(0, 10);

class FilterElement extends HTMLElement {

  connectedCallback() {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
    }
    this.stop_following?.();
    this.stop_following = followDashboard((dashboard) => {
      if (!this.isConnected) {
        return;
      }
      this.dashboard = dashboard;
      // `default="..."`: the value at start, when the dashboard has none yet (each page with a <source-api>
      // gets a new dashboard, so each page starts from its defaults)
      const text = this.getAttribute('default');
      if (text !== null && (this.current_value ?? null) === null) {
        const value = this.parse_default(text.trim());
        if (value !== null && value !== undefined) {
          this.current_value = value;
        }
      }
      this.unsubscribe?.();
      this.unsubscribe = dashboard.subscribe((change) => {
        if (this.watched_changes.includes(change.type)) {
          this.update();
        }
        else if (this.reloads_on?.(change)) {
          this.reload();
        }
      });
      this.reload();
    });
    // An attribute changed by a script or a framework: the control is built again (its values too)
    this.stop_watching?.();
    this.stop_watching = watchAttributes(this, () => this.dashboard && this.reload());
  }

  // (Re)builds the control. The latest call wins when several overlap.
  async reload() {
    const token = this.reload_token = (this.reload_token || 0) + 1;
    await this.init();
    if (token === this.reload_token) {
      this.update();
    }
  }

  disconnectedCallback() {
    this.stop_watching?.();
    this.stop_following?.();
    this.unsubscribe?.();
  }

}


// <date-range-filter presets="all,30d,90d,ytd" max="2026-11-30"></date-range-filter>
// Quick presets + start / end dates, plugged on `filters.setDateRange`.
// `max` is the reference day of the presets ("today" when omitted).
// `default="90d"` (a preset) or `default="2026-06-01, 2026-11-29"`: the period at start.
class DateRangeFilter extends FilterElement {

  get watched_changes() {
    return ['dateRange'];
  }

  get current_value() {
    return this.dashboard.filters.getDateRange();
  }

  set current_value(range) {
    this.dashboard.filters.setDateRange(range);
  }

  parse_default(text) {
    const dates = splitList(text);
    if (dates.length === 2 && dates.every((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))) {
      return dates;
    }
    return this.range_of(text);
  }

  static get presets() {
    return {
      all: t('Toute la période', 'All Time'),
      '7d': t('7 derniers jours', 'Last 7 days'),
      '30d': t('30 derniers jours', 'Last 30 days'),
      '90d': t('90 derniers jours', 'Last 90 days'),
      '365d': t('365 derniers jours', 'Last 365 days'),
      mtd: t('Mois en cours', 'Month To Date'),
      ytd: t('Année en cours', 'Year To Date'),
    };
  }

  // preset -> ["YYYY-MM-DD", "YYYY-MM-DD"] | null
  range_of(preset) {
    const end = this.getAttribute('max') ? new Date(`${this.getAttribute('max')}T00:00:00Z`) : new Date();
    const start = new Date(end);
    const days = preset.match(/^(\d+)d$/);
    if (days) {
      start.setUTCDate(end.getUTCDate() - parseInt(days[1], 10) + 1);
    }
    else if (preset === 'mtd') {
      start.setUTCDate(1);
    }
    else if (preset === 'ytd') {
      start.setUTCMonth(0, 1);
    }
    else {
      return null;
    }
    return [iso(start), iso(end)];
  }

  init() {
    const presets = splitList(this.getAttribute('presets') || 'all,7d,30d,90d,365d,mtd,ytd');
    this.shadowRoot.innerHTML = `
      <style>${CSS}</style>
      <select aria-label="${t('Période', 'Period')}">
        ${presets.map((preset) => `<option value="${escapeHtml(preset)}">${escapeHtml(DateRangeFilter.presets[preset] || preset)}</option>`).join('')}
        <option value="custom">${t('Personnalisée', 'Custom')}</option>
      </select>
      <input type="date" name="start" aria-label="${t('Début', 'Start')}">
      <input type="date" name="end" aria-label="${t('Fin', 'End')}">
    `;
    [this.select, this.start, this.end] = this.shadowRoot.querySelectorAll('select, input');
    this.select.addEventListener('change', () => {
      if (this.select.value !== 'custom') {
        this.dashboard.filters.setDateRange(this.range_of(this.select.value));
      }
    });
    for (const input of [this.start, this.end]) {
      input.addEventListener('change', () => {
        if (this.start.value && this.end.value && this.start.value <= this.end.value) {
          this.dashboard.filters.setDateRange([this.start.value, this.end.value]);
        }
      });
    }
  }

  update() {
    const range = this.dashboard.filters.getDateRange();
    this.start.value = range?.[0] || '';
    this.end.value = range?.[1] || '';
    const preset = [...this.select.options].find((option) => JSON.stringify(this.range_of(option.value)) === JSON.stringify(range) && option.value !== 'custom');
    this.select.value = preset ? preset.value : 'custom';
  }

}


// <ui-filter dimension="region" type="select" options="Nord, Sud" label="Région" multiple>
// <ui-filter dimension="channel" type="segmented" table="sales">      (options read from the data)
// <ui-filter dimension="region">                                    (semantic mode: values asked to the Host)
// <ui-filter option="show_forecast" type="toggle" label="Forecast">
// <ui-filter option="date_granularity" type="segmented" options="day:Jour, month:Mois">
//
// With `dimension`, the component drives `filters.set(dimension, ...)`.
// With `option`, it drives a global business option: `filters.setOption(option, ...)`.
class UiFilter extends FilterElement {

  get watched_changes() {
    return this.option ? ['options'] : ['filters'];
  }

  // Values read from the data are read again when the data is reloaded or when the Host changes
  // the variables (another user profile means other allowed values).
  reloads_on(change) {
    const from_data = this.getAttribute('type') !== 'toggle' && !this.hasAttribute('options');
    return from_data && (change.type === 'variables' || (change.type === 'sourcesReady' && change.reload));
  }

  get value() {
    return this.option ? this.dashboard.filters.getOptions()[this.option] : this.dashboard.filters.get(this.dimension);
  }

  // `default="yoy"` (an option; "true" / "false" for a toggle) or `default="Web"`, `default="Web, Store"` (a dimension)
  get current_value() {
    const option = this.getAttribute('option');
    return option ? this.dashboard.filters.getOptions()[option] : this.dashboard.filters.get(this.getAttribute('dimension'));
  }

  set current_value(value) {
    const option = this.getAttribute('option');
    if (option) {
      this.dashboard.filters.setOption(option, value);
    }
    else {
      this.dashboard.filters.set(this.getAttribute('dimension'), value);
    }
  }

  parse_default(text) {
    if (this.getAttribute('option')) {
      return text === 'true' ? true : text === 'false' ? false : text;
    }
    const values = splitList(text);
    return values.length > 1 ? values : (values[0] ?? null);
  }

  set value(value) {
    if (this.option) {
      this.dashboard.filters.setOption(this.option, value);
    }
    else {
      this.dashboard.filters.set(this.dimension, value);
    }
  }

  // options="value:Label, other" or, without the attribute, the distinct values of the dimension,
  // asked to the connector: a query with one dimension and no measure. It works with `table="..."`
  // and in semantic mode (no other attribute needed; `measure` is optional).
  async load_choices() {
    if (this.hasAttribute('options')) {
      return splitList(this.getAttribute('options')).map((choice) => {
        const [value, label] = choice.split(':');
        return { value: value.trim(), label: (label || value).trim() };
      });
    }
    const table = this.getAttribute('table');
    const measure = this.getAttribute('measure');
    if (!this.dimension) {
      return [];
    }
    const spec = {
      ...(table ? { table } : {}),  // no `table` key at all in semantic mode
      metrics: measure ? [measure] : [],
      dimensions: [this.dimension],
      filters: null,
      date_range: null,
      sort_by: this.dimension,
      sort_ascending: true,
    };
    const { rows } = await this.dashboard.query(spec);
    return rows.map((row) => ({ value: row[this.dimension], label: String(row[this.dimension]) }));
  }

  async init() {
    this.dimension = this.getAttribute('dimension');
    this.option = this.getAttribute('option');
    this.type = this.getAttribute('type') || 'select';
    const label = this.getAttribute('label') ?? this.dimension ?? this.option;
    const id = 'control';
    this.error = undefined;
    let control;
    if (this.type === 'toggle') {
      control = `<input type="checkbox" id="${id}">`;
    }
    else {
      try {
        this.choices = await this.load_choices();
      }
      catch (error) {
        // Never a silently empty control: the reason is shown next to it
        console.warn(`<ui-filter>: could not load the values of ${this.dimension}`, error);
        this.choices = [];
        this.error = error?.message || String(error);
      }
      if (!this.choices.length && !this.error) {
        this.error = t('Aucune valeur disponible', 'No value available');
      }
      const choices = this.choices.map((choice, index) => ({ ...choice, index, label: escapeHtml(choice.label) }));
      if (this.type === 'segmented') {
        control = `<span class="segments" role="group" id="${id}">${choices.map((choice) => `<button type="button" data-index="${choice.index}">${choice.label}</button>`).join('')}</span>`;
      }
      else {
        control = `
          <select id="${id}" ${this.hasAttribute('multiple') ? 'multiple' : ''}>
            ${this.hasAttribute('multiple') ? '' : `<option value="">${t('Tous', 'All')}</option>`}
            ${choices.map((choice) => `<option value="${choice.index}">${choice.label}</option>`).join('')}
          </select>`;
      }
    }
    const problem = this.error ? `<span class="problem" role="alert">${escapeHtml(this.error)}</span>` : '';
    this.shadowRoot.innerHTML = `<style>${CSS}</style>${label ? `<label for="${id}">${escapeHtml(label)}</label>` : ''}${control}${problem}`;
    this.dataset.state = this.error ? 'error' : 'ready';
    this.control = this.shadowRoot.getElementById(id);

    if (this.type === 'toggle') {
      // A toggle is a boolean option, or a filter on a fixed value: <ui-filter dimension="channel" value="Web" type="toggle">
      this.control.addEventListener('change', () => {
        const on = this.dimension ? this.getAttribute('value') : true;
        this.value = this.control.checked ? on : (this.dimension ? null : false);
      });
    }
    else if (this.type === 'segmented') {
      this.control.addEventListener('click', (event) => {
        const button = event.target.closest('button');
        if (button) {
          const value = this.choices[button.dataset.index].value;
          // Options always keep a value; a dimension filter is removed by a second click
          this.value = this.value === value && !this.option ? null : value;
        }
      });
    }
    else {
      this.control.addEventListener('change', () => {
        const values = [...this.control.selectedOptions].filter((option) => option.value !== '').map((option) => this.choices[option.value].value);
        this.value = values.length > 1 ? values : (values[0] ?? null);
      });
    }
  }

  update() {
    const selected = [].concat(this.value ?? []);
    if (this.type === 'toggle') {
      this.control.checked = this.dimension ? selected.includes(this.getAttribute('value')) : this.value === true;
    }
    else if (this.type === 'segmented') {
      this.control.querySelectorAll('button').forEach((button) => {
        button.setAttribute('aria-pressed', String(selected.includes(this.choices[button.dataset.index].value)));
      });
    }
    else {
      for (const option of this.control.options) {
        option.selected = option.value === '' ? selected.length === 0 : selected.includes(this.choices[option.value].value);
      }
    }
  }

}


customElements.define('date-range-filter', DateRangeFilter);
customElements.define('ui-filter', UiFilter);

export { DateRangeFilter, UiFilter };
