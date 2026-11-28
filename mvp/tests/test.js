const assert = require('assert');
const { evaluate } = require('../web/logic.js');

const today = new Date(Date.UTC(2026, 10, 28));
const cases = [
  ['Альфа (демо)', '2026-02', 'active'],
  ['Альфа (демо)', '2025-09', 'expired'],
  ['Альфа (демо)', '2025-11', 'check'],
  ['Альфа (демо)', '2025-12', 'check'],
  ['Бета (демо)', '2025-09', 'active'],
  ['Гамма (демо)', '2022-01', 'expired'],
  ['Альфа (демо)', '', 'need_date'],
  ['Альфа (демо)', '2027-06', 'future'],
  ['Другой бренд', '2026-02', 'unknown_term'],
];
for (const [brand, month, want] of cases) {
  assert.strictEqual(evaluate(brand, month, today).code, want, `${brand} ${month}`);
}
console.log(`OK: ${cases.length} случаев`);
