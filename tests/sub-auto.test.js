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
const HISTV = { site: 's-az', prjNo: '2026-0063-01', card4: '4126', day: 9, appr: '00301111', amount: 603566, usedDate: '20261009', type: '연구실 운영비', use: '클라우드 사용료', ptcl: 'Microsoft 클라우드 서비스 사용료(2026년 9월 사용분) - 인증지원시스템 개발' };
const HK = 's-az|2026-0063-01|4126|00301111';   // 줄 키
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
  const e = { key: '00301111|4126', card4: '4126', appr: '00301111', prjNo: '2026-0063-01', shop: 'Microsoft-G190457040', amount: 603566, usedDate: '20261009', type: '연구실 운영비', ptcl: '사용료', run: { state: 'applied', reqNo: 'R1' } };
  assert.strictEqual(await A.remember(Object.assign({}, e, { run: { state: 'saved' } })), false, '임시저장은 아님');
  assert.strictEqual(await A.remember(Object.assign({}, e, { shop: '주식회사 인프랩' })), false, '강의는 아님');
  assert.strictEqual(await A.remember(e), true);
  assert.strictEqual(store.subClaimHist[HK].amount, 603566);
  assert.strictEqual(await A.remember(Object.assign({}, e, { appr: 'old', usedDate: '20260909', amount: 1 })), false);
  assert.strictEqual(store.subClaimHist[HK].appr, '00301111');
});

test('forget: 없어진 청구(임시저장 삭제 · ERP 에서 결의서 삭제)는 지난 청구에서 무르고 그 전 것을 되돌림', async () => {
  reset();
  const e = { key: '00301111|4126', card4: '4126', appr: '00301111', prjNo: '2026-0063-01', shop: 'Microsoft-G190457040', amount: 603566, usedDate: '20261009', type: '연구실 운영비', ptcl: '사용료', run: { state: 'applied', reqNo: 'R1' } };
  await A.remember(e);
  await A.remember(Object.assign({}, e, { appr: '00403260', amount: 606159, usedDate: '20261109', run: { state: 'applied', reqNo: 'R2' } }));
  assert.strictEqual(store.subClaimHist[HK].appr, '00403260');
  assert.strictEqual(await A.forget('nope'), false);
  assert.strictEqual(await A.forget('00403260'), true);
  assert.strictEqual(store.subClaimHist[HK].appr, '00301111', '그 전 청구로 되돌림');
  assert.strictEqual(await A.forget('00301111'), true);
  assert.strictEqual(store.subClaimHist[HK], undefined);
});

test('scan: 지난 청구와 같으면 채우기 → 찾아오기 → 작성+신청, 청구내역 기간은 인보이스 기준 · 다시 돌려도 한 번만', async () => {
  reset();
  store.subClaimHist = { [HK]: HISTV };
  const runs = [];
  A.init({ fetchCards: async () => [tx()], prepRun: async (key, mode) => { runs.push(mode); store.claimPrep[key].run = { state: 'applied', msg: '신청됨 (결재요청) · 청구번호 R2', reqNo: 'R2' }; return { ok: true }; } });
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
  A.init({ fetchCards: async () => [tx()], prepRun: async (k, m) => { runs.push(m); return { ok: true }; } });
  await A.scan(dataOf([tx()]));
  assert.strictEqual(store.subAuto['00403260|4126'].state, 'skip');
  assert(/지난 청구가 없음/.test(store.subAuto['00403260|4126'].msg));
  store.subClaimHist = { [HK]: Object.assign({}, HISTV, { amount: 300000 }) };
  await A.scan(dataOf([tx()]));
  assert(/직접 확인/.test(store.subAuto['00403260|4126'].msg), '건너뛴 거래는 다시 판정');
  store.subClaimHist = { [HK]: HISTV }; delete store.subAuto; settings.help.subAuto = false;
  await A.scan(dataOf([tx()]));
  assert.strictEqual(store.subAuto, undefined);
  assert.deepStrictEqual(runs, []); assert.deepStrictEqual(calls, []);
});

