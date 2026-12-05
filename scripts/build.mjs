// Builds the two published files:
//
// - dist/bi-components.js: every component, ECharts and ssf, as a classic script that starts itself
//   (src/bi-components.js). A page of your own loads it with a <script> tag; each frame of embedDashboard too.
// - dist/bi-components-host.js: embedDashboard and restrictFilters, a small module (src/bi-components-host.js). By default,
//   its frames load the bi-components.js next to it.
//
//   npm run build
//
// The modules of src/ stay usable as they are, without any build, in a page of your own: they import
// their libraries from jsDelivr. Here the same addresses are taken from node_modules, so the built file
// holds exactly the versions written in the code.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { MANIFEST, componentsReference } from '../src/manifest.js';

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
  await build({
    ...common,
    entryPoints: ['src/bi-components.js'],
    outfile: path.join(outdir, 'bi-components.js'),
    format: 'iife',
    plugins: [libraries],
    banner: { js: banner('the components, with Apache ECharts (Apache-2.0) and SSF (Apache-2.0)') },
  });
  await build({
    ...common,
    entryPoints: ['src/bi-components-host.js'],
    outfile: path.join(outdir, 'bi-components-host.js'),
    format: 'esm',
    banner: { js: banner('embedDashboard and restrictFilters: dashboards in a sandboxed frame, which loads bi-components.js') },
  });
  // For models and tools: the tags and attributes as data, and as a short text for a system prompt.
  // (.txt, not .md: the site publishes dist/, and mkdocs would take a Markdown file for one of its pages)
  writeFileSync(path.join(outdir, 'bi-components.manifest.json'), `${JSON.stringify({ name: 'bi-components', version, ...MANIFEST }, null, 2)}\n`);
  writeFileSync(path.join(outdir, 'components-reference.txt'), componentsReference(MANIFEST, { version }));
  return outdir;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outdir = await buildAll();
  console.log(`Built ${path.relative(ROOT, outdir)}/bi-components.js, bi-components-host.js, bi-components.manifest.json and components-reference.txt`);
}
