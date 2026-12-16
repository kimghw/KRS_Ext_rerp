'use strict';

// 회사 Chrome의 현재 로그인 세션으로 웹 조회 API를 호출한다.
// 비밀번호·쿠키·UID·SID를 읽지 않으며 이 요청에서 만든 탭만 닫는다.
const { RulesApiError, chapterParamsFromUrl } = require('./client');
const ORIGIN = 'https://rules.krs.co.kr';
const KEY = /^[A-Za-z0-9_-]{1,80}$/;
const CATALOGUE_SCOPE = 'steel-ship-parts';
const CATALOGUE_TITLE = 'Rules and Guidance for the Classification of Steel Ships';
const MESSAGES = {
  CHROME_UNAVAILABLE: '로그인된 회사 Chrome의 디버그 연결을 확인해 주세요.',
  LOGIN_REQUIRED: '회사 Chrome에서 eClass에 로그인한 뒤 다시 조회해 주세요.',
  TIMEOUT: '회사 로그인 세션을 통한 조회 시간이 초과되었습니다.',
  INVALID_RESPONSE: 'KR Rules의 조회 응답을 확인할 수 없습니다.',
  HTTP_ERROR: 'KR Rules 웹 조회 API 요청에 실패했습니다.',
  NOT_FOUND: 'KR Rules 홈 목록에서 요청한 편을 찾을 수 없습니다.',
};
const failure = (code, status = null) => new RulesApiError(MESSAGES[code] || MESSAGES.INVALID_RESPONSE, { code, status });
const invalid = () => { throw new RulesApiError('세션 조회 옵션 또는 URL 형식이 올바르지 않습니다.', { code: 'INVALID_ARGUMENT' }); };

function plain(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Reflect.ownKeys(value).some(key => !allowed.includes(key))) invalid();
}

function cdpAddress(value) {
  let url;
  try { url = new URL(value); } catch { invalid(); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)
      || !url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) invalid();
  return url;
}

function socketAddress(value, base, kind) {
  let url;
  try { url = new URL(value); } catch { throw failure('CHROME_UNAVAILABLE'); }
  if (url.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(url.hostname)
      || url.port !== base.port || url.username || url.password || url.search || url.hash
      || !url.pathname.startsWith(`/devtools/${kind}/`)) throw failure('CHROME_UNAVAILABLE');
  return url.href;
}

function readyExpression(path, sso, mode) {
  return `/* KRX_RULES_SESSION_READY */ (${function (expectedPath, ssoMode, mode) {
    if (location.origin !== 'https://rules.krs.co.kr') return { state: 'waiting' };
    if (/^\/login(?:\/|$)/.test(location.pathname)) return { state: 'login' };
    if (location.pathname === '/api/auth/intranet-sso') {
      return { state: new URLSearchParams(location.search).has('bridge') ? 'login' : 'waiting' };
    }
    if (document.readyState === 'loading') return { state: 'waiting' };
    if (ssoMode) return { state: 'sso-ready' };
    if (mode === 'list' && location.pathname === expectedPath) {
      if (document.querySelector('main .portal-card-wrap--chapter-preview')) return { state: 'ready' };
      return { state: document.readyState === 'complete' ? 'invalid' : 'waiting' };
    }
    return { state: location.pathname === expectedPath && document.querySelector('main article [data-key]') ? 'ready' : 'waiting' };
  }.toString()})(${JSON.stringify(path)},${JSON.stringify(sso)},${JSON.stringify(mode)})`;
}