test('scan: 증빙을 못 찾으면 신청하지 않고 멈춤', async () => {
  reset();
  store.subClaimHist = { [HK]: HISTV };
  fetchResult = { state: 'empty', files: [], missing: [{ kind: '거래명세서', reason: '사내망 차단' }] };
  const runs = [];
  A.init({ fetchCards: async () => [tx()], prepRun: async (k, m) => { runs.push(m); return { ok: true }; } });
  await A.scan(dataOf([tx()]));
  assert.deepStrictEqual(runs, []);
  const st = store.subAuto['00403260|4126'];
  assert.strictEqual(st.state, 'failed'); assert(/증빙을 찾지 못해 멈춤\(거래명세서\).*사내망 차단/.test(st.msg), st.msg);
});

test('dayGap: 매월 같은 날 · 짧은 달은 말일로 · 같은 달·앞선 날은 null', () => {
  assert.strictEqual(A.dayGap('20261009', '20261109'), 0);
  assert.strictEqual(A.dayGap('20261009', '20261111'), 2);
  assert.strictEqual(A.dayGap('20260131', '20260228'), 0, '1/31 → 2/28');
  assert.strictEqual(A.dayGap('20260228', '20260331', 31), 0, '줄의 결제일(31일) 기준이면 3/31');
  assert.strictEqual(A.dayGap('20260228', '20260331'), 3, '기준 없으면 28일');
  assert.strictEqual(A.dayGap('20261009', '20261209'), 0, '한 달 건너뛰어도');
  assert.ok(A.dayGap('20261009', '20261020') > 2, '같은 달은 다음 결제일과 멂');
  assert.strictEqual(A.dayGap('20261109', '20261009'), null);
});

test('judge: 결제일이 지난 청구와 ±2일 넘게 다르면 안 함', () => {
  assert.strictEqual(A.judge(606159, HISTV, null, '20261111').ok, true);
  const j = A.judge(606159, HISTV, null, '20261120');
  assert.strictEqual(j.ok, false); assert(/결제일이 지난 청구\(매월 9일\)와 11일 달라/.test(j.why), j.why);
});

test('checkTx: 승인번호·카드가 하나 그대로 있고 금액이 같아야', () => {
  const meta = { appr: '00403260', card4: '4126', amount: 606159 };
  assert.strictEqual(A.checkTx([tx()], meta).ok, true);
  assert(/건이 없음/.test(A.checkTx([], meta).why));
  assert(/건이 없음/.test(A.checkTx([tx({ cardNo: '4336920004789999' })], meta).why), '카드가 다르면 없음');
  assert(/금액이 바뀜/.test(A.checkTx([tx({ amount: 600000 })], meta).why));
  assert(/승인취소/.test(A.checkTx([tx(), tx({ amount: -606159 })], meta).why));
  assert(/2개/.test(A.checkTx([tx(), tx()], meta).why));
});

test('scan: 신청 직전 승인번호 확인에서 그 거래가 없으면 신청하지 않음', async () => {
  reset();
  store.subClaimHist = { [HK]: HISTV };
  const runs = [];
  A.init({ fetchCards: async () => [], prepRun: async (k, m) => { runs.push(m); return { ok: true }; } });
  await A.scan(dataOf([tx()]));
  assert.deepStrictEqual(runs, []);
  const st = store.subAuto['00403260|4126'];
  assert.strictEqual(st.state, 'failed'); assert(/신청 전 승인번호 확인에서 멈춤: 미청구 목록에 승인번호 00403260/.test(st.msg), st.msg);
});

