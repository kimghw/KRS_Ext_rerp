/* lib/rnd-api.js collect() 의 "내 참여 과제만 보기" — 과제책임자 이름이 본인인 과제는 참여인력(참여구분 계속)에 본인 행이 없어도 남긴다(2026-10-23: 책임자인 0045-4231-01 이 목록에서 빠졌던 일).
 * 가짜 chrome.storage · 가짜 fetch(서비스 이름으로 응답)로만 돈다. 실행: node tests/rnd-api-lead.test.js */
globalThis.self = globalThis;
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
let n = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); n++; console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; } };

const store = {};
globalThis.chrome = { storage: { local: {
  get: async (k) => { if (typeof k === 'string') return { [k]: store[k] }; if (Array.isArray(k)) return Object.fromEntries(k.map((x) => [x, store[x]])); return Object.assign({}, k, store); },
  set: async (o) => { Object.assign(store, o); }
} } };
const P = (no, nm, rspr) => ({ PRJ_NO: no, ANL: '3', PRJ_NM: nm, PRJ_RSPR_EMP_NM: rspr, PROG_STS_NM: '진행', RCH_ST_DT: '20260101', RCH_END_DT: '20261031' });
const row = (empNo, empNm) => ({ EMP_NO: empNo, EMP_NM: empNm, ROLE_NM: '참여연구원', BLNG_YN: '계속', PART_TRM_DT_DTL: '2026-01-01 ~ 2026-12-31', PART_TRM_DT: '2026-01 ~ 2026-12', PART_RT: '10' });
let people = {};   // 과제번호 → INFO_REC
globalThis.fetch = async (url, opts) => {
  const svc = (/\/(\w+)\.jct$/.exec(url) || [])[1];
  const input = JSON.parse(decodeURIComponent(decodeURIComponent(String(opts.body).replace(/^_JSON_=/, ''))));
  let data = { REC: [], COMMON_HEAD: { ERROR: false } };
  if (svc === 'rcomm_0009_01_r001') data.REC = [P('0045-4231-01', '15MW급 … 프리파일링 자켓 지지구조 운송/설치 공법 개발', '김호선'), P('2026-0077-01', 'AI 완전자율운항선박 검인증', '장화섭'), P('2026-0099-01', '남의 과제', '홍길동')];
  if (svc === 'rtask_0008_t03_01_r001') data = { INFO_REC: people[input.PRJ_NO] || [], HM_PER_REC: [], COMMON_HEAD: { ERROR: false } };
  return { status: 200, headers: { get: () => 'application/json; charset=utf-8' }, arrayBuffer: async () => Buffer.from(JSON.stringify(data)) };
};
for (const f of ['lib/format.js', 'lib/settings.js', 'lib/rnd-api.js']) require(path.join(root, f));
const settings = () => KRX_SETTINGS.fromStored({});   // onlyMyProjects 기본 켜짐

(async () => {
await test('책임자(이름 일치)인 과제는 참여인력 계속에 본인 행이 없어도 남고, 남의 과제는 빠진다', async () => {
  store.rndUser = { userId: '11116', userNm: '김호선', empNo: '' };
  store.membership = {};
  people = { '2026-0077-01': [row('11116', '김호선')], '0045-4231-01': [row('22222', '홍길순')], '2026-0099-01': [row('22222', '홍길순')] };
  const out = await KRX_API.collect(settings(), { freshMembership: true });
  assert.strictEqual(out.memberFilter, 'applied');
  assert.deepStrictEqual(out.projectList.map((p) => p.prjNo).sort(), ['0045-4231-01', '2026-0077-01']);
  assert.strictEqual(out.notMemberCount, 1); assert.strictEqual(out.endedCount, 0);
  assert.deepStrictEqual(out.participation.items.map((x) => x.prjNo), ['2026-0077-01'], '참여율 표는 계상률 행이 있는 과제만');
});
await test('동명이인(사번 없이 이름만 둘)이면 책임자 이름도 믿지 않는다', async () => {
  store.rndUser = { userId: '', userNm: '김호선', empNo: '' };
  store.membership = {};
  people = { '2026-0077-01': [row('11116', '김호선')], '2026-0099-01': [row('33333', '김호선')], '0045-4231-01': [] };
  const out = await KRX_API.collect(settings(), { freshMembership: true });
  assert.strictEqual(out.memberFilter, 'ambiguous');
  assert.deepStrictEqual(out.projectList, []);
});
console.log(`\n${n} passed, ${failed} failed`);
})();