function listExpression() {
  return `/* KRX_RULES_SESSION_LIST */ (${function () {
    const fail = () => ({ ok: false, error: { code: 'INVALID_RESPONSE' } });
    if (location.origin !== 'https://rules.krs.co.kr' || location.pathname !== '/') return fail();
    const cards = [...document.querySelectorAll('main .portal-card-wrap--chapter-preview')];
    if (!cards.length) return fail();
    const locationOf = anchor => {
      if (!anchor) throw new Error();
      const url = new URL(anchor.href, location.href);
      const match = /^\/part\/([^/]+)\/chapter\/([^/]+)$/.exec(url.pathname);
      if (!match) throw new Error();
      return { part: decodeURIComponent(match[1]), chapter: decodeURIComponent(match[2]), url: url.href };
    };
    const itemOf = anchor => {
      const item = locationOf(anchor);
      const title = anchor.querySelector(':scope > span:nth-of-type(2)')?.textContent.trim();
      if (!anchor.querySelector('.portal-chapter-preview__number') || !title) throw new Error();
      return { chapter: item.chapter, title, url: item.url };
    };
    try {
      const parts = cards.map(card => {
        const link = card.querySelector('a.portal-card');
        const item = locationOf(link);
        const title = link.querySelector('.portal-card__title')?.textContent.trim();
        if (!title) throw new Error();
        const chapters = [...card.querySelectorAll('.portal-chapter-preview__list .portal-chapter-preview__row')].map(row => {
          const chapter = itemOf(row.querySelector('a.portal-chapter-preview__item'));
          const guide = row.querySelector('a.portal-chapter-preview__guide');
          return guide ? { ...chapter, guidanceUrl: locationOf(guide).url } : chapter;
        });
        const annexes = [...card.querySelectorAll('.portal-annex__menu a.portal-chapter-preview__item')].map(itemOf);
        return { part: item.part, title, url: item.url, chapters, annexes };
      });
      const catalogueTitle = document.querySelector('main h1')?.textContent.trim()
        || 'Rules and Guidance for the Classification of Steel Ships';
      return { ok: true, value: {
        source: 'web-home', sourceUrl: 'https://rules.krs.co.kr/', scope: 'steel-ship-parts', catalogueTitle,
        uiLang: document.documentElement.lang || '', parts,
      } };
    } catch { return fail(); }
  }.toString()})()`;
}

function partFilter(value) {
  if (value === undefined) return undefined;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1) invalid();
    return `제${value}편`;
  }
  if (typeof value !== 'string') invalid();
  const match = /^(?:([0-9]+)|제([0-9]+)편)$/.exec(value.trim());
  const number = match ? Number(match[1] || match[2]) : NaN;
  if (!Number.isSafeInteger(number) || number < 1) invalid();
  return `제${number}편`;
}

