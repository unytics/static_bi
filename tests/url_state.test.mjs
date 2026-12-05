// The selection in the address: src/url_state.js. The address is written by anyone, so every limit of the
// decoding has its test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeState, decodeState, mergeState, readUrlState, writeUrlState } from '../src/url_state.js';
import { sanitizeFilters, sanitizeDateRange } from '../src/connectors/host-bridge.js';

const EMPTY = { filters: {}, dateRange: null, options: {} };
const roundTrip = (state, options) => decodeState(new URLSearchParams(encodeState(state, options).toString()), options);

// A page, as far as the two functions of a Host look at it
function fakeWindow(address) {
  const url = new URL(address, 'https://example.test');
  const win = {
    location: { pathname: url.pathname, search: url.search, hash: url.hash },
    history: {
      state: { kept: true },
      calls: [],
      replaceState(state, title, next) {
        const after = new URL(next, 'https://example.test');
        Object.assign(win.location, { pathname: after.pathname, search: after.search, hash: after.hash });
        win.history.calls.push([state, next]);
      },
    },
  };
  return win;
}

test('the format of the address', () => {
  const params = encodeState({
    filters: { region: 'North', channel: ['Web', 'Store'], year: 2026 },
    dateRange: ['2026-01-01', '2026-03-31'],
    options: { exclude_discounts: true, date_granularity: 'month' },
  });
  assert.equal(params.toString(), 'f.region=North&f.channel=Web&f.channel=Store&f.year=json%3A2026&from=2026-01-01&to=2026-03-31&o.exclude_discounts=json%3Atrue&o.date_granularity=month');
  // as a person would write it
  assert.deepEqual(decodeState('f.year=json:2026&o.exclude_discounts=json:true&f.region=North'), {
    filters: { year: 2026, region: 'North' }, dateRange: null, options: { exclude_discounts: true },
  });
});

test('round trips: strings, numbers, booleans, lists, characters of an address, json:', () => {
  const states = [
    EMPTY,
    { filters: { region: 'North' }, dateRange: null, options: {} },
    { filters: { channel: ['Web', 'Store'], year: 2026, rate: -1.5, active: false, mixed: [1, '1', true, 'true'] }, dateRange: null, options: {} },
    { filters: { 'a&b=c': 'x&y=z', 'sp ace': 'a b+c', 'é.ü': '€ # ? % /', empty: '' }, dateRange: null, options: {} },
    { filters: { text: 'json:2026', other: ['json:', 'json:"x"', 'JSON:1'] }, dateRange: null, options: { label: 'json:true' } },
    { filters: {}, dateRange: ['2026-01-01', '2026-03-31'], options: {} },
    { filters: { constructor: 'a', toString: ['b', 'c'], 'f.x': 'd' }, dateRange: null, options: { constructor: 1, exclude_discounts: true, date_granularity: 'month', zero: 0 } },
    { filters: { long: 'x'.repeat(256), quotes: '"'.repeat(256) }, dateRange: null, options: {} },
  ];
  for (const state of states) {
    assert.deepEqual(roundTrip(state), state);
    assert.deepEqual(roundTrip(state, { prefix: 'sales' }), state);
  }
});

test('a list of one value decodes to that value, and what is decoded round-trips', () => {
  const decoded = roundTrip({ filters: { region: ['North'] }, dateRange: null, options: {} });
  assert.deepEqual(decoded.filters, { region: 'North' });
  assert.deepEqual(roundTrip(decoded), decoded);
});

test('encoding leaves out what is not a selection', () => {
  const params = encodeState({
    filters: { nothing: null, none: [], object: { a: 1 }, nested: [['a']], infinite: Infinity, long: 'x'.repeat(257), ok: 'yes' },
    dateRange: ['2026-01-01'],
    options: { 'not a name': 1, object: {}, missing: undefined, ok: 1 },
    variables: { user: 'ada' },
    theme: { mode: 'dark' },
  });
  assert.equal(params.toString(), 'f.ok=yes&o.ok=json%3A1');
  assert.equal(encodeState().toString(), '');
  assert.equal(encodeState({ dateRange: ['yesterday', 'today'] }).toString(), '');
});

test('prefix: several dashboards in one address', () => {
  const sales = encodeState({ filters: { region: 'North' }, dateRange: ['2026-01-01', '2026-03-31'], options: { a: 'b' } }, { prefix: 'sales' });
  assert.equal(sales.toString(), 'sales.f.region=North&sales.from=2026-01-01&sales.to=2026-03-31&sales.o.a=b');
  const address = `${sales}&stock.f.region=South&f.region=West&from=2025-01-01&to=2025-12-31`;
  assert.deepEqual(decodeState(address, { prefix: 'sales' }), { filters: { region: 'North' }, dateRange: ['2026-01-01', '2026-03-31'], options: { a: 'b' } });
  assert.deepEqual(decodeState(address, { prefix: 'stock' }), { filters: { region: 'South' }, dateRange: null, options: {} });
  assert.deepEqual(decodeState(address), { filters: { region: 'West' }, dateRange: ['2025-01-01', '2025-12-31'], options: {} });
});

