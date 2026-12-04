// JavaScript mock of a measures-dictionary engine living on the Host side (in production: a server).
// `query(...)` takes the fields of a semantic QuerySpec. The dataset is fake and generated in memory,
// deterministically: 50 optical stores over 24 months.

export const DATA_START = '2024-12-01';
export const DATA_END = '2026-11-30';

// ------------------------------- dictionary --------------------------------

export const METRICS = {
  revenue: { label: 'Revenue', format: 'eur', value: (sums) => sums.revenue },
  net_revenue: { label: 'Net revenue', format: 'eur', value: (sums) => sums.net_revenue },
  gross_margin: { label: 'Gross margin', format: 'eur', value: (sums) => sums.gross_margin },
  sales_count: { label: 'Sales', format: 'int', value: (sums) => sums.sales_count },
  average_basket: { label: 'Average basket', format: 'eur', value: (sums) => (sums.sales_count ? sums.revenue / sums.sales_count : null) },
  margin_rate: { label: 'Margin rate', format: 'pct', value: (sums) => (sums.net_revenue ? sums.gross_margin / sums.net_revenue : null) },
};
export const DIMENSIONS = ['region', 'channel', 'brand', 'store_code'];
export const ATTRIBUTES = ['store_name', 'city', 'brand', 'region'];  // properties of a store

// --------------------------------- dataset ---------------------------------

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const REGIONS = {
  'Île-de-France': ['Paris', 'Versailles', 'Saint-Denis', 'Créteil', 'Nanterre'],
  'Auvergne-Rhône-Alpes': ['Lyon', 'Grenoble', 'Annecy', 'Clermont-Ferrand'],
  'Nouvelle-Aquitaine': ['Bordeaux', 'Limoges', 'Pau', 'La Rochelle'],
  Occitanie: ['Toulouse', 'Montpellier', 'Nîmes', 'Perpignan'],
  'Hauts-de-France': ['Lille', 'Amiens', 'Dunkerque'],
  Bretagne: ['Rennes', 'Brest', 'Vannes'],
};
const BRANDS = ['Central Optics', 'Vision Plus', 'Glasses & Co'];
const CHANNELS = [['Store', 0.72, 1], ['Click & Collect', 0.18, 0.9], ['Web', 0.10, 0.75]];  // [name, share, basket factor]

