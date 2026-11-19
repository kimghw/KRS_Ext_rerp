/* 구독 자동 청구(lib/sub-auto.js, 2026-11-19) 테스트 — 동일 판정(금액 ±20%) · 청구내역 기간 옮기기 · 찾아온 인보이스의 청구 기간 읽기 · 후보 고르기(구독·내 카드·취소 아님) ·
 * 신청됨 기록(remember) · scan: 지난 청구가 있으면 채우기 → 찾아오기 → 작성+신청, 없거나 금액이 다르면 안 함, 한 번만. chrome.storage 는 가짜. 실행: node tests/sub-auto.test.js */
globalThis.self = globalThis;
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const root = path.join(__dirname, '..');

let store = {};
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
globalThis.chrome = { storage: { local: {
  get: async (k) => { const out = {}; for (const x of [].concat(k)) if (x in store) out[x] = clone(store[x]); return out; },
  set: async (o) => { for (const [k, v] of Object.entries(o)) store[k] = clone(v); },
}, onChanged: { addListener: () => {} } } };
let settings = { help: { fetch: true, subAuto: true, fetchDocs: { subscription: ['거래명세서'] } } };
globalThis.KRX_SETTINGS = { load: async () => clone(settings) };
for (const f of ['lib/format.js', 'lib/fetch-sites.js']) vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
/* 가짜 청구 준비 저장소·찾아오기 — 불린 것을 적어 둠 */
const calls = [];
const prepOf = (key, meta) => { const m = store.claimPrep || (store.claimPrep = {}); return m[key] || (m[key] = Object.assign({ key, files: [], type: '', ptcl: '' }, meta)); };
globalThis.KRX_PREP_STORE = {
  setUse: async (key, meta, use, type) => { const e = prepOf(key, meta); e.use = use; e.type = type; e.typeBy = 'user'; calls.push(`use ${use}=${type}`); },
  setType: async (key, meta, type) => { const e = prepOf(key, meta); e.type = type; e.typeBy = 'user'; calls.push(`type ${type}`); },
  setPtcl: async (key, meta, text) => { const e = prepOf(key, meta); e.ptcl = text; e.ptclBy = 'user'; calls.push(`ptcl ${text}`); },
};
let fetchResult = { state: 'done', matched: '인보이스 ID G2 · 청구 기간 2026-10-01 ~ 2026-10-31 · 합계 599,419원', files: ['거래명세서'] };
globalThis.KRX_PREP_FETCH = { start: async (key) => {
  calls.push('fetch');
  store.prepFetch = { [key]: { state: fetchResult.state, matched: fetchResult.matched, msg: fetchResult.msg || '', missing: fetchResult.missing || [] } };
  for (const k of fetchResult.files || []) store.claimPrep[key].files.push({ id: 'f1', kind: k });
  return { ok: true };
} };
vm.runInThisContext(fs.readFileSync(path.join(root, 'lib/sub-auto.js'), 'utf8').replace('const POLL = 3000', 'const POLL = 5'), { filename: 'lib/sub-auto.js' });
const A = KRX_SUB_AUTO;

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const AZ = { id: 's-az', label: 'Microsoft Azure', match: 'microsoft', url: 'https://portal.azure.com/', kind: 'subscription', docs: [] };
const INF = { id: 's-inf', label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/my/orders', kind: 'lecture', docs: [] };
const tx = (o) => Object.assign({ apprNo: '00403260', cardNo: '4336920004784126', shop: 'Ｍｉｃｒｏｓｏｆｔ－Ｇ１９８０８４２５６', amount: 606159, usedDate: '20261109', usedTime: '000000', user: '김거화' }, o || {});
const dataOf = (cards) => ({ myNames: ['김거화'], projects: [{ prjNo: '2026-0063-01', cards }] });
const HISTV = { site: 's-az', prjNo: '2026-0063-01', appr: '00301111', amount: 603566, usedDate: '20261009', type: '연구실 운영비', use: '클라우드 사용료', ptcl: 'Microsoft 클라우드 서비스 사용료(2026년 9월 사용분) - 인증지원시스템 개발' };
const reset = () => { store = { fetchSites: [AZ, INF] }; calls.length = 0; fetchResult = { state: 'done', matched: '인보이스 ID G2 · 청구 기간 2026-10-01 ~ 2026-10-31 · 합계 599,419원', files: ['거래명세서'] }; settings.help.subAuto = true; };

test('judge: 지난 청구가 없으면 안 함 · ±20% 안이면 함 · 넘으면 안 함', () => {
  assert.strictEqual(A.judge(606159, null).ok, false);
  assert.strictEqual(A.judge(606159, { amount: 603566, usedDate: '20261009' }).ok, true);
  assert.strictEqual(A.judge(720000, { amount: 600000 }).ok, true, '정확히 20%');
  assert.strictEqual(A.judge(721000, { amount: 600000 }).ok, false);
  assert.strictEqual(A.judge(470000, { amount: 600000 }).ok, false, '-21.7%');
  assert(/직접 확인/.test(A.judge(900000, { amount: 600000 }).why));
});

test('retime: 사용일의 달 차이만큼 · 인보이스 청구 기간이 있으면 그 달로 · 해 넘김', () => {
  assert.strictEqual(A.retime('사용료(2026년 9월 사용분) - 개발', { fromDate: '20261009', toDate: '20261109' }), '사용료(2026년 10월 사용분) - 개발');
  assert.strictEqual(A.retime('사용료(2026년 12월 사용분)', { fromDate: '20270109', toDate: '20270209' }), '사용료(2027년 1월 사용분)');
  assert.strictEqual(A.retime('사용료(2026년 11월 사용분)', { target: { y: 2026, m: 10 } }), '사용료(2026년 10월 사용분)');
  assert.strictEqual(A.retime('ChatGPT 구독료 9월 사용분', { fromDate: '20261009', toDate: '20261109' }), 'ChatGPT 구독료 10월 사용분');
  assert.strictEqual(A.retime('Claude 구독료', { fromDate: '20261009', toDate: '20261109' }), 'Claude 구독료', '기간 글이 없으면 그대로');
  assert.strictEqual(A.retime('10kV 시스템 3월 구독', { fromDate: '20261009', toDate: '20261009' }), '10kV 시스템 3월 구독', '같은 달이면 그대로');
});

test('periodOf: 찾아온 인보이스의 청구 기간', () => {
  assert.deepStrictEqual(A.periodOf({ matched: '인보이스 ID G1 · 문서 날짜 2026-11-09 · 청구 기간 2026-10-01 ~ 2026-10-31 · 합계 599,419원' }), { y: 2026, m: 10 });
  assert.deepStrictEqual(A.periodOf({ item: 'Microsoft Azure 사용 요금 (2026-10-01 ~ 2026-10-31)' }), { y: 2026, m: 10 });
  assert.strictEqual(A.periodOf({ matched: '청구 기간 2026-10-15 ~ 2026-11-14' }), null, '두 달에 걸치면 모름');
  assert.strictEqual(A.periodOf({ matched: '주문 2026-10-06' }), null);
});

test('candidates: 구독 가맹점만 · 남의 카드·취소·중복 의심은 이유와 함께 건너뜀', () => {
  const list = A.candidates(dataOf([tx(), tx({ apprNo: '1', shop: '주식회사 인프랩' }), tx({ apprNo: '2', shop: 'NC백화점' }), tx({ apprNo: '3', user: '박기도' }), tx({ apprNo: '4', cancel: true }), tx({ apprNo: '5', dupSuspect: true })]), [AZ, INF]);
  assert.deepStrictEqual(list.map((x) => x.key), ['00403260|4126', '3|4126', '4|4126', '5|4126']);
  assert.strictEqual(list[0].skip, '');
  assert(/다른 사람\(박기도\)/.test(list[1].skip) && /취소/.test(list[2].skip) && /중복/.test(list[3].skip));
  assert.deepStrictEqual(list[0].meta, { appr: '00403260', card4: '4126', prjNo: '2026-0063-01', shop: 'Ｍｉｃｒｏｓｏｆｔ－Ｇ１９８０８４２５６', amount: 606159, usedDate: '20261109', usedTime: '000000', abroad: false });
});

test('remember: 신청됨이 된 구독 거래만 지난 청구로 · 더 옛 거래로 덮지 않음', async () => {
  reset();
  const e = { key: 'k', appr: '00301111', prjNo: '2026-0063-01', shop: 'Microsoft-G190457040', amount: 603566, usedDate: '20261009', type: '연구실 운영비', ptcl: '사용료', run: { state: 'applied', reqNo: 'R1' } };
  assert.strictEqual(await A.remember(Object.assign({}, e, { run: { state: 'saved' } })), false, '임시저장은 아님');
  assert.strictEqual(await A.remember(Object.assign({}, e, { shop: '주식회사 인프랩' })), false, '강의는 아님');
  assert.strictEqual(await A.remember(e), true);
  assert.strictEqual(store.subClaimHist['s-az|2026-0063-01'].amount, 603566);
  assert.strictEqual(await A.remember(Object.assign({}, e, { appr: 'old', usedDate: '20260909', amount: 1 })), false);
  assert.strictEqual(store.subClaimHist['s-az|2026-0063-01'].appr, '00301111');
});

test('forget: 없어진 청구(임시저장 삭제 · ERP 에서 결의서 삭제)는 지난 청구에서 무르고 그 전 것을 되돌림', async () => {
  reset();
  const e = { key: 'k', appr: '00301111', prjNo: '2026-0063-01', shop: 'Microsoft-G190457040', amount: 603566, usedDate: '20261009', type: '연구실 운영비', ptcl: '사용료', run: { state: 'applied', reqNo: 'R1' } };
  await A.remember(e);
  await A.remember(Object.assign({}, e, { appr: '00403260', amount: 606159, usedDate: '20261109', run: { state: 'applied', reqNo: 'R2' } }));
  assert.strictEqual(store.subClaimHist['s-az|2026-0063-01'].appr, '00403260');
  assert.strictEqual(await A.forget('nope'), false);
  assert.strictEqual(await A.forget('00403260'), true);
  assert.strictEqual(store.subClaimHist['s-az|2026-0063-01'].appr, '00301111', '그 전 청구로 되돌림');
  assert.strictEqual(await A.forget('00301111'), true);
  assert.strictEqual(store.subClaimHist['s-az|2026-0063-01'], undefined);
});

test('scan: 지난 청구와 같으면 채우기 → 찾아오기 → 작성+신청, 청구내역 기간은 인보이스 기준 · 다시 돌려도 한 번만', async () => {
  reset();
  store.subClaimHist = { 's-az|2026-0063-01': HISTV };
  const runs = [];
  A.init({ prepRun: async (key, mode) => { runs.push(mode); store.claimPrep[key].run = { state: 'applied', msg: '신청됨 (결재요청) · 청구번호 R2', reqNo: 'R2' }; return { ok: true }; } });
  await A.scan(dataOf([tx()]));
  assert.deepStrictEqual(runs, ['add,apply']);
  assert.deepStrictEqual(calls.filter((c) => !c.startsWith('ptcl')), ['use 클라우드 사용료=연구실 운영비', 'fetch']);
  const e = store.claimPrep['00403260|4126'];
  assert.strictEqual(e.type, '연구실 운영비');
  assert.strictEqual(e.ptcl, 'Microsoft 클라우드 서비스 사용료(2026년 10월 사용분) - 인증지원시스템 개발', '인보이스 청구 기간(10월)으로');
  const st = store.subAuto['00403260|4126'];
  assert.strictEqual(st.state, 'done'); assert.strictEqual(st.reqNo, 'R2');
  await A.scan(dataOf([tx()]));
  assert.deepStrictEqual(runs, ['add,apply'], '끝난 거래는 다시 하지 않음');
});

test('scan: 지난 청구가 없거나 금액이 20% 넘게 다르면 안 함(이유 기록) · 꺼 두면 안 함', async () => {
  reset();
  const runs = [];
  A.init({ prepRun: async (k, m) => { runs.push(m); return { ok: true }; } });
  await A.scan(dataOf([tx()]));
  assert.strictEqual(store.subAuto['00403260|4126'].state, 'skip');
  assert(/지난 청구가 없음/.test(store.subAuto['00403260|4126'].msg));
  store.subClaimHist = { 's-az|2026-0063-01': Object.assign({}, HISTV, { amount: 300000 }) };
  await A.scan(dataOf([tx()]));
  assert(/직접 확인/.test(store.subAuto['00403260|4126'].msg), '건너뛴 거래는 다시 판정');
  store.subClaimHist = { 's-az|2026-0063-01': HISTV }; delete store.subAuto; settings.help.subAuto = false;
  await A.scan(dataOf([tx()]));
  assert.strictEqual(store.subAuto, undefined);
  assert.deepStrictEqual(runs, []); assert.deepStrictEqual(calls, []);
});

test('scan: 증빙을 못 찾으면 신청하지 않고 멈춤', async () => {
  reset();
  store.subClaimHist = { 's-az|2026-0063-01': HISTV };
  fetchResult = { state: 'empty', files: [], missing: [{ kind: '거래명세서', reason: '사내망 차단' }] };
  const runs = [];
  A.init({ prepRun: async (k, m) => { runs.push(m); return { ok: true }; } });
  await A.scan(dataOf([tx()]));
  assert.deepStrictEqual(runs, []);
  const st = store.subAuto['00403260|4126'];
  assert.strictEqual(st.state, 'failed'); assert(/증빙을 찾지 못해 멈춤\(거래명세서\).*사내망 차단/.test(st.msg), st.msg);
});

(async () => {
  for (const [name, fn] of queue) { n++; try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e && e.message}`); } }
  console.log(`\n${n - failed}/${n} 통과`);
  process.exit(failed ? 1 : 0);
})();
