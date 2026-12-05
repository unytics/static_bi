#!/usr/bin/env node
// The command of BI Components. One command for now:
//
//   bi-components validate <file.html | -> [--setup page|backend|sandbox] [--dictionary file.json] [--tables file.json] [--json]
//
// It checks the HTML of a dashboard (src/validate.js) and prints one line per problem, or JSON with --json.
// Exit code: 0 when the dashboard has no error, 1 when it has one, 2 for a wrong usage.
import { readFileSync } from 'node:fs';
import { validateDashboard, SETUPS } from '../src/validate.js';

const USAGE = `Usage: bi-components validate <file.html | -> [options]

Checks the HTML of a dashboard: unknown tags and attributes, tags not closed, wrong values.
"-" reads the standard input.

Options:
  --setup page|backend|sandbox   Where the dashboard runs. With sandbox, what a sandboxed frame refuses is reported.
  --dictionary file.json         { "metrics": [...], "dimensions": [...], "attributes": [...] }: the names the server knows
  --tables file.json             { "table": ["column", ...] }: the tables and columns of the SQL expressions
  --json                         Print { ok, errors, warnings } as JSON
`;

class UsageError extends Error {}

function readJson(file, option) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  }
  catch (error) {
    throw new UsageError(`${option}: cannot read ${file} as JSON (${error.message})`);
  }
}

// No dependency: the arguments are read by hand
function parse(args) {
  const options = { json: false };
  const files = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const [name, inline] = arg.startsWith('--') ? arg.split(/=(.*)/s) : [arg];
    const value = () => {
      const given = inline ?? args[index += 1];
      if (given === undefined) {
        throw new UsageError(`${name} needs a value`);
      }
      return given;
    };
    if (name === '--json') {
      options.json = true;
    }
    else if (name === '--setup') {
      options.setup = value();
      if (!SETUPS.includes(options.setup)) {
        throw new UsageError(`--setup is one of: ${SETUPS.join(', ')}`);
      }
    }
    else if (name === '--dictionary') {
      options.dictionary = readJson(value(), name);
    }
    else if (name === '--tables') {
      options.tables = readJson(value(), name);
    }
    else if (arg !== '-' && arg.startsWith('-')) {
      throw new UsageError(`Unknown option: ${arg}`);
    }
    else {
      files.push(arg);
    }
  }
  if (files.length !== 1) {
    throw new UsageError(files.length ? 'One file at a time' : 'Which file? Give a file, or - for the standard input');
  }
  return { file: files[0], options };
}

function validate(args) {
  const { file, options: { json, ...options } } = parse(args);
  let html;
  try {
    html = readFileSync(file === '-' ? 0 : file, 'utf8');
  }
  catch (error) {
    throw new UsageError(`Cannot read ${file}: ${error.message}`);
  }
  let result;
  try {
    result = validateDashboard(html, options);
  }
  catch (error) {
    if (error instanceof TypeError && /^(dictionary|tables) is /.test(error.message)) {
      throw new UsageError(`--${error.message}`);  // a JSON file of another shape
    }
    throw error;
  }
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  }
  else {
    const name = file === '-' ? '<stdin>' : file;
    const line = (level) => (problem) => console.log(`${name}:${problem.line}  ${level}  ${problem.code}  ${problem.message}`);
    result.errors.forEach(line('error'));
    result.warnings.forEach(line('warning'));
    const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;
    console.log(result.errors.length || result.warnings.length ? `${count(result.errors.length, 'error')}, ${count(result.warnings.length, 'warning')}` : `${name}: no problem found`);
  }
  return result.ok ? 0 : 1;
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'validate' && !args.includes('--help') && !args.includes('-h')) {
    process.exitCode = validate(args);
  }
  else if (command === 'validate' || command === '--help' || command === '-h' || command === 'help') {
    console.log(USAGE);
  }
  else {
    throw new UsageError(command ? `Unknown command: ${command}` : 'Which command?');
  }
}
catch (error) {
  if (!(error instanceof UsageError)) {
    throw error;
  }
  console.error(`${error.message}\n\n${USAGE}`);
  process.exitCode = 2;
}