test('scan: 지난 청구가 다른 카드면 안 함(이유에 그 카드)', async () => {
  reset();
  store.subClaimHist = { 's-az|2026-0063-01|7777|00301111': Object.assign({}, HISTV, { card4: '7777' }) };
  A.init({ fetchCards: async () => [tx()], prepRun: async () => ({ ok: true }) });
  await A.scan(dataOf([tx()]));
  assert(/다른 카드\(끝 7777\)/.test(store.subAuto['00403260|4126'].msg), store.subAuto['00403260|4126'].msg);
});

test('scan: 같은 카드로 결제일이 다른 구독 둘 — 각자 자기 줄의 청구내역으로', async () => {
  reset();
  const GPT = { id: 's-gpt', label: 'ChatGPT', match: 'openai', url: 'https://chatgpt.com/', kind: 'subscription', docs: [] };
  fetchResult = { state: 'done', matched: '영수증 · 결제 2026-11', files: ['거래명세서'] };   // 청구 기간이 없는 영수증 — 사용일 달 차이로 옮김
  store.fetchSites = [GPT];
  const line = (appr, day, ptcl) => ({ site: 's-gpt', prjNo: '2026-0063-01', card4: '4126', day, appr, amount: 29000, usedDate: `202610${String(day).padStart(2, '0')}`, type: '연구실 운영비', ptcl });
  store.subClaimHist = { 's-gpt|2026-0063-01|4126|A1': line('A1', 5, 'ChatGPT 계정A 10월 사용분'), 's-gpt|2026-0063-01|4126|B1': line('B1', 20, 'ChatGPT 계정B 10월 사용분') };
  const g = (appr, d) => tx({ apprNo: appr, shop: 'OPENAI *CHATGPT SUBSCR', amount: 29000, usedDate: d });
  const runs = [];
  A.init({ fetchCards: async () => [g('A2', '20261105'), g('B2', '20261120')], prepRun: async (key, mode) => { runs.push(key); store.claimPrep[key].run = { state: 'applied', reqNo: 'R' }; return { ok: true }; } });
  await A.scan(dataOf([g('A2', '20261105'), g('B2', '20261120')]));
  assert.deepStrictEqual(runs.sort(), ['A2|4126', 'B2|4126']);
  assert.strictEqual(store.claimPrep['A2|4126'].ptcl, 'ChatGPT 계정A 11월 사용분');
  assert.strictEqual(store.claimPrep['B2|4126'].ptcl, 'ChatGPT 계정B 11월 사용분');
});

test('scan: 같은 날 계정만 다른 구독 둘 — 직접으로 돌리지 않고 줄을 하나씩 짝지어 둘 다(승인번호로 가림)', async () => {
  reset();
  const GPT = { id: 's-gpt', label: 'ChatGPT', match: 'openai', url: 'https://chatgpt.com/', kind: 'subscription', docs: [] };
  fetchResult = { state: 'done', matched: '영수증 · 결제 2026-11', files: ['거래명세서'] };   // 청구 기간이 없는 영수증 — 사용일 달 차이로 옮김
  store.fetchSites = [GPT];
  const line = (appr, amount, ptcl) => ({ site: 's-gpt', prjNo: '2026-0063-01', card4: '4126', day: 5, appr, amount, usedDate: '20261005', type: '연구실 운영비', ptcl });
  store.subClaimHist = { 's-gpt|2026-0063-01|4126|A1': line('A1', 29000, 'Plus 10월 사용분'), 's-gpt|2026-0063-01|4126|B1': line('B1', 290000, 'Pro 10월 사용분') };
  const g = (appr, amount) => tx({ apprNo: appr, shop: 'OPENAI *CHATGPT SUBSCR', amount, usedDate: '20261105' });
  const runs = [];
  A.init({ fetchCards: async () => [g('A2', 29000), g('B2', 290000)], prepRun: async (key) => { runs.push(key); store.claimPrep[key].run = { state: 'applied', reqNo: 'R' }; return { ok: true }; } });
  await A.scan(dataOf([g('A2', 29000), g('B2', 290000)]));
  assert.deepStrictEqual(runs.sort(), ['A2|4126', 'B2|4126']);
  assert.strictEqual(store.claimPrep['A2|4126'].ptcl, 'Plus 11월 사용분', '금액이 맞는 줄');
  assert.strictEqual(store.claimPrep['B2|4126'].ptcl, 'Pro 11월 사용분');
  // 같은 날 같은 금액이어도 둘 다 (줄을 하나씩)
  reset(); store.fetchSites = [GPT]; runs.length = 0;
  fetchResult = { state: 'done', matched: '영수증 · 결제 2026-11', files: ['거래명세서'] };   // 청구 기간이 없는 영수증 — 사용일 달 차이로 옮김
  store.subClaimHist = { 's-gpt|2026-0063-01|4126|A1': line('A1', 29000, '계정A 10월'), 's-gpt|2026-0063-01|4126|B1': line('B1', 29000, '계정B 10월') };
  A.init({ fetchCards: async () => [g('A2', 29000), g('B2', 29000)], prepRun: async (key) => { runs.push(key); store.claimPrep[key].run = { state: 'applied', reqNo: 'R' }; return { ok: true }; } });
  await A.scan(dataOf([g('A2', 29000), g('B2', 29000)]));
  assert.deepStrictEqual(runs.sort(), ['A2|4126', 'B2|4126']);
  assert.notStrictEqual(store.claimPrep['A2|4126'].ptcl, store.claimPrep['B2|4126'].ptcl, '줄을 하나씩');
});