const iso = (date) => date.toISOString().slice(0, 10);
const addDays = (day, count) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return iso(date);
};
const addMonths = (day, count) => {
  const date = new Date(`${day}T00:00:00Z`);
  const dayOfMonth = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + count);
  date.setUTCDate(Math.min(dayOfMonth, new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
  return iso(date);
};

export const DAYS = [];
for (let day = DATA_START; day <= DATA_END; day = addDays(day, 1)) {
  DAYS.push(day);
}

function generate() {
  const random = mulberry32(2000);
  const stores = [];
  const regionNames = Object.keys(REGIONS);
  for (let i = 0; i < 50; i++) {
    const region = regionNames[i < 14 ? 0 : 1 + (i % (regionNames.length - 1))];  // Île-de-France is the biggest region
    const city = REGIONS[region][Math.floor(random() * REGIONS[region].length)];
    stores.push({
      store_code: `M${String(i + 1).padStart(3, '0')}`,
      store_name: `${city} ${['Centre', 'Station', 'Square', 'Market', 'Mall'][i % 5]}`,
      city,
      region,
      brand: BRANDS[Math.floor(random() * BRANDS.length)],
      size: 0.5 + random() * 1.5,
      margin: 0.52 + random() * 0.14,
      growth: -0.04 + random() * 0.16,  // yearly trend
      opening: i % 9 === 4 ? DAYS[120 + Math.floor(random() * 420)] : '2015-01-01',  // a few stores opened during the period
    });
  }

  const facts = [];
  DAYS.forEach((day, dayIndex) => {
    const date = new Date(`${day}T00:00:00Z`);
    const weekday = [0.25, 0.9, 1, 1, 1.05, 1.15, 1.5][date.getUTCDay()];
    const season = 1 + 0.18 * Math.sin(((date.getUTCMonth() - 2) / 12) * 2 * Math.PI) + (date.getUTCMonth() === 8 ? 0.15 : 0);
    stores.forEach((store, storeIndex) => {
      if (day < store.opening) {
        return;
      }
      const trend = 1 + store.growth * (dayIndex / 365);
      for (const [channel, share, basketFactor] of CHANNELS) {
        const sales_count = Math.round(store.size * 9 * share * weekday * season * trend * (0.7 + random() * 0.6));
        if (!sales_count) {
          continue;
        }
        const revenue = Math.round(sales_count * 285 * basketFactor * (0.85 + random() * 0.3) * 100) / 100;
        const net_revenue = Math.round((revenue / 1.2) * 100) / 100;
        const gross_margin = Math.round(net_revenue * store.margin * (0.95 + random() * 0.1) * 100) / 100;
        facts.push({ dayIndex, storeIndex, channel, sales_count, revenue, net_revenue, gross_margin });
      }
    });
  });
  return { stores, facts };
}

export const { stores: STORES, facts: FACTS } = generate();

// --------------------------------- engine ----------------------------------

function bucket(day, granularity) {
  switch (granularity) {
    case 'day': return day;
    case 'week': return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
    case 'month': return `${day.slice(0, 7)}-01`;
    case 'quarter': return `${day.slice(0, 4)}-${String(Math.floor((+day.slice(5, 7) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
    case 'year': return `${day.slice(0, 4)}-01-01`;
    default: throw new Error(`Unknown date_granularity: ${granularity}`);
  }
}

// The day of the current period a past day is compared with.
function alignedDay(day, method, periodLength) {
  switch (method) {
    case 'yoy': return addMonths(day, 12);
    case 'mom': return addMonths(day, 1);
    case 'prev_period': return addDays(day, periodLength);
    default: throw new Error(`Unknown period_comparison_method: ${method}`);
  }
}

const newSums = () => ({ revenue: 0, net_revenue: 0, gross_margin: 0, sales_count: 0 });

function accumulate(sums, fact) {
  sums.revenue += fact.revenue;
  sums.net_revenue += fact.net_revenue;
  sums.gross_margin += fact.gross_margin;
  sums.sales_count += fact.sales_count;
}

// The arguments are the fields of a semantic QuerySpec (validated by the Host, with the viewer's rights applied in `resolveQuery`).
export function query({
  metrics,
  date_range = null,
  dimensions = null,
  attributes = null,
  date_granularity = null,
  filters = null,
  period_comparison_method = null,
  sort_by = null,
  sort_ascending = false,
  limit = null,
}) {
  // The names a dashboard asks for are checked here, as a real engine (or your server) would: an error
  // thrown here is shown in the component that asked.
  const unknown = (label, asked, known) => {
    const outside = (asked || []).filter((name) => !known.includes(name));
    if (outside.length) {
      throw new Error(`Unknown ${label}: ${outside.join(', ')}`);
    }
  };
  unknown('metrics', metrics, Object.keys(METRICS));
  unknown('dimensions', dimensions, DIMENSIONS);
  unknown('attributes', attributes, ATTRIBUTES);
  unknown('filter dimensions', Object.keys(filters || {}), DIMENSIONS);
  dimensions = dimensions || [];
  attributes = attributes || [];
  const [start, end] = date_range || [DATA_START, DATA_END];
  const periodLength = Math.round((new Date(end) - new Date(start)) / 86400000) + 1;

  // Day index -> time bucket of the current period (directly, or once aligned for the comparison period)
  const currentBucket = DAYS.map((day) => (day >= start && day <= end ? (date_granularity ? bucket(day, date_granularity) : '') : null));
  const comparisonBucket = DAYS.map((day) => {
    if (!period_comparison_method) {
      return null;
    }
    const aligned = alignedDay(day, period_comparison_method, periodLength);
    return aligned >= start && aligned <= end ? (date_granularity ? bucket(aligned, date_granularity) : '') : null;
  });

  const storeAllowed = STORES.map((store) => (
    Object.entries(filters || {}).every(([dimension, value]) => dimension === 'channel' || [].concat(value).includes(store[dimension]))
  ));
  const channels = filters?.channel ? [].concat(filters.channel) : null;

  const current = new Map();
  const comparison = new Map();
  const groupOf = (map, key) => map.get(key) || map.set(key, newSums()).get(key);
  for (const fact of FACTS) {
    const store = STORES[fact.storeIndex];
    if (!storeAllowed[fact.storeIndex] || (channels && !channels.includes(fact.channel))) {
      continue;
    }
    const dimensionKey = dimensions.map((dimension) => (dimension === 'channel' ? fact.channel : store[dimension])).join('\u0001');
    if (currentBucket[fact.dayIndex] !== null) {
      accumulate(groupOf(current, `${currentBucket[fact.dayIndex]}\u0002${dimensionKey}`), fact);
    }
    if (comparisonBucket[fact.dayIndex] !== null) {
      accumulate(groupOf(comparison, `${comparisonBucket[fact.dayIndex]}\u0002${dimensionKey}`), fact);
    }
  }

  const storeByCode = Object.fromEntries(STORES.map((store) => [store.store_code, store]));
  let rows = [...current.entries()].map(([key, sums]) => {
    const [time, dimensionKey] = key.split('\u0002');
    const row = {};
    if (date_granularity) {
      row.date = time;
    }
    dimensions.forEach((dimension, i) => {
      row[dimension] = dimensionKey.split('\u0001')[i];
    });
    for (const attribute of attributes) {
      row[attribute] = storeByCode[row.store_code]?.[attribute] ?? null;
    }
    for (const metric of metrics) {
      row[metric] = METRICS[metric].value(sums);
      if (period_comparison_method) {
        const previous = comparison.has(key) ? METRICS[metric].value(comparison.get(key)) : null;
        row[`${metric}_prev`] = previous;
        row[`${metric}_variation`] = previous ? (row[metric] - previous) / Math.abs(previous) : null;
      }
    }
    return row;
  });

  const direction = sort_ascending ? 1 : -1;
  const compare = (a, b) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);
  if (sort_by) {
    rows.sort((a, b) => direction * compare(a[sort_by], b[sort_by]));
  }
  else {
    rows.sort((a, b) => compare(a.date ?? '', b.date ?? '') || compare(a[dimensions[0]] ?? '', b[dimensions[0]] ?? ''));
  }
  if (limit) {
    rows = rows.slice(0, limit);
  }

  const columns = (suffix) => Object.fromEntries(metrics.map((metric) => [metric, `${metric}_${suffix}`]));
  return {
    rows,
    meta: {
      ...(date_granularity ? { time_col: 'date' } : {}),
      formats: Object.fromEntries(metrics.map((metric) => [metric, METRICS[metric].format])),
      labels: Object.fromEntries(metrics.map((metric) => [metric, METRICS[metric].label])),
      ...(period_comparison_method ? { comparisons: columns('prev') } : {}),
    },
  };
}


// ---------------------------------------------------------------------------
// Minimal `mode: "table"` executor, only used to show what the Host toggle
// ALLOW_TABLE_MODE lets through: sum / avg / count / min / max over one "sales" table.
// ---------------------------------------------------------------------------

export const TABLES = {
  sales: ['date', 'region', 'channel', 'brand', 'store_code', 'revenue', 'net_revenue', 'gross_margin', 'sales_count'],
};

export function queryTable(spec) {
  const aggregates = spec.metrics.map((metric) => {
    const match = metric.match(/^(sum|avg|count|min|max)\(\s*(\*|\w+)\s*\)$/i);
    if (!match) {
      throw new Error(`The demo table engine only understands sum/avg/count/min/max(column), got: ${metric}`);
    }
    return { metric, fn: match[1].toLowerCase(), column: match[2] };
  });
  const groups = new Map();
  for (const fact of FACTS) {
    const store = STORES[fact.storeIndex];
    const record = { ...fact, date: DAYS[fact.dayIndex], region: store.region, brand: store.brand, store_code: store.store_code };
    if (spec.date_range && (record.date < spec.date_range[0] || record.date > spec.date_range[1])) {
      continue;
    }
    if (!Object.entries(spec.filters || {}).every(([column, value]) => [].concat(value).includes(record[column]))) {
      continue;
    }
    const key = spec.dimensions.map((dimension) => record[dimension]).join('\u0001');
    const group = groups.get(key) || groups.set(key, { key, values: aggregates.map(() => []) }).get(key);
    aggregates.forEach((aggregate, i) => group.values[i].push(aggregate.column === '*' ? 1 : record[aggregate.column]));
  }
  const reduce = { sum: (v) => v.reduce((a, b) => a + b, 0), count: (v) => v.length, min: (v) => Math.min(...v), max: (v) => Math.max(...v) };
  reduce.avg = (values) => reduce.sum(values) / values.length;
  let rows = [...groups.values()].map((group) => ({
    ...Object.fromEntries(spec.dimensions.map((dimension, i) => [dimension, group.key.split('\u0001')[i]])),
    ...Object.fromEntries(aggregates.map((aggregate, i) => [aggregate.metric, reduce[aggregate.fn](group.values[i])])),
  }));
  if (spec.sort_by) {
    rows.sort((a, b) => (spec.sort_ascending ? 1 : -1) * (a[spec.sort_by] < b[spec.sort_by] ? -1 : 1));
  }
  return { rows: spec.limit ? rows.slice(0, spec.limit) : rows, meta: {} };
}
