// Base class of every BI component.
//
// A component never builds SQL and never imports a connector. It only:
// 1. turns its HTML attributes into a QuerySpec (`build_spec`)
// 2. asks `window.dashboard.query(spec)` for `{ rows, meta }`
// 3. renders the result (`generate_html`)
// 4. re-renders when `window.dashboard.subscribe` reports a change

import { buildQuerySpec, splitList } from '../query_spec.js';
import { escapeHtml, formatValue, slugify, titleify } from '../format.js';


// Resolves with `window.dashboard` as soon as a connector has installed it.
// (and, inside a sandboxed iframe, as soon as the Host has sent the initial state)
export function whenDashboard() {
  // Read after the current DOM operation: an element inserted with the components (<source-api>,
  // <source-table>) installs its connector first, wherever it is in the page.
  return Promise.resolve().then(() => new Promise((resolve) => {
    if (typeof window.dashboard?.query === 'function') {
      return resolve(window.dashboard);
    }
    document.addEventListener('dashboard-ready', () => resolve(window.dashboard), { once: true });
  })).then((dashboard) => Promise.resolve(dashboard.whenReady).then(() => dashboard));
}

// Calls `bind(dashboard)` with `window.dashboard`, then again each time another one is installed: a page
// reached without reloading (instant navigation) may bring a <source-api> or a <source-table> whose
// connector is defined after the components were given the previous one. Returns a function that stops.
export function followDashboard(bind) {
  let current;
  let stopped = false;
  const check = () => whenDashboard().then((dashboard) => {
    // (an older check may finish after a newer one: only the dashboard of the page counts)
    if (!stopped && dashboard !== current && dashboard === window.dashboard) {
      current = dashboard;
      bind(dashboard);
    }
  });
  document.addEventListener('dashboard-ready', check);
  check();
  return () => {
    stopped = true;
    document.removeEventListener('dashboard-ready', check);
  };
}

// Attributes that do not describe what a component shows: set by the component itself (data-state),
// or by the page for its layout (class, style...).
const IGNORED_ATTRIBUTES = /^(data-|aria-)|^(class|style|id|hidden|slot|role|tabindex)$/;

// Calls `onChange(names)` when attributes of `element` change: once for the changes made together (a
// framework re-rendering a component, a script setting several attributes), and only for a value that
// differs from the previous one. Returns a function that stops.
export function watchAttributes(element, onChange) {
  const observer = new MutationObserver((records) => {
    const previous = new Map();
    for (const record of records) {
      if (!previous.has(record.attributeName)) {
        previous.set(record.attributeName, record.oldValue);
      }
    }
    const names = [...previous].filter(([name, before]) => !IGNORED_ATTRIBUTES.test(name) && element.getAttribute(name) !== before).map(([name]) => name);
    if (names.length) {
      onChange(names);
    }
  });
  observer.observe(element, { attributes: true, attributeOldValue: true });
  return () => observer.disconnect();
}

// Labels are in English unless the page says <html lang="fr">
const FRENCH = (document.documentElement.lang || '').toLowerCase().startsWith('fr');
export const t = (french, english) => (FRENCH ? french : english);

const BASE_CSS = `
  :host { display: block; color: var(--bic-fg, inherit); font: inherit; }
  .bic-title { font-weight: 600; font-size: .95em; margin-bottom: .35em; }
  .bic-body { position: relative; min-height: 2.4em; }
  .bic-content { transition: opacity .15s; }
  :host([data-state="loading"]) .bic-content { opacity: .45; }
  :host([data-state="empty"]) .bic-content, :host([data-state="error"]) .bic-content, :host([data-blank="true"]) .bic-content { visibility: hidden; }
  .bic-overlay {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    text-align: center; font-size: .85em; pointer-events: none; overflow: hidden;
  }
  .bic-overlay[hidden] { display: none; }
  .bic-skeleton {
    width: 100%; height: 100%; min-height: 2.4em; border-radius: .4em;
    background: linear-gradient(90deg, transparent, color-mix(in srgb, currentColor 12%, transparent), transparent)
      color-mix(in srgb, currentColor 6%, transparent);
    background-size: 200% 100%; animation: bic-shimmer 1.2s linear infinite;
  }
  .bic-empty { opacity: .6; }
  .bic-error {
    color: var(--bic-error, #b91c1c); padding: .5em .75em; border-radius: .4em; pointer-events: auto;
    border: 1px solid color-mix(in srgb, currentColor 40%, transparent); max-height: 100%; overflow: auto;
    overflow-wrap: anywhere; white-space: pre-wrap; text-align: left;
  }
  @keyframes bic-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .bic-skeleton { animation: none; } }
`;