test('remember: 같은 카드의 다른 결제일은 새 줄, 다음 달 같은 결제일은 그 줄을 이어 감 · migrate 는 옛 키를 줄 키로', async () => {
  reset();
  const GPT = { id: 's-gpt', label: 'ChatGPT', match: 'openai', url: 'https://chatgpt.com/', kind: 'subscription', docs: [] };
  store.fetchSites = [GPT];
  const e = (appr, d, amount) => ({ key: `${appr}|4126`, card4: '4126', appr, prjNo: 'P', shop: 'OPENAI *CHATGPT', amount: amount || 29000, usedDate: d, type: 'T', ptcl: appr, run: { state: 'applied', reqNo: 'R' } });
  await A.remember(e('A1', '20261005'));
  await A.remember(e('B1', '20261020'));
  await A.remember(e('A2', '20261105'));
  assert.deepStrictEqual(Object.keys(store.subClaimHist).sort(), ['s-gpt|P|4126|A1', 's-gpt|P|4126|B1']);
  assert.strictEqual(store.subClaimHist['s-gpt|P|4126|A1'].appr, 'A2');
  assert.strictEqual(store.subClaimHist['s-gpt|P|4126|A1'].prev.appr, 'A1');
  assert.strictEqual(await A.remember(e('A0', '20260905')), false, '그 줄의 더 옛 결제');
  // 옛 키
  reset();
  store.subClaimHist = { 's-az|2026-0063-01': { site: 's-az', prjNo: '2026-0063-01', appr: '00301111', amount: 603566, usedDate: '20261009', type: 'T', ptcl: 'x' } };
  store.claimPrep = { '00301111|4126': { key: '00301111|4126', appr: '00301111', card4: '4126' } };
  await A.migrate();
  assert.deepStrictEqual(Object.keys(store.subClaimHist), [HK]);
  assert.strictEqual(store.subClaimHist[HK].card4, '4126'); assert.strictEqual(store.subClaimHist[HK].day, 9);
});

