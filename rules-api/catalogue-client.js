'use strict';

// The public KR PDF catalogue is separate from the authenticated Rules content API.
const { RulesApiError } = require('./client');

const ORIGIN = 'https://www.krs.co.kr';
const CATEGORY_IDS = ['cont_box1', 'cont_box2', 'cont_box3', 'cont_box4'];

function fail(message, code = 'INVALID_ARGUMENT', status = null) {
  throw new RulesApiError(message, { code, status });
}

function options(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Reflect.ownKeys(value).some(key => typeof key !== 'string' || !allowed.includes(key))) {
    fail('지원하지 않는 공개 목록 매개변수입니다.');
  }
}

function selection(value) {
  options(value, ['year', 'lang']);
  const year = value.year === undefined ? 2026 : value.year;
  const lang = value.lang === undefined ? 'ko' : value.lang;
  if (!Number.isInteger(year) || year < 2000 || year > 2099) {
    fail('year는 2000~2099 사이의 네 자리 정수여야 합니다.');
  }
  if (!['ko', 'en'].includes(lang)) fail('lang는 ko 또는 en이어야 합니다.');
  return { year, lang, sourceUrl: `${ORIGIN}/KRRules/KRRules${year}/KRRules${lang === 'ko' ? 'K' : 'E'}.html` };
}

function decodeEntities(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()];
    const number = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (!Number.isInteger(number) || number <= 0 || number > 0x10ffff
        || (number >= 0xd800 && number <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(number);
  });
}

function plainText(html) {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attribute(attributes, name) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attributes);
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3]) : undefined;
}

function titleText(html) {
  for (const match of html.matchAll(/<div\b([^>]*)>/gi)) {
    if ((attribute(match[1], 'class') || '').split(/\s+/).includes('tit')) {
      const rest = html.slice(match.index + match[0].length);
      const end = rest.search(/<\/div\s*>/i);
      return end < 0 ? '' : plainText(rest.slice(0, end));
    }
  }
  return '';
}

function sectionEnd(html, start) {
  const tags = /<\/?div\b[^>]*>/gi;
  tags.lastIndex = start;
  let depth = 0;
  let match;
  while ((match = tags.exec(html))) {
    depth += /^<\//.test(match[0]) ? -1 : 1;
    if (depth === 0) return tags.lastIndex;
  }
  fail('공개 목록의 분류 구역을 해석할 수 없습니다.', 'INVALID_RESPONSE');
}

function pdfLinks(html, sourceUrl, requireTitle) {
  const items = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = attribute(match[1], 'href');
    if (!href || !/\.pdf(?:[?#]|$)/i.test(href.trim())) continue;
    let url;
    try { url = new URL(href.trim(), sourceUrl); }
    catch { fail('공개 목록의 PDF 주소가 올바르지 않습니다.', 'INVALID_RESPONSE'); }
    if (url.origin !== ORIGIN || url.username || url.password) {
      fail('공개 목록에 허용되지 않은 PDF 주소가 있습니다.', 'INVALID_RESPONSE');
    }
    const title = requireTitle ? titleText(match[2]) : plainText(match[2]);
    if (!title) fail('공개 목록의 PDF 제목을 확인할 수 없습니다.', 'INVALID_RESPONSE');
    items.push({ title, url: url.href, format: 'pdf' });
  }
  return items;
}

/** Parse the four catalogue sections; counts describe PDF links, not rule families. */
function parsePublicCatalogue(html, params = {}) {
  const { year, lang, sourceUrl } = selection(params);
  if (typeof html !== 'string' || !html.trim()) fail('공개 목록 응답이 비어 있습니다.', 'INVALID_RESPONSE');
  const clean = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const markers = [...clean.matchAll(/<div\b[^>]*>/gi)].filter(match => {
    return CATEGORY_IDS.includes(attribute(match[0].slice(4, -1), 'id'));
  });
  if (markers.length !== CATEGORY_IDS.length
      || markers.some((match, i) => attribute(match[0].slice(4, -1), 'id') !== CATEGORY_IDS[i])) {
    fail('공개 목록의 네 분류를 확인할 수 없습니다. 사이트 형식이 변경되었을 수 있습니다.', 'INVALID_RESPONSE');
  }
  const outside = [];
  let previousEnd = 0;
  const categories = markers.map((marker, i) => {
    const end = sectionEnd(clean, marker.index);
    if (markers[i + 1] && end > markers[i + 1].index) {
      fail('공개 목록의 분류 구역이 겹칩니다.', 'INVALID_RESPONSE');
    }
    outside.push(clean.slice(previousEnd, marker.index));
    previousEnd = end;
    const section = clean.slice(marker.index + marker[0].length, end);
    // The heading precedes the first document link; document descriptions also contain divs.
    const firstLink = section.search(/<a\b/i);
    const title = titleText(section.slice(0, firstLink < 0 ? undefined : firstLink));
    const items = pdfLinks(section, sourceUrl, true);
    if (!title || !items.length) fail('공개 목록의 분류 제목 또는 문서 목록이 없습니다.', 'INVALID_RESPONSE');
    return { id: CATEGORY_IDS[i], title, items };
  });
  outside.push(clean.slice(previousEnd));
  return {
    source: 'public-catalogue', sourceUrl, year, lang, categories,
    supplementary: pdfLinks(outside.join('\n'), sourceUrl, false),
  };
}

class PublicCatalogueClient {
  #fetch;
  #timeoutMs;

  constructor(config = {}) {
    options(config, ['timeoutMs', 'fetchImpl']);
    this.#fetch = config.fetchImpl === undefined ? globalThis.fetch : config.fetchImpl;
    this.#timeoutMs = config.timeoutMs === undefined ? 20000 : config.timeoutMs;
    if (typeof this.#fetch !== 'function') fail('Node.js 22 이상의 fetch 함수가 필요합니다.');
    if (!Number.isSafeInteger(this.#timeoutMs) || this.#timeoutMs < 1 || this.#timeoutMs > 2147483647) {
      fail('timeoutMs는 유효한 양의 정수여야 합니다.');
    }
  }

  /** Fetch catalogue HTML only. Does not download PDFs or require a browser/API key. */
  async list(params = {}) {
    const { year, lang, sourceUrl } = selection(params);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    try {
      const response = await this.#fetch(sourceUrl, {
        method: 'GET', headers: { Accept: 'text/html' }, credentials: 'omit',
        redirect: 'manual', signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        fail('공개 목록 요청이 다른 주소로 이동했습니다.', 'REDIRECT', response.status);
      }
      if (!response.ok) {
        fail(`공개 목록을 조회할 수 없습니다 (HTTP ${response.status}).`, response.status === 404 ? 'NOT_FOUND' : 'HTTP_ERROR', response.status);
      }
      if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
        fail('공개 목록 응답이 HTML 형식이 아닙니다.', 'INVALID_RESPONSE', response.status);
      }
      return parsePublicCatalogue(await response.text(), { year, lang });
    } catch (error) {
      if (error instanceof RulesApiError) throw error;
      if (controller.signal.aborted) fail('공개 목록 요청 시간이 초과되었습니다.', 'TIMEOUT');
      fail('공개 목록에 연결할 수 없습니다.', 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { PublicCatalogueClient, parsePublicCatalogue };
