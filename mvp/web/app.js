const $ = (id) => document.getElementById(id);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const SECTIONS = { 'step-describe': 1, 'step-confirm': 2, 'step-result': 3 };
const PRINT_MS = 2200;
const PROOFS = 'Подтверди покупку без чека: выписка из банка, письмо о заказе, личный кабинет магазина, гарантийный талон, упаковка.';
const SOURCES = {
  gigachat: { badge: 'GigaChat', kind: 'ok', text: 'Описание разобрала языковая модель. Проверь и при необходимости исправь.' },
  rules: { badge: 'правила', kind: 'warn', text: 'Описание разобрано по простым правилам. Проверь и при необходимости исправь.' },
  manual: { badge: 'вручную', kind: 'info', text: 'Заполни поля сам.' },
};
const NOTE_TEXT = {
  no_key: 'Языковая модель не подключена.',
  limit: 'Лимит обращений к модели исчерпан.',
  llm_error: 'Модель сейчас недоступна.',
};
const STAMPS = { ok: 'Действует', bad: 'Истекла', warn: 'Уточнить', info: 'Срок не определён' };

let terms = {};
let brandText = null;
let receiptNo = 0;
let timers = [];

const monthYear = (d) => d.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthShort = (d) => d.toLocaleDateString('ru-RU', { month: 'short', year: 'numeric', timeZone: 'UTC' });

const VIEWS = {
  active: (r) => ({ kind: 'ok', status: `Гарантия вероятно действует по ${monthYear(r.end)}`,
    details: `Уверенность: средняя. Срок по справочнику — ${r.term} мес., дата покупки примерная.`, claim: true,
    steps: [PROOFS, 'Позвони в магазин или сервис и уточни, куда нести вещь.', 'Возьми вещь, подтверждение покупки и заявление.'] }),
  expired: (r) => ({ kind: 'bad', status: 'Гарантия вероятно истекла',
    details: `Уверенность: средняя. По справочнику окончание — ${monthYear(r.end)}`, claim: false,
    steps: ['Проверь дату покупки по выписке из банка или письму о заказе.', 'Узнай, есть ли расширенная гарантия или страховка.', 'Уточни у продавца свои права при недостатке товара после гарантии.'] }),
  check: (r) => ({ kind: 'warn', status: 'Нужно уточнить: срок на границе',
    details: `Примерный месяц окончания: ${monthYear(r.end)} Нужна точная дата покупки.`, claim: false,
    steps: ['Найди точную дату в банке или письме о заказе.', 'Обратись как можно скорее.'] }),
  need_date: (r) => ({ kind: 'warn', status: 'Нужно уточнить дату покупки',
    details: `Срок по справочнику — ${r.term} мес.`, claim: false,
    steps: ['Посмотри операцию в приложении банка.', 'Поищи письмо о заказе по названию магазина.'] }),
  future: () => ({ kind: 'warn', status: 'Проверь дату покупки',
    details: 'Указанный месяц ещё не наступил.', claim: false, steps: ['Исправь месяц и повтори.'] }),
  unknown_term: () => ({ kind: 'info', status: 'Срок не определён',
    details: brandText ? `Бренда «${brandText}» нет в справочнике, срок мы не придумываем.` : 'Этого бренда нет в справочнике, срок мы не придумываем.',
    claim: false,
    steps: ['Посмотри гарантийный талон или раздел «Гарантия» на сайте производителя.', PROOFS, 'Передай вопрос оператору.'] }),
};

function setStepper(step) {
  document.querySelectorAll('#stepper li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('is-on', n === step);
    li.classList.toggle('is-done', n < step);
  });
}

function show(id, focusId) {
  for (const section of Object.keys(SECTIONS)) $(section).hidden = section !== id;
  setStepper(SECTIONS[id]);
  const target = $(focusId || id);
  target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  if (focusId) target.focus({ preventScroll: true });
}

function fail(id, message) {
  const el = $(id);
  el.textContent = message;
  el.hidden = !message;
}

function fillBrands() {
  $('brand').replaceChildren(...Object.keys(terms).map((k) => new Option(k, k)), new Option('Другой бренд (нет в списке)', ''));
}

