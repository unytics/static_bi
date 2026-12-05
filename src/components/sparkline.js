// The line of a sparkline, as the `points` attributes of SVG <polyline> elements.
//
// Pure function, no DOM: this file runs in the browser and in Node (tests).

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const round = (number) => Math.round(number * 100) / 100;

// values: one per period, in order. Returns one `points` string per unbroken run of numbers: a null (or
// anything that is not a finite number) breaks the line, and a number alone between two breaks is not drawn.
// Fewer than two numbers: nothing to draw, an empty list.
// The line keeps `padding` pixels away from the edges, so that its stroke is not cut.
export function sparklinePoints(values, width = 120, height = 28, padding = 2) {
  const numbers = (values || []).filter(isNumber);
  if (numbers.length < 2) {
    return [];
  }
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  const stepX = (width - 2 * padding) / (values.length - 1);
  // A flat series is drawn in the middle
  const y = (value) => (max === min ? height / 2 : padding + (height - 2 * padding) * (1 - (value - min) / (max - min)));
  const runs = [];
  let run = [];
  values.forEach((value, index) => {
    if (isNumber(value)) {
      run.push(`${round(padding + index * stepX)},${round(y(value))}`);
    }
    else {
      runs.push(run);
      run = [];
    }
  });
  runs.push(run);
  return runs.filter((points) => points.length > 1).map((points) => points.join(' '));
}
