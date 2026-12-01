// Правило решения из docs/06_ai_product/ai_solution_concept.md.
// Срок берётся только из справочника terms (месяцев по бренду); модель его не придумывает.
const WINDOW_DAYS = 30;
const DAY_MS = 86400000;

// month — строка "ГГГГ-ММ"; день покупки неизвестен, берём середину месяца.
// Возвращает code и, когда срок известен: end (дата окончания), left (дней до окончания, меньше нуля — уже прошло),
// bought (дата покупки), progress (доля срока, которая прошла: 0 — покупка, 1 — окончание).
function evaluate(terms, brand, month, today) {
  const term = terms[brand];
  if (!term) return { code: 'unknown_term' };
  if (!month) return { code: 'need_date', term };
  const [y, m] = month.split('-').map(Number);
  const bought = new Date(Date.UTC(y, m - 1, 15));
  if (bought > today && (bought - today) / DAY_MS > WINDOW_DAYS) return { code: 'future', term };
  const end = new Date(Date.UTC(y, m - 1 + term, 15));
  const left = Math.round((end - today) / DAY_MS);
  const progress = Math.min(1, Math.max(0, (today - bought) / (end - bought)));
  const code = left > WINDOW_DAYS ? 'active' : left < -WINDOW_DAYS ? 'expired' : 'check';
  return { code, term, end, bought, left, progress };
}

if (typeof module !== 'undefined') module.exports = { evaluate };
