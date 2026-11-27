/* 회의록 회의내용 작성(2026-11-27) 테스트 — lib/minutes-core.js(입력 정리·프롬프트·결과 검사), lib/prep-ai.js minutes(연구내용 붙이기, 서버/Claude API 길 고르기).
 * chrome.storage·fetch·KRX_LLM 은 가짜. 실행: node tests/minutes.test.js */
globalThis.self = globalThis;
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const root = path.join(__dirname, '..');

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

let store = {};
globalThis.chrome = { storage: { local: {
  get: async (k) => { const out = {}; for (const x of [].concat(k)) if (x in store) out[x] = JSON.parse(JSON.stringify(store[x])); return out; },
  set: async (o) => { for (const [k, v] of Object.entries(o)) store[k] = JSON.parse(JSON.stringify(v)); },
} } };
let settings = { help: { url: 'http://127.0.0.1:8106', api: { use: 'auto' } } };
globalThis.KRX_SETTINGS = { load: async () => settings, attachKindsFor: () => [] };
let health = { ok: true, minutes: 'claude-haiku-5-5' };
globalThis.KRX_LLM = { probe: async () => health };
const serverCalls = [], apiCalls = [];
let serverReply = null, apiReply = null;
globalThis.fetch = async (url, init) => {
  const body = init && init.body ? JSON.parse(init.body) : null;
  if (String(url).startsWith('https://api.anthropic.com/')) {
    apiCalls.push(body);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => apiReply };
  }
  serverCalls.push({ url, body });
  return { status: 200, json: async () => serverReply };
};

for (const f of ['lib/research.js', 'lib/minutes-core.js', 'lib/claude-api.js', 'lib/prep-ai.js']) vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const C = require(path.join(root, 'lib/minutes-core.js'));   // 서버(Node)가 읽는 길도 같은 모듈

const REC = (n, prjNo, item) => ({ id: `x#${n}`, name: '과제', n, prjNo, goals: [`목표${n}`], contents: [{ item, details: [`${item} 세부`] }], perf: [], outputs: [], schedule: null, spend: [], budget: [], roster: [] });
const reset = () => {
  store = { cache: { projects: [{ prjNo: 'P1', prjNm: '선박 규정 AI', anl: 2 }] }, researchPlans: { a: REC(1, 'P1', '1차 항목'), b: REC(2, 'P1', '규정 분석 모델'), c: REC(1, 'P9', '딴 과제') } };
  serverCalls.length = 0; apiCalls.length = 0;
  settings = { help: { url: 'http://127.0.0.1:8106', api: { use: 'auto' } } };
  health = { ok: true, minutes: 'claude-haiku-5-5' };
};
const META = { prjNo: 'P1', usedDate: '20261124', shop: '식당' };

test('core clean: 목적 필수 · 목표 글자수는 최소보다 크게 · 빈 계획서는 null', () => {
  assert.throws(() => C.clean({ purpose: '  ' }), /회의목적/);
  const i = C.clean({ purpose: ' 타선급 규정\n분석 ', min: 60, len: 50, research: { year: '2차년도', goals: [], contents: [] } });
  assert.strictEqual(i.purpose, '타선급 규정 분석');
  assert.ok(i.len >= 65, i.len);
  assert.strictEqual(i.research, null);
});

test('core build: 목적·계획서 개발내용 세부가 글에, 스키마는 content·reason', () => {
  const i = C.clean({ purpose: '타선급 규정 분석', project: '선박 규정 AI', date: '20261124', research: { year: '2차년도', goals: ['g'], contents: [{ item: '규정 분석 모델', details: ['조항 구조화'] }] } });
  const b = C.build(i);
  assert.ok(b.text.includes('회의목적: 타선급 규정 분석') && b.text.includes('2026-11-24') && b.text.includes('- 규정 분석 모델') && b.text.includes('· 조항 구조화'), b.text);
  assert.deepStrictEqual(b.schema.required, ['content', 'reason']);
  assert.ok(b.system.includes('목표 글자수'));
});

test('core parse: 한 줄로·따옴표 벗김 · 빈 답은 throw', () => {
  assert.strictEqual(C.parse({}, { content: '"ABS 규정\n조항 비교 논의"', reason: 'r' }).content, 'ABS 규정 조항 비교 논의');
  assert.throws(() => C.parse({}, { content: ' ' }), /쓰지 못했습니다/);
});

test('minutes: 서버 길 — 그 과제의 ERP 연차(2차년도) 계획서를 붙임', async () => {
  reset();
  serverReply = { ok: true, content: '규정 분석 모델의 조항 구조화 방식 논의', reason: '규정 분석 모델' };
  const r = await KRX_PREP_AI.minutes({ meta: META, purpose: '타선급 규정 분석', place: '부산', people: 3, min: 20 });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.via, 'server'); assert.strictEqual(r.research, '2차년도');
  assert.strictEqual(serverCalls.length, 1); assert.ok(serverCalls[0].url.endsWith('/minutes'));
  const b = serverCalls[0].body;
  assert.strictEqual(b.project, '선박 규정 AI'); assert.strictEqual(b.research.year, '2차년도');
  assert.deepStrictEqual(b.research.contents, [{ item: '규정 분석 모델', details: ['규정 분석 모델 세부'] }]);
});

test('minutes: 목적이 없으면 묻지 않음', async () => {
  reset();
  const r = await KRX_PREP_AI.minutes({ meta: META, purpose: '' });
  assert.strictEqual(r.ok, false); assert.ok(/회의목적/.test(r.error)); assert.strictEqual(serverCalls.length, 0);
});

test('minutes: 옛 서버(minutes 없음)·API 키 없음 → 다시 띄우라는 안내', async () => {
  reset(); health = { ok: true };
  const r = await KRX_PREP_AI.minutes({ meta: META, purpose: '목적' });
  assert.strictEqual(r.ok, false); assert.ok(/이전 버전/.test(r.error), r.error); assert.strictEqual(serverCalls.length, 0);
});

test('minutes: 서버 없음 + API 키 → Claude API 로 같은 프롬프트', async () => {
  reset(); health = { ok: false }; store.claudeApiKey = 'sk-ant-api03-test';
  apiReply = { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ content: '규정 분석 모델 적용 범위 검토', reason: 'x' }) }] };
  const r = await KRX_PREP_AI.minutes({ meta: META, purpose: '목적' });
  assert.strictEqual(r.ok, true, r.error); assert.strictEqual(r.via, 'api'); assert.strictEqual(r.content, '규정 분석 모델 적용 범위 검토');
  assert.strictEqual(apiCalls.length, 1); assert.strictEqual(apiCalls[0].system, C.SYSTEM);
  assert.ok(apiCalls[0].messages[0].content.some((x) => x.type === 'text' && x.text.includes('규정 분석 모델')));
});

test('minutes: 계획서 없는 과제 → research 빈 값, 그래도 씀', async () => {
  reset(); store.researchPlans = {};
  serverReply = { ok: true, content: '타선급 규정 비교 결과 공유 및 적용 방안 논의', reason: '' };
  const r = await KRX_PREP_AI.minutes({ meta: META, purpose: '타선급 규정 분석' });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.research, ''); assert.strictEqual(serverCalls[0].body.research, null);
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); n++; console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; }
  }
  console.log(`\n${n} passed, ${failed} failed`);
})();
