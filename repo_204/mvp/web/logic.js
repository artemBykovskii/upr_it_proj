// Правило решения из docs/06_ai_product/ai_solution_concept.md. Бренды и сроки вымышленные.
const BRANDS = { 'Альфа (демо)': 12, 'Бета (демо)': 24, 'Гамма (демо)': 36 };
const WINDOW_DAYS = 30;

// month — строка "ГГГГ-ММ"; день покупки неизвестен, берём середину месяца.
function evaluate(brand, month, today) {
  const term = BRANDS[brand];
  if (!term) return { code: 'unknown_term' };
  if (!month) return { code: 'need_date', term };
  const [y, m] = month.split('-').map(Number);
  const bought = new Date(Date.UTC(y, m - 1, 15));
  if (bought > today && (bought - today) / 86400000 > WINDOW_DAYS) return { code: 'future', term };
  const end = new Date(Date.UTC(y, m - 1 + term, 15));
  const left = Math.round((end - today) / 86400000);
  const code = left > WINDOW_DAYS ? 'active' : left < -WINDOW_DAYS ? 'expired' : 'check';
  return { code, term, end };
}

if (typeof module !== 'undefined') module.exports = { evaluate, BRANDS };
