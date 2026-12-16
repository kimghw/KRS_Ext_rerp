'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PublicCatalogueClient, parsePublicCatalogue } = require('../rules-api/catalogue-client');
const { RulesApiError } = require('../rules-api/client');

// Small structural fixture, including the source's nested headings and split Part 7.
const card = (href, title) => `<li><a href="${href}"class="box" download>
  <div class="txt_box"><div class="tit">${title}</div>
  <div class="dot_list_box"><ul><li>Long description excluded from title</li></ul></div></div></a></li>`;
const section = (id, title, cards) => `<div id="${id}" class="intro_box sty4">
  <div class="list_com_tit"><div class="tit">${title}</div></div><ul class="list">${cards}</ul></div>`;
const HTML = `<html><body><div class="container">
  <a href="data/전체 규칙.pdf"><span class="txt down"><span class="etc">전체 규칙</span></span></a>
  <a href="PDF/reader.exe">PDF reader</a><a href="KRRulesE.html">ENGLISH</a>
  <!-- <div id="cont_box1"><a href="data/old.pdf"><div class="tit">Old</div></a></div> -->
  <script>const ignored = '<div id="cont_box2">';</script>
  ${section('cont_box1', '안내서', card('data/guide.pdf', '선급기술규칙 안내서'))}
  ${section('cont_box2', '선급 및 강선규칙/적용지침', [
    card('data/7편_2026.pdf', '제 7 편 전용선박(1~4, 7~10장)'),
    card('data/7편(5,6장)_2026.pdf', '제 7 편 전용선박(5,6장)'),
    card('data/11편_2014.pdf', '제 11 편 공통구조규칙'),
  ].join(''))}
  ${section('cont_box3', '해양 구조물규칙/적용지침', card('data/offshore.pdf', 'Mobile &amp; Offshore&nbsp;Units'))}
  ${section('cont_box4', '기타 기술규칙/적용지침 및 기준', card('data/other.pdf?download=1&amp;lang=ko', '&#xAE30;&#53440; <span>규칙</span>'))}
  </div><footer><a href="data/errata.pdf">2026 정오표</a></footer></body></html>`;

const response = (body = HTML, status = 200, headers = {}) => new Response(body, {
  status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
});

function fixture(reply = () => response(), config = {}) {
  const requests = [];
  const client = new PublicCatalogueClient({ ...config, fetchImpl: async (url, init) => {
    requests.push({ url, init });
    return reply(url, init);
  } });
  return { client, requests };
}

test('preserves separate PDF links, titles, and catalogue year without treating file years as editions', () => {
  const result = parsePublicCatalogue(HTML);
  assert.equal(result.source, 'public-catalogue');
  assert.equal(result.sourceUrl, 'https://www.krs.co.kr/KRRules/KRRules2026/KRRulesK.html');
  assert.equal(result.year, 2026);
  assert.equal(result.lang, 'ko');
  assert.deepEqual(result.categories.map(c => [c.id, c.title, c.items.length]), [
    ['cont_box1', '안내서', 1], ['cont_box2', '선급 및 강선규칙/적용지침', 3],
    ['cont_box3', '해양 구조물규칙/적용지침', 1], ['cont_box4', '기타 기술규칙/적용지침 및 기준', 1],
  ]);
  assert.deepEqual(result.categories[1].items.map(item => item.title), [
    '제 7 편 전용선박(1~4, 7~10장)', '제 7 편 전용선박(5,6장)', '제 11 편 공통구조규칙',
  ]);
  assert.match(decodeURI(result.categories[1].items[2].url), /11편_2014\.pdf$/);
  assert.equal(result.categories[2].items[0].title, 'Mobile & Offshore Units');
  assert.equal(result.categories[3].items[0].title, '기타 규칙');
  assert.equal(new URL(result.categories[3].items[0].url).search, '?download=1&lang=ko');
  assert.deepEqual(result.supplementary, [{
    title: '전체 규칙', url: 'https://www.krs.co.kr/KRRules/KRRules2026/data/%EC%A0%84%EC%B2%B4%20%EA%B7%9C%EC%B9%99.pdf', format: 'pdf',
  }, {
    title: '2026 정오표', url: 'https://www.krs.co.kr/KRRules/KRRules2026/data/errata.pdf', format: 'pdf',
  }]);
  assert.ok(!JSON.stringify(result.categories).includes('errata.pdf'));
  assert.ok(!JSON.stringify(result).includes('old.pdf'));
});

