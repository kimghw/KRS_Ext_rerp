// 회사 로그인 세션 중계: 실제 Chrome·회사 서버·인증 정보 없이 CDP 수명과 요청 경계를 확인한다.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { SessionRulesClient } = require('../rules-api/session-client');
const { RulesApiError } = require('../rules-api/client');

const ROOT = 'https://rules.krs.co.kr';
const CHAPTER = `${ROOT}/part/${encodeURIComponent('제10편')}/chapter/${encodeURIComponent('1장')}`;
const SSO = `${ROOT}/api/auth/intranet-sso`;
const OWN_TAB = 'rules-client-owned-tab';
const RESULT = {
  source: 'browser-session', sourceUrl: CHAPTER, title: '제10편 1장', uiLang: 'ko',
  part: '제10편', chapter: '1장', key: '2cuSkW', nextKey: 'abc123',
  data: { html: '<p>기준 본문</p>', part: '제10편', block: '규칙', chapter: '1장', exact: true, label: '101.', wrapper: [] },
  text: '기준 본문',
};
const partUrl = part => `${ROOT}/part/${encodeURIComponent(part)}`;
const chapterUrl = (part, chapter) => `${partUrl(part)}/chapter/${encodeURIComponent(chapter)}`;
const CATALOG = {
  source: 'web-home', sourceUrl: `${ROOT}/`, uiLang: 'ko',
  scope: 'steel-ship-parts', catalogueTitle: '선급 및 강선규칙',
  parts: [
    {
      part: '제1편', title: '선급등록 및 검사', url: chapterUrl('제1편', '1장'),
      chapters: [{ chapter: '1장', title: '총칙', url: chapterUrl('제1편', '1장') }], annexes: [],
    },
    {
      part: '제10편', title: '소형 강선의 선체구조', url: CHAPTER,
      chapters: [
        { chapter: '1장', title: '일반사항', url: CHAPTER, guidanceUrl: `${CHAPTER}?${new URLSearchParams({ 블록: '지침' })}` },
        { chapter: '2장', title: '선체구조', url: chapterUrl('제10편', '2장') },
      ],
      annexes: [{ chapter: '부록1', title: '보충 기준', url: `${chapterUrl('제10편', '부록1')}?${new URLSearchParams({ 블록: '부록' })}` }],
    },
  ],
};

