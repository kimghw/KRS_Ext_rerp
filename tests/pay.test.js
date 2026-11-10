/* 급여·연구수당의 임금 인상 가정(2026-11-06 사용자 "기본연봉 월지급액 8% (정률) +8만원(정액) 보통 이렇게 임금 인상율이 결정되거든. 연구수당 계산시 정률과 정액을 넣어서 연구수당 잔여 금액을 계산할 수 있도록 해줘. 간단한 아이콘 넣고 임시로 계산되는 금액으로")
 * lib/pay.js(payRaise 저장·normalizeRaise·raisedBase·raiseLabel·bind 의 ↑% 단추와 칸) + lib/render.js paySummary(인상 뒤 한도·더 받을 수 있는 금액 = raised)
 * chrome 은 가짜. 실행: node tests/pay.test.js */
globalThis.self = globalThis;
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

let store = {};
globalThis.chrome = {
  storage: { local: {
    get: async (k) => { const out = {}; for (const x of [].concat(k)) if (x in store) out[x] = JSON.parse(JSON.stringify(store[x])); return out; },
    set: async (o) => { for (const [k, v] of Object.entries(o)) store[k] = JSON.parse(JSON.stringify(v)); },
  }, onChanged: { addListener() {} } },
  runtime: { sendMessage: () => Promise.resolve({ ok: true }) },
};
require(path.join(root, 'lib/settings.js'));
require(path.join(root, 'lib/format.js'));
require(path.join(root, 'lib/prep.js'));
require(path.join(root, 'lib/pay.js'));
require(path.join(root, 'lib/render.js'));
const PAY = KRX_PAY, R = KRX_RENDER;
const tick = () => new Promise((r) => setTimeout(r, 0));

test('normalizeRaise — 켜짐은 true 만, 정률 0~100 · 정액 ≥ 0(글·쉼표도), 아니면 null, 모양이 아니면 꺼진 기본값', () => {
  assert.deepStrictEqual(PAY.normalizeRaise(null), { on: false, rate: null, fixed: null });
  assert.deepStrictEqual(PAY.normalizeRaise({ on: true, rate: '8', fixed: '80,000' }), { on: true, rate: 8, fixed: 80000 });
  assert.deepStrictEqual(PAY.normalizeRaise({ on: 'yes', rate: 150, fixed: -5 }), { on: false, rate: null, fixed: null });
  assert.deepStrictEqual(PAY.normalizeRaise({ on: true, rate: 8.5, fixed: 80000.4 }), { on: true, rate: 8.5, fixed: 80000 });
});
test('raisedBase — 월 기본연봉 × (1 + 정률/100) + 정액(원 반올림); 꺼짐·둘 다 없음·기본연봉 모름이면 null', () => {
  assert.strictEqual(PAY.raisedBase(3250000, { on: true, rate: 8, fixed: 80000 }), 3590000);
  assert.strictEqual(PAY.raisedBase(3250000, { on: true, rate: 8 }), 3510000);
  assert.strictEqual(PAY.raisedBase(3250000, { on: true, fixed: 80000 }), 3330000);
  assert.strictEqual(PAY.raisedBase(3333333, { on: true, rate: 3.3 }), 3443333, '반올림');
  assert.strictEqual(PAY.raisedBase(3250000, { on: false, rate: 8, fixed: 80000 }), null);
  assert.strictEqual(PAY.raisedBase(3250000, { on: true }), null);
  assert.strictEqual(PAY.raisedBase(null, { on: true, rate: 8 }), null);
  assert.deepStrictEqual([PAY.raiseLabel({ on: true, rate: 8, fixed: 80000 }), PAY.raiseLabel({ on: true, rate: 8.5 }), PAY.raiseLabel({ on: true, fixed: 80000 }), PAY.raiseLabel({})], ['정률 8% + 정액 80,000원', '정률 8.5%', '정액 80,000원', '정률·정액 없음']);
});
test('loadRaise/saveRaise — storage.local.payRaise 왕복, 없으면 꺼진 기본값', async () => {
  store = {};
  assert.deepStrictEqual(await PAY.loadRaise(), { on: false, rate: null, fixed: null });
  await PAY.saveRaise({ on: true, rate: '8', fixed: '80000' });
  assert.deepStrictEqual(store.payRaise, { on: true, rate: 8, fixed: 80000 });
  assert.deepStrictEqual(await PAY.loadRaise(), { on: true, rate: 8, fixed: 80000 });
});

/* 올해 급여: 월 기본연봉 3,250,000 · 연구수당 두 달 300,000 씩 · 직급 P2(20%) → 한도 7,800,000 · 받기 예정 200,000 → 더 받을 수 있는 금액 7,000,000 */
const Y = String(new Date().getFullYear());
const cache = { hrPay: { grade: 'P2', years: { [Y]: { months: {
  a: { date: `${Y}-01-25`, title: `${Y}년 1월 급여`, items: { '기본연봉': 3250000, '연구수당지급': 300000 } },
  b: { date: `${Y}-02-25`, title: `${Y}년 2월 급여`, items: { '기본연봉': 3250000, '연구수당지급': 300000 } } } } } } };
const cfg = { gradeRates: { P1: 18, P2: 20, P3: 22, P4: 24 } };
const stateOf = (raise) => ({ payPlans: [{ id: 'p1', name: '과제 A', amt: 200000, ts: 1 }], payRaise: raise });