// `window.dashboard.ready()` is called once, when every component present in the page
// has finished its first render.
let pendingFirstRenders = 0;
let readyAnnounced = false;
let uid = 0;

function firstRenderDone() {
  pendingFirstRenders -= 1;
  setTimeout(() => {
    if (pendingFirstRenders === 0 && !readyAnnounced) {
      readyAnnounced = true;
      window.dashboard?.ready();
    }
  }, 0);
}


class ChartElement extends HTMLElement {

  // Several measures (`measures="a, b"`): accepted by tables, and by bar, line and area charts.
  get multi_measures() {
    return false;
  }

  get default_sort() {
    return {};
  }

  get rerender_when_filter_changes() {
    return true;
  }

  get css() {
    return '';
  }

  // First existing attribute among aliases: this.attr('breakdown-by', 'breakdown_by')
  attr(...names) {
    for (const name of names) {
      if (this.hasAttribute(name)) {
        return this.getAttribute(name);
      }
    }
    return undefined;
  }

  // The dimension shown by the component: clicking one of its values filters the other components.
  get by() {
    return splitList(this.attr('by'))[0];
  }

  // React 19 gives a prop as a property when the element has one of that name: `<bar-chart by="country">`
  // then sets `element.by`. The attribute stays what the component reads.
  set by(value) {
    if (value === null || value === undefined) {
      this.removeAttribute('by');
    }
    else {
      this.setAttribute('by', value);
    }
  }

