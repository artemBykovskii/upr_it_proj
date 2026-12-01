const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { evaluate } = require('../web/logic.js');

const terms = JSON.parse(fs.readFileSync(path.join(__dirname, '../web/brands.json'), 'utf-8')).terms;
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
  ['', '2026-02', 'unknown_term'],
  ['Samsung', '2026-02', 'unknown_term'],
];
for (const [brand, month, want] of cases) {
  assert.strictEqual(evaluate(terms, brand, month, today).code, want, `${brand} ${month}`);
}

// даты для кольца и шкалы: покупка в середине февраля 2026, срок 12 месяцев, сегодня 28.11.2026
const r = evaluate(terms, 'Альфа (демо)', '2026-02', today);
assert.strictEqual(r.left, 79);
assert.ok(Math.abs(r.progress - 286 / 365) < 1e-9, r.progress);
assert.strictEqual(evaluate(terms, 'Гамма (демо)', '2022-01', today).progress, 1);
assert.strictEqual(evaluate(terms, 'Альфа (демо)', '2026-11', today).progress >= 0, true);
console.log(`OK: ${cases.length} случаев и расчёт кольца`);
