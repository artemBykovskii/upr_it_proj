"""Простой разбор описания без языковой модели: запасной путь и режим без ключа."""
import re
from datetime import date

MONTH_BY_PREFIX = {'янв': 1, 'фев': 2, 'мар': 3, 'апр': 4, 'июн': 6, 'июл': 7,
                   'авг': 8, 'сен': 9, 'окт': 10, 'ноя': 11, 'дек': 12}
MONTH_RE = re.compile(
    r'\b(январ[яье]|феврал[яье]|март[аеу]?|апрел[яье]|ма[йяе]|июн[яье]|июл[яье]|'
    r'август[аеу]?|сентябр[яье]|октябр[яье]|ноябр[яье]|декабр[яье])\b(?:\s+(20\d{2}))?',
    re.IGNORECASE)
NUMERIC_RE = re.compile(r'\b(?:(20\d{2})-(0[1-9]|1[0-2])|(0?[1-9]|1[0-2])[./](20\d{2}))\b')
AGO_MONTHS_RE = re.compile(r'\b(\d{1,2})\s*(?:мес\w*)\s+назад', re.IGNORECASE)
AGO_YEARS_RE = re.compile(r'\b(\d{1,2})\s*(?:год\w*|лет)\s+назад', re.IGNORECASE)
YEAR_AGO_RE = re.compile(r'\bгод\s+назад|\bполгода\s+назад|\bпол\s*года\s+назад', re.IGNORECASE)
LATIN_WORD_RE = re.compile(r'\b[A-Z][A-Za-z0-9-]{2,}\b')
CUT_RE = re.compile(r',|\.|\s(?:куп\w+|брал\w*|взял\w*|приобр\w+)\b', re.IGNORECASE)


def shift_month(today: date, months_back: int) -> str:
    index = today.year * 12 + (today.month - 1) - months_back
    return f'{index // 12:04d}-{index % 12 + 1:02d}'


def _month_number(word: str) -> int:
    word = word.lower()
    return 5 if word.startswith('ма') and not word.startswith('мар') else MONTH_BY_PREFIX[word[:3]]


def find_month(text: str, today: date):
    """Возвращает (месяц 'ГГГГ-ММ' или None, найденный фрагмент или None)."""
    m = NUMERIC_RE.search(text)
    if m:
        year, month = (m.group(1), m.group(2)) if m.group(1) else (m.group(4), m.group(3))
        return f'{int(year):04d}-{int(month):02d}', m.group(0)
    m = MONTH_RE.search(text)
    if m:
        number = _month_number(m.group(1))
        year = int(m.group(2)) if m.group(2) else today.year - (1 if number > today.month else 0)
        return f'{year:04d}-{number:02d}', m.group(0)
    m = AGO_MONTHS_RE.search(text)
    if m:
        return shift_month(today, int(m.group(1))), m.group(0)
    m = AGO_YEARS_RE.search(text)
    if m:
        return shift_month(today, 12 * int(m.group(1))), m.group(0)
    m = YEAR_AGO_RE.search(text)
    if m:
        return shift_month(today, 6 if 'пол' in m.group(0).lower() else 12), m.group(0)
    return None, None


def find_brand(text: str, terms: dict):
    """Возвращает (ключ из справочника или None, бренд, как написал пользователь, или None)."""
    for key in terms:
        name = key.split(' (')[0]
        if re.search(rf'\b{re.escape(name)}\b', text, re.IGNORECASE):
            return key, name
    m = LATIN_WORD_RE.search(text)
    return None, (m.group(0) if m else None)


def parse_rules(text: str, terms: dict, today: date) -> dict:
    month, month_piece = find_month(text, today)
    brand_key, brand_text = find_brand(text, terms)
    rest = text
    for piece in (month_piece, brand_text):
        if piece:
            rest = re.sub(re.escape(piece), ' ', rest, count=1, flags=re.IGNORECASE)
    item = CUT_RE.split(rest.strip(), maxsplit=1)[0]
    item = ' '.join(item.split())[:60] or None
    return {'item': item, 'brand_text': brand_text, 'brand_key': brand_key, 'month': month}
