// 독립 KR Rules 클라이언트: 실제 서버·API 키 없이 HTTP 계약과 오류 처리를 확인한다.
// 실행: node --test tests/rules-api.test.js
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RulesClient, RulesApiError, chapterParamsFromUrl } = require('../rules-api/client');

const KEY = 'krs_test_only_not_a_real_key';
const ORIGIN = 'https://rules.krs.co.kr';
const CHAPTER = `${ORIGIN}/part/${encodeURIComponent('제10편')}/chapter/${encodeURIComponent('1장')}`;
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
});

function fixture(response = () => json({ ok: true }), options = {}) {
  const requests = [];
  const client = new RulesClient({
    apiKey: KEY,
    ...options,
    fetchImpl: async (url, init) => {
      requests.push({ url: new URL(url), init, headers: new Headers(init.headers) });
      return typeof response === 'function' ? response(url, init) : response;
    },
  });
  return { client, requests };
}

test('화면 주소의 한글 편·장을 해석하고 판·언어·블록을 보존한다', () => {
  assert.deepEqual(chapterParamsFromUrl(CHAPTER), { part: '제10편', chapter: '1장' });
  assert.deepEqual(chapterParamsFromUrl(`${CHAPTER}?edition=2025&lang=en&block=guidance`), {
    part: '제10편', chapter: '1장', edition: '2025', lang: 'en', block: 'guidance',
  });
});

test('링크 조회는 인증한 문단 API를 한 번만 부르고 next·표·출처를 그대로 돌려준다', async () => {
  const body = {
    part: '제10편', chapter: '1장', edition: '2026', from: 1, to: 10, next: 11,
    paragraphs: [{ n: 1, type: 'table', text: '기준', table: { rows: [['항목', '값']] } }],
    source: { serviceUrl: CHAPTER },
  };
  const { client, requests } = fixture(() => json(body));
  assert.deepEqual(await client.readUrl(CHAPTER), body);
  assert.equal(requests.length, 1, 'next가 있어도 자동으로 다음 범위를 받지 않는다');
  const { url, init, headers } = requests[0];
  assert.equal(url.origin, ORIGIN);
  assert.equal(url.pathname, '/api/rule/v1/paragraphs');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    part: '제10편', chapter: '1장', from: '1', to: '10', lang: 'ko', block: 'rule',
  });
  assert.equal(init.method, 'GET');
  assert.equal(init.redirect, 'manual');
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(headers.get('authorization'), `Bearer ${KEY}`);
  assert.match(headers.get('accept'), /application\/json/);
  assert.ok(!url.href.includes(KEY));
  assert.equal(init.body, undefined);
});

test('링크의 판 선택과 명시한 문단 범위를 API에 전달한다', async () => {
  const { client, requests } = fixture();
  await client.readUrl(`${CHAPTER}?edition=2025&lang=ko`, { from: 11, to: 13 });
  assert.equal(requests[0].url.searchParams.get('edition'), '2025');
  assert.equal(requests[0].url.searchParams.get('from'), '11');
  assert.equal(requests[0].url.searchParams.get('to'), '13');
});

test('목록·검색·조항·인용은 공식 엔드포인트와 한글 쿼리를 사용한다', async () => {
  const { client, requests } = fixture();
  await client.parts({ edition: '2026' });
  await client.search({ q: '비상 소화 & 펌프', part: '제10편', limit: 3 });
  await client.clause({ part: '제10편', chapter: '1장', clause: '403. > (1)', block: 'guidance' });
  await client.citation({ part: '제10편', chapter: '1장', n: 12, edition: '2025' });
  assert.deepEqual(requests.map(({ url }) => url.pathname), [
    '/api/rule/v1/parts', '/api/rule/v1/search', '/api/rule/v1/clause', '/api/rule/v1/citation',
  ]);
  assert.equal(requests[0].url.searchParams.get('lang'), 'ko');
  assert.equal(requests[0].url.searchParams.get('edition'), '2026');
  assert.equal(requests[1].url.searchParams.get('q'), '비상 소화 & 펌프');
  assert.equal(requests[1].url.searchParams.get('limit'), '3');
  assert.equal(requests[2].url.searchParams.get('clause'), '403. > (1)');
  assert.equal(requests[2].url.searchParams.get('block'), 'guidance');
  assert.equal(requests[3].url.searchParams.get('n'), '12');
  for (const { url, headers } of requests) {
    assert.equal(headers.get('authorization'), `Bearer ${KEY}`);
    assert.ok(!url.href.includes(KEY));
  }
});

test('서버 상태 확인에는 키가 있어도 Authorization을 보내지 않는다', async () => {
  const body = { status: 'ok', version: 'v1', configured: true };
  const { client, requests } = fixture(() => json(body));
  assert.deepEqual(await client.health(), body);
  assert.equal(requests[0].url.pathname, '/api/rule/v1/health');
  assert.equal(requests[0].headers.get('authorization'), null);
});

test('키가 없어도 상태 확인은 가능하고 본문 요청은 네트워크 전에 실패한다', async () => {
  const { client, requests } = fixture(() => json({ status: 'ok' }), { apiKey: '' });
  await client.health();
  await assert.rejects(async () => client.parts(), RulesApiError);
  assert.equal(requests.length, 1);
});

