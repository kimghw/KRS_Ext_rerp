'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('../rules-api/cli');
const { RulesApiError } = require('../rules-api/client');

async function invoke(args, client = {}) {
  let stdout = '', stderr = '';
  const code = await run(args, {
    client,
    stdout: { write: value => { stdout += value; } },
    stderr: { write: value => { stderr += value; } },
  });
  return { code, stdout, stderr };
}

test('CLI: 링크와 명시한 범위를 전달하고 원본 JSON을 출력', async () => {
  const url = 'https://rules.krs.co.kr/part/제10편/chapter/1장';
  const result = { edition: '2026', paragraphs: [{ n: 11, text: '예시' }], next: 21 };
  let calls = 0;
  const output = await invoke(['read', url, '--from', '11', '--to', '20'], {
    async readUrl(givenUrl, options) {
      calls++;
      assert.equal(givenUrl, url);
      assert.deepEqual(options, { from: 11, to: 20 });
      return result;
    },
  });
  assert.equal(calls, 1);
  assert.equal(output.code, 0);
  assert.equal(output.stderr, '');
  assert.deepEqual(JSON.parse(output.stdout), result);
});

test('CLI: 검색어·조항 번호를 쿼리 옵션과 함께 전달', async () => {
  const search = await invoke(['search', '비상 소화펌프', '--part', '제10편', '--limit', '5'], {
    async search(options) {
      assert.deepEqual(options, { q: '비상 소화펌프', part: '제10편', limit: 5 });
      return { hits: [] };
    },
  });
  assert.equal(search.code, 0);
  const clause = await invoke(['clause', '403. > (1)', '--part', '10', '--chapter', '1장'], {
    async clause(options) {
      assert.deepEqual(options, { clause: '403. > (1)', part: '10', chapter: '1장' });
      return { matches: [] };
    },
  });
  assert.equal(clause.code, 0);
});

test('CLI: 회사 세션 조회는 URL·문단 키를 전달하고 JSON을 출력', async () => {
  const url = 'https://rules.krs.co.kr/part/제10편/chapter/1장';
  const result = { source: 'browser-session', key: '2cuSkW', text: '조회 예시', data: { html: '<p>조회 예시</p>' } };
  const output = await invoke(['session-read', url, '--key', '2cuSkW'], {
    async readUrl(givenUrl, options) {
      assert.equal(givenUrl, url);
      assert.deepEqual(options, { key: '2cuSkW' });
      return result;
    },
  });
  assert.equal(output.code, 0);
  assert.equal(output.stderr, '');
  assert.deepEqual(JSON.parse(output.stdout), result);
});

test('CLI: 회사 세션 목록은 선택한 편을 전달하고 홈 목록 JSON을 출력', async () => {
  const result = { source: 'web-home', parts: [{ part: '제10편', title: 'Small Steel Ships', chapters: [], annexes: [] }] };
  const output = await invoke(['session-list', '--part', '10'], {
    async list(options) {
      assert.deepEqual(options, { part: '10' });
      return result;
    },
  });
  assert.equal(output.code, 0);
  assert.equal(output.stderr, '');
  assert.deepEqual(JSON.parse(output.stdout), result);
});

test('CLI: 공개 배포 목록은 발행 연도·언어를 전달하고 출처를 보존', async () => {
  const result = { source: 'public-catalogue', year: 2026, categories: [{ id: 'offshore', items: [] }] };
  const output = await invoke(['catalogue', '--year', '2026', '--lang', 'ko'], {
    async list(options) {
      assert.deepEqual(options, { year: 2026, lang: 'ko' });
      return result;
    },
  });
  assert.equal(output.code, 0);
  assert.equal(output.stderr, '');
  assert.deepEqual(JSON.parse(output.stdout), result);
});

test('CLI: 잘못된 옵션·숫자·추가 인수는 호출 전에 오류', async () => {
  const invalid = [
    ['health', '--part', '10'],
    ['read'],
    ['parts', 'extra'],
    ['search', 'one', 'two'],
    ['paragraphs', '--from', '1.5'],
    ['paragraphs', '--from', '0'],
    ['paragraphs', '--from', '9007199254740992'],
    ['parts', '--lang', 'ko', '--lang', 'en'],
    ['parts', '--typo', 'secret-value-must-not-be-echoed'],
    ['parts', '--api-key', 'secret-value-must-not-be-echoed'],
    ['session-read', 'https://rules.krs.co.kr/part/제10편/chapter/1장', '--lang', 'ko'],
    ['session-read', 'https://rules.krs.co.kr/part/제10편/chapter/1장', '--from', '1'],
    ['parts', '--cdp-url', 'http://127.0.0.1:9333'],
    ['session-list', 'extra'],
    ['session-list', '--key', '2cuSkW'],
    ['catalogue', '--part', '10'],
    ['catalogue', '--year', '2026.5'],
    ['catalogue', '--cdp-url', 'http://127.0.0.1:9333'],
  ];
  for (const args of invalid) {
    const output = await invoke(args);
    assert.equal(output.code, 1, JSON.stringify(args));
    assert.equal(output.stdout, '');
    assert.equal(JSON.parse(output.stderr).error.code, 'INVALID_ARGUMENT');
    assert.ok(!output.stderr.includes('secret-value-must-not-be-echoed'));
  }
});

test('CLI: 429의 상태와 대기 시간을 stderr로 전달, 재시도하지 않음', async () => {
  let calls = 0;
  const output = await invoke(['parts'], {
    async parts() {
      calls++;
      throw new RulesApiError('잠시 후 다시 조회하세요.', { code: 'RATE_LIMITED', status: 429, retryAfter: 30 });
    },
  });
  assert.equal(calls, 1);
  assert.equal(output.code, 1);
  assert.equal(output.stdout, '');
  assert.deepEqual(JSON.parse(output.stderr).error, {
    code: 'RATE_LIMITED', message: '잠시 후 다시 조회하세요.', status: 429, retryAfter: 30,
  });
});

test('CLI: 예상 밖 오류의 상세·스택을 출력하지 않음', async () => {
  const output = await invoke(['health'], {
    async health() { throw new Error('private upstream detail'); },
  });
  assert.equal(output.code, 1);
  assert.equal(JSON.parse(output.stderr).error.code, 'CLIENT_ERROR');
  assert.ok(!output.stderr.includes('private upstream detail'));
});

test('CLI: 인수 없음과 --help는 키·네트워크 없이 사용 안내', async () => {
  for (const args of [[], ['--help']]) {
    const output = await invoke(args);
    assert.equal(output.code, 0);
    assert.equal(output.stderr, '');
    assert.match(output.stdout, /KR_RULES_API_KEY/);
    assert.match(output.stdout, /rules\.krs\.co\.kr\/account\/api/);
  }
});