async function loadTerms() {
  try {
    const response = await fetch('brands.json');
    terms = (await response.json()).terms;
  } catch (err) {
    console.error('brands.json не загружен', err);
    terms = {};
  }
  fillBrands();
}

async function parseText(text) {
  const timer = setTimeout(() => {
    $('describe-status').textContent = 'Сервер просыпается, это может занять до минуты…';
    $('describe-status').hidden = false;
  }, 6000);
  try {
    const response = await fetch('/api/parse', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function openConfirm(parsed, sourceKey, note = '') {
  $('item').value = parsed.item || '';
  $('brand').value = parsed.brand_key && terms[parsed.brand_key] ? parsed.brand_key : '';
  $('month').value = parsed.month || '';
  brandText = parsed.brand_text || null;
  const hint = $('brand-hint');
  hint.hidden = !(brandText && !parsed.brand_key);
  hint.textContent = brandText ? `Ты написал «${brandText}», этого бренда нет в справочнике.` : '';
  const source = SOURCES[sourceKey];
  $('source-badge').textContent = source.badge;
  $('source-badge').dataset.kind = source.kind;
  $('source-text').textContent = `${note}${source.text}`;
  fail('confirm-error', '');
  show('step-confirm', 'confirm-title');
}

// Штрихкод из текста чека: ширина полос зависит от хеша, так что у каждого чека он свой.
function drawBarcode(seedText) {
  const svg = $('barcode');
  svg.replaceChildren();
  let hash = 2166136261;
  for (const ch of seedText) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  let x = 0;
  let digits = '';
  while (x < 196) {
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177) >>> 0;
    const bar = 1 + (hash % 4);
    const gap = 1 + ((hash >>> 5) % 3);
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', '0');
    rect.setAttribute('width', String(bar));
    rect.setAttribute('height', '40');
    svg.append(rect);
    x += bar + gap;
    digits += String(hash % 10);
  }
  $('barcode-num').textContent = digits.slice(0, 12).replace(/(\d{4})(?=\d)/g, '$1 ');
}

function row(label, value) {
  const wrap = document.createElement('div');
  wrap.className = 'row';
  const dt = Object.assign(document.createElement('dt'), { textContent: label });
  const dd = Object.assign(document.createElement('dd'), { textContent: value });
  wrap.append(dt, document.createElement('i'), dd);
  return wrap;
}

function drawMonths(result) {
  const bar = $('months-bar');
  bar.style.setProperty('--n', String(result.term));
  const elapsed = result.progress * result.term;
  const cells = Array.from({ length: result.term }, (_, i) => {
    const cell = document.createElement('span');
    if (i < Math.floor(elapsed)) cell.className = 'is-past';
    else if (i === Math.floor(elapsed) && elapsed < result.term) cell.className = 'is-now';
    return cell;
  });
  bar.replaceChildren(...cells);
  $('months-end').textContent = `конец ≈ ${monthShort(result.end)}`;
}

function renderReceipt(view, result, item, brand, month) {
  receiptNo += 1;
  const now = new Date();
  $('rc-no').textContent = `ЧЕК № ${String(receiptNo).padStart(4, '0')}`;
  $('rc-date').textContent = now.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

  const rows = [['Вещь', item], ['Бренд', brandText || brand.replace(/ \(демо\)$/, '') || '—'], ['Куплено', month ? `≈ ${monthShort(new Date(`${month}-15T00:00:00Z`))}` : 'не указано']];
  if (result.term) rows.push(['Срок', `${result.term} мес.`]);
  if (result.left !== undefined) {
    const days = Math.abs(result.left);
    const text = days > 90 ? `≈ ${Math.round(days / 30.4)} мес.` : `≈ ${days} дн.`;
    rows.push([result.left >= 0 ? 'Осталось' : 'Прошло после конца', text]);
  }
  $('rc-rows').replaceChildren(...rows.map(([label, value]) => row(label, value)));

  $('months').hidden = result.left === undefined;
  if (result.left !== undefined) drawMonths(result);

  $('result-title').textContent = view.status;
  $('result-details').textContent = view.details;
  $('stamp').textContent = STAMPS[view.kind];
  $('steps').replaceChildren(...view.steps.map((s) => Object.assign(document.createElement('li'), { textContent: s })));
  drawBarcode(`${receiptNo}|${item}|${brand}|${month}|${view.kind}`);
}

function playPrint() {
  timers.forEach(clearTimeout);
  timers = [];
  const receipt = $('receipt');
  const stamp = $('stamp');
  receipt.classList.remove('is-printing', 'is-hit');
  stamp.classList.remove('is-on');
  if (reduceMotion) { stamp.classList.add('is-on'); return; }
  void receipt.offsetWidth;
  receipt.classList.add('is-printing');
  timers.push(setTimeout(() => {
    stamp.classList.add('is-on');
    receipt.classList.add('is-hit');
  }, PRINT_MS + 150));
}

$('describe-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = $('text').value.trim();
  fail('text-error', text ? '' : 'Напиши, что сломалось.');
  $('consent-error').hidden = $('consent').checked;
  if (!text || !$('consent').checked) return;
  const button = $('describe-submit');
  button.disabled = true;
  button.classList.add('is-loading');
  $('describe-status').textContent = 'Разбираем описание…';
  $('describe-status').hidden = false;
  try {
    const parsed = await parseText(text);
    const note = NOTE_TEXT[parsed.note] ? `${NOTE_TEXT[parsed.note]} ` : '';
    openConfirm(parsed, parsed.source === 'gigachat' ? 'gigachat' : 'rules', note);
  } catch (err) {
    console.error('Разбор недоступен', err);
    openConfirm({ item: text.slice(0, 60) }, 'manual', 'Автоматический разбор недоступен. ');
  } finally {
    button.disabled = false;
    button.classList.remove('is-loading');
    $('describe-status').hidden = true;
  }
});

$('text').addEventListener('input', () => { $('counter').textContent = `${$('text').value.length}/500`; });

document.querySelectorAll('.example').forEach((button) => button.addEventListener('click', () => {
  $('text').value = button.dataset.text;
  $('text').dispatchEvent(new Event('input'));
  fail('text-error', '');
  $('text').focus();
}));

$('manual').addEventListener('click', () => openConfirm({}, 'manual', 'В этом режиме ничего не отправляется на сервер. '));

$('back').addEventListener('click', () => show('step-describe', 'text'));
$('again').addEventListener('click', () => {
  $('text').value = '';
  $('text').dispatchEvent(new Event('input'));
  $('operator-status').hidden = true;
  show('step-describe', 'text');
});

$('confirm-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const item = $('item').value.trim();
  if (!item) { fail('confirm-error', 'Напиши, что сломалось.'); $('item').focus(); return; }
  fail('confirm-error', '');
  const brand = $('brand').value;
  const month = $('month').value;
  const result = evaluate(terms, brand, month, new Date());
  const view = VIEWS[result.code](result);

  $('step-result').dataset.kind = view.kind;
  renderReceipt(view, result, item, brand, month);
  $('claim-block').hidden = !view.claim;
  if (view.claim) {
    const name = brandText || brand.replace(/ \(демо\)$/, '');
    $('claim').value = `Кому: ____________\nОт: ____________\n\nЗаявление о гарантийном обслуживании\n\nВ товаре «${item}» (${name}), купленном ориентировочно ${month}, обнаружен недостаток: ____________.\nПрошу ____________.\nПокупку подтверждаю: ____________.\n\nДата ______  Подпись ______`;
  }
  $('operator-status').hidden = true;
  $('copy-status').hidden = true;
  show('step-result', 'result-title');
  playPrint();
});

$('copy').addEventListener('click', async () => {
  const area = $('claim');
  try {
    await navigator.clipboard.writeText(area.value);
  } catch (err) {
    console.warn('clipboard недоступен, копируем выделением', err);
    area.select();
    document.execCommand('copy');
  }
  $('copy-status').hidden = false;
});

$('operator').addEventListener('click', () => { $('operator-status').hidden = false; });

loadTerms();
