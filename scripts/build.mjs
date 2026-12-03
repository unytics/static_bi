// Builds dist/bi-components.js, the one file a Host imports to show dashboards in a sandboxed frame:
// embedDashboard and restrictFilters, and inside it, as text, what a frame runs (every component, ECharts and ssf).
//
//   npm run build
//
// The modules of src/ stay usable as they are, without any build, in a page of your own: they import
// their libraries from jsDelivr. Here the same addresses are taken from node_modules, so the built file
// holds exactly the versions written in the code.
import { readFileSync } from 'node:fs';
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
    build.onResolve({ filter: /^https?:\/\// }, (args) => ({ path: installed(args.path) }));
  },
};

const version = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const banner = (what) => `/*! BI Components ${version} (${what}) | MIT | https://github.com/unytics/bi-components */`;
const common = { bundle: true, minify: true, target: 'es2020', legalComments: 'inline', logLevel: 'warning', absWorkingDir: ROOT };

export async function buildAll(outdir = path.join(ROOT, 'dist')) {
  // 1. What runs in a frame: a classic script, with no import, so nothing else to give to the frame
  const frame = await build({
    ...common,
    entryPoints: ['src/frame.js'],
    format: 'iife',
    plugins: [libraries],
    write: false,
  });
  // 2. What a Host imports: embedDashboard and restrictFilters, with the text of (1) inside
  await build({
    ...common,
    entryPoints: ['src/host.js'],
    outfile: path.join(outdir, 'bi-components.js'),
    format: 'esm',
    define: { __BI_COMPONENTS_FRAME__: JSON.stringify(frame.outputFiles[0].text) },
    banner: { js: banner('embedDashboard, restrictFilters, and what a sandboxed frame runs: the components, Apache ECharts (Apache-2.0), SSF (Apache-2.0)') },
  });
  return outdir;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outdir = await buildAll();
  console.log(`Built ${path.relative(ROOT, outdir)}/bi-components.js`);
}
