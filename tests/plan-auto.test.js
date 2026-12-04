/* lib/plan.js 의 인건비·간접비 "남은 잔액 모두 사용"(itemPlan · projectView, 설정 planAutoFull — 기본 켜짐)과
 * 비목 머리글 복사 단추의 YAML(yamlOf — 비목별 현재 사용 · 사용 예상 · 추가 집행 내역), 그리고 lib/render.js 과제집행비율 표에 그 줄·단추가 나오는지.
 * 2026-12-02 사용자 "인건비랑, 간접비는 예상 비용에 항상 예산잔액이 0을 되게끔 하고 옵션으로 하고 기본설정은 모두 사용하게끔" ·
 * "비목에 복사버튼하나 넣어주고 … 비목별로 현재 사용금액, 사용예상금액을 yaml 로 … 추가로 어떤 항목을 더 집행할지에 대한 내역도". 실행: node tests/plan-auto.test.js */
globalThis.self = globalThis;
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');
const root = path.join(__dirname, '..');
for (const f of ['lib/format.js', 'lib/settings.js', 'lib/plan.js', 'lib/render.js']) require(path.join(root, f));
const P = KRX_PLAN, R = KRX_RENDER;
P._now = () => new Date(2026, 11, 2);
let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

const item = (exp, bgt, appr, bal, extra) => Object.assign({ res: '정부', resCd: '10', exp, item: exp, bgt, appr, req: 0, bal, rate: bgt ? appr / bgt * 100 : null, excluded: false }, extra || {});
const project = () => ({
  prjNo: '2026-0064-01', prjNm: '시험 과제', rspr: '홍길동', stDt: '20260401', endDt: '20261231',
  budget: {
    items: [
      item('연구재료비', 1000000, 300000, 700000),
      item('학생인건비', 5000000, 4000000, 1000000),                       // 합계에 넣음 → 자동분이 합계에도
      item('간접비', 800000, 600000, 200000, { excluded: true }),           // 설정에서 제외 → 행에는 자동분, 합계에는 안 넣음
      item('연구수당', 400000, 0, 400000, { excluded: true }),             // 자동 대상 아님
      item('연구활동비', 600000, 100000, 450000, { req: 50000 })
    ],
    resCount: 1, bgtAmt: 7600000, apprAmt: 4400000, balAmt: 2150000, reqAmt: 50000,
    unbilled: 30000, pending: 80000, execAmt: 4480000, balAfter: 2120000, rateAll: 58.9
  }
});
const plans = () => ({ '2026-0064-01': {
  '10|연구재료비': [{ id: 'a1', name: '시약 "A"', qty: 2, unit: 100000, amt: 200000, ts: 1, by: '김' }],
  '10|학생인건비': [{ id: 'b1', name: '추가 채용', qty: 1, unit: 300000, amt: 300000, ts: 1 }],
  '10|없어진비목': [{ id: 'c1', name: '옛 항목', qty: 1, unit: 5000, amt: 5000, ts: 1 }]
} });

test('기본값: 설정 planAutoFull 켜짐', () => {
  assert.strictEqual(KRX_SETTINGS.DEFAULTS.planAutoFull, true);
});

test('인건비·간접비는 적어 둔 항목을 빼고 남은 잔액이 자동 — 예상 잔액 0, 그 밖의 비목·연구수당은 자동 없음', () => {
  const p = project(), pl = plans();
  const [mat, psn, ind, allow] = p.budget.items;
  const a = P.itemPlan(pl, p.prjNo, psn, {});
  assert.deepStrictEqual([a.isAuto, a.user, a.auto, a.sum], [true, 300000, 700000, 1000000]);
  assert.strictEqual(psn.bal - a.sum, 0);
  const b = P.itemPlan(pl, p.prjNo, ind, {});
  assert.deepStrictEqual([b.isAuto, b.auto, b.sum], [true, 200000, 200000]);
  assert.strictEqual(P.itemPlan(pl, p.prjNo, mat, {}).auto, 0);
  assert.strictEqual(P.itemPlan(pl, p.prjNo, allow, {}).isAuto, false);
});

