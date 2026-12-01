// Historical name of the date range control.
// <date-range-picker> is now <date-range-filter> (see filters.js), plugged on `window.dashboard.filters.setDateRange`.
import { DateRangeFilter } from './filters.js';

customElements.define('date-range-picker', class extends DateRangeFilter {});
