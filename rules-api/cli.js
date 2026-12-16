#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const { RulesClient, RulesApiError } = require('./client');
const { SessionRulesClient } = require('./session-client');
const { PublicCatalogueClient } = require('./catalogue-client');

const HELP = `KR Rules 독립 API 클라이언트 (Node.js 22 이상)

사용법:
  node rules-api/cli.js health
  node rules-api/cli.js catalogue [--year 2026] [--lang ko]
  node rules-api/cli.js session-list [--part 제10편] [--cdp-url http://127.0.0.1:9333]
  node rules-api/cli.js session-read "https://rules.krs.co.kr/part/제10편/chapter/1장"
      [--key 문단키] [--cdp-url http://127.0.0.1:9333]
  node rules-api/cli.js parts [--lang ko] [--edition 2026]
  node rules-api/cli.js read "https://rules.krs.co.kr/part/제10편/chapter/1장" [--from 1 --to 10]
  node rules-api/cli.js paragraphs --part 제10편 --chapter 1장 [--from 1 --to 10]
  node rules-api/cli.js search "검색어" [--part 제10편] [--limit 10]
  node rules-api/cli.js clause "101" --part 제10편 [--chapter 1장]
  node rules-api/cli.js citation --part 제10편 --chapter 1장 --n 1

조회 옵션:
  --lang ko|en             기본 ko (read는 생략 시 URL의 lang 또는 ko)
  --edition 2026           생략 시 서버가 허용하는 최신 판
  --year 2026              공식 배포 목록의 발행 연도 (catalogue 기본 2026)
  --block rule|guidance|annex  문단·조항·인용 조회, 기본 rule
  --timeout-ms 20000       요청 제한 시간 (회사 세션 모드 기본 45000)
  --help                  도움말

catalogue: 공식 배포 페이지의 강선·해양구조물·기타 기술규칙 목록과 문서 링크를 읽습니다.
           브라우저·로그인·API 키 없이 실행하며, HTML을 JSON으로 정리한 결과입니다.
session-list: 회사 로그인 상태의 홈에서 강선규칙의 편·장·지침·부록 목록을 읽습니다.
              목록 출처는 홈 HTML이며 별도 JSON 목록 API를 호출하지 않습니다.
session-read: eClass에 로그인된 회사 Chrome의 세션으로 웹 조회 API를 호출합니다.
             회사 Chrome의 로컬 디버그 포트가 열려 있어야 합니다 (기본 9333).
             첫 본문 블록 또는 --key로 지정한 블록만 읽습니다. API 키는 필요 없습니다.
parts/read/paragraphs/search/clause/citation: KR_RULES_API_KEY 환경 변수에 API 키를 설정하세요.
발급: https://rules.krs.co.kr/account/api
성공 결과는 stdout에 JSON, 오류는 stderr에 JSON으로 출력합니다.
공식 API 문단은 한 번에 최대 10개, 다음 범위는 응답의 next를 --from에 지정합니다.
`;

const OPTIONS = {
  health: [],
  catalogue: ['year', 'lang'],
  'session-list': ['part', 'cdp-url'],
  'session-read': ['key', 'cdp-url'],
  parts: ['lang', 'edition'],
  read: ['from', 'to', 'lang', 'edition', 'block'],
  paragraphs: ['part', 'chapter', 'from', 'to', 'lang', 'edition', 'block'],
  search: ['part', 'lang', 'edition', 'limit'],
  clause: ['part', 'chapter', 'lang', 'edition', 'block'],
  citation: ['part', 'chapter', 'n', 'lang', 'edition', 'block'],
};
const NUMBERS = new Set(['from', 'to', 'n', 'limit', 'year', 'timeout-ms']);
const STRING_OPTIONS = [...new Set(Object.values(OPTIONS).flat()), 'timeout-ms'];

function usageError() {
  return new RulesApiError('명령 형식을 확인하세요. node rules-api/cli.js --help', { code: 'INVALID_ARGUMENT' });
}

function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: Object.fromEntries([
        ...STRING_OPTIONS.map(name => [name, { type: 'string' }]),
        ['help', { type: 'boolean', short: 'h' }],
      ]),
      allowPositionals: true,
      strict: true,
      tokens: true,
    });
  } catch {
    throw usageError();
  }
  const { values, positionals, tokens } = parsed;
  if (values.help || argv.length === 0) return { help: true };
  const [command, argument] = positionals;
  if (!Object.hasOwn(OPTIONS, command)) throw usageError();
  const needsArgument = ['read', 'session-read', 'search', 'clause'].includes(command);
  if (positionals.length !== (needsArgument ? 2 : 1)) throw usageError();
  const seen = new Set();
  for (const token of tokens.filter(item => item.kind === 'option')) {
    if (seen.has(token.name)) throw usageError();
    seen.add(token.name);
  }
  const params = {};
  for (const [name, rawValue] of Object.entries(values)) {
    if (name !== 'timeout-ms' && !OPTIONS[command].includes(name)) throw usageError();
    let value = rawValue;
    if (NUMBERS.has(name)) {
      if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw usageError();
      value = Number(value);
    }
    params[name] = value;
  }
  const timeoutMs = params['timeout-ms'];
  delete params['timeout-ms'];
  return { command, argument, params, timeoutMs };
}

async function run(argv = process.argv.slice(2), {
  client,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  try {
    const parsed = parseCommand(argv);
    if (parsed.help) {
      stdout.write(HELP);
      return 0;
    }
    const { command, argument, params, timeoutMs } = parsed;
    let result;
    if (command === 'catalogue') {
      const api = client || new PublicCatalogueClient(timeoutMs === undefined ? {} : { timeoutMs });
      result = await api.list(params);
    } else if (command === 'session-read' || command === 'session-list') {
      const { 'cdp-url': cdpUrl, ...readOptions } = params;
      const api = client || new SessionRulesClient({
        ...(cdpUrl === undefined ? {} : { cdpUrl }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      });
      result = command === 'session-list' ? await api.list(readOptions) : await api.readUrl(argument, readOptions);
    } else {
      const api = client || new RulesClient(timeoutMs === undefined ? {} : { timeoutMs });
      if (command === 'read') result = await api.readUrl(argument, params);
      else if (command === 'search') result = await api.search({ ...params, q: argument });
      else if (command === 'clause') result = await api.clause({ ...params, clause: argument });
      else result = await api[command](params);
    }
    stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (error) {
    const known = error instanceof RulesApiError;
    stderr.write(`${JSON.stringify({ error: {
      code: known ? error.code : 'CLIENT_ERROR',
      message: known ? error.message : '클라이언트를 실행하지 못했습니다.',
      ...(known && error.status != null ? { status: error.status } : {}),
      ...(known && error.retryAfter != null ? { retryAfter: error.retryAfter } : {}),
    } })}\n`);
    return 1;
  }
}

if (require.main === module) run().then(code => { process.exitCode = code; });

module.exports = { run, parseCommand };