test('적어 둔 항목이 잔액보다 크면 자동 0 (예상 잔액은 음수 그대로)', () => {
  const p = project(), pl = plans();
  pl[p.prjNo]['10|간접비'] = [{ id: 'd1', name: '큰 항목', qty: 1, unit: 250000, amt: 250000, ts: 1 }];
  const r = P.itemPlan(pl, p.prjNo, p.budget.items[2], {});
  assert.deepStrictEqual([r.auto, r.sum], [0, 250000]);
});

test('설정을 끄면(planAutoFull false) 자동 없음', () => {
  const p = project();
  const r = P.itemPlan(plans(), p.prjNo, p.budget.items[1], { planAutoFull: false });
  assert.deepStrictEqual([r.isAuto, r.auto, r.sum], [false, 0, 300000]);
});

test('과제 합계: 적어 둔 항목 전부 + 합계에 넣는 비목의 자동분만 (제외한 간접비 자동분은 뺌)', () => {
  const p = project();
  const v = P.projectView(plans(), p, {});
  assert.deepStrictEqual(v, { sum: 200000 + 300000 + 5000 + 700000, count: 3, auto: 700000 });
  assert.deepStrictEqual(P.projectView(plans(), p, { planAutoFull: false }), { sum: 505000, count: 3, auto: 0 });
  assert.deepStrictEqual(P.projectView({}, p, {}), { sum: 1000000, count: 0, auto: 1000000 });   // 항목이 없어도 인건비 잔액
});

test('YAML: 비목마다 현재사용·추가집행예상·사용예상·예상잔액과 추가 집행 항목, 제외 비목·표에 없는 비목·합계 — vendor/yaml 로 풀림', async () => {
  const p = project();
  const text = P.yamlOf(p, plans(), {});
  const Y = await import(pathToFileURL(path.join(root, 'vendor/yaml/index.js')).href);
  const o = Y.parse(text);
  assert.strictEqual(o.과제.과제번호, '2026-0064-01');
  assert.strictEqual(o.기준일, '2026-12-02');
  assert.strictEqual(o.인건비간접비잔액모두사용, true);
  assert.strictEqual(o.비목.length, 5);
  const by = Object.fromEntries(o.비목.map((x) => [x.비목, x]));
  assert.deepStrictEqual([by.연구재료비.현재사용, by.연구재료비.추가집행예상, by.연구재료비.사용예상, by.연구재료비.예상잔액], [300000, 200000, 500000, 500000]);
  assert.deepStrictEqual(by.연구재료비.추가집행[0], { 세목: '시약 "A"', 수량: 2, 단가: 100000, 금액: 200000, 작성: '김' });
  assert.strictEqual(by.학생인건비.예상잔액, 0);
  assert.deepStrictEqual(by.학생인건비.추가집행.map((e) => e.금액), [300000, 700000]);
  assert.ok(/자동/.test(by.학생인건비.추가집행[1].세목));
  assert.strictEqual(by.간접비.합계제외, true);
  assert.strictEqual(by.간접비.예상잔액, 0);
  assert.deepStrictEqual(by.연구수당.추가집행, []);
  assert.deepStrictEqual([by.연구활동비.현재사용, by.연구활동비.승인액, by.연구활동비.승인전], [150000, 100000, 50000]);
  assert.strictEqual(o.표에없는비목[0].비목, '없어진비목');
  assert.strictEqual(o.합계.현재사용, 4480000);
  assert.strictEqual(o.합계.추가집행예상, 1205000);
  assert.strictEqual(o.합계.예상잔액, 2120000 - 1205000);
});