test('checkDoc: 청구서 번호만 — 같은 청구서를 다른 거래에 가져왔으면 멈춤 · 번호를 모르면 대조 안 함 · 옛 결과는 matched 글에서', () => {
  const meta = { appr: '00403260', card4: '4126' };
  assert.strictEqual(A.checkDoc(null, meta, 'k', {}).ok, true, '찾아온 것이 없으면 대조할 것 없음');
  assert.strictEqual(A.checkDoc({ ref: 'R-100' }, meta, 'k', { k: { ref: 'R-100' } }).ok, true, '자기 자신은 빼고');
  assert.strictEqual(A.checkDoc({ apprSeen: '1111', card4Seen: '9999' }, meta, 'k', {}).ok, true, '승인번호·카드 칸은 보지 않음');
  assert(/같은 청구서\(97E35CF7-0019\)를 다른 거래\(승인번호 777\)/.test(A.checkDoc({ ref: '97E35CF7-0019' }, meta, 'k', { '777|4126': { ref: '#97E35CF7-0019' } }).why), '번호 모양(#)이 달라도');
  assert(/같은 청구서/.test(A.checkDoc({ ref: '97E35CF7-0019' }, meta, 'k', { '777|4126': { matched: '2026-11-24 · ₩299,000 · 청구서 #97E35CF7-0019 / 영수증 #2502-2148-8894' } }).why), '옛 결과는 matched 글에서');
});

test('refOf: ref 칸, 없으면 matched 글의 청구서 번호(ChatGPT·Claude·Azure)', () => {
  assert.strictEqual(A.refOf({ ref: '97E35CF7-0019' }), '97E35CF7-0019');
  assert.strictEqual(A.refOf({ matched: '2026-11-24 · ₩299,000 · 청구서 #97E35CF7-0019 / 영수증 #2502-2148-8894 · Visa •••• 4126' }), '97E35CF7-0019');
  assert.strictEqual(A.refOf({ matched: '7/22 US$1,320 · Invoice number C65C9E38-0034' }), 'C65C9E38-0034');
  assert.strictEqual(A.refOf({ matched: '인보이스 ID G198084256 = 카드 가맹점 이름의 G 번호' }), 'G198084256');
  assert.strictEqual(A.refOf({ matched: '주문 2026-10-06' }), '');
});

test('scan: 같은 날 같은 금액 두 계정 — 둘째가 같은 영수증을 가져오면 그 거래는 신청하지 않음', async () => {
  reset();
  const GPT = { id: 's-gpt', label: 'ChatGPT', match: 'openai', url: 'https://chatgpt.com/', kind: 'subscription', docs: [] };
  store.fetchSites = [GPT];
  const line = (appr) => ({ site: 's-gpt', prjNo: '2026-0063-01', card4: '4126', day: 5, appr, amount: 29000, usedDate: '20261005', type: '연구실 운영비', ptcl: appr + ' 10월 사용분' });
  store.subClaimHist = { 's-gpt|2026-0063-01|4126|A1': line('A1'), 's-gpt|2026-0063-01|4126|B1': line('B1') };
  const g = (appr) => tx({ apprNo: appr, shop: 'OPENAI *CHATGPT SUBSCR', amount: 29000, usedDate: '20261105' });
  const keep = globalThis.KRX_PREP_FETCH.start;
  globalThis.KRX_PREP_FETCH.start = async (key) => {   // 두 번 모두 같은 영수증
    store.prepFetch = Object.assign({}, store.prepFetch, { [key]: { state: 'done', matched: '결제 2026-11-05', ref: '97E35CF7-0019' } });
    store.claimPrep[key].files.push({ id: 'f-' + key, kind: '거래명세서' });
    return { ok: true };
  };
  const runs = [];
  A.init({ fetchCards: async () => [g('A2'), g('B2')], prepRun: async (key) => { runs.push(key); store.claimPrep[key].run = { state: 'applied', reqNo: 'R' }; return { ok: true }; } });
  try { await A.scan(dataOf([g('A2'), g('B2')])); } finally { globalThis.KRX_PREP_FETCH.start = keep; }
  assert.deepStrictEqual(runs, ['A2|4126'], '첫 거래만');
  const st = store.subAuto['B2|4126'];
  assert.strictEqual(st.state, 'failed'); assert(/찾아온 서류 확인에서 멈춤: 같은 청구서\(97E35CF7-0019\)를 다른 거래\(승인번호 A2\)/.test(st.msg), st.msg);
});

