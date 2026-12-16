/* KR Rules 공식 읽기 API 클라이언트. 브라우저·확장·외부 패키지 없이 Node.js 22+에서 사용한다.
 * API 키는 메모리와 Authorization 헤더에만 두며 응답 오류의 원문은 외부로 내보내지 않는다.
 * OpenAPI: https://rules.krs.co.kr/api/rule/v1/openapi.json
 */
'use strict';

const ORIGIN = 'https://rules.krs.co.kr';
const API_PATH = '/api/rule/v1/';
const LANGS = new Set(['ko', 'en']);
const BLOCKS = new Set(['rule', 'guidance', 'annex']);
const COMMON = ['lang', 'edition'];
const CONTENT = ['part', 'chapter', ...COMMON, 'block'];

class RulesApiError extends Error {
  constructor(message, { status = null, code = 'HTTP_ERROR', retryAfter = null } = {}) {
    super(message);
    this.name = 'RulesApiError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function invalid(message) {
  throw new RulesApiError(message, { code: 'INVALID_ARGUMENT' });
}

function options(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    invalid('매개변수는 객체로 전달해 주세요.');
  }
  if (Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !allowed.includes(key))) {
    invalid('지원하지 않는 매개변수가 있습니다.');
  }
  return value;
}

function textValue(value, name, { optional = false, max, numeric = false } = {}) {
  if (value === undefined && optional) return undefined;
  if (numeric && Number.isSafeInteger(value) && value > 0) value = String(value);
  if (typeof value !== 'string' || !value.trim()) invalid(`${name} 값을 입력해 주세요.`);
  const result = value.trim();
  if (/[\u0000-\u001f\u007f]/.test(result)) invalid(`${name} 값에 제어 문자를 사용할 수 없습니다.`);
  if (max && Array.from(result).length > max) invalid(`${name} 값은 ${max}자까지 입력할 수 있습니다.`);
  return result;
}

function enumValue(value, name, values, fallback) {
  const result = value === undefined ? fallback : value;
  if (!values.has(result)) invalid(`${name} 값이 지원되지 않습니다.`);
  return result;
}

function positive(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) invalid(`${name} 값은 1 이상의 정수여야 합니다.`);
  return value;
}

function common(params) {
  return {
    lang: enumValue(params.lang, 'lang', LANGS, 'ko'),
    edition: textValue(params.edition, 'edition', { optional: true, numeric: true })
  };
}

function content(params, { optionalChapter = false } = {}) {
  return {
    part: textValue(params.part, 'part', { numeric: true }),
    chapter: textValue(params.chapter, 'chapter', { optional: optionalChapter }),
    ...common(params),
    block: enumValue(params.block, 'block', BLOCKS, 'rule')
  };
}

function retrySeconds(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    return Number.isSafeInteger(seconds) ? seconds : null;
  }
  // Retry-After는 초 수 또는 HTTP 날짜일 수 있다. 임의 숫자를 날짜로 해석하지 않는다.
  if (!/^[A-Za-z]{3}, /.test(raw)) return null;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : null;
}

function httpError(status, retryAfter) {
  const known = {
    401: ['UNAUTHORIZED', 'KR Rules API 키가 없거나 유효하지 않습니다.'],
    403: ['FORBIDDEN', '이 API 키에 요청한 자료의 조회 권한이 없습니다.'],
    404: ['NOT_FOUND', '요청한 자료가 없거나 이 API 키로 조회할 수 없습니다.'],
    429: ['RATE_LIMITED', 'KR Rules API 호출 한도에 도달했습니다. 잠시 뒤 다시 요청해 주세요.']
  };
  const [code, message] = known[status] || ['HTTP_ERROR', `KR Rules API 요청에 실패했습니다 (HTTP ${status}).`];
  return new RulesApiError(message, { status, code, retryAfter });
}

