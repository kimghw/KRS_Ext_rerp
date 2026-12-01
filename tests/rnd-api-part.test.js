/* lib/rnd-api.js 과제 참여율 — 참여인력 행 고르기(matchHits) · 현재 계상률(summarizeParticipation).
 * 2026-12-01 실측(2026-0064-01): 계상률기준에 본인 행이 둘 — 지급기간 2026-04 ~ 11(8개월) · 2026-12 ~ 12(1개월, 자료생성의 마지막 달 잔액 행),
 * 참여기간(2026-04-01 ~ 12-31)·계상률(20%)이 같아 matchHits 가 둘째 행을 중복으로 버려 12월에 0% 로 보이던 것 — 지급기간도 중복 키에 넣음.
 * 네트워크 없음. 실행: node tests/rnd-api-part.test.js */
globalThis.self = globalThis;
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
const area = { get: async () => ({}), set: async () => {}, remove: async () => {} };
globalThis.chrome = { storage: { local: area, sync: area }, runtime: { lastError: null } };
for (const f of ['lib/format.js', 'lib/settings.js', 'lib/rnd-api.js']) require(path.join(root, f));
const API = KRX_API;

// 오늘을 고정 (summarizeParticipation 은 new Date() 로 오늘을 잡음)
const RealDate = Date;
const at = (iso, fn) => { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [iso])); } static now() { return new RealDate(iso).getTime(); } }; try { return fn(); } finally { globalThis.Date = RealDate; } };

let n = 0, failed = 0;
const test = (name, fn) => { try { fn(); n++; console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; } };

const prj = { prjNo: 'P1', prjNm: '과제', stDt: '20260401', endDt: '20261231' };
// fetchParticipants 가 돌려주는 모양
const row = (rate, payTerm, extra) => Object.assign({ empNo: '1', empNm: '나', role: '참여연구원', term: '2026-04-01 ~ 2026-12-31', payTerm, src: 'info', rate, rateExcluded: false,
  div: '참여연구원', incm: '근로소득(직원)', incmDtl: '', payExp: '', payAmt: 1666666 }, extra || {});
const summary = (list, iso) => at(iso, () => API.summarizeParticipation([prj], { P1: API.matchHits(list, ['1'], ['나']) }, true)).items[0];

test('지급기간만 다른 같은 계상률 행을 중복으로 버리지 않음', () => {
  const hs = API.matchHits([row(20, '2026-04 ~ 2026-11'), row(20, '2026-12 ~ 2026-12'), row(null, '', { src: 'hm' })], ['1'], ['나']);
  assert.deepStrictEqual(hs.filter((h) => h.src === 'info').map((h) => h.payTerm), ['2026-04 ~ 2026-11', '2026-12 ~ 2026-12']);
});

test('12월은 마지막 달 행으로 20%', () => {
  const list = [row(20, '2026-04 ~ 2026-11'), row(20, '2026-12 ~ 2026-12', { payAmt: 1666672 }), row(null, '', { src: 'hm' })];
  assert.strictEqual(summary(list, '2026-12-01T09:00:00+09:00').rate, 20);
  assert.strictEqual(summary(list, '2026-06-15T09:00:00+09:00').rate, 20);
});

test('완전히 같은 행은 여전히 하나로', () => {
  const hs = API.matchHits([row(20, '2026-04 ~ 2026-11'), row(20, '2026-04 ~ 2026-11')], ['1'], ['나']);
  assert.strictEqual(hs.length, 1);
});

console.log(`\n${n} passed, ${failed} failed`);
