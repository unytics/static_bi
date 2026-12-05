// Periods of a dashboard, as ["YYYY-MM-DD", "YYYY-MM-DD"] ranges (both days included).
//
// Pure functions, no DOM: this file runs in the browser and in Node (tests). Dates are computed in UTC,
// so a range never moves by a day with the time zone of the viewer.

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86400000;

// "2026-03-15" -> milliseconds (UTC), or null when it is not a real day
function parse(text) {
  const match = DATE.exec(text);
  if (!match) {
    return null;
  }
  const [year, month, day] = match.slice(1).map(Number);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? time : null;
}

const format = (time) => new Date(time).toISOString().slice(0, 10);

// The same day `months` months earlier or later. A day the month does not have becomes its last one:
// 31 March minus one month is 28 (or 29) February.
function shiftMonths(time, months) {
  const date = new Date(time);
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(date.getUTCDate(), lastDay));
}

// The period a comparison looks at:
// - yoy: both dates one year earlier (29 February becomes 28)
// - mom: both dates one month earlier (a day the month does not have becomes its last one)
// - prev_period: the same number of days, ending the day before `start`
// Returns null when the range or the method is not understood: there is then nothing to compare with.
export function previousRange(range, method) {
  if (!Array.isArray(range) || range.length !== 2) {
    return null;
  }
  const start = parse(range[0]);
  const end = parse(range[1]);
  if (start === null || end === null || end < start) {
    return null;
  }
  if (method === 'yoy') {
    return [format(shiftMonths(start, -12)), format(shiftMonths(end, -12))];
  }
  if (method === 'mom') {
    return [format(shiftMonths(start, -1)), format(shiftMonths(end, -1))];
  }
  if (method === 'prev_period') {
    return [format(start - (end - start) - DAY_MS), format(start - DAY_MS)];
  }
  return null;
}