  get is_table_mode() {
    return this.hasAttribute('table');
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      this.uid = ++uid;
      this.render_token = 0;
      this.init_html();
      this.first_render_pending = true;
      pendingFirstRenders += 1;
    }
    this.stop_following?.();
    this.stop_following = followDashboard((dashboard) => {
      if (!this.isConnected) {
        return;
      }
      this.dashboard = dashboard;
      this.unsubscribe?.();
      this.unsubscribe = dashboard.subscribe((change) => this.on_change(change));
      this.render({ force: true });
    });
    // An attribute changed by a script or a framework (React, Vue, Svelte): the component follows it
    this.stop_watching?.();
    this.stop_watching = watchAttributes(this, (names) => this.on_attributes_change(names));
  }

  disconnectedCallback() {
    this.stop_watching?.();
    this.stop_following?.();
    this.unsubscribe?.();
    this.render_token += 1;  // a render still running is abandoned
    if (this.first_render_pending) {
      // Removed before its first render: it must not hold `dashboard.ready()` back forever
      this.first_render_pending = false;
      firstRenderDone();
    }
  }

  init_html() {
    this.attachShadow({ mode: 'open' });
    this.shadowRoot.innerHTML = `
      <style></style>
      <div class="bic-title" hidden></div>
      <div class="bic-body">
        <div class="bic-content"></div>
        <div class="bic-overlay" hidden></div>
      </div>
    `;
    this.styleElement = this.shadowRoot.querySelector('style');
    this.styleElement.textContent = BASE_CSS + this.css;
    this.titleElement = this.shadowRoot.querySelector('.bic-title');
    this.contentElement = this.shadowRoot.querySelector('.bic-content');
    this.overlayElement = this.shadowRoot.querySelector('.bic-overlay');
  }

  build_spec() {
    const attrs = Object.fromEntries([...this.attributes].map((attribute) => [attribute.name, attribute.value]));
    const filters = this.dashboard?.filters;
    const state = filters ? { filters: filters.getAll(), dateRange: filters.getDateRange(), options: filters.getOptions() } : {};
    return buildQuerySpec(attrs, state, { multi: this.multi_measures, defaultSort: this.default_sort });
  }

  async get_data(spec) {
    return this.dashboard.query(spec, { key: this.uid });
  }

  is_empty(result) {
    return !result.rows || result.rows.length === 0;
  }

  generate_html(result, spec) {
    throw new Error('Not implemented');
  }

  on_change(change) {
    if (change.type === 'theme') {
      return this.on_theme_change();
    }
    if (change.type === 'sourcesReady') {
      // Queries wait for their table by themselves: only a data reload needs a new render.
      if (this.is_table_mode && (change.reload || this.state === 'error')) {
        this.render({ force: true });
      }
      return;
    }
    if (this.rerender_when_filter_changes) {
      this.render({ force: change.type === 'variables' });
    }
  }

  on_theme_change() {
  }

  // Attributes changed after the first render: the style may depend on them (height), the query too.
  // `render` asks the connector again only when the query changed; otherwise it draws the last answer again.
  on_attributes_change(names) {
    this.styleElement.textContent = BASE_CSS + this.css;
    this.render();
  }

  // states: loading (skeleton on first load, dimmed content afterwards) | ready | empty | error
  set_state(state, message = '') {
    this.state = state;
    this.dataset.state = state;
    // What was drawn before an error or an empty answer is out of date (it may even have been
    // computed for another viewer): while the next answer loads, a skeleton is shown, never that drawing.
    if (state !== 'loading') {
      this.shows_content = state === 'ready';
    }
    const first_load = state === 'loading' && !this.shows_content;
    this.dataset.blank = String(first_load);
    this.overlayElement.hidden = !(first_load || state === 'empty' || state === 'error');
    this.overlayElement.innerHTML = (
      first_load ? '<div class="bic-skeleton"></div>' :
      state === 'empty' ? `<div class="bic-empty">${t('Aucune donnée', 'No data')}</div>` :
      state === 'error' ? `<div class="bic-error" role="alert">${escapeHtml(message)}</div>` :
      ''
    );
    const title = this.getAttribute('title');
    const show_title = Boolean(title) && this.show_title !== false;
    this.titleElement.hidden = !show_title;
    if (show_title) {
      this.titleElement.textContent = title;
    }
  }

  async render({ force = false } = {}) {
    if (!this.dashboard) {
      return;
    }
    const token = ++this.render_token;
    try {
      const spec = this.build_spec();
      // The answer also depends on the global options the Host may read (a business switch such as
      // <ui-filter option="exclude_discounts" type="toggle">), even though they are not part of the spec.
      const { date_granularity, period_comparison_method, ...host_options } = this.dashboard.filters.getOptions();
      const spec_json = JSON.stringify([spec, host_options]);
      if (force || spec_json !== this.last_spec_json || !this.last_result) {
        this.set_state('loading');
        const result = await this.get_data(spec);
        if (token !== this.render_token) {
          return;  // a newer render started meanwhile
        }
        this.last_result = result;
        this.last_spec_json = spec_json;
      }
      // Same query as before (e.g. the selection of this very chart changed): no round trip.
      if (this.is_empty(this.last_result)) {
        this.set_state('empty');
      }
      else {
        this.set_state('ready');
        await this.generate_html(this.last_result, spec);
      }
    }
    catch (error) {
      if (token !== this.render_token || error?.name === 'AbortError') {
        return;
      }
      this.last_result = undefined;
      this.set_state('error', error?.message || String(error));
    }
    if (this.first_render_pending) {
      this.first_render_pending = false;
      firstRenderDone();
    }
  }

}


export {
  ChartElement,
  escapeHtml,
  formatValue,
  formatValue as humanize,
  slugify,
  titleify,
};
