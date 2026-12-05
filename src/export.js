// What a component gives when its `download` button is clicked: a CSV of its rows, a PNG of its chart.
// `toCsv`, `fileName` and `pngBytes` are pure (browser + Node). `saveFile` needs a document.
//
// A component never saves a file itself: it calls `dashboard.download({ name, type, content })`, and the
// connector decides. In a page it is `saveFile`. In a sandboxed frame the file goes to the Host, which checks
// it first (host-bridge.js).

import { displayName } from './query_spec.js';

export const CSV = 'text/csv';
export const PNG = 'image/png';
export const EXTENSIONS = { [CSV]: 'csv', [PNG]: 'png' };

// A text cell starting with one of these is run as a formula by a spreadsheet: `=HYPERLINK(...)` in the
// data would send the row it sits in to another server when the file is opened (CSV injection).
const FORMULA = /^[=+\-@\t\r]/;
const MIDNIGHT = /^(\d{4}-\d{2}-\d{2})T00:00:00(\.0+)?Z?$/;

function text(value) {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';  // raw: 1234.5, and -12 stays a number
  }
  if (typeof value === 'bigint' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().replace(MIDNIGHT, '$1');
  }
  let cell = typeof value === 'object' ? JSON.stringify(value) : String(value).replace(MIDNIGHT, '$1');
  if (FORMULA.test(cell)) {
    cell = `'${cell}`;  // the apostrophe makes it a text for the spreadsheet
  }
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

// rows: [{ column: value }], columns: the keys to write, in order.
// labels: { column: header }, as `meta.labels` of an answer; else the alias of the column, or its name.
// Starts with a byte order mark, so that Excel reads the accents.
export function toCsv(rows, columns, { labels = {} } = {}) {
  const lines = [
    columns.map((column) => text(String(labels?.[column] || displayName(column)))),
    ...(rows || []).map((row) => columns.map((column) => text(row?.[column]))),
  ];
  return `﻿${lines.map((cells) => cells.join(',')).join('\r\n')}\r\n`;
}

// Names Windows keeps for its devices, whatever the extension: "con.csv" cannot be saved as such
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/;

// "Revenue by région (2026)", "csv" -> "revenue-by-région-2026.csv"
// Letters, digits, "-" and "_" only, 80 characters at most: no path, no second extension, no control or
// invisible character, no name of a device, whoever wrote `text`.
export function fileName(text, extension) {
  const cleaned = String(text ?? '').normalize('NFKC').toLowerCase()
    // (some letters draw nothing, as the Hangul fillers: a name made of them would look empty)
    .replace(/[^\p{L}\p{N}_-]+|\p{Default_Ignorable_Code_Point}+/gu, '-')
    .replace(/-{2,}/g, '-');
  // Cut by character, not by UTF-16 unit: half of a pair is not a character
  const base = [...cleaned].slice(0, 80).join('').replace(/^-+|-+$/g, '');
  const suffix = String(extension ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10);
  return `${!base || RESERVED.test(base) ? `export${base ? `-${base}` : ''}` : base}${suffix ? `.${suffix}` : ''}`;
}

const PNG_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, null, null, null, null, 0x49, 0x48, 0x44, 0x52];  // signature, then the IHDR chunk

// The bytes of a `data:image/png;base64,` address, or null when it is anything else: another type, text
// that is not base64, or bytes that are not those of a PNG image.
export function pngBytes(dataUrl) {
  const encoded = typeof dataUrl === 'string' ? dataUrl.match(PNG_URL)?.[1] : null;
  if (!encoded) {
    return null;
  }
  let binary;
  try {
    binary = atob(encoded);
  }
  catch {
    return null;
  }
  if (PNG_START.some((byte, index) => byte !== null && binary.charCodeAt(index) !== byte)) {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

// Saves a file from the page: a Blob, a link with `download`, a click.
// `content` is a string: the text of the file, or for a PNG the data URL of the image.
export function saveFile({ name, type, content }, doc = globalThis.document) {
  const bytes = type === PNG ? pngBytes(content) : null;
  if (type === PNG && !bytes) {
    throw new Error('Not a PNG image');
  }
  const blob = new Blob([bytes || String(content)], { type: bytes ? PNG : `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  doc.body.append(link);
  link.click();
  link.remove();
  // The browser reads the address after the click: it is freed later
  const timer = setTimeout(() => URL.revokeObjectURL(url), 30000);
  timer.unref?.();  // (Node, in the tests)
}