/** 뷰어의 장 URL을 공식 API 매개변수로 변환한다. 다른 화면·구간을 조용히 읽지 않는다. */
function chapterParamsFromUrl(value) {
  if (!(typeof value === 'string' || value instanceof URL)) invalid('KR Rules의 장 URL을 입력해 주세요.');
  let url;
  try { url = new URL(value); } catch { invalid('KR Rules의 올바른 장 URL을 입력해 주세요.'); }
  if (url.origin !== ORIGIN || url.username || url.password) invalid('https://rules.krs.co.kr의 URL만 사용할 수 있습니다.');
  if (url.hash) invalid('문단 위치가 포함된 URL은 사용할 수 없습니다. citation의 n 또는 paragraphs의 from/to를 지정해 주세요.');
  const match = /^\/part\/([^/]+)\/chapter\/([^/]+)$/.exec(url.pathname);
  if (!match) invalid('URL은 /part/{편}/chapter/{장} 형식이어야 합니다.');
  let part, chapter;
  try { part = decodeURIComponent(match[1]); chapter = decodeURIComponent(match[2]); }
  catch { invalid('URL의 문자 인코딩이 올바르지 않습니다.'); }
  if (/[\\/?#]/.test(part) || /[\\/?#]/.test(chapter)) invalid('URL의 편 또는 장 값이 올바르지 않습니다.');
  const params = { part: textValue(part, 'part'), chapter: textValue(chapter, 'chapter') };
  const allowed = new Set(['lang', 'edition', 'block']);
  const seen = new Set();
  for (const [key, val] of url.searchParams) {
    if (!allowed.has(key) || seen.has(key)) invalid('URL에 지원하지 않거나 중복된 쿼리 매개변수가 있습니다.');
    seen.add(key);
    if (key === 'lang') params.lang = enumValue(val, 'lang', LANGS, 'ko');
    else if (key === 'block') params.block = enumValue(val, 'block', BLOCKS, 'rule');
    else params.edition = textValue(val, 'edition');
  }
  return params;
}

class RulesClient {
  #apiKey;
  #fetch;
  #timeoutMs;

  constructor(config = {}) {
    options(config, ['apiKey', 'fetchImpl', 'timeoutMs']);
    const apiKey = config.apiKey === undefined ? process.env.KR_RULES_API_KEY : config.apiKey;
    if (apiKey !== undefined && typeof apiKey !== 'string') invalid('API 키는 문자열이어야 합니다.');
    this.#apiKey = (apiKey || '').trim();
    if (this.#apiKey && /[^\x21-\x7e]/.test(this.#apiKey)) invalid('API 키 형식이 올바르지 않습니다.');
    this.#fetch = config.fetchImpl === undefined ? globalThis.fetch : config.fetchImpl;
    if (typeof this.#fetch !== 'function') invalid('사용 가능한 fetch 함수가 필요합니다. Node.js 22 이상을 사용해 주세요.');
    this.#timeoutMs = config.timeoutMs === undefined ? 20000 : positive(config.timeoutMs, 'timeoutMs');
    if (this.#timeoutMs > 2147483647) invalid('timeoutMs 값이 너무 큽니다.');
  }

  async #get(endpoint, params, authenticated = true) {
    if (authenticated && !this.#apiKey) {
      throw new RulesApiError('KR_RULES_API_KEY 환경 변수 또는 apiKey 옵션에 API 키를 설정해 주세요.', { code: 'MISSING_API_KEY' });
    }
    const url = new URL(API_PATH + endpoint, ORIGIN);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const controller = new AbortController();
    let timer;
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new RulesApiError('KR Rules API 응답 시간이 초과되었습니다.', { code: 'TIMEOUT' }));
        controller.abort();
      }, this.#timeoutMs);
    });
    const perform = async () => {
      const headers = { Accept: 'application/json' };
      if (authenticated) headers.Authorization = `Bearer ${this.#apiKey}`;
      const response = await this.#fetch(url.href, { method: 'GET', headers, redirect: 'manual', signal: controller.signal });
      if (!response || !Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
        throw new RulesApiError('KR Rules API 응답 형식이 올바르지 않습니다.', { code: 'INVALID_RESPONSE' });
      }
      const status = response.status;
      const retryAfter = retrySeconds(response.headers?.get('retry-after'));
      if (status >= 300 && status < 400) {
        // Authorization이 다른 주소로 전달되지 않도록 리다이렉트는 따라가지 않는다.
        try { await response.body?.cancel(); } catch { /* 본문 없이 상태만 사용 */ }
        throw new RulesApiError('KR Rules API가 다른 주소로 이동을 요청했습니다. 요청을 중단했습니다.', { status, code: 'REDIRECT', retryAfter });
      }
      if (status < 200 || status >= 300) {
        try { await response.body?.cancel(); } catch { /* 오류 본문·API 키를 노출하지 않음 */ }
        throw httpError(status, retryAfter);
      }
      if (!/^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json\b/i.test(response.headers?.get('content-type') || '')) {
        try { await response.body?.cancel(); } catch { /* HTML 로그인 화면 등을 JSON으로 취급하지 않음 */ }
        throw new RulesApiError('KR Rules API가 JSON이 아닌 응답을 반환했습니다.', { status, code: 'INVALID_RESPONSE', retryAfter });
      }
      const raw = await response.text();
      let data;
      try { data = JSON.parse(raw); }
      catch { throw new RulesApiError('KR Rules API의 JSON 응답을 읽을 수 없습니다.', { status, code: 'INVALID_RESPONSE', retryAfter }); }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new RulesApiError('KR Rules API 응답은 JSON 객체여야 합니다.', { status, code: 'INVALID_RESPONSE', retryAfter });
      }
      return data;
    };
    try {
      return await Promise.race([perform(), expired]);
    } catch (error) {
      if (error instanceof RulesApiError) throw error;
      // fetch/서버가 키를 오류 메시지에 포함하더라도 원문·cause를 전달하지 않는다.
      throw new RulesApiError('KR Rules API에 연결하지 못했습니다. 네트워크 연결을 확인해 주세요.', { code: 'NETWORK_ERROR' });
    } finally {
      clearTimeout(timer);
    }
  }

  health(params = {}) {
    options(params, []);
    return this.#get('health', {}, false);
  }

  parts(params = {}) {
    options(params, COMMON);
    return this.#get('parts', common(params));
  }

  search(params = {}) {
    options(params, ['q', ...COMMON, 'part', 'limit']);
    const limit = params.limit === undefined ? 10 : positive(params.limit, 'limit');
    if (limit > 20) invalid('검색 limit 값은 20 이하여야 합니다.');
    return this.#get('search', {
      q: textValue(params.q, 'q', { max: 120 }), ...common(params),
      part: textValue(params.part, 'part', { optional: true, numeric: true }), limit
    });
  }

  clause(params = {}) {
    options(params, [...CONTENT, 'clause']);
    return this.#get('clause', { ...content(params, { optionalChapter: true }), clause: textValue(params.clause, 'clause', { max: 60 }) });
  }

  paragraphs(params = {}) {
    options(params, [...CONTENT, 'from', 'to']);
    const from = params.from === undefined ? 1 : positive(params.from, 'from');
    const to = params.to === undefined ? from + 9 : positive(params.to, 'to');
    if (!Number.isSafeInteger(to) || to < from) invalid('to 값은 from 이상의 정수여야 합니다.');
    // 서비스 안내(10개)와 OpenAPI 요약(100개)이 달라 보수적으로 한 번에 10개만 허용한다.
    if (to - from + 1 > 10) invalid('문단은 한 번에 최대 10개까지 조회할 수 있습니다.');
    return this.#get('paragraphs', { ...content(params), from, to });
  }

  citation(params = {}) {
    options(params, [...CONTENT, 'n']);
    return this.#get('citation', { ...content(params), n: positive(params.n, 'n') });
  }

  readUrl(url, overrides = {}) {
    options(overrides, ['from', 'to', ...COMMON, 'block']);
    return this.paragraphs({ ...chapterParamsFromUrl(url), ...overrides });
  }
}

module.exports = { RulesClient, RulesApiError, chapterParamsFromUrl };
