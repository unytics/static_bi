// <url-state></url-state>: the selection of the page (filters, period, options) lives in its address, so a
// view can be shared as a link and survives a reload.
//
//   /dashboard?f.region=North&from=2026-01-01&to=2026-03-31
//
// - prefix="sales": `sales.f.region=North`, for several dashboards in one page.
// - mode="hash": the fragment (#f.region=North) instead of the query string, for a site whose server
//   refuses parameters it does not know.
//
// It renders nothing. In a sandboxed frame it is not defined (the frame cannot read or write the address of
// the page): the Host uses readUrlState and writeUrlState of ../url_state.js.
import { readUrlState, writeUrlState } from '../url_state.js';

const WRITTEN = ['filters', 'dateRange', 'options'];

class UrlState extends HTMLElement {

  connectedCallback() {
    // Not followDashboard: it calls back later (after a promise), once the filters with a `default` have
    // applied it "when the dashboard has none". Here the address is applied in the same task as the dashboard
    // is installed (the "dashboard-ready" event), or at once when it is already there: the components, which
    // all wait for a promise, then find the selection of the address, wherever this element is in the page.
    this.bind = () => this.follow(window.dashboard);
    document.addEventListener('dashboard-ready', this.bind);
    this.bind();
  }

  disconnectedCallback() {
    document.removeEventListener('dashboard-ready', this.bind);
    this.unsubscribe?.();
    this.dashboard = undefined;
  }

  get settings() {
    return { prefix: this.getAttribute('prefix') || '', mode: this.getAttribute('mode') || undefined };
  }

  follow(dashboard) {
    // (an element with id="dashboard" also shows up as window.dashboard)
    if (typeof dashboard?.query !== 'function' || dashboard === this.dashboard) {
      return;
    }
    this.dashboard = dashboard;
    // Only what the address has: the rest keeps its value, and its `default`. The address is laid over the
    // selection the dashboard has, filter by filter and option by option: when this element comes after the
    // defaults were applied (src/bi-components.js loaded as a module does not fix the order), a filter that
    // is not in the address keeps its default, as it does when the address comes first.
    const { filters, dateRange, options } = readUrlState(this.settings);
    const state = {
      ...(filters ? { filters: { ...dashboard.filters.getAll(), ...filters } } : {}),
      ...(dateRange ? { dateRange } : {}),
      ...(options ? { options: { ...dashboard.filters.getOptions(), ...options } } : {}),
    };
    if (Object.keys(state).length) {
      dashboard.sync(state);
    }
    this.unsubscribe?.();
    this.unsubscribe = dashboard.subscribe((change) => {
      if (WRITTEN.includes(change.type)) {
        this.write();
      }
    });
  }

  // Once for the changes made together (a "reset" button clears the filters, then the period)
  write() {
    if (this.writing) {
      return;
    }
    this.writing = true;
    queueMicrotask(() => {
      this.writing = false;
      const { dashboard } = this;
      if (!dashboard || dashboard !== window.dashboard) {
        return;
      }
      writeUrlState({
        filters: dashboard.filters.getAll(),
        dateRange: dashboard.filters.getDateRange(),
        options: dashboard.filters.getOptions(),
      }, this.settings);
    });
  }

}

customElements.define('url-state', UrlState);

export { UrlState };