test('parameters of another format are ignored', () => {
  assert.deepEqual(decodeState('utm_source=mail&page=2&filter=x&f=1&o=2&fregion=North&from_date=2026-01-01&F.region=North&x.f.region=North'), EMPTY);
  assert.deepEqual(decodeState(''), EMPTY);
  assert.deepEqual(decodeState(null), EMPTY);
  assert.deepEqual(decodeState(new URLSearchParams('f.region=North')), { ...EMPTY, filters: { region: 'North' } });
});

test('limit: at most 100 filters, or none is set', () => {
  const address = (count) => Array.from({ length: count }, (_, index) => `f.d${index}=v`).join('&');
  assert.equal(Object.keys(decodeState(address(100)).filters).length, 100);
  assert.deepEqual(decodeState(`${address(101)}&from=2026-01-01&to=2026-01-31&o.a=b`), { filters: {}, dateRange: ['2026-01-01', '2026-01-31'], options: { a: 'b' } });
  assert.deepEqual(decodeState(address(5000)), EMPTY);
});

test('limit: at most 1000 values per filter, or the filter is not set', () => {
  const address = (count) => Array.from({ length: count }, (_, index) => `f.region=v${index}`).join('&');
  assert.equal(decodeState(address(1000)).filters.region.length, 1000);
  assert.deepEqual(decodeState(`${address(1001)}&f.channel=Web`).filters, { channel: 'Web' });
  assert.deepEqual(decodeState(address(5000)), EMPTY);
  // values that come after the refusal do not bring the filter back
  assert.deepEqual(decodeState(`f.region=${'x'.repeat(257)}&f.region=North`).filters, {});
});

test('limit: at most 256 characters per value, 200 per dimension', () => {
  assert.deepEqual(decodeState(`f.region=${'x'.repeat(256)}`).filters, { region: 'x'.repeat(256) });
  assert.deepEqual(decodeState(`f.region=${'x'.repeat(257)}`).filters, {});
  assert.deepEqual(decodeState(`f.region=North&f.region=${'x'.repeat(257)}&f.channel=Web`).filters, { channel: 'Web' });
  assert.deepEqual(decodeState(`f.region=json:"${'x'.repeat(257)}"`).filters, {});
  assert.deepEqual(decodeState(`o.label=${'x'.repeat(257)}&o.other=json:"${'x'.repeat(257)}"`).options, {});
  assert.deepEqual(Object.keys(decodeState(`f.${'d'.repeat(200)}=a`).filters), ['d'.repeat(200)]);
  assert.deepEqual(decodeState(`f.${'d'.repeat(201)}=a&f.=b`).filters, {});
});

test('limit: an address of 5,000 parameters or with a value of 1 MB sets nothing, at once', () => {
  const megabyte = 'x'.repeat(1024 * 1024);
  const addresses = [
    Array.from({ length: 5000 }, (_, index) => `f.d${index}=v&o.o${index}=v`).join('&'),
    Array.from({ length: 5000 }, (_, index) => `f.d${index}=${'x'.repeat(300)}`).join('&'),
    Array.from({ length: 5000 }, () => 'f.region=North').join('&'),
    `f.region=${megabyte}`,
    `f.region=json:"${megabyte}"`,
    `f.region=json:${'['.repeat(1024 * 1024)}`,
    `o.label=${megabyte}&from=${megabyte}&to=${megabyte}`,
    `f.${megabyte}=North&o.${megabyte}=1`,
  ];
  const started = performance.now();
  for (const address of addresses) {
    assert.deepEqual(decodeState(address), EMPTY);
    assert.deepEqual(readUrlState({ window: fakeWindow(`/?${address}`) }), {});
  }
  // (a few milliseconds in practice: the limit only catches work that grows faster than the address)
  assert.ok(performance.now() - started < 2000, `${performance.now() - started} ms`);
});

test('limit: json: only gives a number, a boolean or a string', () => {
  const refused = ['json:null', 'json:{"a":1}', 'json:[1,2]', 'json:[]', 'json:', 'json:nope', 'json:1e999', 'json:{"__proto__":{"x":1}}'];
  for (const value of refused) {
    assert.deepEqual(decodeState(new URLSearchParams({ 'f.region': value, 'o.option': value })), EMPTY, value);
  }
  assert.deepEqual(decodeState('f.a=json:1&f.b=json:false&f.c=json:"x"&f.d=json:-0.5').filters, { a: 1, b: false, c: 'x', d: -0.5 });
});