function harness(config = {}) {
  const requests = [], commands = [], sockets = [];
  let currentUrl = 'about:blank';
  let signedIn = !config.needsSso;
  let ssoAttempts = 0;
  const respond = (socket, id, result) => queueMicrotask(() => socket.emit('message', {
    data: JSON.stringify({ id, result }),
  }));

  class FakeWebSocket {
    constructor(url) {
      this.url = String(url);
      this.readyState = 0;
      this.listeners = new Map();
      sockets.push(this);
      queueMicrotask(() => {
        this.readyState = 1;
        this.emit('open', {});
      });
    }
    addEventListener(name, fn) {
      this.listeners.set(name, [...(this.listeners.get(name) || []), fn]);
    }
    removeEventListener(name, fn) {
      this.listeners.set(name, (this.listeners.get(name) || []).filter(item => item !== fn));
    }
    emit(name, event) {
      this[`on${name}`]?.(event);
      for (const fn of this.listeners.get(name) || []) fn(event);
    }
    send(raw) {
      const message = JSON.parse(raw);
      commands.push(message);
      const { id, method, params = {} } = message;
      if (config.hangMethod === method) return;
      if (config.failMethod === method) {
        queueMicrotask(() => this.emit('message', { data: JSON.stringify({ id, error: { message: 'private browser detail must not leak' } }) }));
        return;
      }
      if (method === 'Target.createTarget') {
        currentUrl = params.url;
        return respond(this, id, { targetId: OWN_TAB });
      }
      if (method === 'Target.closeTarget') return respond(this, id, { success: true });
      if (method === 'Page.navigate') {
        if (config.disconnectBrowser) sockets.find(socket => socket.url.includes('/devtools/browser/'))?.close();
        if (params.url === SSO) {
          ssoAttempts++;
          signedIn = !config.ssoFails;
          currentUrl = signedIn ? `${ROOT}/` : `${ROOT}/login`;
        } else currentUrl = signedIn ? params.url : `${ROOT}/login`;
        return respond(this, id, { frameId: 'frame' });
      }
      if (method === 'Runtime.evaluate') {
        const expression = params.expression || '';
        if (expression.includes('KRX_RULES_SESSION_READY')) {
          const value = vm.runInNewContext(expression, {
            location: new URL(currentUrl), URLSearchParams,
            document: { readyState: 'complete', querySelector: () => config.neverReady ? null : {} },
          });
          return respond(this, id, { result: { type: 'object', value } });
        }
        if (expression.includes('KRX_RULES_SESSION_READ')) {
          const value = config.readError
            ? { ok: false, error: config.readError }
            : config.readResponse === undefined ? { ok: true, value: RESULT } : config.readResponse;
          return respond(this, id, { result: { type: 'object', value } });
        }
        if (expression.includes('KRX_RULES_SESSION_LIST')) {
          const value = config.listResponse === undefined ? { ok: true, value: CATALOG } : config.listResponse;
          return respond(this, id, { result: { type: 'object', value } });
        }
      }
      assert.fail(`예상하지 않은 CDP 명령: ${method}`);
    }
    close() {
      this.closed = true;
      this.readyState = 3;
      this.emit('close', {});
    }
  }

  const fetchImpl = async (url, init = {}) => {
    requests.push({ url: String(url), init });
    const parsed = new URL(url);
    if (parsed.pathname === '/json/version') {
      if (config.versionRedirect) return new Response(null, { status: 302, headers: { location: 'https://example.invalid/browser' } });
      return Response.json({ webSocketDebuggerUrl: config.browserWs || 'ws://127.0.0.1:9333/devtools/browser/fake' });
    }
    if (parsed.pathname === '/json/list' && config.listFails) return Response.json({ error: 'private detail' }, { status: 503 });
    if (parsed.pathname === '/json/list') return Response.json([
      { id: 'existing-eclass-tab', type: 'page', url: 'https://eclass.krs.co.kr/eClassVer4/Home/Index', webSocketDebuggerUrl: 'ws://127.0.0.1:9333/devtools/page/user' },
      { id: OWN_TAB, type: 'page', url: currentUrl, webSocketDebuggerUrl: config.pageWs || 'ws://127.0.0.1:9333/devtools/page/owned' },
    ]);
    if (parsed.pathname === `/json/close/${OWN_TAB}`) return new Response('Target is closing');
    assert.fail(`예상하지 않은 HTTP 요청: ${parsed.pathname}`);
  };
  const client = new SessionRulesClient({
    fetchImpl, WebSocketImpl: FakeWebSocket, timeoutMs: config.timeoutMs || 1000,
  });
  return { client, requests, commands, sockets, ssoAttempts: () => ssoAttempts };
}

function closedOnlyOwnTab(fixture) {
  const closed = fixture.commands.filter(item => item.method === 'Target.closeTarget');
  assert.deepEqual(closed.map(item => item.params.targetId), [OWN_TAB]);
  assert.ok(fixture.sockets.every(socket => socket.closed), 'CDP 연결도 정리한다');
}

test('세션 조회는 백그라운드 임시 탭 하나만 사용하고 원본 API 결과를 보존한다', async () => {
  const fixture = harness();
  assert.deepEqual(await fixture.client.readUrl(CHAPTER), RESULT);
  const created = fixture.commands.filter(item => item.method === 'Target.createTarget');
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].params, { url: 'about:blank', background: true });
  assert.deepEqual(fixture.commands.filter(item => item.method === 'Page.navigate').map(item => item.params.url), [CHAPTER]);
  assert.equal(fixture.ssoAttempts(), 0, '기존 Rules 세션으로 읽히면 새로 로그인하지 않는다');
  assert.equal(fixture.commands.filter(item => item.method === 'Runtime.evaluate' && item.params.expression.includes('KRX_RULES_SESSION_READ */')).length, 1);
  closedOnlyOwnTab(fixture);
});