test('timeGap · refPrefix: 승인 시각 차이(자정 넘어도) · Stripe 청구서 번호 앞부분', () => {
  assert.strictEqual(A.timeGap('090000', '091500'), 900);
  assert.strictEqual(A.timeGap('235500', '000500'), 600, '자정 넘음');
  assert.strictEqual(A.timeGap('000000', '091500'), null, '000000 은 모름');
  assert.strictEqual(A.timeGap('', '091500'), null);
  assert.strictEqual(A.refPrefix('97E35CF7-0019'), '97E35CF7');
  assert.strictEqual(A.refPrefix('#c65c9e38-0031'), 'C65C9E38');
  assert.strictEqual(A.refPrefix('2502-2148-8894'), '', '영수증 번호 모양은 대조 안 함');
  assert.strictEqual(A.refPrefix('G198084256'), '');
});

test('checkDoc: 찾아온 청구서 앞부분이 구독 줄의 지난 청구서와 다르면(다른 계정) 멈춤', () => {
  const meta = { appr: 'A2', card4: '4126' }, line = { ref: '97E35CF7-0019' };
  assert.strictEqual(A.checkDoc({ ref: '97E35CF7-0020' }, meta, 'k', {}, line).ok, true);
  assert(/다른 계정의 결제일 수 있음/.test(A.checkDoc({ ref: 'AB12CD34-0007' }, meta, 'k', {}, line).why));
  assert.strictEqual(A.checkDoc({ ref: '' }, meta, 'k', {}, line).ok, true, '번호를 못 보면 대조하지 않음');
});

test('scan: 같은 날 같은 금액 두 계정 — 승인 시각이 가까운 줄과 짝짓고, 찾아오기에 그 줄의 지난 청구서 번호를 넘김', async () => {
  reset();
  const CL = { id: 's-cl', label: 'Claude', match: 'anthropic, claude', url: 'https://claude.ai/settings/billing', kind: 'subscription', docs: [] };
  store.fetchSites = [CL];
  fetchResult = { state: 'done', matched: '영수증', files: ['거래명세서'] };
  const line = (appr, time, ref, ptcl) => ({ site: 's-cl', prjNo: '2026-0063-01', card4: '4126', day: 5, appr, amount: 290000, usedDate: '20261005', time, ref, type: '연구실 운영비', ptcl });
  store.subClaimHist = { 's-cl|2026-0063-01|4126|A1': line('A1', '090000', 'AAAA1111-0003', '조직A 10월 사용분'), 's-cl|2026-0063-01|4126|B1': line('B1', '213000', 'BBBB2222-0005', '조직B 10월 사용분') };
  const g = (appr, t) => tx({ apprNo: appr, shop: 'ANTHROPIC CLAUDE', amount: 290000, usedDate: '20261105', usedTime: t });
  const sent = {};
  const keep = globalThis.KRX_PREP_FETCH.start;
  globalThis.KRX_PREP_FETCH.start = async (key, meta) => {
    sent[key] = meta.prevRef;
    const pre = meta.prevRef.split('-')[0];
    store.prepFetch = Object.assign({}, store.prepFetch, { [key]: { state: 'done', matched: '', ref: pre + '-0099' } });
    store.claimPrep[key].files.push({ id: 'f-' + key, kind: '거래명세서' });
    return { ok: true };
  };
  const runs = [];
  A.init({ fetchCards: async () => [g('X', '213412'), g('Y', '090211')], prepRun: async (key) => { runs.push(key); store.claimPrep[key].run = { state: 'applied', reqNo: 'R' }; return { ok: true }; } });
  try { await A.scan(dataOf([g('X', '213412'), g('Y', '090211')])); } finally { globalThis.KRX_PREP_FETCH.start = keep; }
  assert.deepStrictEqual(runs.sort(), ['X|4126', 'Y|4126']);
  assert.strictEqual(sent['X|4126'], 'BBBB2222-0005', '21:34 결제 → 21:30 줄(조직B)');
  assert.strictEqual(sent['Y|4126'], 'AAAA1111-0003', '09:02 결제 → 09:00 줄(조직A)');
  assert.strictEqual(store.claimPrep['X|4126'].ptcl, '조직B 11월 사용분');
  assert.strictEqual(store.claimPrep['Y|4126'].ptcl, '조직A 11월 사용분');
});

