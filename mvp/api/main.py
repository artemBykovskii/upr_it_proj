"""Сервер прототипа: разбор описания поломки и раздача страницы из web/."""
import json
import logging
import os
import re
import time
from collections import defaultdict, deque
from datetime import date
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .gigachat import GigaChat, GigaChatError
from .rules import parse_rules

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / 'web'
log = logging.getLogger('guarantee')

MAX_TEXT = 500            # символов в описании
PER_IP_LIMIT = 10         # разборов моделью с одного адреса
PER_IP_WINDOW = 10 * 60   # за 10 минут
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; "
       "font-src https://fonts.gstatic.com; img-src 'self' data:; "
       "connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")


def load_env_file(path: Path) -> None:
    """KEY=VALUE построчно; \\r убираем: .env из Windows ломает значения."""
    if not path.exists():
        return
    for raw in path.read_text(encoding='utf-8').splitlines():
        line = raw.strip().strip('\r')
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"\''))


def llm_from_env() -> GigaChat | None:
    key = os.environ.get('GIGACHAT_AUTH_KEY', '').strip()
    if not key:
        return None
    bundle = os.environ.get('GIGACHAT_CA_BUNDLE') or str(ROOT / 'api' / 'certs' / 'russian_trusted_root_ca.pem')
    return GigaChat(
        auth_key=key,
        scope=os.environ.get('GIGACHAT_SCOPE', 'GIGACHAT_API_PERS'),
        model=os.environ.get('GIGACHAT_MODEL', 'GigaChat'),
        base_url=os.environ.get('GIGACHAT_BASE_URL', 'https://api.giga.chat/v1'),
        oauth_url=os.environ.get('GIGACHAT_OAUTH_URL', 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth'),
        ca_bundle=bundle if Path(bundle).exists() else None)


class ParseIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT)


def clean(raw: dict, terms: dict, today: date) -> dict:
    """Проверяем всё, что вернула модель: она не должна подсовывать бренды и даты."""
    item = raw.get('item') if isinstance(raw.get('item'), str) else None
    brand_text = raw.get('brand_text') if isinstance(raw.get('brand_text'), str) else None
    key = raw.get('brand_key') if raw.get('brand_key') in terms else None
    month = raw.get('month') if isinstance(raw.get('month'), str) else None
    if month and not (re.fullmatch(r'20\d{2}-(0[1-9]|1[0-2])', month) and month <= today.strftime('%Y-%m')):
        month = None
    return {'item': (item or '').strip()[:60] or None,
            'brand_text': (brand_text or '').strip()[:40] or None,
            'brand_key': key, 'month': month}


def create_app(llm: GigaChat | None = None, daily_limit: int = 300, today=date.today) -> FastAPI:
    terms = json.loads((WEB / 'brands.json').read_text(encoding='utf-8'))['terms']
    app = FastAPI(title='Гарантийный помощник', docs_url=None, redoc_url=None, openapi_url=None)
    app.state.llm = llm
    hits: dict[str, deque] = defaultdict(deque)
    day = {'date': None, 'count': 0}

    @app.middleware('http')
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers['Content-Security-Policy'] = CSP
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'no-referrer'
        return response

    def client_ip(request: Request) -> str:
        forwarded = request.headers.get('x-forwarded-for', '')
        return forwarded.split(',')[0].strip() or (request.client.host if request.client else 'unknown')

    def allow_llm(ip: str) -> bool:
        now = time.monotonic()
        queue = hits[ip]
        while queue and now - queue[0] > PER_IP_WINDOW:
            queue.popleft()
        if len(queue) >= PER_IP_LIMIT:
            return False
        if day['date'] != today():
            day['date'], day['count'] = today(), 0
        if day['count'] >= daily_limit:
            return False
        queue.append(now)
        day['count'] += 1
        return True

    @app.get('/api/health')
    async def health():
        return {'ok': True, 'llm': app.state.llm is not None}

    @app.post('/api/parse')
    async def parse(body: ParseIn, request: Request):
        now = today()
        text = ' '.join(body.text.split())
        note = None
        if app.state.llm is None:
            note = 'no_key'
        elif not allow_llm(client_ip(request)):
            note = 'limit'
        else:
            try:
                raw = await app.state.llm.parse(text, now, list(terms))
                return {'source': 'gigachat', 'note': None, **clean(raw, terms, now)}
            except GigaChatError as exc:
                log.warning('GigaChat недоступен, разбор по правилам: %s', exc)
                note = 'llm_error'
        return {'source': 'rules', 'note': note, **clean(parse_rules(text, terms, now), terms, now)}

    app.mount('/', StaticFiles(directory=WEB, html=True), name='web')
    return app


load_env_file(ROOT / '.env')
app = create_app(llm_from_env(), daily_limit=int(os.environ.get('LLM_DAILY_LIMIT', '300')))
