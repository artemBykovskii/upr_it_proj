"""Тесты сервера. Запуск из папки mvp: python -m unittest discover -s tests -v"""
import asyncio
import json
import sys
import unittest
from datetime import date
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from api.gigachat import GigaChat, GigaChatError, extract_json  # noqa: E402
from api.main import clean, create_app  # noqa: E402
from api.rules import parse_rules  # noqa: E402

TODAY = date(2026, 11, 28)
TERMS = {'Альфа (демо)': 12, 'Бета (демо)': 24, 'Гамма (демо)': 36}


class RulesTest(unittest.TestCase):
    def check(self, text, **expected):
        got = parse_rules(text, TERMS, TODAY)
        for key, value in expected.items():
            self.assertEqual(got[key], value, f'{text!r}: {key}')

    def test_month_name_in_past_year(self):
        self.check('Робот-пылесос Альфа перестал заряжаться, купил в феврале',
                   brand_key='Альфа (демо)', month='2026-02', item='Робот-пылесос перестал заряжаться')

    def test_month_later_than_today_means_previous_year(self):
        self.check('Альфа телевизор, брал в декабре', month='2025-12')

    def test_explicit_year(self):
        self.check('Ноутбук Бета, куплен в сентябре 2025', brand_key='Бета (демо)', month='2025-09')

    def test_relative_dates(self):
        self.check('Холодильник Гамма, 8 месяцев назад', month='2026-03')
        self.check('Дрель, год назад', month='2025-11')
        self.check('Дрель, 2 года назад', month='2024-11')

    def test_numeric_dates(self):
        self.check('Фен 03.2026', month='2026-03')
        self.check('Фен 2025-07', month='2025-07')

    def test_unknown_brand_keeps_text(self):
        self.check('Холодильник Samsung сломался', brand_key=None, brand_text='Samsung', month=None)

    def test_no_date(self):
        self.check('Альфа чайник не включается', brand_key='Альфа (демо)', month=None)


class CleanTest(unittest.TestCase):
    def test_model_cannot_invent_brand_or_future_month(self):
        got = clean({'item': 'x' * 100, 'brand_text': 'Samsung', 'brand_key': 'Придуманный', 'month': '2027-05'}, TERMS, TODAY)
        self.assertIsNone(got['brand_key'])
        self.assertIsNone(got['month'])
        self.assertEqual(len(got['item']), 60)

    def test_bad_types_are_dropped(self):
        got = clean({'item': 5, 'brand_text': ['a'], 'brand_key': None, 'month': 202602}, TERMS, TODAY)
        self.assertEqual(got, {'item': None, 'brand_text': None, 'brand_key': None, 'month': None})


def gigachat_with(handler, **kwargs):
    return GigaChat('KEY', 'GIGACHAT_API_PERS', 'GigaChat', 'https://api.test/v1', 'https://oauth.test/token',
                    transport=httpx.MockTransport(handler), **kwargs)


def answer(content):
    return httpx.Response(200, json={'choices': [{'message': {'role': 'assistant', 'content': content}}]})


class GigaChatTest(unittest.TestCase):
    def test_token_is_requested_with_basic_key_and_cached(self):
        calls = {'oauth': 0, 'chat': 0}

        def handler(request):
            if request.url.path == '/token':
                calls['oauth'] += 1
                self.assertEqual(request.headers['authorization'], 'Basic KEY')
                self.assertEqual(len(request.headers['rquid']), 36)
                self.assertIn(b'scope=GIGACHAT_API_PERS', request.content)
                return httpx.Response(200, json={'access_token': 'T1', 'expires_at': 1})
            calls['chat'] += 1
            self.assertEqual(request.headers['authorization'], 'Bearer T1')
            self.assertTrue(request.headers['user-agent'])
            body = json.loads(request.content)
            self.assertEqual(body['messages'][1]['content'], 'пылесос Альфа, февраль')
            self.assertIn('Альфа (демо)', body['messages'][0]['content'])
            return answer('```json\n{"item":"Пылесос","brand_text":"Альфа","brand_key":"Альфа (демо)","month":"2026-02"}\n```')

        client = gigachat_with(handler)
        for _ in range(2):
            raw = asyncio.run(client.parse('пылесос Альфа, февраль', TODAY, list(TERMS)))
        self.assertEqual(raw['month'], '2026-02')
        self.assertEqual(calls, {'oauth': 1, 'chat': 2})

    def test_expired_token_is_refreshed_once(self):
        state = {'tokens': 0}

        def handler(request):
            if request.url.path == '/token':
                state['tokens'] += 1
                return httpx.Response(200, json={'access_token': f'T{state["tokens"]}'})
            if request.headers['authorization'] == 'Bearer T1':
                return httpx.Response(401, json={'status': 401})
            return answer('{"item":"a","brand_text":null,"brand_key":null,"month":null}')

        asyncio.run(gigachat_with(handler).parse('x', TODAY, []))
        self.assertEqual(state['tokens'], 2)

    def test_errors_become_gigachat_error(self):
        def no_tokens(request):
            if request.url.path == '/token':
                return httpx.Response(200, json={'access_token': 'T'})
            return httpx.Response(402, json={'status': 402})

        with self.assertRaises(GigaChatError):
            asyncio.run(gigachat_with(no_tokens).parse('x', TODAY, []))

        def bad_auth(request):
            return httpx.Response(401)

        with self.assertRaises(GigaChatError):
            asyncio.run(gigachat_with(bad_auth).parse('x', TODAY, []))

        def garbage(request):
            return httpx.Response(200, json={'access_token': 'T'}) if request.url.path == '/token' else answer('не знаю')

        with self.assertRaises(GigaChatError):
            asyncio.run(gigachat_with(garbage).parse('x', TODAY, []))

    def test_extract_json_rejects_arrays(self):
        with self.assertRaises(GigaChatError):
            extract_json('[1, 2]')