test('remember: 줄에 승인 시각과 찾아온 청구서 번호를 남김', async () => {
  reset();
  store.prepFetch = { 'A1|4126': { state: 'done', ref: '97E35CF7-0019' } };
  await A.remember({ key: 'A1|4126', card4: '4126', appr: 'A1', prjNo: 'P', shop: 'Microsoft-G1', amount: 1000, usedDate: '20261124', usedTime: '213412', type: 'T', ptcl: 'x', run: { state: 'applied', reqNo: 'R' } });
  const v = store.subClaimHist['s-az|P|4126|A1'];
  assert.strictEqual(v.time, '213412'); assert.strictEqual(v.ref, '97E35CF7-0019');
});

test('scan: 같은 카드·같은 금액으로 결제일이 붙은 두 구독(5일·6일) — 결제일이 가까운 줄과 짝지음(엇갈리지 않음)', async () => {
  reset();
  const GPT = { id: 's-gpt', label: 'ChatGPT', match: 'openai', url: 'https://chatgpt.com/', kind: 'subscription', docs: [] };
  store.fetchSites = [GPT];
  fetchResult = { state: 'done', matched: '영수증', files: ['거래명세서'] };
  const line = (appr, day, ptcl) => ({ site: 's-gpt', prjNo: '2026-0063-01', card4: '4126', day, appr, amount: 29000, usedDate: '202610' + String(day).padStart(2, '0'), type: 'T', ptcl });
  store.subClaimHist = { 's-gpt|2026-0063-01|4126|B1': line('B1', 6, '계정B 10월 사용분'), 's-gpt|2026-0063-01|4126|A1': line('A1', 5, '계정A 10월 사용분') };
  const g = (appr, d) => tx({ apprNo: appr, shop: 'OPENAI *CHATGPT', amount: 29000, usedDate: d, usedTime: '000000' });
  A.init({ fetchCards: async () => [g('Y', '20261106'), g('X', '20261105')], prepRun: async (key) => { store.claimPrep[key].run = { state: 'applied', reqNo: 'R' }; return { ok: true }; } });
  await A.scan(dataOf([g('Y', '20261106'), g('X', '20261105')]));
  assert.strictEqual(store.claimPrep['X|4126'].ptcl, '계정A 11월 사용분', '5일 결제 → 5일 줄');
  assert.strictEqual(store.claimPrep['Y|4126'].ptcl, '계정B 11월 사용분', '6일 결제 → 6일 줄');
});

test('migrate: 청구서 번호가 빈 줄은 그 청구의 찾아오기 결과(matched 글)에서 채움', async () => {
  reset();
  store.subClaimHist = { 's-gpt|P|4126|00103780': { site: 's-gpt', prjNo: 'P', card4: '4126', appr: '00103780', amount: 306840, usedDate: '20261124', type: 'T', ptcl: 'x' } };
  store.prepFetch = { '00103780|4126': { state: 'done', matched: '2026-11-24 · ₩299,000 · 청구서 #97E35CF7-0019 / 영수증 #2502-2148-8894' } };
  await A.migrate();
  assert.strictEqual(store.subClaimHist['s-gpt|P|4126|00103780'].ref, '97E35CF7-0019');
});

(async () => {
  for (const [name, fn] of queue) { n++; try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e && e.message}`); } }
  console.log(`\n${n - failed}/${n} 통과`);
  process.exit(failed ? 1 : 0);
})();