test('Rules 로그인이 풀렸으면 회사 SSO를 한 번 거쳐 원래 장으로 돌아온다', async () => {
  const fixture = harness({ needsSso: true });
  await fixture.client.readUrl(CHAPTER);
  assert.equal(fixture.ssoAttempts(), 1);
  assert.deepEqual(fixture.commands.filter(item => item.method === 'Page.navigate').map(item => item.params.url), [CHAPTER, SSO, CHAPTER]);
  closedOnlyOwnTab(fixture);
});

test('회사 로그인도 풀렸으면 LOGIN_REQUIRED로 끝내고 재로그인 루프를 만들지 않는다', async () => {
  const fixture = harness({ needsSso: true, ssoFails: true });
  await assert.rejects(() => fixture.client.readUrl(CHAPTER), error => {
    assert.ok(error instanceof RulesApiError);
    assert.equal(error.code, 'LOGIN_REQUIRED');
    return true;
  });
  assert.equal(fixture.ssoAttempts(), 1);
  closedOnlyOwnTab(fixture);
});

test('본문 API 인증 오류를 성공으로 처리하지 않고 임시 탭을 정리한다', async () => {
  const fixture = harness({ readError: { code: 'LOGIN_REQUIRED', status: 401 } });
  await assert.rejects(() => fixture.client.readUrl(CHAPTER), error => {
    assert.ok(error instanceof RulesApiError);
    assert.equal(error.status, 401);
    return true;
  });
  closedOnlyOwnTab(fixture);
});

test('형식이 깨진 페이지 결과를 본문 조회 성공으로 처리하지 않는다', async () => {
  const fixture = harness({ readResponse: { ok: true } });
  await assert.rejects(() => fixture.client.readUrl(CHAPTER), error => {
    assert.ok(error instanceof RulesApiError);
    assert.equal(error.code, 'INVALID_RESPONSE');
    return true;
  });
  closedOnlyOwnTab(fixture);
});

test('탭을 만든 뒤 목록 조회가 실패해도 그 탭만 닫는다', async () => {
  const fixture = harness({ listFails: true });
  await assert.rejects(() => fixture.client.readUrl(CHAPTER), RulesApiError);
  closedOnlyOwnTab(fixture);
});

test('브라우저 소켓이 끊기면 만든 탭의 ID로만 HTTP 정리를 시도한다', async () => {
  const fixture = harness({ disconnectBrowser: true });
  await fixture.client.readUrl(CHAPTER);
  const closedPaths = fixture.requests.map(item => new URL(item.url).pathname).filter(path => path.startsWith('/json/close/'));
  assert.deepEqual(closedPaths, [`/json/close/${OWN_TAB}`]);
  assert.ok(fixture.sockets.every(socket => socket.closed));
});

test('요청한 키와 다른 본문 키가 돌아오면 결과를 거절한다', async () => {
  const fixture = harness();
  await assert.rejects(() => fixture.client.readUrl(CHAPTER, { key: 'differentKey' }), error => {
    assert.ok(error instanceof RulesApiError);
    assert.equal(error.code, 'INVALID_RESPONSE');
    return true;
  });
  closedOnlyOwnTab(fixture);
});

test('CDP 오류 상세를 노출하지 않으며 실패 후에도 사용자 탭을 건드리지 않는다', async () => {
  const fixture = harness({ failMethod: 'Page.navigate' });
  await assert.rejects(() => fixture.client.readUrl(CHAPTER), error => {
    assert.ok(error instanceof RulesApiError);
    assert.ok(!String(error).includes('private browser detail'));
    return true;
  });
  closedOnlyOwnTab(fixture);
});

