// Generates docs/examples/data/orders.csv: a small deterministic e-commerce dataset.
//   node docs/examples/data/generate_orders.mjs
import { writeFileSync } from 'node:fs';

let seed = 42;
const random = () => {  // mulberry32
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (weighted) => {
  let r = random() * weighted.reduce((sum, [, weight]) => sum + weight, 0);
  return weighted.find(([, weight]) => (r -= weight) < 0)[0];
};

const countries = [['France', 5], ['Germany', 3], ['Spain', 2], ['Italy', 2], ['Belgium', 1]];
const categories = [['Glasses', 5, 180], ['Sunglasses', 3, 120], ['Lenses', 4, 60], ['Accessories', 2, 25]];
const channels = [['Store', 6], ['Web', 3], ['Marketplace', 1]];
const customers = [['New', 2], ['Returning', 3]];

const rows = ['date,country,category,channel,customer_type,quantity,revenue'];
for (let day = new Date('2025-06-01T00:00:00Z'); day <= new Date('2026-11-30T00:00:00Z'); day.setUTCDate(day.getUTCDate() + 1)) {
  const month = day.getUTCMonth();
  const season = 1 + 0.25 * Math.sin(((month - 3) / 12) * 2 * Math.PI);
  for (let i = 0; i < 7; i++) {
    const category = pick(categories.map(([name, weight]) => [name, name === 'Sunglasses' ? weight * season * season : weight]));
    const price = categories.find(([name]) => name === category)[2];
    const quantity = 1 + Math.floor(random() * 4);
    const revenue = Math.round(quantity * price * (0.8 + random() * 0.5) * 100) / 100;
    rows.push([day.toISOString().slice(0, 10), pick(countries), category, pick(channels), pick(customers), quantity, revenue].join(','));
  }
}
writeFileSync(new URL('./orders.csv', import.meta.url), rows.join('\n') + '\n');
console.log(`${rows.length - 1} rows written`);