class ApiTest(unittest.TestCase):
    def client(self, llm=None, **kwargs):
        return TestClient(create_app(llm, today=lambda: TODAY, **kwargs))

    def test_without_key_uses_rules(self):
        body = self.client().post('/api/parse', json={'text': 'Пылесос Альфа, купил в феврале'}).json()
        self.assertEqual((body['source'], body['note'], body['month']), ('rules', 'no_key', '2026-02'))

    def test_validation(self):
        client = self.client()
        self.assertEqual(client.post('/api/parse', json={'text': ''}).status_code, 422)
        self.assertEqual(client.post('/api/parse', json={'text': 'а' * 501}).status_code, 422)
        self.assertEqual(client.post('/api/parse', json={}).status_code, 422)

    def test_model_answer_is_used_and_checked(self):
        def handler(request):
            if request.url.path == '/token':
                return httpx.Response(200, json={'access_token': 'T'})
            return answer('{"item":"Пылесос","brand_text":"Samsung","brand_key":"Выдуманный","month":"2026-02"}')

        body = self.client(gigachat_with(handler)).post('/api/parse', json={'text': 'пылесос Samsung'}).json()
        self.assertEqual((body['source'], body['brand_key'], body['brand_text'], body['month']),
                         ('gigachat', None, 'Samsung', '2026-02'))

    def test_model_failure_falls_back_to_rules(self):
        body = self.client(gigachat_with(lambda request: httpx.Response(500))).post(
            '/api/parse', json={'text': 'Дрель Бета, год назад'}).json()
        self.assertEqual((body['source'], body['note'], body['brand_key']), ('rules', 'llm_error', 'Бета (демо)'))

    def test_per_address_limit(self):
        def handler(request):
            if request.url.path == '/token':
                return httpx.Response(200, json={'access_token': 'T'})
            return answer('{"item":"a","brand_text":null,"brand_key":null,"month":null}')

        client = self.client(gigachat_with(handler))
        sources = [client.post('/api/parse', json={'text': 'пылесос'}).json()['source'] for _ in range(12)]
        self.assertEqual(sources[:10], ['gigachat'] * 10)
        self.assertEqual(sources[10:], ['rules', 'rules'])

    def test_daily_limit(self):
        handler = lambda request: (httpx.Response(200, json={'access_token': 'T'}) if request.url.path == '/token'
                                   else answer('{"item":"a","brand_text":null,"brand_key":null,"month":null}'))
        client = self.client(gigachat_with(handler), daily_limit=1)
        first = client.post('/api/parse', json={'text': 'а'}, headers={'x-forwarded-for': '1.1.1.1'}).json()
        second = client.post('/api/parse', json={'text': 'а'}, headers={'x-forwarded-for': '2.2.2.2'}).json()
        self.assertEqual((first['source'], second['source'], second['note']), ('gigachat', 'rules', 'limit'))

    def test_static_page_and_headers(self):
        response = self.client().get('/')
        self.assertEqual(response.status_code, 200)
        self.assertIn('script-src', response.headers['content-security-policy'])
        self.assertEqual(response.headers['x-content-type-options'], 'nosniff')
        self.assertEqual(self.client().get('/brands.json').json()['terms']['Альфа (демо)'], 12)
        self.assertEqual(self.client().get('/api/health').json(), {'ok': True, 'llm': False})

    def test_docs_are_closed(self):
        client = self.client()
        self.assertEqual([client.get(p).status_code for p in ('/docs', '/openapi.json')], [404, 404])


if __name__ == '__main__':
    unittest.main()