test('paySummary — 인상 가정이 꺼져 있으면 raised 는 null, 더 받을 수 있는 금액은 그대로', () => {
  const ps = R.paySummary(cache, cfg, stateOf({ on: false, rate: 8, fixed: 80000 }));
  assert.deepStrictEqual([ps.base, ps.grade, ps.rate, ps.cap, ps.research, ps.planned, ps.remainAfter], [3250000, 'P2', 20, 7800000, 600000, 200000, 7000000]);
  assert.deepStrictEqual(ps.raise, { on: false, rate: 8, fixed: 80000 }, '칸 값은 꺼져 있어도 남음');
  assert.strictEqual(ps.raised, null);
  assert.strictEqual(R.paySummary(cache, cfg, { payPlans: [] }).raise.on, false, 'state 에 없으면 꺼짐');
});
test('paySummary — 정률 8% + 정액 80,000: 월 3,590,000 × 12 × 20% = 한도 8,616,000(+816,000), 인상 뒤 더 받을 수 있는 금액 7,816,000 — 임시 값이고 원래 값은 안 바뀜', () => {
  const ps = R.paySummary(cache, cfg, stateOf({ on: true, rate: 8, fixed: 80000 }));
  assert.deepStrictEqual([ps.cap, ps.remainAfter], [7800000, 7000000], '원래 값 그대로');
  assert.deepStrictEqual(ps.raised, { rate: 8, fixed: 80000, label: '정률 8% + 정액 80,000원', base: 3590000, annual: 43080000, cap: 8616000, delta: 816000, remain: 8016000, remainAfter: 7816000 });
  const only = R.paySummary(cache, cfg, stateOf({ on: true, fixed: 80000 }));
  assert.deepStrictEqual([only.raised.base, only.raised.cap, only.raised.delta], [3330000, 7992000, 192000], '정액만');
  assert.strictEqual(R.paySummary(cache, cfg, stateOf({ on: true })).raised, null, '켰지만 정률·정액이 없으면 null');
  assert.strictEqual(R.paySummary(cache, { gradeRates: {} }, stateOf({ on: true, rate: 8 })).raised, null, '직급 비율을 모르면 null(한도 자체가 없음)');
});

/* bind — 가짜 host: ↑% 단추(data-act pay-raise)를 누르면 켜지고 비어 있으면 8% + 80,000 을 미리 넣어 저장, 칸(data-pay raiseRate·raiseFixed)은 change 때 저장·다시 그림 */
test('bind — ↑% 로 켜기/끄기(처음 켤 때 8% + 80,000), 정률·정액 칸 change 로 저장, 다른 창의 저장 반영', async () => {
  store = {};
  const handlers = {};
  let draws = 0; let changed = null;
  chrome.storage.onChanged.addListener = (fn) => { changed = fn; };
  const host = { addEventListener: (t, fn) => (handlers[t] = handlers[t] || []).push(fn), querySelector: () => null };
  const fire = (t, ev) => (handlers[t] || []).forEach((fn) => fn(ev));
  const el = (ds, value) => ({ dataset: ds, value, closest: (sel) => (sel === '[data-act^="pay-"]' && ds.act ? { dataset: ds } : null), dispatchEvent: (e) => fire(e.type, { target: el(ds, value) }) });
  const state = { payPlans: [] };
  PAY.bind(host, state, () => { draws++; });
  assert.deepStrictEqual(state.payRaise, { on: false, rate: null, fixed: null }, 'bind 가 기본값을 둠');
  fire('click', { target: el({ act: 'pay-raise' }), preventDefault() {} });
  await tick();
  assert.deepStrictEqual(state.payRaise, { on: true, rate: 8, fixed: 80000 });
  assert.deepStrictEqual(store.payRaise, { on: true, rate: 8, fixed: 80000 }, '저장');
  assert.strictEqual(draws, 1);
  fire('change', { target: el({ pay: 'raiseRate' }, '10') });
  fire('change', { target: el({ pay: 'raiseFixed' }, '50,000') });
  await tick();
  assert.deepStrictEqual(store.payRaise, { on: true, rate: 10, fixed: 50000 });
  assert.strictEqual(draws, 3);
  fire('keydown', { target: el({ pay: 'raiseRate' }, '12'), key: 'Enter', preventDefault() {} });   // Enter → change
  await tick();
  assert.strictEqual(store.payRaise.rate, 12);
  fire('change', { target: el({ pay: 'raiseRate' }, 'abc') });
  await tick();
  assert.strictEqual(store.payRaise.rate, null, '숫자가 아니면 비움');
  fire('click', { target: el({ act: 'pay-raise' }), preventDefault() {} });
  await tick();
  assert.deepStrictEqual(store.payRaise, { on: false, rate: null, fixed: 50000 }, '끄면 칸 값은 남음');
  fire('input', { target: el({ pay: 'raiseFixed' }, '1') });
  assert.strictEqual(state.payDraft, undefined, '인상 칸의 input 은 받기 예정 초안에 안 들어감');
  changed({ payRaise: { newValue: { on: true, rate: 5, fixed: 0 } } }, 'local');
  assert.deepStrictEqual(state.payRaise, { on: true, rate: 5, fixed: 0 }, '다른 창에서 바꾼 값');
});

(async () => {
  for (const [name, fn] of queue) { try { await fn(); n++; console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; } }
  console.log(`\n${n} passed, ${failed} failed`);
})();