function catalogueResult(data, filter) {
  if (!data || data.source !== 'web-home' || data.sourceUrl !== `${ORIGIN}/` || typeof data.uiLang !== 'string'
      || !Array.isArray(data.parts) || !data.parts.length) throw failure('INVALID_RESPONSE');
  if ((data.scope !== undefined && data.scope !== CATALOGUE_SCOPE)
      || (data.catalogueTitle !== undefined && (typeof data.catalogueTitle !== 'string' || !data.catalogueTitle.trim()))) throw failure('INVALID_RESPONSE');
  const title = value => { if (typeof value !== 'string' || !value.trim()) throw failure('INVALID_RESPONSE'); return value; };
  const link = (value, part, chapter, block) => {
    let url, match;
    try {
      if (typeof value !== 'string') throw new Error();
      url = new URL(value);
      match = /^\/part\/([^/]+)\/chapter\/([^/]+)$/.exec(url.pathname);
      if (url.origin !== ORIGIN || url.username || url.password || url.hash || !match
          || decodeURIComponent(match[1]) !== part || (chapter !== undefined && decodeURIComponent(match[2]) !== chapter)) throw new Error();
      const blocks = url.searchParams.getAll('블록');
      if (blocks.length > 1 || (blocks.length && blocks[0] !== block) || (!blocks.length && block !== '규칙')) throw new Error();
      for (const key of url.searchParams.keys()) if (!['블록', '판'].includes(key)) throw new Error();
      if (url.searchParams.getAll('판').length > 1 || (url.searchParams.has('판') && !url.searchParams.get('판'))) throw new Error();
    } catch { throw failure('INVALID_RESPONSE'); }
    return url.href;
  };
  const normalizeItems = (items, part, block) => {
    if (!Array.isArray(items)) throw failure('INVALID_RESPONSE');
    const unique = new Map();
    for (const item of items) {
      if (!item || typeof item.chapter !== 'string' || !item.chapter.trim() || /[\\/?#\u0000-\u001f]/.test(item.chapter)) throw failure('INVALID_RESPONSE');
      const value = { chapter: item.chapter, title: title(item.title), url: link(item.url, part, item.chapter, block) };
      if (item.guidanceUrl !== undefined) {
        if (block !== '규칙') throw failure('INVALID_RESPONSE');
        value.guidanceUrl = link(item.guidanceUrl, part, item.chapter, '지침');
      }
      const id = `${value.chapter}\n${value.url}`, previous = unique.get(id);
      if (previous && (previous.title !== value.title || (previous.guidanceUrl && value.guidanceUrl && previous.guidanceUrl !== value.guidanceUrl))) throw failure('INVALID_RESPONSE');
      unique.set(id, previous ? { ...previous, ...value } : value);
    }
    return [...unique.values()];
  };
  const unique = new Map();
  for (const item of data.parts) {
    if (!item || typeof item.part !== 'string' || !/^제[1-9][0-9]*편$/.test(item.part)) throw failure('INVALID_RESPONSE');
    const value = {
      part: item.part, title: title(item.title), url: link(item.url, item.part, undefined, '규칙'),
      chapters: normalizeItems(item.chapters, item.part, '규칙'), annexes: normalizeItems(item.annexes, item.part, '부록'),
    };
    if (!value.chapters.length) throw failure('INVALID_RESPONSE');
    const previous = unique.get(value.part);
    if (previous) {
      if (previous.title !== value.title) throw failure('INVALID_RESPONSE');
      previous.chapters = normalizeItems([...previous.chapters, ...value.chapters], value.part, '규칙');
      previous.annexes = normalizeItems([...previous.annexes, ...value.annexes], value.part, '부록');
    } else unique.set(value.part, value);
  }
  const parts = filter ? [...unique.values()].filter(item => item.part === filter) : [...unique.values()];
  if (!parts.length) throw failure('NOT_FOUND', 404);
  return {
    source: 'web-home', sourceUrl: `${ORIGIN}/`, scope: CATALOGUE_SCOPE,
    catalogueTitle: data.catalogueTitle || CATALOGUE_TITLE, uiLang: data.uiLang, parts,
  };
}

function readExpression(input) {
  return `/* KRX_RULES_SESSION_READ */ (${async function ({ part, chapter, key, sourceUrl, timeoutMs }) {
    const fail = (code, status = null) => ({ ok: false, error: { code, status } });
    if (location.origin !== 'https://rules.krs.co.kr' || /^\/login(?:\/|$)/.test(location.pathname)) return fail('LOGIN_REQUIRED');
    const article = document.querySelector('main article');
    if (!article) return fail('INVALID_RESPONSE');
    const keys = [...new Set([...article.querySelectorAll('[data-key]')].map(node => node.dataset.key).filter(Boolean))];
    const selected = key || keys[0];
    if (!selected || !/^[A-Za-z0-9_-]{1,80}$/.test(selected)) return fail('INVALID_RESPONSE');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const query = new URLSearchParams({ part, block: '규칙', chapter, key: selected });
      const response = await fetch(`/api/fragment?${query}`, {
        method: 'GET', credentials: 'same-origin', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return fail(response.status === 401 ? 'LOGIN_REQUIRED' : 'HTTP_ERROR', response.status);
      if (!/^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json\b/i.test(response.headers.get('content-type') || '')) return fail('INVALID_RESPONSE', response.status);
      const data = await response.json();
      if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.html !== 'string' || !data.html.trim()
          || (data.part !== undefined && data.part !== part) || (data.chapter !== undefined && data.chapter !== chapter)) return fail('INVALID_RESPONSE', response.status);
      const parsed = new DOMParser().parseFromString(data.html, 'text/html');
      parsed.querySelectorAll('script,style,noscript,template').forEach(node => node.remove());
      const index = keys.indexOf(selected);
      return { ok: true, value: {
        source: 'browser-session', sourceUrl, title: document.title, uiLang: document.documentElement.lang || '',
        part, chapter, key: selected, nextKey: index >= 0 ? keys[index + 1] || null : null,
        data, text: (parsed.body.textContent || '').replace(/\s+/g, ' ').trim(),
      } };
    } catch {
      return fail(controller.signal.aborted ? 'TIMEOUT' : 'HTTP_ERROR');
    } finally { clearTimeout(timer); }
  }.toString()})(${JSON.stringify(input)})`;
}

class SessionRulesClient {
  #base;
  #timeout;
  #fetch;
  #WebSocket;

  constructor(config = {}) {
    plain(config, ['cdpUrl', 'timeoutMs', 'fetchImpl', 'WebSocketImpl']);
    this.#base = cdpAddress(config.cdpUrl === undefined ? 'http://127.0.0.1:9333' : config.cdpUrl);
    this.#timeout = config.timeoutMs === undefined ? 45000 : config.timeoutMs;
    if (!Number.isSafeInteger(this.#timeout) || this.#timeout < 1 || this.#timeout > 2147483647) invalid();
    this.#fetch = config.fetchImpl === undefined ? globalThis.fetch : config.fetchImpl;
    this.#WebSocket = config.WebSocketImpl === undefined ? globalThis.WebSocket : config.WebSocketImpl;
    if (typeof this.#fetch !== 'function' || typeof this.#WebSocket !== 'function') invalid();
  }

  async readUrl(value, options = {}) {
    plain(options, ['key']);
    if (options.key !== undefined && (typeof options.key !== 'string' || !KEY.test(options.key))) invalid();
    const params = chapterParamsFromUrl(value);
    if (params.lang !== undefined || params.edition !== undefined || params.block !== undefined) invalid();
    const sourceUrl = `${ORIGIN}/part/${encodeURIComponent(params.part)}/chapter/${encodeURIComponent(params.chapter)}`;
    const data = await this.#visit(sourceUrl, 'read', remaining => readExpression({ ...params, key: options.key, sourceUrl, timeoutMs: remaining() }));
    if (!data || data.source !== 'browser-session' || data.sourceUrl !== sourceUrl
        || data.part !== params.part || data.chapter !== params.chapter || typeof data.title !== 'string' || typeof data.uiLang !== 'string'
        || typeof data.text !== 'string' || typeof data.key !== 'string' || !KEY.test(data.key)
        || (options.key !== undefined && data.key !== options.key)
        || (data.nextKey !== null && (typeof data.nextKey !== 'string' || !KEY.test(data.nextKey)))
        || !data.data || typeof data.data !== 'object' || Array.isArray(data.data) || typeof data.data.html !== 'string' || !data.data.html.trim()
        || (data.data.part !== undefined && data.data.part !== params.part) || (data.data.chapter !== undefined && data.data.chapter !== params.chapter)) throw failure('INVALID_RESPONSE');
    return data;
  }

  async list(options = {}) {
    plain(options, ['part']);
    const filter = partFilter(options.part);
    const data = await this.#visit(`${ORIGIN}/`, 'list', () => listExpression());
    return catalogueResult(data, filter);
  }

  async #visit(sourceUrl, mode, expression) {
    const path = new URL(sourceUrl).pathname;
    const deadline = Date.now() + this.#timeout;
    const remaining = () => { const left = deadline - Date.now(); if (left <= 0) throw failure('TIMEOUT'); return left; };
    let browser, page, created;

    const json = async route => {
      const controller = new AbortController();
      let timer;
      const expired = new Promise((_, reject) => { timer = setTimeout(() => { reject(failure('TIMEOUT')); controller.abort(); }, remaining()); });
      try {
        return await Promise.race([(async () => {
          const response = await this.#fetch(new URL(route, this.#base).href, { signal: controller.signal, redirect: 'error' });
          if (!response.ok) throw failure('CHROME_UNAVAILABLE');
          return response.json();
        })(), expired]);
      } catch (error) { throw error instanceof RulesApiError ? error : failure('CHROME_UNAVAILABLE'); }
      finally { clearTimeout(timer); }
    };

    const connect = async (address, kind) => {
      let socket;
      try { socket = new this.#WebSocket(socketAddress(address, this.#base, kind)); }
      catch { throw failure('CHROME_UNAVAILABLE'); }
      const pending = new Map();
      let sequence = 0, closed = false;
      const end = () => {
        closed = true;
        for (const task of pending.values()) { clearTimeout(task.timer); task.reject(failure('CHROME_UNAVAILABLE')); }
        pending.clear();
      };
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { reject(failure('TIMEOUT')); try { socket.close(); } catch {} }, remaining());
          socket.onopen = () => { clearTimeout(timer); resolve(); };
          socket.onerror = socket.onclose = () => { clearTimeout(timer); reject(failure('CHROME_UNAVAILABLE')); };
        });
      } catch (error) { try { socket.close(); } catch {} throw error; }
      socket.onclose = socket.onerror = end;
      socket.onmessage = event => {
        let message;
        try { message = JSON.parse(event.data); } catch { end(); return; }
        if (!message || typeof message !== 'object') { end(); return; }
        const task = pending.get(message.id);
        if (!task) return;
        pending.delete(message.id);
        clearTimeout(task.timer);
        if (message.error) task.reject(failure('CHROME_UNAVAILABLE'));
        else task.resolve(message.result);
      };
      return {
        send: (method, arguments_ = {}, timeout) => new Promise((resolve, reject) => {
          if (closed) return reject(failure('CHROME_UNAVAILABLE'));
          let ms;
          try { ms = timeout === undefined ? remaining() : timeout; } catch (error) { reject(error); return; }
          const id = ++sequence;
          const timer = setTimeout(() => { pending.delete(id); reject(failure('TIMEOUT')); }, ms);
          pending.set(id, { resolve, reject, timer });
          try { socket.send(JSON.stringify({ id, method, params: arguments_ })); }
          catch { pending.delete(id); clearTimeout(timer); reject(failure('CHROME_UNAVAILABLE')); }
        }),
        close: () => { end(); try { socket.close(); } catch {} },
      };
    };

    const evaluate = async expression => {
      const response = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response?.exceptionDetails || !response?.result || !Object.hasOwn(response.result, 'value')) throw failure('INVALID_RESPONSE');
      return response.result.value;
    };
    const navigate = async url => {
      const response = await page.send('Page.navigate', { url });
      if (response?.errorText) throw failure('HTTP_ERROR');
    };
    const waitReady = async sso => {
      while (true) {
        remaining();
        const value = await evaluate(readyExpression(path, sso, mode));
        if (!value || !['ready', 'sso-ready', 'login', 'waiting'].includes(value.state)) throw failure('INVALID_RESPONSE');
        if (value.state === 'login' || value.state === (sso ? 'sso-ready' : 'ready')) return value.state;
        await new Promise(resolve => setTimeout(resolve, Math.min(150, remaining())));
      }
    };

    try {
      const version = await json('/json/version');
      browser = await connect(version?.webSocketDebuggerUrl, 'browser');
      const target = await browser.send('Target.createTarget', { url: 'about:blank', background: true });
      if (typeof target?.targetId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(target.targetId)) throw failure('INVALID_RESPONSE');
      created = target.targetId;
      const targets = await json('/json/list');
      const ownTarget = Array.isArray(targets) ? targets.find(item => item.id === created && item.type === 'page') : null;
      if (!ownTarget) throw failure('CHROME_UNAVAILABLE');
      page = await connect(ownTarget.webSocketDebuggerUrl, 'page');
      await navigate(sourceUrl);
      if (await waitReady(false) === 'login') {
        await navigate(`${ORIGIN}/api/auth/intranet-sso`);
        if (await waitReady(true) === 'login') throw failure('LOGIN_REQUIRED');
        await navigate(sourceUrl);
        if (await waitReady(false) === 'login') throw failure('LOGIN_REQUIRED');
      }
      const result = await evaluate(expression(remaining));
      if (result?.ok === false) {
        const code = Object.hasOwn(MESSAGES, result.error?.code) ? result.error.code : 'INVALID_RESPONSE';
        const status = Number.isInteger(result.error?.status) && result.error.status >= 100 && result.error.status <= 599 ? result.error.status : null;
        throw failure(code, status);
      }
      if (result?.ok !== true || !result.value || typeof result.value !== 'object' || Array.isArray(result.value)) throw failure('INVALID_RESPONSE');
      return result.value;
    } catch (error) { throw error instanceof RulesApiError ? error : failure('CHROME_UNAVAILABLE'); }
    finally {
      page?.close();
      if (created && browser) {
        let closed = false;
        try { closed = (await browser.send('Target.closeTarget', { targetId: created }, 3000))?.success !== false; } catch {}
        if (!closed) {
          // 소켓이 끊겨도 자신이 만든 탭의 ID로만 정리를 한 번 시도한다.
          const controller = new AbortController();
          let timer;
          const expired = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve(); }, 3000); });
          try { await Promise.race([this.#fetch(new URL(`/json/close/${created}`, this.#base).href, { signal: controller.signal, redirect: 'error' }), expired]); }
          catch { /* Chrome 종료 등: 다른 탭이나 프로세스는 건드리지 않는다. */ }
          finally { clearTimeout(timer); }
        }
      }
      browser?.close();
    }
  }
}

module.exports = { SessionRulesClient };