test('표: 비목 머리글에 복사 단추(plan-yaml), 인건비 밑에 "남은 잔액 모두 사용" 자동 줄과 예상 반영, 과제 행의 예상 잔액', () => {
  const host = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, style: {}, dataset: {} };
  const p = project();
  const state = { data: { settings: {}, projects: [p], projectCount: 1 }, section: 'budget', view: 'project', expanded: new Set([p.prjNo]), plans: {}, planShown: new Set(), mode: 'popup' };
  R.render(host, state);
  const h = host.innerHTML;
  assert.ok(h.includes('data-act="plan-yaml"'), '복사 단추');
  assert.ok(h.includes('krext-bgt-auto') && h.includes('남은 잔액 모두 사용'), '자동 줄');
  assert.ok(/예상 1,120,000/.test(h), '과제 행 예상 잔액 (2,120,000 − 학생인건비 자동 1,000,000)');
  state.data.settings = { planAutoFull: false }; R.render(host, state);
  assert.ok(!host.innerHTML.includes('krext-bgt-auto'), '끄면 자동 줄 없음');
});

test('이월금(2026-12-04 "예산에 .. 올해 예산 이고, 예산잔액은 이월 포함 … 내용 복사할때도 이월금은 알 수 있게"): 표의 예산 칸은 올해 예산 + 밑에 +이월, 잔액·집행비율은 이월 포함 예산액 그대로, YAML 은 예산·이월·예산액', async () => {
  const p = project();
  const act = p.budget.items[4];   // 연구활동비 예산액 600,000 = 올해 450,000 + 이월 150,000
  Object.assign(act, { cary: 150000, inter: 0, calcBgt: 450000 });
  const host = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [], classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, style: {}, dataset: {} };
  const state = { data: { settings: {}, projects: [p], projectCount: 1 }, section: 'budget', view: 'project', expanded: new Set([p.prjNo]), plans: {}, planShown: new Set(), mode: 'popup' };
  R.render(host, state);
  const h = host.innerHTML;
  assert.ok(/<td class="krext-num">450,000<span class="krext-bgt-cary"[^>]*>\+이월 150,000<\/span><\/td><td class="krext-num">450,000<\/td>/.test(h), '연구활동비: 예산 칸 올해 450,000 + 이월, 잔액 칸은 ERP 잔액(이월 포함) 450,000');
  assert.ok(/<tr class="krext-bgt-total"><td>합계[^]*?<td class="krext-num" title="올해 예산 7,450,000 \+ 이월 150,000 = 예산액 7,600,000">7,450,000<span class="krext-bgt-cary"/.test(h), '합계 예산 칸도 올해 + 이월');
  assert.ok(!/학생인건비[^]*?5,000,000<span class="krext-bgt-cary"/.test(h.split('연구활동비')[0]), '이월 없는 비목에는 표시 없음');
  const Y = await import(pathToFileURL(path.join(root, 'vendor/yaml/index.js')).href);
  const o = Y.parse(P.yamlOf(p, plans(), {}));
  const by = Object.fromEntries(o.비목.map((x) => [x.비목, x]));
  assert.deepStrictEqual([by.연구활동비.예산, by.연구활동비.이월, by.연구활동비.예산액, by.연구활동비.예산잔액, by.연구활동비.집행비율], [450000, 150000, 600000, 450000, 25]);
  assert.deepStrictEqual([by.연구재료비.예산, '이월' in by.연구재료비, '예산액' in by.연구재료비], [1000000, false, false], '이월 없는 비목은 예산 하나');
  assert.deepStrictEqual([o.합계.예산, o.합계.이월, o.합계.예산액], [7450000, 150000, 7600000]);
});

(async () => {
  for (const [name, fn] of queue) {
    n++;
    try { await fn(); console.log(`ok ${n} - ${name}`); } catch (e) { failed++; console.log(`not ok ${n} - ${name}\n  ${e && e.stack || e}`); }
  }
  console.log(failed ? `\n${failed}/${n} 실패` : `\n${n}개 모두 통과`);
  process.exit(failed ? 1 : 0);
})();