test('limit: names cannot change what the state is', () => {
  const state = decodeState('f.__proto__=a&f.__proto__=b&o.__proto__=x&f.constructor=c&o.constructor=d&o.not%20a%20name=1&o.a-b=1&o.=1');
  assert.deepEqual(state, { filters: { constructor: 'c' }, dateRange: null, options: { constructor: 'd' } });
  assert.equal(Object.getPrototypeOf(state.filters), Object.prototype);
  assert.equal(Object.getPrototypeOf(state.options), Object.prototype);
  assert.equal({}.a, undefined);
});

test('limit: at most 100 options, one value each', () => {
  const address = (count) => Array.from({ length: count }, (_, index) => `o.o${index}=v`).join('&');
  assert.equal(Object.keys(decodeState(address(100)).options).length, 100);
  assert.deepEqual(decodeState(`${address(101)}&f.region=North`), { ...EMPTY, filters: { region: 'North' } });
  assert.deepEqual(decodeState('o.a=first&o.a=second').options, { a: 'first' });
});

test('limit: the period is two dates YYYY-MM-DD, or nothing', () => {
  assert.deepEqual(decodeState('from=2026-01-01&to=2026-03-31').dateRange, ['2026-01-01', '2026-03-31']);
  const refused = [
    'from=2026-01-01', 'to=2026-03-31', 'from=2026-01-01&to=', 'from=2026-1-1&to=2026-03-31', 'from=2026-01-01&to=tomorrow',
    'from=2026-01-01T00:00&to=2026-03-31', 'from=json:"2026-01-01"&to=2026-03-31', "from=2026-01-01&to=2026-03-31' or 1=1 --",
    'from=2026-01-01%0A&to=2026-03-31', 'from=bad&from=2026-01-01&to=2026-03-31',
  ];
  for (const address of refused) {
    assert.equal(decodeState(address).dateRange, null, address);
  }
});

test('what the address sets, a Host would accept from a dashboard', () => {
  const hostile = [
    Array.from({ length: 100 }, (_, index) => `f.d${index}=${'x'.repeat(256)}`).join('&'),
    Array.from({ length: 1000 }, (_, index) => `f.region=json:${index}`).join('&'),
    `f.${'d'.repeat(200)}=a&f.b=json:"${'\\u0041'.repeat(256)}"&from=2026-01-01&to=2026-03-31`,
  ];
  for (const address of hostile) {
    const { filters, dateRange } = decodeState(address);
    assert.ok(Object.keys(filters).length > 0);
    assert.doesNotThrow(() => sanitizeFilters(filters));
    assert.doesNotThrow(() => sanitizeDateRange(dateRange));
  }
});

test('mergeState: the other parameters are kept as they are written', () => {
  const state = { filters: { region: 'North' }, dateRange: null, options: {} };
  assert.equal(mergeState('', state), 'f.region=North');
  assert.equal(mergeState('utm_source=mail&f.region=South&f.channel=Web&from=2025-01-01&to=2025-12-31&o.a=b&page=2', state), 'utm_source=mail&page=2&f.region=North');
  // to the character: an anchor, a flag without a value, a space written %20, a broken escape
  assert.equal(mergeState('chapter-2', state), 'chapter-2&f.region=North');
  assert.equal(mergeState('q=a%20b&flag&bad=%E0%A4%A&x=%zz&%zz=1', EMPTY), 'q=a%20b&flag&bad=%E0%A4%A&x=%zz&%zz=1');
  assert.equal(mergeState('f.region=South', EMPTY), '');
  // another dashboard of the same page
  assert.equal(mergeState('f.region=West&sales.f.region=South&stock.f.region=East', state, { prefix: 'sales' }), 'f.region=West&stock.f.region=East&sales.f.region=North');
  // an encoded name is recognized
  assert.equal(mergeState('f%2Eregion=South&f.a+b=c', state), 'f.region=North');
});