for (const status of [401, 403, 404, 429]) {
  test(`HTTP ${status}의 상태와 오류 코드가 전달되고 재시도하지 않는다`, async () => {
    const body = { error: { code: `test_${status}`, message: '요청을 처리할 수 없습니다.' } };
    const { client, requests } = fixture(() => json(body, status, status === 429 ? { 'retry-after': '37' } : {}));
    await assert.rejects(async () => client.parts(), error => {
      assert.ok(error instanceof RulesApiError);
      assert.equal(error.status, status);
      assert.equal(typeof error.code, 'string');
      assert.ok(error.code.length > 0);
      if (status === 429) assert.equal(error.retryAfter, 37);
      return true;
    });
    assert.equal(requests.length, 1);
  });
}

test('리다이렉트 응답을 따라가거나 다른 호스트로 키를 전달하지 않는다', async () => {
  const { client, requests } = fixture(() => new Response(null, {
    status: 302, headers: { location: 'https://example.invalid/collect' },
  }));
  await assert.rejects(async () => client.parts(), RulesApiError);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].init.redirect, 'manual');
});

test('HTML 또는 손상된 JSON을 조회 성공으로 처리하지 않는다', async () => {
  for (const response of [
    () => new Response('<html>Login</html>', { headers: { 'content-type': 'text/html' } }),
    () => new Response('{broken', { headers: { 'content-type': 'application/json' } }),
  ]) {
    const { client } = fixture(response);
    await assert.rejects(async () => client.parts(), RulesApiError);
  }
});

test('서버가 오류에 키를 되돌려 주어도 오류 출력에서 가린다', async () => {
  const { client } = fixture(() => json({
    error: { code: 'unauthorized', message: `Invalid bearer ${KEY}; repeated ${KEY}` },
  }, 401));
  await assert.rejects(async () => client.parts(), error => {
    assert.ok(error instanceof RulesApiError);
    assert.ok(!String(error).includes(KEY));
    assert.ok(!JSON.stringify(error).includes(KEY));
    return true;
  });
});

test('네트워크 오류의 원문이나 키를 오류 메시지에 흘리지 않는다', async () => {
  const { client } = fixture(() => { throw new Error(`Connection failed with ${KEY}`); });
  await assert.rejects(async () => client.parts(), error => {
    assert.ok(error instanceof RulesApiError);
    assert.ok(!String(error).includes(KEY));
    return true;
  });
});

test('응답을 기다리는 요청은 설정한 시간에 취소된다', async () => {
  const { client } = fixture((_url, { signal }) => new Promise((_resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), { timeoutMs: 20 });
  // AbortSignal.timeout의 내부 타이머는 unref 상태이므로 테스트 프로세스만 잠시 유지한다.
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(async () => client.parts(), error => {
      assert.ok(error instanceof RulesApiError);
      assert.equal(error.code, 'TIMEOUT');
      return true;
    });
  } finally {
    clearTimeout(keepAlive);
  }
});

test('본문을 받는 동안에도 동일한 시간 제한이 적용된다', async () => {
  const { client } = fixture((_url, { signal }) => new Response(new ReadableStream({
    start(controller) {
      const abort = () => controller.error(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    },
  }), { headers: { 'content-type': 'application/json' } }), { timeoutMs: 20 });
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(async () => client.parts(), error => {
      assert.ok(error instanceof RulesApiError);
      assert.equal(error.code, 'TIMEOUT');
      return true;
    });
  } finally {
    clearTimeout(keepAlive);
  }
});

test('잘못된 화면 주소·외부 호스트·지원하지 않는 선택을 거절한다', async () => {
  const badUrls = [
    'not a URL',
    'http://rules.krs.co.kr/part/10/chapter/1',
    'https://example.invalid/part/10/chapter/1',
    'https://rules.krs.co.kr.example.invalid/part/10/chapter/1',
    'https://user:password@rules.krs.co.kr/part/10/chapter/1',
    `${ORIGIN}/api/rule/v1/parts`,
    `${CHAPTER}/extra`,
    `${CHAPTER}?unsupported=value`,
    `${CHAPTER}#paragraph-4`,
  ];
  const { client, requests } = fixture();
  for (const url of badUrls) {
    await assert.rejects(async () => client.readUrl(url), `거절해야 하는 주소: ${url}`);
  }
  assert.equal(requests.length, 0);
});

test('입력 오류와 지나치게 큰 문단 범위를 요청 전에 검증한다', async () => {
  const { client, requests } = fixture();
  const calls = [
    () => client.parts({ lang: 'zh' }),
    () => client.parts({ arbitrary: 'parameter' }),
    () => client.search({ q: '' }),
    () => client.search({ q: 'x'.repeat(121) }),
    () => client.search({ q: 'pump', limit: 21 }),
    () => client.search({ q: 'pump', limit: 0 }),
    () => client.clause({ part: '10', clause: 'x'.repeat(61) }),
    () => client.clause({ part: '10', clause: '' }),
    () => client.paragraphs({ part: '', chapter: '1장' }),
    () => client.paragraphs({ part: '10' }),
    () => client.paragraphs({ part: '10', chapter: '1장', from: 0 }),
    () => client.paragraphs({ part: '10', chapter: '1장', from: 1.5 }),
    () => client.paragraphs({ part: '10', chapter: '1장', from: 2, to: 1 }),
    () => client.paragraphs({ part: '10', chapter: '1장', from: 1, to: 11 }),
    () => client.paragraphs({ part: '10', chapter: '1장', block: 'unknown' }),
    () => client.citation({ part: '10', chapter: '1장', n: 0 }),
  ];
  for (const invoke of calls) await assert.rejects(async () => invoke());
  assert.equal(requests.length, 0);
});
