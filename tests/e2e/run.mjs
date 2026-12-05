// End-to-end checks in a headless browser (BROWSER=chromium by default, firefox, webkit): the 3 examples and the v1 regression page must render
// without any console error, and cross-filtering / security must behave as documented.
//
//   npm install && npm run test:e2e
//
// Skipped (exit code 0) when Playwright is not available.

import assert from 'node:assert/strict';
import { launch, startServer, open, settle, dashboardFrame } from './harness.mjs';

const session = await launch();
if (!session) {
  console.log('Playwright is not installed: end-to-end tests skipped.');
  process.exit(process.env.CI ? 1 : 0);  // never a silent pass in continuous integration
}
const { browser, context, offline } = session;
const { server, url } = await startServer();
console.log(`${process.env.BROWSER || 'chromium'}: serving ${url} (${offline ? 'CDN dependencies served from node_modules' : 'CDN dependencies fetched from jsDelivr'})`);

const text = (frame, selector, index = 0) => frame.evaluate(([s, i]) => window.bic.text(s, i).replace(/[  ]/g, ' '), [selector, index]);
const states = (frame) => frame.evaluate(() => window.bic.states());

// Clicks on a category of a chart (optionally with Ctrl), inside the page or inside its iframe.
async function clickChart(page, frame, selector, label, { ctrl = false, index = 0 } = {}) {
  await frame.evaluate(([s, i]) => window.bic.find(s, i).scrollIntoView({ block: 'center' }), [selector, index]);
  const point = await frame.evaluate(([s, l, i]) => window.bic.point(s, l, i), [selector, label, index]);
  const offset = frame === page.mainFrame() ? { x: 0, y: 0 } : await (await frame.frameElement()).boundingBox();
  if (ctrl) {
    await page.keyboard.down('Control');
  }
  await page.mouse.click(offset.x + point.x, offset.y + point.y);
  if (ctrl) {
    await page.keyboard.up('Control');
  }
  await settle(frame);
}

const results = [];
// A check that never ends would hold the whole run (and the CI job) forever: it fails after LIMIT_MS
const LIMIT_MS = 120000;
// The last step a check announced, given when it times out
let lastStep = '';
const step = (label) => { lastStep = label; };
async function check(name, run) {
  const started = Date.now();
  lastStep = 'start';
  let timer;
  try {
    await Promise.race([
      run(),
      new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`Still running after ${LIMIT_MS / 1000} s, at step: ${lastStep}`)), LIMIT_MS); }),
    ]);
    results.push(true);
    console.log(`✔ ${name} (${Date.now() - started} ms)`);
  }
  catch (error) {
    results.push(false);
    console.log(`✖ ${name}\n${error.stack}`);
  }
  finally {
    clearTimeout(timer);
  }
}

