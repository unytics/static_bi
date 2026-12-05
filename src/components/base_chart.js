// Base class of every BI component.
//
// A component never builds SQL and never imports a connector. It only:
// 1. turns its HTML attributes into a QuerySpec (`build_spec`)
// 2. asks `window.dashboard.query(spec)` for `{ rows, meta }`
// 3. renders the result (`generate_html`)
// 4. re-renders when `window.dashboard.subscribe` reports a change

import { buildQuerySpec, displayName, splitList } from '../query_spec.js';
import { CSV, PNG, fileName, toCsv } from '../export.js';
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
  /* The download button (attribute download): in the row of the title, or over the corner of a component without one */
  :host([data-download]) { position: relative; }
  :host([data-download]) .bic-title { min-height: 1.7em; padding-right: 2.2em; }
  .bic-download { position: absolute; top: 0; right: 0; z-index: 2; opacity: 0; transition: opacity .15s; font-size: .8rem; line-height: 1; }
  :host(:hover) .bic-download, .bic-download:focus-within, .bic-download.open { opacity: 1; }
  @media (hover: none) { .bic-download { opacity: 1; } }
  .bic-download[hidden], .bic-download-menu[hidden] { display: none; }
  .bic-download button {
    font: inherit; color: var(--bic-fg, inherit); background: var(--bic-bg, #fff); cursor: pointer;
    border: 1px solid var(--bic-border, #ddd); border-radius: .35em;
  }
  .bic-download button:hover, .bic-download button:focus-visible { color: var(--bic-primary, #00bdd6); border-color: currentColor; }
  .bic-download-button { display: flex; align-items: center; justify-content: center; width: 1.9em; height: 1.9em; padding: 0; }
  .bic-download-button svg { width: 1.1em; height: 1.1em; }
  .bic-download-menu { position: absolute; top: calc(100% + .2em); right: 0; display: flex; flex-direction: column; gap: .2em; }
  .bic-download-menu button { padding: .35em .8em; text-align: left; white-space: nowrap; }
  @keyframes bic-shimmer { from { background-position: 200% 0; } to { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .bic-skeleton { animation: none; } }
`;

const DOWNLOAD_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v8M4.5 6.8 8 10.3l3.5-3.5M2.5 13.5h11"/></svg>';
const DOWNLOAD_TYPES = { csv: CSV, png: PNG };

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

  // Several measures (`measures="a, b"`) are only accepted by tables.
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
    if (this.close_download_menu) {
      document.removeEventListener('pointerdown', this.close_download_menu, true);
    }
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

  // ---- Download (attribute `download`) ----

  // The formats this component can give. A subclass adds its own with a method `export_<format>()`
  // that returns the content of the file (charts: `png`).
  get export_formats() {
    return ['csv'];
  }

  // What the button offers: `download` alone, every format; `download="csv"`, that one.
  get download_formats() {
    if (!this.hasAttribute('download')) {
      return [];
    }
    const asked = splitList(this.getAttribute('download')).map((format) => format.toLowerCase());
    return asked.length ? this.export_formats.filter((format) => asked.includes(format)) : this.export_formats;
  }

  // The columns of the CSV, in the order the component shows them: dimensions, attributes, measures.
  export_columns({ rows }, spec) {
    const declared = [...(spec.dimensions || []), ...(spec.attributes || []), ...(spec.metrics || [])];
    return declared.length ? declared : Object.keys(rows[0] || {});
  }

  // The rows of the last answer: what the component shows. No new query.
  export_csv() {
    const result = this.last_result || { rows: [] };
    return toCsv(result.rows, this.export_columns(result, this.build_spec()), { labels: result.meta?.labels });
  }

  // The file is named after the title of the component, or its first measure
  export_name() {
    const spec = this.build_spec();
    return this.getAttribute('title') || displayName(spec.metrics?.[0] || spec.dimensions?.[0] || '');
  }

  // The component never saves a file itself: the connector does (in a sandboxed frame, the Host decides).
  async download_file(format) {
    try {
      const content = format === 'csv' ? this.export_csv() : await this[`export_${format}`]();
      await this.dashboard.download({ name: fileName(this.export_name(), format), type: DOWNLOAD_TYPES[format], content });
    }
    catch (error) {
      console.error(error);
    }
  }

  toggle_download_menu(open) {
    const menu = this.downloadElement.querySelector('.bic-download-menu');
    const button = this.downloadElement.querySelector('.bic-download-button');
    if (!menu) {
      return;
    }
    menu.hidden = !open;
    this.downloadElement.classList.toggle('open', open);
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      menu.querySelector('button').focus();  // the keyboard is in the menu: Tab goes through it, Escape closes it
    }
    // A click anywhere else closes the menu
    this.close_download_menu ||= (event) => !event.composedPath().includes(this.downloadElement) && this.toggle_download_menu(false);
    document[open ? 'addEventListener' : 'removeEventListener']('pointerdown', this.close_download_menu, true);
  }

  // Called at each change of state. Without `download`, or with a connector that cannot save a file,
  // nothing is added to the component.
  update_download_button(state) {
    const formats = typeof this.dashboard?.download === 'function' ? this.download_formats : [];
    if (!formats.length) {
      if (this.downloadElement) {
        this.toggle_download_menu(false);
        this.downloadElement.remove();
        this.downloadElement = undefined;
        delete this.dataset.download;
      }
      return;
    }
    if (!this.downloadElement) {
      this.downloadElement = document.createElement('div');
      this.downloadElement.className = 'bic-download';
      this.downloadElement.addEventListener('click', (event) => {
        const menu = this.downloadElement.querySelector('.bic-download-menu');
        const item = event.target.closest('[data-format]');
        if (!event.target.closest('button')) {
          return;
        }
        if (item || !menu) {
          this.download_file(item ? item.dataset.format : this.download_formats[0]);
        }
        if (item) {
          // The entry is about to be hidden: the focus goes back to the button, not nowhere
          this.downloadElement.querySelector('.bic-download-button').focus();
        }
        this.toggle_download_menu(!item && menu?.hidden);
      });
      this.downloadElement.addEventListener('keydown', (event) => {
        if (!this.downloadElement.classList.contains('open')) {
          return;
        }
        if (event.key === 'Escape') {
          this.toggle_download_menu(false);
          this.downloadElement.querySelector('.bic-download-button').focus();
        }
        // Tab leaves the menu: left open, it would stay over the component. (Seen once the focus has moved,
        // and from the key rather than from `focusout`: a click on an entry does not focus it in Safari.)
        if (event.key === 'Tab') {
          setTimeout(() => this.downloadElement && !this.downloadElement.contains(this.shadowRoot.activeElement) && this.toggle_download_menu(false));
        }
        // A menu is walked with the arrows
        const items = [...this.downloadElement.querySelectorAll('[role="menuitem"]')];
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (step) {
          event.preventDefault();
          items[(items.indexOf(this.shadowRoot.activeElement) + step + items.length) % items.length].focus();
        }
      });
      this.shadowRoot.append(this.downloadElement);
    }
    if (this.dataset.download !== formats.join(' ')) {
      this.toggle_download_menu(false);
      this.dataset.download = formats.join(' ');
      const label = t('Télécharger', 'Download');
      const menu = formats.length > 1;
      this.downloadElement.innerHTML = `
        <button type="button" class="bic-download-button" aria-label="${label}" title="${label}" ${menu ? 'aria-haspopup="menu" aria-expanded="false"' : ''}>${DOWNLOAD_ICON}</button>
        ${menu ? `<div class="bic-download-menu" role="menu" hidden>${formats.map((format) => `<button type="button" role="menuitem" data-format="${format}">${format.toUpperCase()}</button>`).join('')}</div>` : ''}
      `;
    }
    // Nothing to download while the component is loading, empty or in error
    this.downloadElement.hidden = state !== 'ready';
    if (state !== 'ready') {
      this.toggle_download_menu(false);
    }
    // The button sits in the row of the title: without a title, the row is kept for it
    if (this.show_title !== false && this.titleElement.hidden) {
      this.titleElement.hidden = false;
      this.titleElement.textContent = '';
    }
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
    this.update_download_button(state);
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