test('응답이 멈춘 CDP 명령은 시간 초과로 끝내고 소유한 탭을 닫는다', async () => {
  const fixture = harness({ hangMethod: 'Runtime.evaluate', timeoutMs: 40 });
  await assert.rejects(() => fixture.client.readUrl(CHAPTER), error => {
    assert.ok(error instanceof RulesApiError);
    assert.equal(error.code, 'TIMEOUT');
    return true;
  });
  closedOnlyOwnTab(fixture);
});

test('외부·자격증명 포함 CDP 주소와 다른 포트의 WebSocket을 거절한다', async () => {
  for (const cdpUrl of [
    'https://example.invalid:9333', 'http://192.168.1.3:9333', 'http://127.0.0.1:9333/private',
    'http://user:password@127.0.0.1:9333', 'http://127.0.0.1:9333?key=private',
  ]) assert.throws(() => new SessionRulesClient({ cdpUrl }), RulesApiError);
  for (const browserWs of ['ws://example.invalid:9333/devtools/browser/fake', 'ws://127.0.0.1:9444/devtools/browser/fake']) {
    const fixture = harness({ browserWs });
    await assert.rejects(() => fixture.client.readUrl(CHAPTER), RulesApiError);
    assert.equal(fixture.sockets.length, 0);
  }
  const fixture = harness({ pageWs: 'ws://example.invalid:9333/devtools/page/fake' });
  await assert.rejects(() => fixture.client.readUrl(CHAPTER), RulesApiError);
  assert.equal(fixture.sockets.length, 1);
  closedOnlyOwnTab(fixture);
});

test('잘못된 장 주소·지원하지 않는 화면 옵션·키는 Chrome 연결 전에 거절한다', async () => {
  const fixture = harness();
  const invalid = [
    () => fixture.client.readUrl('https://example.invalid/part/10/chapter/1'),
    () => fixture.client.readUrl(`${ROOT}/api/auth/login`),
    () => fixture.client.readUrl(`${CHAPTER}?edition=2025`),
    () => fixture.client.readUrl(`${CHAPTER}?lang=en`),
    () => fixture.client.readUrl(`${CHAPTER}#private`),
    () => fixture.client.readUrl(CHAPTER, { key: 'x";fetch("https://example.invalid")' }),
    () => fixture.client.readUrl(CHAPTER, { key: 'a'.repeat(81) }),
    () => fixture.client.readUrl(CHAPTER, { script: 'document.cookie' }),
  ];
  for (const invoke of invalid) await assert.rejects(async () => invoke(), RulesApiError);
  assert.equal(fixture.requests.length, 0);
  assert.equal(fixture.commands.length, 0);
});

test('조회는 쿠키·비밀번호 추출 명령이나 외부 HTTP 요청을 사용하지 않는다', async () => {
  const fixture = harness();
  await fixture.client.readUrl(CHAPTER, { key: '2cuSkW' });
  for (const { url, init } of fixture.requests) {
    assert.equal(new URL(url).origin, 'http://127.0.0.1:9333');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('authorization'), null);
    assert.equal(headers.get('cookie'), null);
  }
  assert.ok(!fixture.commands.some(item => /Cookies|Storage\.|Target\.activateTarget/.test(item.method)));
  const expressions = fixture.commands.filter(item => item.method === 'Runtime.evaluate').map(item => item.params.expression).join('\n');
  assert.ok(!/document\.cookie|localStorage|sessionStorage/.test(expressions));
  assert.match(expressions, /\/api\/fragment/);
  assert.match(expressions, /same-origin/);
  closedOnlyOwnTab(fixture);
});

