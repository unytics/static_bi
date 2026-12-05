// What <data-table> computes before it draws: the query of its total row, and the rows it shows.
// Pure functions, no DOM: this file runs in the browser and in Node (tests).

import { displayName, isAggregate, splitList } from '../query_spec.js';


// The query of the total row: the same one without dimensions, attributes, order and limit. It returns one
// row, computed by the engine: the sum of a column of rates would be wrong, and the table may hold only the
// first rows of the result. Filters, period and comparison are kept, so the total is the total of what the
// table shows.
// Returns null when there is no total to ask for: another kind of query (describe, tables), no measure, no
// column to group by (the table is already one row), or measures that are not aggregates (the rows of the
// table, as they are).
export function totalsSpec(spec) {
  if (!spec || (spec.mode !== 'table' && spec.mode !== 'semantic') || !spec.metrics?.length) {
    return null;
  }
  if (!spec.dimensions?.length && !spec.attributes?.length) {
    return null;
  }
  if (spec.mode === 'table' && !spec.metrics.every(isAggregate)) {
    return null;
  }
  // Each mode keeps its own way of saying "none": [] in table mode, null in semantic mode
  const none = () => (spec.mode === 'table' ? [] : null);
  const totals = {
    ...spec,
    dimensions: none(),
    attributes: none(),
    sort_by: null,
    sort_ascending: false,
    limit: null,
  };
  // One row for the whole table: no series, no period per row
  for (const field of ['breakdown', 'date_granularity']) {
    if (field in totals) {
      totals[field] = null;
    }
  }
  delete totals.breakdown_limit;
  return totals;
}


// A text as it is compared in a search: no case, no accent ("Orléans" is found by "orleans")
export const foldText = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// The rows that hold every word of `text`, in any of their cells. `format(row, column)` gives the text of a
// cell as the table displays it: a person searches what they read ("€1,200"), not the value behind it.
// `cache` (a Map, optional) keeps the text of each row from one search to the next: formatting every cell
// again at each key pressed is what makes a search slow on thousands of rows. Give a new one when the rows,
// the columns or their formats change.
export function searchRows(rows, columns, text, format, cache) {
  const words = foldText(text).split(/\s+/).filter(Boolean);
  if (!words.length) {
    return rows;
  }
  // (cells are joined by a line break, which no word holds: a word cannot be found across two cells)
  const read = (row) => columns.map((column) => foldText(format(row, column))).join('\n');
  const textOf = (row) => {
    if (!cache) {
      return read(row);
    }
    if (!cache.has(row)) {
      cache.set(row, read(row));
    }
    return cache.get(row);
  };
  return rows.filter((row) => {
    const cells = textOf(row);
    return words.every((word) => cells.includes(word));
  });
}


// The rows of a page of `size` rows (pages are counted from 0), and what the pager says: "21–40 of 143" is
// { from: 21, to: 40, total: 143 }. A page that no longer exists (the rows changed) becomes the nearest one.
// Without a size, one page holds every row.
export function pageOf(rows, page, size) {
  const total = rows.length;
  if (!(size > 0)) {
    return { rows, page: 0, pages: 1, from: Math.min(1, total), to: total, total };
  }
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(0, Math.trunc(page) || 0), pages - 1);
  const start = current * size;
  const end = Math.min(start + size, total);
  return { rows: rows.slice(start, end), page: current, pages, from: Math.min(start + 1, total), to: end, total };
}


const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

// The columns named by an attribute such as bars="Revenue, margin_rate": each by its full name, or by its
// alias ("sum(revenue) as Revenue" is Revenue), whatever the case.
export function pickColumns(raw, columns) {
  const wanted = splitList(raw).map((name) => name.toLowerCase());
  return columns.filter((column) => wanted.includes(column.toLowerCase()) || wanted.includes(displayName(column).toLowerCase()));
}

// The smallest and the largest number of a column, and the largest absolute value: what the bars and the
// colors of its cells are measured against. null when the column holds no number.
export function columnScale(rows, column) {
  // (a loop, not Math.min(...values): a call cannot take hundreds of thousands of arguments)
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    const value = row[column];
    if (isNumber(value)) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  if (min > max) {
    return null;
  }
  return { min, max, maxAbs: Math.max(Math.abs(min), Math.abs(max)) };
}

// Where the bar of a value starts and ends, in percent of the width of its cell. Its length is the value
// over the largest absolute value of the column. When the column has negative values, the bars start from
// a line in the center (`centered`) and those of negative values go left.
export function barOf(value, scale) {
  const centered = scale.min < 0;
  const origin = centered ? 50 : 0;
  if (!isNumber(value) || !scale.maxAbs) {
    return { from: origin, to: origin, centered };
  }
  const length = Math.round(Math.abs(value) / scale.maxAbs * (centered ? 5000 : 10000)) / 100;
  return value < 0 ? { from: origin - length, to: origin, centered } : { from: origin, to: origin + length, centered };
}

// Where a value stands between the smallest (0) and the largest (1) of its column
export function shareOf(value, scale) {
  if (!isNumber(value) || scale.max === scale.min) {
    return 0;
  }
  return (value - scale.min) / (scale.max - scale.min);
}
