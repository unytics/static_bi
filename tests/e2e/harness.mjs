// Browser test harness: serves the repository over HTTP and opens pages in headless Chromium.
//
// The components import ECharts / DuckDB-WASM from the jsDelivr CDN. When the dev dependencies are
// installed (`npm install`), CDN requests are answered from node_modules, so the tests also run offline.

import http from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, copyFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MODULES = path.join(ROOT, 'node_modules');
const VENDOR = path.join(ROOT, 'tests/e2e/.vendor');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.csv': 'text/csv', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.parquet': 'application/octet-stream',
};

export async function loadPlaywright() {
  for (const from of [import.meta.url, 'file:///opt/node-tools/']) {
    try {
      return createRequire(from)('playwright');
    }
    catch {
      // try the next location
    }
  }
  return null;
}

// Plain static file server (no CORS header, like `python3 -m http.server`).
export function startServer() {
  const server = http.createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.join(ROOT, pathname.endsWith('/') ? pathname + 'index.html' : pathname);
    try {
      if (!file.startsWith(ROOT)) {
        throw new Error('outside root');
      }
      const body = await readFile(file);
      // CORS: a sandboxed frame (opaque origin) may be given modules to load from here
      response.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'access-control-allow-origin': '*' });
      response.end(body);
    }
    catch {
      response.writeHead(404).end('Not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

// jsDelivr path -> local file
async function vendorFiles() {
  if (!existsSync(path.join(MODULES, 'echarts')) || !existsSync(path.join(MODULES, 'esbuild'))) {
    return null;
  }
  mkdirSync(VENDOR, { recursive: true });
  const duckdb = path.join(VENDOR, 'duckdb.mjs');
  const ssf = path.join(VENDOR, 'ssf.mjs');
  if (!existsSync(duckdb) || !existsSync(ssf)) {
    const esbuild = createRequire(import.meta.url)('esbuild');
    const bundle = (entry, outfile) => esbuild.build({ entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'browser', logLevel: 'error' });
    await bundle(path.join(MODULES, '@duckdb/duckdb-wasm/dist/duckdb-browser.mjs'), duckdb);
    await bundle(path.join(MODULES, 'ssf/ssf.js'), ssf);
  }
  return (pathname) => {
    if (/^\/npm\/@duckdb\/duckdb-wasm@[^/]+\/\+esm$/.test(pathname)) return duckdb;
    if (/^\/npm\/ssf@[^/]+\/\+esm$/.test(pathname)) return ssf;
    const match = pathname.match(/^\/npm\/((?:@[^/]+\/)?[^/@]+)@[^/]+\/(.+)$/);
    return match ? path.join(MODULES, match[1], match[2]) : null;
  };
}

export async function launch() {
  const playwright = await loadPlaywright();
  if (!playwright) {
    return null;
  }
  // BROWSER=chromium (default) | firefox | webkit
  const browser = await playwright[process.env.BROWSER || 'chromium'].launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const resolveVendor = await vendorFiles();
  if (resolveVendor) {
    await context.route('https://cdn.jsdelivr.net/**', (route) => {
      const file = resolveVendor(new URL(route.request().url()).pathname);
      if (!file || !existsSync(file)) {
        return route.fulfill({ status: 404, body: 'not vendored' });
      }
      return route.fulfill({
        status: 200,
        body: readFileSync(file),
        headers: { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'access-control-allow-origin': '*' },
      });
    });
  }
  return { browser, context, offline: Boolean(resolveVendor) };
}

// Opens a page and records everything that goes wrong in it (console errors, exceptions, failed requests).
export async function open(context, url) {
  const page = await context.newPage();
  page.problems = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      page.problems.push(`console.error: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => page.problems.push(`exception: ${error.message}`));
  page.on('requestfailed', (request) => page.problems.push(`request failed: ${request.url().slice(0, 120)} (${request.failure()?.errorText})`));
  await page.goto(url);
  return page;
}

// In-page helpers, available as `window.bic` in the page and in every frame.
export const HELPERS = () => {
  const all = (root = document, found = []) => {
    for (const element of root.querySelectorAll('*')) {
      found.push(element);
      if (element.shadowRoot) {
        all(element.shadowRoot, found);
      }
    }
    return found;
  };
  const components = () => all().filter((element) => element.localName.includes('-') && typeof element.render === 'function');
  window.bic = {
    components,
    states: () => components().map((element) => `${element.localName}:${element.dataset.state}`),
    settled: () => components().length > 0 && components().every((element) => ['ready', 'empty', 'error'].includes(element.dataset.state)),
    find: (selector, index = 0) => all().filter((element) => element.matches(selector))[index],
    // Pixel position (in the viewport) of a category of a chart
    point(selector, label, index = 0) {
      const element = window.bic.find(selector, index);
      const option = element.chart.getOption();
      const horizontal = option.yAxis[0].type === 'category';
      const labels = (horizontal ? option.yAxis : option.xAxis)[0].data;
      const position = labels.indexOf(label);
      const value = option.series[0].data[position];
      const [x, y] = element.chart.convertToPixel({ seriesIndex: 0 }, horizontal ? [value / 2, position] : [position, value / 2]);
      const box = element.contentElement.getBoundingClientRect();
      return { x: box.x + x, y: box.y + y };
    },
    text: (selector, index = 0) => window.bic.find(selector, index).shadowRoot.querySelector('.bic-body').textContent.replace(/\s+/g, ' ').trim(),
  };
};

export async function settle(frame, timeout = 60000) {
  await frame.evaluate(HELPERS);
  await frame.waitForFunction(() => window.bic.settled(), null, { timeout });
  await frame.waitForTimeout(350);  // chart animations
}

// The frame holding the dashboard: it is nested in the frame given by the Host (see embedDashboard).
// Each look is bounded: a frame can go away while it is asked (the hostile preset adds a nested frame that
// the frame's lockdown removes at once), and Firefox may then never answer, where Chromium throws.
export async function dashboardFrame(page, timeout = 30000) {
  const started = Date.now();
  const unanswered = (ms) => new Promise((resolve) => setTimeout(() => resolve(false), ms));
  for (;;) {
    for (const frame of page.frames().slice(1)) {
      if (frame.isDetached()) {
        continue;
      }
      const found = await Promise.race([
        frame.evaluate(() => typeof window.dashboard?.query === 'function').catch(() => false),
        unanswered(2000),
      ]);
      if (found) {
        return frame;
      }
    }
    if (Date.now() - started > timeout) {
      throw new Error('No dashboard frame found');
    }
    await page.waitForTimeout(100);
  }
}
