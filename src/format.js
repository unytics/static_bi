// Value formatting helpers shared by the components. Pure functions (browser + Node).

// Numbers follow `variables.locale`, else the language of the page (<html lang>), else English
const locale = () => globalThis.dashboard?.variables?.locale || globalThis.document?.documentElement?.lang || 'en-US';

export const NAMED_FORMATS = ['eur', 'pct', 'int', 'dec'];

// "revenue:eur, margin_rate:pct" -> { revenue: "eur", margin_rate: "pct" }
export function parseFormats(raw) {
  const formats = {};
  for (const part of (raw || '').split(',')) {
    const index = part.lastIndexOf(':');
    if (index > 0) {
      formats[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
  }
  return formats;
}

function numberOptions(format, value, compact) {
  const extra = compact ? { notation: 'compact', maximumFractionDigits: 1 } : {};
  switch (format) {
    case 'eur':
      return { style: 'currency', currency: 'EUR', maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2, ...extra };
    case 'pct':
      return { style: 'percent', maximumFractionDigits: 1 };
    case 'int':
      return { maximumFractionDigits: 0, ...extra };
    case 'dec':
      return { minimumFractionDigits: compact ? 0 : 2, maximumFractionDigits: 2, ...extra };
    default:
      return { maximumFractionDigits: Number.isInteger(value) ? 0 : 2, ...extra };
  }
}

// Formats a value for display. `format` is one of eur | pct | int | dec (or empty).
export function formatValue(value, format, { compact = false } = {}) {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  if (value instanceof Date) {
    return value.toISOString().replace('T00:00:00.000Z', '');
  }
  if (typeof value === 'bigint') {
    value = Number(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return '—';
    }
    if (!format && !compact && Number.isInteger(value)) {
      // Historical v1 rendering of raw integers: 1,234,567
      return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }
    return new Intl.NumberFormat(locale(), numberOptions(format, value, compact)).format(value);
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}

// 0.042 -> "+4,2 %"
export function formatDelta(ratio) {
  return new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(ratio);
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export function slugify(text) {
  return text.replace(/[^\w ]+/g, '').replace(' ', '_');
}

export function titleify(text) {
  return text.replace(/[^\w ]+/g, ' ').toLowerCase().split(' ').map((word) => word.charAt(0).toUpperCase() + word.substring(1)).join(' ');
}

// Variation between a value and its comparison value, read from the first row of a result.
// `meta.comparisons[metric]` names the column holding the comparison value (previous period);
// a `<metric>_variation` column (already a ratio) is also understood.
export function readDelta(row, meta, metric) {
  if (!row) {
    return null;
  }
  const variation = row[`${metric}_variation`];
  if (typeof variation === 'number' && Number.isFinite(variation)) {
    return variation;
  }
  const column = meta?.comparisons?.[metric];
  const previous = column ? row[column] : undefined;
  const value = row[metric];
  if (typeof previous !== 'number' || typeof value !== 'number' || previous === 0) {
    return null;
  }
  return (value - previous) / Math.abs(previous);
}