test('브라우저에서 실행되는 조회 함수는 같은 출처의 fragment API를 쿠키 세션으로 한 번 호출한다', async () => {
  const fixture = harness();
  await fixture.client.readUrl(CHAPTER, { key: '2cuSkW' });
  const expression = fixture.commands.find(item => item.method === 'Runtime.evaluate'
    && item.params.expression.includes('KRX_RULES_SESSION_READ */')).params.expression;
  const calls = [];
  const article = { querySelectorAll: () => [{ dataset: { key: '2cuSkW' } }, { dataset: { key: 'abc123' } }] };
  const context = {
    location: new URL(CHAPTER),
    document: { title: RESULT.title, documentElement: { lang: 'ko' }, querySelector: () => article },
    URLSearchParams, AbortController, setTimeout, clearTimeout,
    DOMParser: class {
      parseFromString() { return { querySelectorAll: () => [], body: { textContent: '기준  본문' } }; }
    },
    fetch: async (url, init) => {
      calls.push({ url: new URL(url, ROOT), init });
      return Response.json(RESULT.data);
    },
  };
  const result = await vm.runInNewContext(expression, context);
  assert.equal(result.ok, true);
  assert.equal(result.value.text, '기준 본문');
  assert.equal(result.value.uiLang, 'ko');
  assert.equal(result.value.lang, undefined, '화면 언어를 규칙 본문의 언어로 잘못 표시하지 않는다');
  assert.equal(result.value.nextKey, 'abc123');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.origin, ROOT);
  assert.equal(calls[0].url.pathname, '/api/fragment');
  assert.deepEqual(Object.fromEntries(calls[0].url.searchParams), {
    part: '제10편', block: '규칙', chapter: '1장', key: '2cuSkW',
  });
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(new Headers(calls[0].init.headers).get('authorization'), null);
});

test('목록 조회는 로그인된 홈 한 번만 읽고 장 본문을 순회하지 않는다', async () => {
  const fixture = harness();
  assert.deepEqual(await fixture.client.list(), CATALOG);
  assert.deepEqual(fixture.commands.filter(item => item.method === 'Page.navigate').map(item => item.params.url), [`${ROOT}/`]);
  assert.equal(fixture.commands.filter(item => item.method === 'Runtime.evaluate'
    && item.params.expression.includes('KRX_RULES_SESSION_LIST */')).length, 1);
  assert.equal(fixture.commands.filter(item => item.method === 'Runtime.evaluate'
    && item.params.expression.includes('KRX_RULES_SESSION_READ */')).length, 0);
  closedOnlyOwnTab(fixture);
});

test('목록도 회사 SSO를 한 번만 거쳐 같은 홈에서 조회한다', async () => {
  const fixture = harness({ needsSso: true });
  const result = await fixture.client.list();
  assert.equal(result.parts.length, 2);
  assert.equal(fixture.ssoAttempts(), 1);
  assert.ok(fixture.commands.filter(item => item.method === 'Page.navigate').every(item => [SSO, `${ROOT}/`].includes(item.params.url)));
  closedOnlyOwnTab(fixture);
});

test('목록 편 선택은 숫자·숫자 문자열·정식 이름을 같은 편으로 처리한다', async () => {
  for (const part of [10, '10', '제10편']) {
    const fixture = harness();
    const result = await fixture.client.list({ part });
    assert.deepEqual(result.parts, [CATALOG.parts[1]]);
    assert.equal(result.parts[0].chapters.length, 2);
    assert.equal(result.parts[0].annexes.length, 1);
    closedOnlyOwnTab(fixture);
  }
});

test('현재 홈에 없는 편은 NOT_FOUND로 알리고 실패 뒤 탭을 정리한다', async () => {
  const fixture = harness();
  await assert.rejects(() => fixture.client.list({ part: 99 }), error => {
    assert.ok(error instanceof RulesApiError);
    assert.equal(error.code, 'NOT_FOUND');
    assert.equal(error.status, 404);
    return true;
  });
  closedOnlyOwnTab(fixture);
});

test('중복 표시된 편 카드와 장 링크는 한 번만 반환한다', async () => {
  const repeated = structuredClone(CATALOG);
  repeated.parts.push(structuredClone(CATALOG.parts[1]));
  const fixture = harness({ listResponse: { ok: true, value: repeated } });
  const result = await fixture.client.list({ part: 10 });
  assert.deepEqual(result.parts, [CATALOG.parts[1]]);
  closedOnlyOwnTab(fixture);
});

