const $ = (id) => document.getElementById(id);

for (const name of [...Object.keys(BRANDS), 'Другой бренд']) {
  $('brand').add(new Option(name, name));
}

const PROOFS = 'Подтвердите покупку без чека: выписка из банка, письмо о заказе, личный кабинет магазина, гарантийный талон, упаковка, свидетели.';
const fmt = (d) => d.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const VIEWS = {
  active: (r) => ({ status: `Гарантия вероятно действует по ${fmt(r.end)}`, details: `Уверенность: средняя. Срок по справочнику — ${r.term} мес., дата покупки примерная.`, claim: true,
    steps: [PROOFS, 'Позвоните в магазин или сервис и уточните, куда нести вещь.', 'Возьмите вещь, подтверждение покупки и заявление.'] }),
  expired: (r) => ({ status: 'Гарантия вероятно истекла', details: `Уверенность: средняя. По справочнику окончание — ${fmt(r.end)}.`, claim: false,
    steps: ['Проверьте дату покупки по выписке из банка или письму о заказе.', 'Узнайте, есть ли расширенная гарантия или страховка.', 'Уточните у продавца ваши права при недостатке товара после гарантии.'] }),
  check: (r) => ({ status: 'Нужно уточнить: срок на границе', details: `Примерный месяц окончания: ${fmt(r.end)}. Нужна точная дата покупки.`, claim: false,
    steps: ['Найдите точную дату в банке или письме о заказе.', 'Обратитесь как можно скорее.'] }),
  need_date: (r) => ({ status: 'Нужно уточнить дату покупки', details: `Срок по справочнику — ${r.term} мес.`, claim: false,
    steps: ['Посмотрите операцию в приложении банка.', 'Поищите письмо о заказе по названию магазина.'] }),
  future: () => ({ status: 'Проверьте дату покупки', details: 'Указанный месяц ещё не наступил.', claim: false, steps: ['Исправьте месяц и повторите.'] }),
  unknown_term: () => ({ status: 'Срок не определён', details: 'Этого бренда нет в справочнике, срок мы не придумываем.', claim: false,
    steps: ['Посмотрите гарантийный талон или раздел «Гарантия» на сайте производителя.', PROOFS, 'Передайте вопрос оператору.'] }),
};

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const item = $('item').value.trim();
  if (!item) { $('item').focus(); return; }
  const r = evaluate($('brand').value, $('month').value, new Date());
  const v = VIEWS[r.code](r);
  $('status').textContent = v.status;
  $('details').textContent = v.details;
  $('steps').replaceChildren(...v.steps.map((s) => Object.assign(document.createElement('li'), { textContent: s })));
  $('claimBlock').hidden = !v.claim;
  if (v.claim) {
    $('claim').value = `Кому: ____________\nОт: ____________\n\nЗаявление о гарантийном обслуживании\n\nВ товаре «${item}» (${$('brand').value}), купленном ориентировочно ${$('month').value}, обнаружен недостаток: ____________.\nПрошу ____________.\nПокупку подтверждаю: ____________.\n\nДата ______  Подпись ______`;
  }
  $('operatorMsg').hidden = true;
  $('result').hidden = false;
  $('result').scrollIntoView({ behavior: 'smooth' });
});

$('form').addEventListener('input', () => { $('result').hidden = true; });
$('operator').addEventListener('click', () => { $('operatorMsg').hidden = false; });