await check('01 · duckdb-wasm standalone: renders, cross-filters (click, Ctrl + click), filters, sort, theme', async () => {
  const page = await open(context, `${url}/docs/examples/sales-dashboard/index.html`);
  await settle(page);
  const all = await states(page);
  assert.equal(all.length, 9);
  assert.ok(all.every((state) => state.endsWith(':ready')), all.join(' '));
  assert.match(await text(page, 'score-card', 0), /Revenue €1,121,103/);
  assert.match(await text(page, 'score-card', 1), /Orders 3,836/);

  await clickChart(page, page.mainFrame(), 'bar-chart', 'Germany');
  assert.equal(await page.evaluate(() => window.dashboard.filters.get('country')), 'Germany');
  assert.match(await text(page, 'score-card', 1), /Orders 911/);
  // The clicked chart keeps its 5 bars; the table highlights the selected row
  assert.equal(await page.evaluate(() => window.bic.find('bar-chart').chart.getOption().xAxis[0].data.length), 5);
  assert.equal(await page.evaluate(() => window.bic.find('data-table').shadowRoot.querySelector('tr.selected td').textContent), 'Germany');

  await clickChart(page, page.mainFrame(), 'bar-chart', 'Spain', { ctrl: true });
  assert.deepEqual(await page.evaluate(() => window.dashboard.filters.get('country')), ['Germany', 'Spain']);
  assert.match(await text(page, 'score-card', 1), /Orders 1,484/);

  // Click on a table row: simple click replaces the selection
  await page.locator('data-table tbody tr', { hasText: 'France' }).click();
  await settle(page);
  assert.equal(await page.evaluate(() => window.dashboard.filters.get('country')), 'France');
  assert.match(await text(page, 'score-card', 1), /Orders 1,457/);
  await page.locator('data-table tbody tr', { hasText: 'Italy' }).click({ modifiers: ['Control'] });
  await settle(page);
  assert.deepEqual(await page.evaluate(() => window.dashboard.filters.get('country')), ['France', 'Italy']);

  await page.click('#reset');
  await settle(page);
  assert.match(await text(page, 'score-card', 1), /Orders 3,836/);

  // Filter components
  await page.locator('ui-filter[dimension="channel"] button', { hasText: 'Web' }).click();
  await settle(page);
  assert.equal(await page.evaluate(() => window.dashboard.filters.get('channel')), 'Web');
  const webOrders = await text(page, 'score-card', 1);
  assert.notEqual(webOrders, 'Orders 3,836');
  await page.locator('date-range-filter select').selectOption('30d');
  await settle(page);
  assert.deepEqual(await page.evaluate(() => window.dashboard.filters.getDateRange()), ['2026-11-01', '2026-11-30']);
  assert.notEqual(await text(page, 'score-card', 1), webOrders);
  await page.click('#reset');
  await settle(page);

  // Sort by clicking a column header
  await page.locator('data-table th', { hasText: 'count(*)' }).click();
  await settle(page);
  await page.locator('data-table th', { hasText: 'count(*)' }).click();
  await settle(page);
  const firstCell = page.locator('data-table tbody tr td').first();
  for (let attempt = 0; attempt < 25 && await firstCell.textContent() !== 'Belgium'; attempt++) {
    await page.waitForTimeout(200);  // the table is redrawn when its query comes back
  }
  assert.equal(await firstCell.textContent(), 'Belgium');

  // After an error, what was drawn before must not come back while the next answer loads
  const reloading = await page.evaluate(() => {
    const card = window.bic.find('score-card');
    const visibility = () => getComputedStyle(card.shadowRoot.querySelector('.bic-content')).visibility;
    const states = {};
    card.set_state('loading'); states.afterReady = visibility();
    card.set_state('error', 'Access denied'); card.set_state('loading'); states.afterError = visibility();
    card.set_state('ready'); states.ready = visibility();
    return states;
  });
  assert.deepEqual(reloading, { afterReady: 'visible', afterError: 'hidden', ready: 'visible' });

  // Components added later: horizontal bars on a time axis, measure written with an alias
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', `
      <bar-chart id="horizontal-time" table="orders" measure="sum(revenue)" by="month" order_by="month" horizontal height="300px"></bar-chart>
      <data-table id="aliased" table="orders" by="country" measures="sum(revenue) as revenue_total, count(*)" order_by="revenue_total desc" formats="revenue_total:eur"></data-table>
    `);
  });
  await settle(page);
  const horizontal = await page.evaluate(() => {
    const option = window.bic.find('#horizontal-time').chart.getOption();
    return { x: option.xAxis[0].type, y: option.yAxis[0].type, first: option.series[0].data[0] };
  });
  assert.equal(horizontal.x, 'value');
  assert.equal(horizontal.y, 'time');
  assert.equal(typeof horizontal.first[0], 'number');          // [value, time]
  assert.match(horizontal.first[1], /^\d{4}-\d{2}-\d{2}/);
  assert.equal(await page.locator('#aliased thead th').nth(1).textContent().then((cell) => cell.replace(/[▲▼]/, '').trim()), 'revenue_total');
  // order_by and formats may use the alias
  assert.equal(await page.locator('#aliased tbody tr td').first().textContent(), 'France');
  assert.match(await page.locator('#aliased tbody tr td').nth(1).textContent(), /€417,943/);

  // Named query (SQL view declared in the page) and theme switch
  assert.equal((await page.evaluate(() => window.dashboard.query('top_days'))).rows.length, 5);
  await page.click('#theme');
  await settle(page);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.deepEqual(page.problems, []);
  await page.close();
});

await check('v1 markup (docs pages): historical tags, attributes and script urls still work', async () => {
  const page = await open(context, `${url}/tests/e2e/pages/legacy_v1.html`);
  await settle(page);
  const all = await states(page);
  assert.equal(all.length, 23);
  assert.ok(all.every((state) => state.endsWith(':ready')), all.join(' '));
  assert.equal(await text(page, 'simple-value'), '5');
  assert.match(await text(page, '#formatted'), /Revenue 1,121,103/);  // spreadsheet format '#,##0'
  assert.match(await text(page, '#top-query'), /Top Company France/);
  assert.match(await text(page, '#top-value'), /Top Category Glasses/);
  assert.match(await text(page, '#stars'), /Nb Stars 42/);
  assert.equal(await page.evaluate(() => window.bic.find('#stacked').chart.getOption().series.length), 5);
  assert.equal(await page.evaluate(() => window.bic.find('#horizontal').chart.getOption().yAxis[0].data.length), 3);
  assert.equal(await page.locator('#table tbody tr').count(), 10);
  assert.equal(await page.locator('tables-list-chart tbody tr').count(), 4);

  // docs/examples/github-stars.md: new data pushed in a source table refreshes the components
  await page.evaluate(() => window.load_stars([{ date: '2025-01-01', nb_stars: 7 }, { date: '2025-02-01', nb_stars: 99 }]));
  await settle(page);
  assert.match(await text(page, '#stars'), /Nb Stars 99/);

  // Cross-filtering between a grid chart and the other components
  await clickChart(page, page.mainFrame(), 'bar-chart[by="channel"]', 'Web');
  assert.equal(await page.evaluate(() => window.dashboard.filters.get('channel')), 'Web');
  assert.doesNotMatch(await text(page, '#formatted'), /1,121,103/);
  assert.deepEqual(page.problems, []);
  await page.close();
});

await check('02 · sandboxed iframe + semantic Host: batching, filters, theme, row-level security, table mode', async () => {
  const page = await open(context, `${url}/docs/examples/sandbox-semantic-layer/host.html`);
  const iframeRequests = [];
  page.on('request', (request) => request.frame() !== page.mainFrame() && /^https?:/.test(request.url()) && iframeRequests.push(request.url()));
  step('waiting for DASHBOARD_READY');
  await page.waitForFunction(() => document.querySelector('#console')?.textContent.includes('DASHBOARD_READY'));
  let frame = await dashboardFrame(page);
  await settle(frame);
  const hostState = () => page.evaluate(() => window.embedded.state);
  const consoleText = () => page.evaluate(() => document.getElementById('console').textContent);
  // Each (re)load of the iframe document announces itself with BRIDGE_READY
  const iframeLoads = (count) => page.waitForFunction(
    (expected) => [...document.querySelectorAll('#console summary')].filter((line) => line.textContent.includes('BRIDGE_READY')).length === expected, count);

  step('sandbox attributes');
  // The sandbox: opaque origin, scripts only, CSP as first element of <head>
  assert.equal(await page.getAttribute('#sandbox iframe', 'sandbox'), 'allow-scripts');
  assert.equal(await frame.evaluate(() => window.origin), 'null');
  assert.match(await page.evaluate(() => document.querySelector('#sandbox iframe').srcdoc), /<head>\n<meta http-equiv="Content-Security-Policy"/);
  // The dashboard is two frames deep: Host > frame written by the library > dashboard, both sandboxed
  assert.equal(await (await frame.frameElement()).getAttribute('sandbox'), 'allow-scripts');
  assert.equal(frame.parentFrame().parentFrame(), page.mainFrame());
  assert.equal(await frame.evaluate(() => document.head.firstElementChild.httpEquiv || document.querySelector('meta').httpEquiv), 'Content-Security-Policy');
  assert.match(await frame.evaluate(() => document.querySelector('meta[http-equiv]').content), /connect-src 'none'/);
  // The frame may load bi-components.js (the one next to bi-components-host.js), and requests nothing else
  const COMPONENTS = `${url}/docs/dist/bi-components.js`;  // the example imports docs/dist/bi-components-host.js
  assert.match(await frame.evaluate(() => document.querySelector('meta[http-equiv]').content), new RegExp(`script-src 'unsafe-inline' ${COMPONENTS.replace(/[.]/g, '\\.')};`));
  assert.equal(await frame.evaluate(() => document.querySelector('meta[name="bi-components"]').content), 'embedded');
  assert.deepEqual([...new Set(iframeRequests)], [COMPONENTS]);

  assert.ok((await states(frame)).every((state) => state.endsWith(':ready')));
  assert.match(await consoleText(), /batch ×5/);  // the 5 score cards made a single request
  assert.match(await text(frame, 'score-card', 0), /Revenue €[\d,]+ [+-][\d.]+%/);  // value + variation badge
  assert.equal(await frame.locator('data-table thead th').allTextContents().then((cells) => cells.map((cell) => cell.replace(/[▲▼]/, '').trim()).join('|')),
    'store_code|city|brand|Revenue|Gross margin|Average basket');

  step('brand filter');
  // A filter with nothing but its dimension gets its values from the Host
  assert.deepEqual(await frame.locator('ui-filter[dimension="brand"] option').allTextContents(), ['All', 'Central Optics', 'Glasses & Co', 'Vision Plus']);
  await frame.locator('ui-filter[dimension="brand"] select').selectOption({ label: 'Vision Plus' });
  await settle(frame);
  assert.deepEqual((await hostState()).filters, { brand: 'Vision Plus' });
  await frame.locator('ui-filter[dimension="brand"] select').selectOption({ label: 'All' });
  await settle(frame);

  step('time series');
  // A time series sorted on its time column (what a click on the "date" header of a table sends)
  const series = await frame.evaluate(() => window.dashboard.query({ metrics: ['revenue'], date_granularity: 'month', sort_by: 'date', sort_ascending: false }));
  assert.equal(series.rows[0].date, '2026-11-01');

  step('chart clicks');
  // Click in the iframe -> FILTER_SET -> Host state
  await clickChart(page, frame, 'bar-chart', 'Bretagne');
  assert.deepEqual((await hostState()).filters, { region: 'Bretagne' });
  await clickChart(page, frame, 'bar-chart', 'Occitanie', { ctrl: true });
  assert.deepEqual((await hostState()).filters, { region: ['Bretagne', 'Occitanie'] });

  step('theme');
  // Theme: STATE_SYNC only, the iframe document is not reloaded
  await frame.evaluate(() => { window.__notReloaded = true; });
  await page.check('#dark');
  await settle(frame);
  assert.equal(await frame.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.equal(await frame.evaluate(() => window.dashboard.theme.mode), 'dark');
  assert.equal(await frame.evaluate(() => window.__notReloaded), true);

  step('profile idf');
  // Changing the profile resets the selection: values picked before may be outside the new scope
  assert.deepEqual((await hostState()).filters, { region: ['Bretagne', 'Occitanie'] });
  await page.selectOption('#profile', 'idf');
  await frame.waitForFunction(() => window.dashboard.variables.profile === 'idf');
  await settle(frame);
  assert.deepEqual((await hostState()).filters, {});
  assert.ok((await states(frame)).every((state) => state.endsWith(':ready')), (await states(frame)).join(' '));
  // Filters fed by the data ask their values again with the new rights
  const valueQueries = () => page.evaluate(() => [...document.querySelectorAll('#console .in summary')].filter((line) => line.textContent.includes('[] by brand')).length);
  assert.equal(await valueQueries(), 2);
  assert.equal(await frame.evaluate(() => window.bic.find('ui-filter[dimension="brand"]').dataset.state), 'ready');

  step('bar-chart-grid');
  // <bar-chart-grid> in semantic mode: time_by is a granularity of the query, not a dimension
  await frame.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<bar-chart-grid id="grid" measure="revenue" by="channel" time_by="month"></bar-chart-grid>'));
  await settle(frame);
  assert.equal(await frame.evaluate(() => window.bic.find('#grid').shadowRoot.querySelector('line-chart').getAttribute('granularity')), 'month');
  assert.ok((await states(frame)).every((state) => state.endsWith(':ready')), (await states(frame)).join(' '));
  await frame.evaluate(() => window.bic.find('#grid').remove());
  await page.selectOption('#profile', 'head_office');
  await frame.waitForFunction(() => window.dashboard.variables.profile === 'head_office');
  await settle(frame);

  step('mixed preset');
  // Mixed preset: BI Components + custom ECharts charts using window.dashboard.query
  await page.selectOption('#preset', 'mixed');
  await iframeLoads(2);
  frame = await dashboardFrame(page);
  await settle(frame);
  await frame.waitForFunction(() => document.querySelectorAll('#scatter canvas, #radar canvas').length === 2);
  assert.match(await consoleText(), /"region_profile"/);
  assert.equal(await frame.evaluate(() => window.echarts.getInstanceByDom(document.getElementById('radar')).getOption().series[0].data.length), 6);

  step('security preset');
  // Hostile preset: what the Host refuses
  const outcomes = async () => {
    await frame.waitForFunction(() => document.getElementById('attempts')?.dataset.done === 'true');
    return frame.evaluate(() => [...document.querySelectorAll('#attempts tr')].slice(1).map((row) => `${row.cells[1].dataset.outcome}: ${row.cells[1].textContent}`));
  };
  await page.selectOption('#preset', 'security');
  await iframeLoads(3);
  step('security preset: finding its frame');
  frame = await dashboardFrame(page);
  step('security preset: settling');
  await settle(frame);
  step('security preset: waiting for the attempts');
  let attempts = await outcomes();
  assert.match(attempts[0], /^blocked: .*Table mode .* is disabled/);
  assert.match(attempts[1], /^blocked/);
  assert.match(attempts[2], /^blocked: .*Invalid named query: select/);
  assert.match(attempts[3], /^blocked: .*Unknown metrics: salaries/);
  assert.match(attempts[4], /^answered: Regions returned: Bretagne /);   // "Head Office" may see every region
  assert.match(attempts[5], /^blocked: .*primitives/);
  assert.match(attempts[6], /^blocked/);   // fetch: CSP connect-src 'none'
  assert.match(attempts[7], /^blocked/);   // parent DOM: cross-origin
  assert.match(attempts[8], /^blocked/);   // WebRTC removed
  assert.match(attempts[9], /^blocked: .*nested iframe removed/);
  assert.equal(attempts.length, 10);
  assert.deepEqual(await states(frame), ['bar-chart:error', 'bar-chart:ready']);

  step('regional profile');
  // Regional profile: row-level security is applied by the Host
  await frame.evaluate(() => { document.getElementById('attempts').dataset.done = ''; });
  await page.selectOption('#profile', 'idf');
  attempts = await outcomes();
  assert.match(attempts[4], /^blocked: .*Access denied/);   // Bretagne is outside this profile's region
  await settle(frame);
  assert.deepEqual(await frame.evaluate(() => window.bic.find('bar-chart', 1).chart.getOption().xAxis[0].data), ['Île-de-France']);

  step('table mode on');
  // ALLOW_TABLE_MODE on: plain aggregations pass, the injection is still refused
  await frame.evaluate(() => { document.getElementById('attempts').dataset.done = ''; });
  await page.check('#allow-table');
  attempts = await outcomes();
  assert.match(attempts[0], /^answered: 1 row\(s\)/);  // still restricted to Île-de-France
  assert.match(attempts[1], /^blocked/);
  await settle(frame);
  assert.deepEqual(await states(frame), ['bar-chart:ready', 'bar-chart:ready']);

  // Only the two errors provoked by the hostile page (blocked fetch) are expected
  const unexpected = page.problems.filter((problem) => !/example\.com/.test(problem));
  assert.deepEqual(unexpected, []);
  await page.close();
});

await check('03 · sandboxed iframe in table mode, DuckDB-WASM running in the Host', async () => {
  const page = await open(context, `${url}/docs/examples/sandbox-direct-queries/host.html`);
  await page.waitForFunction(() => document.getElementById('log').childElementCount > 0);  // the iframe is loaded and querying
  let frame = await dashboardFrame(page);
  await settle(frame);
  assert.equal(await frame.evaluate(() => window.origin), 'null');
  const all = await states(frame);
  assert.deepEqual(all.slice(0, 6), ['score-card:ready', 'score-card:ready', 'score-card:ready', 'bar-chart:ready', 'line-chart:ready', 'data-table:ready']);
  assert.equal(all[6], 'score-card:error');  // the injection attempt is refused by the Host and shown in the card
  assert.match(await text(frame, 'score-card', 3), /Forbidden keyword "select"/);
  assert.match(await text(frame, 'score-card', 0), /Revenue €1,121,103/);
  assert.match(await page.textContent('#log'), /select country as "country", sum\(revenue\)/);

  await clickChart(page, frame, 'bar-chart', 'Italy');
  assert.match(await text(frame, 'score-card', 1), /Orders 587/);
  assert.match(await page.textContent('#log'), /where country = 'Italy'/);
  await page.check('#dark');
  await settle(frame);
  assert.equal(await frame.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.deepEqual(page.problems, []);
  await page.close();
});

await check('resources: daisyUI and the Tailwind runtime work in the sandboxed frame, which may download these two files only', async () => {
  const page = await open(context, `${url}/tests/e2e/pages/resources.html`);
  const frame = await dashboardFrame(page);
  await settle(frame);
  await frame.waitForFunction(() => document.body.dataset.echarts && getComputedStyle(document.getElementById('layout')).display === 'grid');
  const seen = await frame.evaluate(() => {
    const layout = getComputedStyle(document.getElementById('layout'));
    const button = getComputedStyle(document.getElementById('button'));
    return {
      origin: window.origin,
      columns: layout.gridTemplateColumns.split(' ').length,   // Tailwind: grid-cols-3
      padding: layout.paddingTop,                              // Tailwind: p-4
      button: button.cursor,                                   // daisyUI: .btn
      echarts: document.body.dataset.echarts,                  // window.echarts, for custom charts
      card: window.bic.find('score-card').dataset.state,
    };
  });
  assert.deepEqual(seen, { origin: 'null', columns: 3, padding: '16px', button: 'pointer', echarts: 'function', card: 'ready' });
  const CDN = 'https://cdn.jsdelivr.net/npm';
  const ALLOWED = [`${CDN}/@tailwindcss/browser@4.3.5/dist/index.global.js`, `${CDN}/daisyui@5.8.3/daisyui.css`, `${url}/dist/bi-components.js`];
  const csp = await frame.evaluate(() => document.querySelector('meta[http-equiv]').content);
  assert.match(csp, new RegExp(`script-src 'unsafe-inline' ${CDN}/@tailwindcss/browser@4\\.3\\.5/dist/index\\.global\\.js ${url}/dist/bi-components\\.js;`));
  assert.match(csp, new RegExp(`style-src 'unsafe-inline' ${CDN}/daisyui@5\\.8\\.3/daisyui\\.css;`));
  const requests = () => frame.evaluate(() => [...new Set(performance.getEntriesByType('resource').map((entry) => entry.name).filter((name) => /^https?:/.test(name)))].sort());
  assert.deepEqual(await requests(), [...ALLOWED].sort());  // the two resources, and bi-components.js
  // Any other file is refused, as a script, a module or a stylesheet: on the same CDN, and on the site of the Host
  const others = await frame.evaluate(async (origin) => {
    const outcome = (element) => new Promise((resolve) => {
      element.onload = () => resolve('loaded');
      element.onerror = () => resolve('blocked');
      document.head.append(element);
    });
    return [
      await import('https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js').then(() => 'loaded', () => 'blocked'),
      await outcome(Object.assign(document.createElement('script'), { src: `${origin}/dist/bi-components-host.js` })),
      await outcome(Object.assign(document.createElement('script'), { src: `${origin}/src/format.js` })),
      await outcome(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'https://cdn.jsdelivr.net/npm/daisyui@5.8.3/themes.css' })),
    ];
  }, url);
  assert.deepEqual(others, ['blocked', 'blocked', 'blocked', 'blocked']);
  // The four refusals are logged by the browser, and nothing else
  assert.deepEqual(page.problems.filter((problem) => !/\(csp\)$|Content[- ]Security[- ]Policy/.test(problem)), []);
  await page.close();
});

await check('built file in a page: one script tag gives the components, DuckDB-WASM and ECharts', async () => {
  const page = await open(context, `${url}/tests/e2e/pages/built.html`);
  await page.waitForFunction(() => document.getElementById('custom').dataset.done === 'true');
  await settle(page);
  const all = await states(page);
  assert.equal(all.length, 5, all.join(' '));
  assert.ok(all.every((state) => state.endsWith(':ready')), all.join(' '));
  assert.match(await text(page, 'score-card', 0), /Revenue €1,121,103/);
  assert.match(await text(page, 'score-card', 1), /Orders 3,836/);
  assert.match(await text(page, 'score-card', 2), /Records 4/);
  assert.equal(await page.evaluate(() => document.querySelectorAll('#custom canvas').length), 1);
  // Cross-filtering, as with the files of src/
  await clickChart(page, page.mainFrame(), 'bar-chart', 'Germany');
  assert.match(await text(page, 'score-card', 1), /Orders 911/);
  assert.deepEqual(page.problems, []);
  await page.close();

  // A page that has nothing to query (no <source-table>, no component) downloads none of DuckDB-WASM
  const empty = await context.newPage();
  const duckdb = [];
  empty.on('request', (request) => /duckdb/.test(request.url()) && duckdb.push(request.url()));
  await empty.goto(`${url}/tests/e2e/pages/empty.html`);
  await empty.waitForFunction(() => customElements.get('score-card') && typeof window.dashboard?.query === 'function');
  await empty.waitForTimeout(1000);
  assert.deepEqual(duckdb, []);
  await empty.close();
});

await check('source-api: one POST per batch, and the right connector after each page change without reload', async () => {
  const page = await context.newPage();
  page.problems = [];
  page.on('pageerror', (error) => page.problems.push(`exception: ${error.message}`));
  // A fake semantic API: revenue by country, for the profile given in the body
  const requests = [];
  await page.route('**/fake-api/queries', async (route) => {
    const body = JSON.parse(route.request().postData());
    requests.push(body);
    const total = body.profile === 'hq' ? 300 : 100;
    const answers = Object.fromEntries(Object.entries(body.queries).map(([id, spec]) => [id, spec.dimensions?.length
      ? { rows: [{ country: 'France', revenue: total / 2 }, { country: 'Spain', revenue: total / 2 }], meta: {} }
      : { rows: [{ revenue: total }], meta: { formats: { revenue: 'int' } } }]));
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ answers }) });
  });
  await page.goto(`${url}/tests/e2e/pages/source_api.html`);
  await settle(page);
  step('first page');
  assert.ok((await states(page)).every((state) => state.endsWith(':ready')), (await states(page)).join(' '));
  assert.equal(requests.length, 1);  // the score card, the chart and the values of the filter: one request
  assert.equal(Object.keys(requests[0].queries).length, 3);
  assert.equal(requests[0].profile, 'hq');
  // The defaults of the filters apply before the first request leaves
  const first = Object.values(requests[0].queries).find((spec) => spec.metrics?.[0] === 'revenue' && !spec.dimensions);
  assert.deepEqual(first.date_range, ['2026-06-01', '2026-11-29']);
  assert.deepEqual(await page.evaluate(() => window.dashboard.filters.getOptions()), { period_comparison_method: 'yoy' });
  assert.match(await text(page, 'score-card'), /Revenue 300/);

  step('body changed');
  await page.evaluate(() => { document.querySelector('source-api').body = { profile: 'europe' }; });
  await settle(page);
  assert.equal(requests.at(-1).profile, 'europe');
  assert.match(await text(page, 'score-card'), /Revenue 100/);

  // JSON text given to the property, as React 19 does for body='{"profile": "hq"}': read as the attribute
  step('body changed, as JSON text');
  await page.evaluate(() => { document.querySelector('source-api').body = '{"profile": "hq"}'; });
  await settle(page);
  assert.equal(requests.at(-1).profile, 'hq');
  assert.match(await text(page, 'score-card'), /Revenue 300/);
  await page.evaluate(() => { document.querySelector('source-api').body = { profile: 'europe' }; });
  await settle(page);
  assert.equal(requests.at(-1).profile, 'europe');
  await page.evaluate(() => window.dashboard.filters.set('country', 'France'));

  // Instant navigation (mkdocs-material, single-page applications): the content is replaced, nothing is reloaded
  const navigate = (html) => page.evaluate((content) => { document.body.innerHTML = content; }, html);

  step('to a DuckDB page');
  await navigate(`<source-table name="orders" url="../../../docs/examples/data/orders.csv"></source-table>
    <score-card title="Orders" table="orders" measure="count(*)"></score-card>`);
  await settle(page);
  assert.equal(await page.evaluate(() => typeof window.dashboard.sql), 'function');
  assert.match(await text(page, 'score-card'), /Orders 3,836/);

  step('to another API page');
  const sent = requests.length;
  await navigate(`<score-card title="Revenue" measure="revenue"></score-card><date-range-filter default="90d" max="2026-11-30"></date-range-filter>
    <source-api url="/fake-api/queries" body='{"profile": "hq"}'></source-api>`);
  await settle(page);
  assert.equal(await page.evaluate(() => typeof window.dashboard.sql), 'undefined');
  assert.deepEqual(await page.evaluate(() => window.dashboard.filters.getAll()), {});  // a fresh state: no filter of the first page
  assert.deepEqual(await page.evaluate(() => window.dashboard.filters.getDateRange()), ['2026-09-02', '2026-11-30']);  // and its own defaults
  assert.equal(requests.length, sent + 1);
  assert.match(await text(page, 'score-card'), /Revenue 300/);

  // A connector defined after the components got the previous one (a page whose script defines <source-api>
  // comes later): they move to the new dashboard
  step('a connector installed late');
  await navigate(`<source-table name="orders" url="../../../docs/examples/data/orders.csv"></source-table><score-card title="Orders" table="orders" measure="count(*)"></score-card>`);
  await settle(page);
  await navigate('<score-card title="Revenue" measure="revenue"></score-card>');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', `<source-api url="/fake-api/queries" body='{"profile": "europe"}'></source-api>`));
  await settle(page);
  assert.match(await text(page, 'score-card'), /Revenue 100/);
  assert.deepEqual(page.problems, []);
  await page.close();
});

await check('standalone: Parquet, CSV, JSON and records load, and every SQL type becomes a plain value', async () => {
  const page = await open(context, `${url}/tests/e2e/pages/formats.html`);
  await settle(page);
  assert.deepEqual(await states(page), ['score-card:ready', 'score-card:ready', 'score-card:ready', 'score-card:ready', 'bar-chart:ready']);
  assert.match(await text(page, 'score-card', 0), /Parquet 300/);
  assert.match(await text(page, 'score-card', 1), /CSV 3,836/);
  assert.match(await text(page, 'score-card', 2), /Nested JSON 105/);   // 10.5 + 21 + 31.5 + 42
  assert.match(await text(page, 'score-card', 3), /Records 4/);
  const result = await page.evaluate(async () => {
    const sql = window.dashboard.sql;
    const plain = (rows) => JSON.parse(JSON.stringify(rows));  // what a component or a custom script can rely on
    return {
      parquet: plain(await sql('select country, count(*) as n, round(sum(revenue), 2) as revenue, min(date) as first, max(date) as last from from_parquet group by 1 order by 1')),
      json: plain(await sql('select * from json_orders order by id')),
      types: plain(await sql(`select 42::tinyint as tiny, 42::integer as int32, 9007199254740991::bigint as big, 12345678901234::hugeint as huge, 7::ubigint as ubig,
        1.5::float as f32, 2.25::double as f64, 1234.56::decimal(10,2) as dec_10_2, 0.1::decimal(4,1) + 0.2::decimal(4,1) as dec_sum, (-9.99)::decimal(5,2) as dec_neg, 123456789012.345::decimal(18,3) as dec_18_3,
        date '2026-03-15' as d, timestamp '2026-03-15 13:45:30.123' as ts, timestamptz '2026-03-15 13:45:30+02' as tstz,
        true as b, 'text' as s, null as n, null::integer as n_int, [1, 2, 3] as list, {'a': 1, 'b': 'x'} as struct, count(*) as cnt, sum(1) as total, avg(2) as average, sum(1.5::decimal(6,2)) as dec_agg from range(3)`))[0],
      kinds: Object.fromEntries(Object.entries((await sql("select count(*) as cnt, sum(1) as total, 1.5::decimal(4,1) as dec, date '2026-03-15' as d, 9007199254740991::bigint as big"))[0]).map(([key, value]) => [key, typeof value])),
    };
  });
  assert.deepEqual(result.parquet, [
    { country: 'Belgium', n: 22, revenue: 7823.71, first: '2025-06-02', last: '2025-07-13' },
    { country: 'France', n: 113, revenue: 33704.84, first: '2025-06-01', last: '2025-07-13' },
    { country: 'Germany', n: 62, revenue: 18895.22, first: '2025-06-01', last: '2025-07-13' },
    { country: 'Italy', n: 54, revenue: 14421.44, first: '2025-06-01', last: '2025-07-12' },
    { country: 'Spain', n: 49, revenue: 16408.86, first: '2025-06-01', last: '2025-07-12' },
  ]);
  assert.deepEqual(result.json.map((row) => [row.id, row.country, row.amount, row.at]), [[0, 'France', 10.5, '2026-01-01'], [1, 'Spain', 21, '2026-01-02'], [2, 'France', 31.5, '2026-01-03'], [3, 'Spain', 42, '2026-01-04']]);
  assert.deepEqual(result.types, {
    tiny: 42, int32: 42, big: 9007199254740991, huge: 12345678901234, ubig: 7,
    f32: 1.5, f64: 2.25, dec_10_2: 1234.56, dec_sum: 0.3, dec_neg: -9.99, dec_18_3: 123456789012.345,
    d: '2026-03-15', ts: '2026-03-15T13:45:30.123Z', tstz: '2026-03-15T11:45:30.000Z',
    b: true, s: 'text', n: null, n_int: null, list: [1, 2, 3], struct: { a: 1, b: 'x' }, cnt: 3, total: 3, average: 2, dec_agg: 4.5,
  });
  assert.deepEqual(result.kinds, { cnt: 'number', total: 'number', dec: 'number', d: 'string', big: 'number' });
  assert.deepEqual(page.problems, []);
  await page.close();
});

// How each browser reports that it blocked something (Chromium, Firefox, WebKit word it differently)
const BLOCKED = /Content[- ]Security[- ]Policy|Unsafe attempt to initiate navigation|attempting navigation of the top-level window is sandboxed/;

await check('attributes changed after the first render: every component follows (scripts, React, Vue, Svelte)', async () => {
  const page = await open(context, `${url}/tests/e2e/pages/attributes.html`);
  await settle(page);
  const until = (test, arg) => page.waitForFunction(test, arg, { timeout: 30000 });
  const sql = (query) => page.evaluate(async (q) => (await window.dashboard.sql(q))[0].n, query);
  const countries = await sql('select count(distinct country) as n from orders');
  const channels = await sql('select count(distinct channel) as n from orders');
  assert.match(await text(page, '#card'), /Orders 3,836/);
  await page.evaluate(() => {
    window.asked = 0;
    const query = window.dashboard.query;
    window.dashboard.query = (...args) => { window.asked += 1; return query(...args); };
  });

  step('measure and title, changed together: one query');
  await page.evaluate(() => {
    const card = document.getElementById('card');
    card.setAttribute('measure', 'count(distinct country)');
    card.setAttribute('title', 'Countries');
  });
  await until((n) => window.bic.text('#card') === `Countries ${n}`, countries);
  assert.equal(await page.evaluate(() => window.asked), 1);

  step('the same value again: nothing asked');
  await page.evaluate(() => document.getElementById('card').setAttribute('title', 'Countries'));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.asked), 1);

  step('a title added, then removed');
  await page.evaluate(() => document.getElementById('bars').setAttribute('title', 'Revenue by country'));
  await until(() => { const title = window.bic.find('#bars').shadowRoot.querySelector('.bic-title'); return !title.hidden && title.textContent === 'Revenue by country'; });
  await page.evaluate(() => document.getElementById('bars').removeAttribute('title'));
  await until(() => window.bic.find('#bars').shadowRoot.querySelector('.bic-title').hidden);

  step('by, given as a property (React 19), and height');
  await page.evaluate(() => { const bars = document.getElementById('bars'); bars.by = 'channel'; bars.setAttribute('height', '320px'); });
  await until((n) => document.getElementById('bars').chart?.getOption().xAxis[0].data.length === n, channels);
  await until(() => document.getElementById('bars').contentElement.getBoundingClientRect().height === 320);

  step('a table split by another dimension');
  await page.evaluate(() => document.getElementById('table').setAttribute('by', 'country'));
  await until((n) => document.getElementById('table').shadowRoot.querySelectorAll('tbody tr').length === n, countries);

  step('a filter on another dimension: its values are read again');
  await page.evaluate(() => document.getElementById('filter').setAttribute('dimension', 'country'));
  await until((n) => document.getElementById('filter').shadowRoot.querySelectorAll('button').length === n, countries);

  step('another file for the table: its components are refreshed');
  await page.evaluate(() => {
    document.getElementById('card').setAttribute('measure', 'count(*)');
    document.getElementById('orders').setAttribute('url', '../data/orders_sample.parquet');
  });
  await until(() => window.bic.text('#card') === 'Countries 300');

  await settle(page);
  assert.deepEqual(page.problems, []);
  await page.close();
});

await check('sandbox: the iframe cannot navigate itself away, and frames added to it are removed', async () => {
  const page = await open(context, `${url}/docs/examples/sandbox-direct-queries/host.html`);
  const outside = [];
  page.on('request', (request) => /example\.com/.test(request.url()) && outside.push(request.url()));
  await page.waitForFunction(() => document.getElementById('log').childElementCount > 0);
  let frame = await dashboardFrame(page);
  await settle(frame);
  // Every way of adding a frame: none survives long enough to load
  const frames = await frame.evaluate(async () => {
    const make = () => Object.assign(document.createElement('iframe'), { srcdoc: '<p>x</p>' });
    const first = make();
    document.body.append(first);
    const synchronous = typeof first.contentWindow;  // read before the observer has run
    const host = document.body.appendChild(document.createElement('div'));
    host.attachShadow({ mode: 'closed' }).append(make());
    document.body.insertAdjacentHTML('beforeend', '<section><iframe srcdoc="x"></iframe><object data="data:text/html,x"></object></section>');
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { inDocument: document.querySelectorAll('iframe, object, embed').length, windows: window.length, rtc: typeof RTCPeerConnection, write: typeof document.write, synchronous };
  });
  assert.deepEqual(frames, { inDocument: 0, windows: 0, rtc: 'undefined', write: 'undefined', synchronous: 'undefined' });
  // Self-navigation with data in the URL: refused by the policy of the frame written by the library
  // (the Host page of this example sets no policy of its own), nothing leaves the browser
  assert.equal(await page.evaluate(() => document.querySelector('meta[http-equiv]')), null);
  assert.equal(await frame.evaluate(() => { try { window.top.location.href = 'https://example.com/?leak=top'; return 'navigated'; } catch (error) { return 'refused'; } }), 'refused');
  await frame.evaluate(() => { window.location.href = 'https://example.com/?leak=' + encodeURIComponent('secret'); }).catch(() => {});
  await page.waitForTimeout(800);
  assert.deepEqual(outside, []);
  assert.ok(page.problems.length > 0 && page.problems.every((problem) => BLOCKED.test(problem)), page.problems.join('\n'));
  await page.close();
});

// What a chart draws, read from its ECharts option
const drawing = (frame, selector) => frame.evaluate((s) => {
  const chart = window.bic.find(s).chart;
  const option = chart.getOption();
  const horizontal = option.yAxis[0].type === 'category';
  const value_axes = horizontal ? option.xAxis : option.yAxis;
  return {
    series: option.series.map((series) => ({
      name: series.name,
      type: series.type,
      axis: (horizontal ? series.xAxisIndex : series.yAxisIndex) || 0,
      stack: series.stack || null,
      area: Boolean(series.areaStyle),
      values: series.data.map((point) => (Array.isArray(point) ? point[horizontal ? 0 : 1] : point)),
      references: (series.markLine?.data || []).map((line) => line.yAxis ?? line.xAxis),
    })),
    axes: value_axes.length,
    labels: (horizontal ? option.yAxis : option.xAxis)[0].data || [],
    // where the first value axis ends, once ECharts has laid it out
    extent: chart.getModel().getComponent(horizontal ? 'xAxis' : 'yAxis', 0).axis.scale.getExtent(),
    legend: option.legend[0].show !== false,
    tooltip: option.tooltip[0].trigger,
  };
}, selector);

await check('several measures in a chart: lines, bars with a line on a second axis, areas in percent, reference lines', async () => {
  const page = await open(context, `${url}/tests/e2e/pages/multi_measures.html`);
  await settle(page);
  assert.deepEqual(await states(page), [
    'score-card:ready', 'line-chart:ready', 'bar-chart:ready', 'area-chart:ready', 'bar-chart:ready', 'bar-chart:ready',
    'bar-chart:ready', 'bar-chart:ready', 'bar-chart:ready',
    'bar-chart:error', 'pie-chart:error', 'bar-chart:error', 'line-chart:error',
  ]);
  assert.match(await text(page, '#card'), /Orders 300/);

  step('two lines');
  const lines = await drawing(page, '#lines');
  assert.deepEqual(lines.series.map((series) => [series.name, series.type, series.axis]), [['revenue', 'line', 0], ['web_revenue', 'line', 0]]);
  assert.equal(lines.axes, 1);
  assert.ok(lines.legend);
  assert.ok(lines.series[0].values.every((value, index) => value > lines.series[1].values[index]));

  step('bars and a line on its own axis');
  const combo = await drawing(page, '#combo');
  assert.deepEqual(combo.series.map((series) => [series.name, series.type, series.axis]), [['revenue', 'bar', 0], ['web_share', 'line', 1]]);
  assert.equal(combo.axes, 2);
  assert.equal(combo.tooltip, 'axis');
  assert.deepEqual(combo.labels, ['Belgium', 'France', 'Germany', 'Italy', 'Spain']);
  assert.ok(combo.series[1].values.every((value) => value > 0 && value < 1));
  // Each axis is written in the format of its measure
  const axisTexts = await page.evaluate(() => {
    const option = window.bic.find('#combo').chart.getOption();
    return option.yAxis.map((axis) => axis.axisLabel.formatter(0.5));
  });
  assert.deepEqual(axisTexts, ['€0.5', '50%']);

  step('areas stacked to 100 %');
  const areas = await drawing(page, '#areas');
  assert.equal(areas.series.length, 3);
  assert.ok(areas.series.every((series) => series.type === 'line' && series.area && series.stack === 'total'));
  for (let index = 0; index < areas.series[0].values.length; index++) {
    const sum = areas.series.reduce((total, series) => total + (series.values[index] ?? 0), 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `label ${index} adds up to ${sum}`);
  }
  assert.deepEqual(areas.extent, [0, 1]);

  step('a reference line beyond the bars: the axis shows it');
  const target = await drawing(page, '#target');
  assert.deepEqual(target.series.map((series) => series.references), [[40000]]);
  assert.ok(Math.max(...target.series[0].values) < 40000 && target.extent[1] >= 40000, String(target.extent));
  assert.equal(target.legend, false);
  assert.equal(target.tooltip, 'item');  // one measure: as before

  step('a ranking on the first measure, two axes and two reference lines');
  const ranking = await drawing(page, '#ranking');
  assert.equal(ranking.axes, 2);
  assert.deepEqual(ranking.series.map((series) => series.axis), [0, 1]);
  assert.deepEqual(ranking.series[0].values, [...ranking.series[0].values].sort((a, b) => b - a));
  assert.deepEqual(ranking.series[0].references, [10000, 20000]);

  step('a reference line between zero and the bars: the axis still starts at zero, the bars are whole');
  const floor = await drawing(page, '#floor');
  assert.deepEqual(floor.series[0].references, [2000]);
  assert.ok(Math.min(...floor.series[0].values) > 2000, 'the line is under every bar');
  assert.ok(floor.extent[0] === 0 && floor.extent[1] >= Math.max(...floor.series[0].values), String(floor.extent));
  const losses = await drawing(page, '#losses');
  assert.ok(Math.max(...losses.series[0].values) < -5000, 'the line is above every bar');
  assert.ok(losses.extent[1] === 0 && losses.extent[0] <= Math.min(...losses.series[0].values), String(losses.extent));
  // A chart without a measure has no series to carry the line: it draws nothing, without an error
  assert.deepEqual((await drawing(page, '#unmeasured')).series, []);

  step('what a chart cannot draw is said in it');
  assert.match(await text(page, '#refused-breakdown'), /measures="sum\(revenue\), count\(\*\)" and breakdown-by="channel" cannot be used together/);
  assert.match(await text(page, '#refused-pie'), /<pie-chart> shows one measure/);
  assert.match(await text(page, '#refused-lines'), /lines: "margin" is not one of the measures/);
  assert.match(await text(page, '#refused-formats'), /formats: "margin" is not one of the measures/);

  step('a click filters on the value of by, whichever series is clicked');
  await clickChart(page, page.mainFrame(), '#combo', 'Italy');  // a bar
  assert.equal(await page.evaluate(() => window.dashboard.filters.get('country')), 'Italy');
  assert.match(await text(page, '#card'), /Orders 54/);
  const point = await page.evaluate(() => {
    const element = window.bic.find('#combo');
    element.scrollIntoView({ block: 'center' });
    const option = element.chart.getOption();
    const position = option.xAxis[0].data.indexOf('Spain');
    const [x, y] = element.chart.convertToPixel({ seriesIndex: 1 }, [position, option.series[1].data[position]]);
    const box = element.contentElement.getBoundingClientRect();
    return { x: box.x + x, y: box.y + y };
  });
  await page.mouse.click(point.x, point.y);  // a point of the line
  await settle(page);
  assert.equal(await page.evaluate(() => window.dashboard.filters.get('country')), 'Spain');
  assert.match(await text(page, '#card'), /Orders 49/);
  // The clicked chart keeps every bar and both series
  assert.equal((await drawing(page, '#combo')).labels.length, 5);
  await page.evaluate(() => window.dashboard.filters.set('country', null));
  await settle(page);

  step('dark theme: drawn again, the same');
  await page.evaluate(() => window.dashboard.sync({ theme: { mode: 'dark' } }));
  await settle(page);
  assert.deepEqual(await drawing(page, '#combo'), combo);
  assert.deepEqual((await drawing(page, '#target')).series[0].references, [40000]);
  assert.deepEqual(page.problems, []);
  await page.close();
});

await check('several measures in a chart, answered by a backend (source-api): labels and formats of the server, no comparison period', async () => {
  const page = await context.newPage();
  page.problems = [];
  page.on('pageerror', (error) => page.problems.push(`exception: ${error.message}`));
  // A fake semantic API
  const requests = [];
  const months = ['2026-01-01', '2026-02-01', '2026-03-01'];
  const meta = {
    labels: { revenue: 'Revenue', gross_margin: 'Gross margin', margin_rate: 'Margin rate' },
    formats: { revenue: 'eur', gross_margin: 'eur', margin_rate: 'dec' },
  };
  const answer = (spec) => {
    const [first, second] = spec.dimensions || [];
    if (spec.date_granularity && !first) {
      return {
        rows: months.map((date, index) => ({ date, revenue: 90000 + index * 10000, gross_margin: 30000 + index * 2000, revenue_prev: 80000, gross_margin_prev: 25000 })),
        meta: { ...meta, time_col: 'date', comparisons: { revenue: 'revenue_prev', gross_margin: 'gross_margin_prev' } },
      };
    }
    if (second === 'channel') {
      return { rows: months.flatMap((month, index) => [{ month, channel: 'Web', revenue: 100 + index * 100 }, { month, channel: 'Store', revenue: 300 }]), meta };
    }
    if (first === 'month') {
      return { rows: months.map((month, index) => ({ month, revenue: 90000 + index * 10000, margin_rate: 0.3 + index * 0.02 })), meta };
    }
    return { rows: [{ region: 'North', revenue: 120000 }, { region: 'South', revenue: 70000 }], meta };
  };
  await page.route('**/fake-api/measures', async (route) => {
    const body = JSON.parse(route.request().postData());
    requests.push(body);
    const answers = Object.fromEntries(Object.entries(body.queries).map(([id, spec]) => [id, answer(spec)]));
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ answers }) });
  });
  await page.goto(`${url}/tests/e2e/pages/multi_measures_api.html`);
  await settle(page);
  assert.ok((await states(page)).every((state) => state.endsWith(':ready')), (await states(page)).join(' '));

  step('the queries: every measure of a chart in one');
  assert.equal(requests.length, 1);
  const specs = Object.values(requests[0].queries);
  assert.deepEqual(specs.map((spec) => spec.metrics).sort(), [['revenue'], ['revenue'], ['revenue', 'gross_margin'], ['revenue', 'margin_rate']]);

  step('two lines, named by the server; the comparison period is not drawn');
  const lines = await drawing(page, '#lines');
  assert.deepEqual(lines.series.map((series) => [series.name, series.type]), [['Revenue', 'line'], ['Gross margin', 'line']]);
  assert.deepEqual(lines.series[1].values, [30000, 32000, 34000]);

  step('bars and a line: the format of the tag wins over the one of the server');
  const combo = await drawing(page, '#combo');
  assert.deepEqual(combo.series.map((series) => [series.name, series.type, series.axis]), [['Revenue', 'bar', 0], ['Margin rate', 'line', 1]]);
  assert.equal(combo.axes, 2);
  const axisTexts = await page.evaluate(() => window.bic.find('#combo').chart.getOption().yAxis.map((axis) => axis.axisLabel.formatter(0.5)));
  assert.deepEqual(axisTexts, ['€0.5', '50%']);

  step('areas in percent, computed for each month');
  const areas = await drawing(page, '#areas');
  assert.deepEqual(areas.series.map((series) => [series.name, series.area, series.values]), [['Web', true, [0.25, 0.4, 0.5]], ['Store', true, [0.75, 0.6, 0.5]]]);

  step('a target, and a click that still filters');
  const target = await drawing(page, '#target');
  assert.deepEqual(target.series[0].references, [100000]);
  await clickChart(page, page.mainFrame(), '#target', 'North');
  assert.equal(await page.evaluate(() => window.dashboard.filters.get('region')), 'North');
  assert.deepEqual(Object.values(requests.at(-1).queries).find((spec) => spec.metrics.length === 2).filters, { region: 'North' });
  assert.deepEqual(page.problems, []);
  await page.close();
});

await check('several measures in a chart, in a sandboxed frame: the Host receives one query per chart', async () => {
  const page = await open(context, `${url}/tests/e2e/pages/multi_measures_sandbox.html`);
  await page.waitForFunction(() => window.specs?.length > 0);  // the frame is loaded and querying
  const frame = await dashboardFrame(page);
  await settle(frame);
  assert.equal(await frame.evaluate(() => window.origin), 'null');
  assert.deepEqual(await states(frame), ['score-card:ready', 'line-chart:ready', 'bar-chart:ready', 'area-chart:ready', 'bar-chart:ready']);

  step('the queries the Host validated');
  const specs = await page.evaluate(() => window.specs);
  const combined = specs.find((spec) => spec.metrics.length === 2 && spec.dimensions[0] === 'country');
  assert.deepEqual(combined.metrics, ['sum(revenue) as revenue', 'count(*) as orders']);
  assert.equal(combined.sort_by, 'count(*) as orders');  // sort-by on an alias, with several measures

  step('what the frame draws');
  const lines = await drawing(frame, '#lines');
  assert.deepEqual(lines.series.map((series) => [series.name, series.type]), [['revenue', 'line'], ['quantity', 'line']]);
  const combo = await drawing(frame, '#combo');
  assert.deepEqual(combo.series.map((series) => [series.name, series.type, series.axis]), [['revenue', 'bar', 0], ['orders', 'line', 1]]);
  assert.equal(combo.axes, 2);
  assert.deepEqual(combo.labels, ['France', 'Germany', 'Italy', 'Spain', 'Belgium']);  // the most orders first
  const areas = await drawing(frame, '#areas');
  assert.ok(areas.series.length === 3 && areas.series.every((series) => series.area && series.stack === 'total'));
  assert.deepEqual(areas.extent, [0, 1]);
  assert.deepEqual((await drawing(frame, '#target')).series[0].references, [40000]);

  step('a click in the frame filters');
  await clickChart(page, frame, '#combo', 'Italy');
  assert.match(await text(frame, '#card'), /Orders 54/);
  assert.deepEqual(page.problems, []);
  await page.close();
});

await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 10000))]);
server.close();
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