test('로그인 뒤 홈의 목록 구조가 없으면 빈 성공 결과로 처리하지 않는다', async () => {
  const fixture = harness({ neverReady: true });
  await assert.rejects(() => fixture.client.list(), error => {
    assert.ok(error instanceof RulesApiError);
    assert.equal(error.code, 'INVALID_RESPONSE');
    return true;
  });
  closedOnlyOwnTab(fixture);
});

test('잘못된 편·임의 목록 옵션은 브라우저 연결 전에 거절한다', async () => {
  const fixture = harness();
  for (const options of [{ part: '' }, { part: 0 }, { part: -1 }, { part: 1.5 }, { part: '../admin' }, { part: {} }, { url: CHAPTER }, null, []]) {
    await assert.rejects(async () => fixture.client.list(options), RulesApiError);
  }
  assert.equal(fixture.requests.length, 0);
  assert.equal(fixture.commands.length, 0);
});

test('잘못된 목록 또는 다른 호스트의 장 주소를 성공 결과로 내보내지 않는다', async () => {
  const externalLink = structuredClone(CATALOG);
  externalLink.parts[1].chapters[0].url = 'https://example.invalid/part/10/chapter/1';
  for (const listResponse of [{ ok: true }, { ok: true, value: externalLink }]) {
    const fixture = harness({ listResponse });
    await assert.rejects(() => fixture.client.list(), error => {
      assert.ok(error instanceof RulesApiError);
      assert.equal(error.code, 'INVALID_RESPONSE');
      return true;
    });
    closedOnlyOwnTab(fixture);
  }
});

test('홈 DOM 추출 함수는 편·장·지침·부록 링크와 화면 제목을 보존한다', async () => {
  const fixture = harness();
  await fixture.client.list();
  const expression = fixture.commands.find(item => item.method === 'Runtime.evaluate'
    && item.params.expression.includes('KRX_RULES_SESSION_LIST */')).params.expression;

  function domOf(catalog) {
    const chapterAnchor = item => ({
      href: item.url,
      querySelector(selector) {
        if (selector === ':scope > span:nth-of-type(2)') return { textContent: item.title };
        if (selector === '.portal-chapter-preview__number') return { textContent: item.chapter };
        return null;
      },
    });
    const cards = catalog.parts.map(part => ({
      querySelector(selector) {
        if (selector !== 'a.portal-card') return null;
        return {
          href: part.url,
          querySelector: selector => selector === '.portal-card__title' ? { textContent: part.title } : null,
        };
      },
      querySelectorAll(selector) {
        if (selector === '.portal-chapter-preview__list .portal-chapter-preview__row') return part.chapters.map(chapter => ({
          querySelector(selector) {
            if (selector === 'a.portal-chapter-preview__item') return chapterAnchor(chapter);
            if (selector === 'a.portal-chapter-preview__guide' && chapter.guidanceUrl) return { href: chapter.guidanceUrl };
            return null;
          },
        }));
        if (selector === '.portal-annex__menu a.portal-chapter-preview__item') return part.annexes.map(chapterAnchor);
        return [];
      },
    }));
    return {
      documentElement: { lang: catalog.uiLang },
      querySelector: selector => selector === 'main h1' ? { textContent: catalog.catalogueTitle } : null,
      querySelectorAll: selector => selector === 'main .portal-card-wrap--chapter-preview' ? cards : [],
    };
  }
  const context = {
    location: new URL(`${ROOT}/`), URL,
    document: domOf(CATALOG),
    fetch: () => assert.fail('목록은 홈 DOM에서만 추출하고 각 장을 요청하지 않는다'),
  };
  const extracted = vm.runInNewContext(expression, context);
  assert.equal(extracted.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(extracted.value)), CATALOG);
  const malformed = structuredClone(CATALOG);
  malformed.parts[1].chapters[0].title = '';
  const failed = vm.runInNewContext(expression, { ...context, document: domOf(malformed) });
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, 'INVALID_RESPONSE');
});