test('refuses incomplete or changed category structures rather than returning a partial list', () => {
  for (const body of ['', '<html>Login required</html>', HTML.replace('id="cont_box4"', 'id="changed"'),
    HTML.replace('id="cont_box4"', 'id="cont_box3"'), HTML.replace('class="tit">안내서', 'class="changed">안내서'),
    HTML.replace('data/guide.pdf', 'data/guide.html')]) {
    assert.throws(() => parsePublicCatalogue(body), { name: 'RulesApiError', code: 'INVALID_RESPONSE' });
  }
});

test('rejects external or downgraded PDF links', () => {
  for (const href of ['https://example.invalid/guide.pdf', '//example.invalid/guide.pdf', 'http://www.krs.co.kr/guide.pdf']) {
    assert.throws(() => parsePublicCatalogue(HTML.replace('data/guide.pdf', href)), { code: 'INVALID_RESPONSE' });
  }
});

test('requests only the selected official HTML catalogue with no key, session, or PDF downloads', async () => {
  const { client, requests } = fixture();
  const ko = await client.list();
  const en = await client.list({ year: 2025, lang: 'en' });
  assert.equal(ko.lang, 'ko');
  assert.equal(en.lang, 'en');
  assert.equal(en.year, 2025);
  assert.deepEqual(requests.map(r => r.url), [
    'https://www.krs.co.kr/KRRules/KRRules2026/KRRulesK.html',
    'https://www.krs.co.kr/KRRules/KRRules2025/KRRulesE.html',
  ]);
  for (const { init } of requests) {
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.credentials, 'omit');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual([...new Headers(init.headers)], [['accept', 'text/html']]);
    assert.equal(init.body, undefined);
  }
});

test('validates year, language, and configuration before making requests', async () => {
  const { client, requests } = fixture();
  for (const value of [null, [], { year: '2026' }, { year: 1999 }, { year: 2100 }, { year: 2026.5 },
    { year: Infinity }, { lang: 'fr' }, { url: 'https://example.invalid' }, { apiKey: 'unused' }]) {
    await assert.rejects(() => client.list(value), { code: 'INVALID_ARGUMENT' });
  }
  for (const config of [{ timeoutMs: 0 }, { timeoutMs: Infinity }, { fetchImpl: null }, { origin: 'https://example.invalid' }]) {
    assert.throws(() => new PublicCatalogueClient(config), { code: 'INVALID_ARGUMENT' });
  }
  assert.equal(requests.length, 0);
});

test('reports HTTP failures and never follows redirects', async () => {
  for (const [status, code] of [[302, 'REDIRECT'], [404, 'NOT_FOUND'], [500, 'HTTP_ERROR']]) {
    const { client, requests } = fixture(() => response('sensitive response content', status, {
      location: 'https://example.invalid/redirected',
    }));
    await assert.rejects(() => client.list(), error => {
      assert.ok(error instanceof RulesApiError);
      assert.equal(error.status, status);
      assert.equal(error.code, code);
      assert.ok(!error.message.includes('sensitive'));
      return true;
    });
    assert.equal(requests.length, 1);
  }
});

test('does not accept JSON or a login page as a successful catalogue', async () => {
  for (const reply of [() => response('{}', 200, { 'content-type': 'application/json' }), () => response('<html>Login</html>')]) {
    const { client } = fixture(reply);
    await assert.rejects(() => client.list(), { code: 'INVALID_RESPONSE' });
  }
});

test('reports network errors without leaking low-level request details', async () => {
  const { client } = fixture(() => { throw new Error('private network details'); });
  await assert.rejects(() => client.list(), error => error.code === 'NETWORK_ERROR' && !error.message.includes('private'));
});

test('timeout covers both connection and response body', async () => {
  for (const stage of ['connection', 'body']) {
    const { client } = fixture((_url, { signal }) => {
      const pending = () => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
      return stage === 'connection' ? pending() : {
        status: 200, ok: true, headers: new Headers({ 'content-type': 'text/html' }), text: pending,
      };
    }, { timeoutMs: 10 });
    await assert.rejects(() => client.list(), { code: 'TIMEOUT' });
  }
});