test('mergeState reads the names as decodeState does: a parameter is never written twice', () => {
  // a broken escape in a name, an encoded name, "+" for a space
  const addresses = ['f.%zz=1', 'f.a%2=1&utm=x', 'o.%zz=1', 'f.%zz=1&f.%25zz=2', 'f%2Ea=1&f.a+b=2&f.%61=3', 'o.%78=1&%zz=1&f.a=%zz'];
  for (const address of addresses) {
    const state = decodeState(address);
    const written = mergeState(address, state);
    assert.deepEqual(decodeState(written), state, `${address} -> ${written}`);
    assert.equal(mergeState(written, state), written, address);
  }
  assert.equal(mergeState('f.%zz=1&utm=%zz', decodeState('f.%zz=1&utm=%zz')), 'utm=%zz&f.%25zz=1');
  // in a page: read then written, any number of times, the address stays the same
  for (const address of ['/d?f.%zz=1&utm=x', '/d??f.a=1&f.b=2', '/d?utm=x&?f.a=1', '/d#?f.a=1&f.%zz=2']) {
    const mode = address.includes('#') ? 'hash' : undefined;
    const win = fakeWindow(address);
    const state = readUrlState({ window: win, mode });
    writeUrlState(state, { window: win, mode });
    const once = win.location.search + win.location.hash;
    assert.deepEqual(readUrlState({ window: win, mode }), state, address);
    writeUrlState(readUrlState({ window: win, mode }), { window: win, mode });
    assert.equal(win.location.search + win.location.hash, once, address);
  }
});

test('readUrlState: only the keys the address has', () => {
  assert.deepEqual(readUrlState({ window: fakeWindow('/dashboard') }), {});
  assert.deepEqual(readUrlState({ window: fakeWindow('/dashboard?utm_source=mail') }), {});
  assert.deepEqual(readUrlState({ window: fakeWindow('/dashboard?f.region=North') }), { filters: { region: 'North' } });
  assert.deepEqual(readUrlState({ window: fakeWindow('/dashboard?from=2026-01-01&to=2026-03-31&o.a=json:true') }), { dateRange: ['2026-01-01', '2026-03-31'], options: { a: true } });
  assert.deepEqual(readUrlState({ window: fakeWindow('/dashboard?f.region=North#f.region=South'), mode: 'hash' }), { filters: { region: 'South' } });
  assert.deepEqual(readUrlState({ window: fakeWindow('/dashboard?sales.f.region=North'), prefix: 'sales' }), { filters: { region: 'North' } });
  assert.deepEqual(readUrlState({ window: null }), {});
});

test('writeUrlState: replaces the address, keeps the rest, never writes variables or theme', () => {
  const win = fakeWindow('/dashboard?utm_source=mail&f.region=South#chapter-2');
  const state = { filters: { region: 'North', channel: ['Web', 'Store'] }, dateRange: ['2026-01-01', '2026-03-31'], options: { exclude_discounts: true }, variables: { user: 'ada' }, theme: { mode: 'dark' } };
  writeUrlState(state, { window: win });
  assert.deepEqual(win.history.calls, [[{ kept: true }, '/dashboard?utm_source=mail&f.region=North&f.channel=Web&f.channel=Store&from=2026-01-01&to=2026-03-31&o.exclude_discounts=json%3Atrue#chapter-2']]);
  assert.doesNotMatch(win.history.calls[0][1], /ada|dark|variables|theme/);
  assert.deepEqual(readUrlState({ window: win }), { filters: state.filters, dateRange: state.dateRange, options: state.options });

  // the same state again: the address is not touched
  writeUrlState(state, { window: win });
  assert.equal(win.history.calls.length, 1);

  // a selection reset: no "?" left alone
  const reset = fakeWindow('/dashboard?f.region=South');
  writeUrlState({ filters: {}, dateRange: null, options: {} }, { window: reset });
  assert.equal(reset.history.calls[0][1], '/dashboard');
});

test('writeUrlState: mode hash and prefix', () => {
  const win = fakeWindow('/dashboard?page=2#chapter-2');
  writeUrlState({ filters: { region: 'North' } }, { window: win, mode: 'hash', prefix: 'sales' });
  assert.equal(win.history.calls[0][1], '/dashboard?page=2#chapter-2&sales.f.region=North');
  writeUrlState({ filters: {} }, { window: win, mode: 'hash', prefix: 'sales' });
  assert.equal(win.history.calls[1][1], '/dashboard?page=2#chapter-2');
});

test('writeUrlState: a page that cannot change its address is left alone', () => {
  const win = fakeWindow('/dashboard');
  win.history.replaceState = () => { throw new Error('SecurityError'); };
  assert.doesNotThrow(() => writeUrlState({ filters: { region: 'North' } }, { window: win }));
  assert.doesNotThrow(() => writeUrlState({ filters: { region: 'North' } }, { window: null }));
});

test('the Host file exports the two functions', () => {
  const source = readFileSync(new URL('../src/bi-components-host.js', import.meta.url), 'utf8');
  assert.match(source, /export \{ readUrlState, writeUrlState \} from '\.\/url_state\.js';/);
});
