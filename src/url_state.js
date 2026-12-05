// The selection of a dashboard (filters, period, options) as parameters of an address, so that a view can
// be shared as a link:
//
//   /dashboard?f.region=North&f.channel=Web&f.channel=Store&from=2026-01-01&to=2026-03-31&o.exclude_discounts=json:true
//
// - a filter is `f.<dimension>=<value>`, repeated for a list of values;
// - the period is `from` and `to`, both YYYY-MM-DD;
// - an option is `o.<name>=<value>`;
// - a value is a string, unless it starts with `json:`: a number, a boolean, or a string that itself starts
//   with `json:`, written as JSON (`f.year=json:2026`);
// - `prefix: 'sales'` gives `sales.f.region=North`: several dashboards in one page.
//
// encodeState, decodeState and mergeState are pure (no DOM): they run in Node. readUrlState and writeUrlState
// read and write the address of the page, for a Host; <url-state> (components/url_state.js) does it for a page.
//
// Threat: the address is written by anyone (a link in an e-mail). Decoding is bounded, so that a huge address
// neither freezes the page nor fills the state, and it only ever gives filters, a period and options: what a
// click in the dashboard gives. The queries then go through the usual checks (the Host in the sandbox, your
// server with <source-api>). The address never gives a viewer more than a click would.

// The limits of sanitizeFilters and handleFilterSet in connectors/host-bridge.js: what the address sets is
// what a Host would accept from a dashboard.
const MAX_FILTERS = 100;
const MAX_VALUES = 1000;
const MAX_TEXT = 256;
const MAX_NAME = 200;
const MAX_OPTIONS = 100;
const OPTION_NAME = /^\w{1,100}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const JSON_PREFIX = 'json:';
// A string of MAX_TEXT characters, each written \uXXXX, between quotes: no valid value is longer as JSON
const MAX_JSON = MAX_TEXT * 6 + 2;

const isValue = (value) => typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= MAX_TEXT);
// `filters.__proto__ = [...]` would change what the object is instead of adding a filter
const isName = (name, max) => name.length > 0 && name.length <= max && name !== '__proto__';

function encodeValue(value) {
  return typeof value === 'string' && !value.startsWith(JSON_PREFIX) ? value : JSON_PREFIX + JSON.stringify(value);
}

// -> the value, or undefined for a text that is not a value
function decodeValue(text) {
  if (!text.startsWith(JSON_PREFIX)) {
    return text.length <= MAX_TEXT ? text : undefined;
  }
  if (text.length > JSON_PREFIX.length + MAX_JSON) {
    return undefined;  // not parsed at all: a megabyte of JSON costs nothing
  }
  try {
    const value = JSON.parse(text.slice(JSON_PREFIX.length));
    return isValue(value) ? value : undefined;  // never an object, a list or null
  }
  catch {
    return undefined;
  }
}

const keys = (prefix) => {
  const start = prefix ? `${prefix}.` : '';
  return { filter: `${start}f.`, option: `${start}o.`, from: `${start}from`, to: `${start}to` };
};

// Is this parameter one of ours (with this prefix)?
function owns(name, { filter, option, from, to }) {
  return name === from || name === to || name.startsWith(filter) || name.startsWith(option);
}


// { filters, dateRange, options } -> URLSearchParams. What cannot be written (an object, a value the
// decoding would refuse) is left out.
export function encodeState({ filters, dateRange, options } = {}, { prefix = '' } = {}) {
  const key = keys(prefix);
  const params = new URLSearchParams();
  for (const [dimension, value] of Object.entries(filters || {})) {
    const values = [].concat(value ?? []);
    if (isName(dimension, MAX_NAME) && values.length <= MAX_VALUES && values.every(isValue)) {
      values.forEach((one) => params.append(key.filter + dimension, encodeValue(one)));
    }
  }
  if (Array.isArray(dateRange) && dateRange.length === 2 && dateRange.every((date) => DATE.test(date))) {
    params.set(key.from, dateRange[0]);
    params.set(key.to, dateRange[1]);
  }
  for (const [name, value] of Object.entries(options || {})) {
    if (OPTION_NAME.test(name) && name !== '__proto__' && isValue(value)) {
      params.set(key.option + name, encodeValue(value));
    }
  }
  return params;
}


