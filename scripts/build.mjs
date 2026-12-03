// Builds dist/bi-components.js, the one file a page imports: embedDashboard (dashboards in a sandboxed frame),
// defineComponents (the components in the page itself) and restrictFilters. Every component, ECharts and ssf
// are in it once.
//
//   npm run build
//
// The modules of src/ stay usable as they are, without any build, in a page of your own: they import
// their libraries from jsDelivr. Here the same addresses are taken from node_modules, so the built file
// holds exactly the versions written in the code.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const JSDELIVR = /^https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[\w.-]+\/)?[\w.-]+)@(\d+\.\d+\.\d+)(\/.*)$/;

// 'https://cdn.jsdelivr.net/npm/echarts@6.1.0/dist/echarts.esm.min.js' -> node_modules/echarts/dist/echarts.esm.min.js
export function installed(url) {
  const match = url.match(JSDELIVR);
  if (!match) {
    throw new Error(`${url} is not a jsDelivr address with an exact version: it cannot be put in the build`);
  }
  const [, name, version, file] = match;
  const manifest = require.resolve(`${name}/package.json`);
  const found = JSON.parse(readFileSync(manifest, 'utf8')).version;
  if (found !== version) {
    throw new Error(`The code imports ${name}@${version} but ${found} is installed: align package.json and run npm install`);
  }
  // "+esm" is the module jsDelivr builds from a package: the package itself is the same thing here
  return file === '/+esm' ? require.resolve(name) : path.join(path.dirname(manifest), file);
}

const libraries = {
  name: 'libraries-from-node-modules',
  setup(build) {
    // DuckDB-WASM stays on jsDelivr: imported when a page reads a file, never in a frame
    build.onResolve({ filter: /^https?:\/\// }, (args) => (args.path.includes('/@duckdb/') ? { path: args.path, external: true } : { path: installed(args.path) }));
  },
};

const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const banner = (what) => `/*! BI Components ${version} (${what}) | MIT | https://github.com/unytics/bi-components */`;
const common = { bundle: true, minify: true, target: 'es2020', legalComments: 'inline', logLevel: 'warning', absWorkingDir: ROOT };

export async function buildAll(outdir = path.join(ROOT, 'dist')) {
  // 1. What runs where the components are shown: a classic script with no import (src/frame.js)
  const frame = await build({
    ...common,
    entryPoints: ['src/frame.js'],
    format: 'iife',
    plugins: [libraries],
    write: false,
  });
  // 2. What a page imports: embedDashboard, defineComponents and restrictFilters. (1) goes in it as a
  //    function, __BI_COMPONENTS_FRAME__(__BIC_MODE__): defineComponents calls it, embedDashboard copies its
  //    text into each frame. One copy of ECharts serves both.
  const temporary = mkdtempSync(path.join(os.tmpdir(), 'bi-components-'));
  try {
    const injected = path.join(temporary, 'frame.js');
    writeFileSync(injected, `export function __BI_COMPONENTS_FRAME__(__BIC_MODE__) {\n${frame.outputFiles[0].text}\n}\n`);
    await build({
      ...common,
      entryPoints: ['src/host.js'],
      outfile: path.join(outdir, 'bi-components.js'),
      format: 'esm',
      inject: [injected],
      banner: { js: banner('embedDashboard, defineComponents, restrictFilters, and the components: Apache ECharts (Apache-2.0), SSF (Apache-2.0)') },
    });
  }
  finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  return outdir;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outdir = await buildAll();
  console.log(`Built ${path.relative(ROOT, outdir)}/bi-components.js`);
}