// URLSearchParams (or a query string) -> { filters, dateRange, options }, always the three keys. What does
// not fit is dropped silently, as a whole: a filter with one value too long, or with too many values, is not
// applied with the values that fit (it would show another selection than the one of the link), and an
// address with more filters than a dashboard has sets no filter at all.
export function decodeState(searchParams, { prefix = '' } = {}) {
  const key = keys(prefix);
  const params = typeof searchParams === 'string' ? new URLSearchParams(searchParams) : searchParams;
  // Maps, then Object.fromEntries: a name such as "constructor" is a key like any other
  const filters = new Map();
  const options = new Map();
  const refused = new Set();  // filters with a value that does not fit
  let dates = {};
  let tooManyFilters = false;
  let tooManyOptions = false;
  // One pass, and a constant amount of work for each parameter: 5,000 parameters take no time
  for (const [name, text] of params || []) {
    if (name === key.from || name === key.to) {
      const side = name === key.from ? 'from' : 'to';
      dates[side] ??= text;  // the first one counts
    }
    else if (name.startsWith(key.filter)) {
      const dimension = name.slice(key.filter.length);
      if (tooManyFilters || !isName(dimension, MAX_NAME) || refused.has(dimension)) {
        continue;
      }
      const value = decodeValue(text);
      const values = filters.get(dimension) || [];
      if (value === undefined || values.length >= MAX_VALUES) {
        filters.delete(dimension);
        refused.add(dimension);
        // (names of at most MAX_NAME characters, and no more of them than this)
        tooManyFilters = refused.size > MAX_FILTERS;
        continue;
      }
      values.push(value);
      filters.set(dimension, values);
      tooManyFilters = filters.size > MAX_FILTERS;
    }
    else if (name.startsWith(key.option)) {
      const option = name.slice(key.option.length);
      const value = OPTION_NAME.test(option) && option !== '__proto__' && !options.has(option) ? decodeValue(text) : undefined;
      if (tooManyOptions || value === undefined) {
        continue;
      }
      options.set(option, value);
      tooManyOptions = options.size > MAX_OPTIONS;
    }
  }
  const valid = typeof dates.from === 'string' && typeof dates.to === 'string' && DATE.test(dates.from) && DATE.test(dates.to);
  return {
    filters: tooManyFilters ? {} : Object.fromEntries([...filters].map(([dimension, values]) => [dimension, values.length === 1 ? values[0] : values])),
    dateRange: valid ? [dates.from, dates.to] : null,
    options: tooManyOptions ? {} : Object.fromEntries(options),
  };
}


// The name of a raw `name=value` piece of a query string, read as decodeState reads it (URLSearchParams: a
// broken escape such as "%zz" is kept as text). Read another way, a parameter decodeState takes as a filter
// would not be recognized here, and would be written a second time at each change.
function nameOf(piece) {
  const [name = ''] = new URLSearchParams(`&${piece.split('=', 1)[0]}`).keys();
  return name;
}

// A query string (without "?" or "#") with the state in place of the one it had. The other parameters are
// kept as they are written, to the character: "#chapter-2" stays "#chapter-2".
export function mergeState(query, state, { prefix = '' } = {}) {
  const key = keys(prefix);
  const others = String(query || '').split('&').filter((piece) => piece && !owns(nameOf(piece), key));
  const own = encodeState(state, { prefix }).toString();
  return [...others, ...(own ? [own] : [])].join('&');
}


const part = (mode) => (mode === 'hash' ? 'hash' : 'search');

// For a Host: the selection written in the address of the page, as `state` of embedDashboard. Only the keys
// the address has: `{}` for an address without any.
//   embedDashboard(container, { html, resolveQuery, state: readUrlState(), onStateChange: writeUrlState });
// `mode: 'hash'` uses the fragment (#f.region=North) instead of the query string.
export function readUrlState({ prefix = '', mode, window: win = globalThis.window } = {}) {
  // ("&": URLSearchParams would drop a second "?", which writeUrlState keeps as part of a name)
  const params = new URLSearchParams(`&${String(win?.location?.[part(mode)] || '').slice(1)}`);
  const { filters, dateRange, options } = decodeState(params, { prefix });
  return {
    ...(Object.keys(filters).length ? { filters } : {}),
    ...(dateRange ? { dateRange } : {}),
    ...(Object.keys(options).length ? { options } : {}),
  };
}

// For a Host: writes the selection in the address of the page, without a new history entry and without
// reloading. It has the signature of `onStateChange`, and never writes `variables` or `theme`: who is
// looking, and how, is not for a link. The other parameters and the rest of the address are kept.
export function writeUrlState(state, { prefix = '', mode, window: win = globalThis.window } = {}) {
  const { location, history } = win || {};
  if (!location || !history) {
    return;
  }
  const { filters, dateRange, options } = state || {};
  const which = part(mode);
  const before = String(location[which] || '');
  const merged = mergeState(before.slice(1), { filters, dateRange, options }, { prefix });
  const after = merged ? (which === 'hash' ? '#' : '?') + merged : '';
  if (after === before) {
    return;
  }
  const url = location.pathname + (which === 'hash' ? location.search + after : after + location.hash);
  try {
    history.replaceState(history.state, '', url);
  }
  catch {
    // A page that cannot change its address (a sandboxed document, too many changes in a few seconds for
    // the browser): the dashboard works the same, the link is only late
  }
}
