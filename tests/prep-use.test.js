/* 청구 준비의 "지출 내용" (2026-11-04 사용자 "지출 내용을 선택하면 세세목이 반영") — 설정 claimHelper.expenseUses("지출 내용=청구종류")를 고르면 그 청구종류(세세목)가 같이 들어간다.
 * lib/prep.js(parseUses · pickLabelOf · change → prepSetUse), lib/prep-store.js(setUse · setType 이 어긋난 내용을 지움), lib/render.js(지출 내용 select), lib/settings.js(기본 목록).
 * chrome 은 가짜. 실행: node tests/prep-use.test.js */
globalThis.self = globalThis;
const path = require('path');
const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const root = path.join(__dirname, '..');

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

let store = {};
const sent = [];
globalThis.chrome = {
  storage: { local: {
    get: async (k) => { const out = {}; for (const x of [].concat(k)) if (x in store) out[x] = JSON.parse(JSON.stringify(store[x])); return out; },
    set: async (o) => { for (const [k, v] of Object.entries(o)) store[k] = JSON.parse(JSON.stringify(v)); },
  }, onChanged: { addListener() {} } },
  runtime: { sendMessage: (m) => { sent.push(m); return Promise.resolve(m.type === 'prepSetUse' ? { ok: true, entry: { type: m.typeValue, use: m.value, useType: m.typeValue } } : { ok: true }); } },
};
require(path.join(root, 'lib/settings.js'));
require(path.join(root, 'lib/format.js'));
require(path.join(root, 'lib/prep.js'));
require(path.join(root, 'lib/render.js'));
vm.runInThisContext(fs.readFileSync(path.join(root, 'lib/prep-store.js'), 'utf8'), { filename: 'lib/prep-store.js' });
const P = KRX_PREP, S = KRX_PREP_STORE, R = KRX_RENDER, D = KRX_SETTINGS.DEFAULTS.claimHelper;
const PICKS = P.parsePicks(D.quickPicks), USES = P.parseUses(D.expenseUses);
const KEY = '39202010|4126', META = { appr: '39202010', card4: '4126', prjNo: '2026-0063-01', shop: '주식회사 인프랩', amount: 43560 };

test('기본 지출 내용은 모두 기본 청구종류 목록의 항목을 가리킴 — 컨퍼런스·교육은 연구인력 지원비', () => {
  assert.ok(USES.length >= 10);
  for (const u of USES) assert.ok(PICKS.some((p) => p.label === P.pickLabelOf(PICKS, u.type)), `${u.name} → ${u.type}`);
  const to = (name) => P.pickLabelOf(PICKS, P.useOf(USES, name).type);
  assert.strictEqual(to('학회·컨퍼런스·세미나 등록비'), '연구인력 지원비');
  assert.strictEqual(to('교육·온라인 강의 수강료'), '연구인력 지원비');
  assert.strictEqual(to('회의 식사'), '식사비');
  assert.strictEqual(to('인쇄·제본'), '연구활동비 기타비용');
});
test('parseUses: "내용=청구종류", 주석·빈 줄·겹치는 이름은 뺌 · pickLabelOf: 띄어쓰기 무시 → 세목 항목명 → 그대로', () => {
  assert.deepStrictEqual(P.parseUses(['# 주석', '', ' 교육 = 연구인력지원비 ', '교육=회의비', '이름만']), [{ name: '교육', type: '연구인력지원비' }, { name: '이름만', type: '' }]);
  assert.deepStrictEqual(P.parseUses('a=b\r\nc=d'), [{ name: 'a', type: 'b' }, { name: 'c', type: 'd' }]);
  assert.strictEqual(P.pickLabelOf(PICKS, '연구인력지원비'), '연구인력 지원비');
  assert.strictEqual(P.pickLabelOf(PICKS, '외부 전문기술'), '외부전문가 활용비', '세목 항목명으로');
  assert.strictEqual(P.pickLabelOf(PICKS, '없는 항목'), '없는 항목');
  assert.strictEqual(P.pickLabelOf(PICKS, ''), '');
});
test('setUse: 내용 + 그 청구종류(사용자 선택), 다른 청구종류로 바꾸면 내용을 지우고 같은 것이면 둠, 빈 값은 내용만 지움', async () => {
  store = {};
  let e = await S.setUse(KEY, META, '교육·온라인 강의 수강료', '연구인력 지원비');
  assert.deepStrictEqual([e.use, e.useType, e.type, e.typeBy], ['교육·온라인 강의 수강료', '연구인력 지원비', '연구인력 지원비', 'user']);
  e = await S.setType(KEY, META, '연구인력 지원비');
  assert.strictEqual(e.use, '교육·온라인 강의 수강료', '같은 청구종류면 내용 유지');
  e = await S.setType(KEY, META, '연구활동비 기타비용');
  assert.ok(!('use' in e) && !('useType' in e), '다른 청구종류 → 내용 지움');
  await S.setUse(KEY, META, '인쇄·제본', '연구활동비 기타비용');
  e = await S.setUse(KEY, META, '', '');
  assert.ok(!('use' in e)); assert.strictEqual(e.type, '연구활동비 기타비용', '청구종류는 그대로');
  store = {};
  e = await S.setUse(KEY, META, '목록에 없는 내용', '');
  assert.deepStrictEqual([e.use, e.useType, e.type], ['목록에 없는 내용', '', ''], '청구종류 없는 내용도 남김(빈 항목으로 지우지 않음)');
});
test('setUse 는 Claude 가 고른 청구종류(typeAuto)를 사용자 선택으로 바꿈', async () => {
  store = { claimPrep: { [KEY]: Object.assign({ key: KEY, type: '연구활동비 기타비용', typeBy: 'auto', typeAuto: { why: '강의', ts: 1, sig: 's' }, ptcl: '', files: [], ts: 1 }, META) } };
  const e = await S.setUse(KEY, META, '교육·온라인 강의 수강료', '연구인력 지원비');
  assert.strictEqual(e.type, '연구인력 지원비'); assert.strictEqual(e.typeBy, 'user'); assert.ok(!e.typeAuto);
});
test('패널: 지출 내용 select 를 바꾸면 그 청구종류 표시이름을 같이 보냄 (prepSetUse → 자동 분류)', async () => {
  sent.length = 0;
  const handlers = [];
  const host = { addEventListener: (t, fn) => { if (t === 'change') handlers.push(fn); }, querySelector: () => null, querySelectorAll: () => [] };
  const state = { data: { settings: { quickPicks: D.quickPicks, expenseUses: D.expenseUses } } };
  P.bind(host, state, () => {});
  const row = { dataset: { prepKey: KEY, prepMeta: JSON.stringify(META) } };
  const fire = (value) => handlers.forEach((fn) => fn({ target: { value, dataset: { prepUse: KEY }, closest: (s) => (s === '[data-prep-key]' ? row : null) } }));
  fire('학회·컨퍼런스·세미나 등록비');
  await new Promise((r) => setTimeout(r, 20));
  const m = sent.find((x) => x.type === 'prepSetUse');
  assert.deepStrictEqual({ key: m.key, value: m.value, typeValue: m.typeValue }, { key: KEY, value: '학회·컨퍼런스·세미나 등록비', typeValue: '연구인력 지원비' });
  assert.ok(sent.some((x) => x.type === 'prepAuto' && x.key === KEY), '청구내역은 새 청구종류로 다시');
  assert.strictEqual(state.prep[KEY].type, '연구인력 지원비');
});
test('카드: 지출 내용 select 가 청구종류 앞에, 청구종류별 묶음 · 고른 내용 표시(청구종류가 같을 때만)', () => {
  const ctx = { picks: PICKS, uses: USES };
  const html = (e) => R.prepFieldsHtml(KEY, META, { prep: e ? { [KEY]: e } : {} }, ctx);
  const h0 = html(null);
  assert.ok(h0.indexOf('data-prep-use=') >= 0 && h0.indexOf('data-prep-use=') < h0.indexOf('data-prep-type='), '지출 내용이 청구종류 앞');
  assert.ok(/<optgroup label="연구인력 지원비"><option value="학회·컨퍼런스·세미나 등록비">/.test(h0), h0.slice(0, 400));
  const h1 = html({ type: '연구인력 지원비', typeBy: 'user', use: '교육·온라인 강의 수강료', useType: '연구인력 지원비', ptcl: '', files: [] });
  assert.ok(h1.includes('<option value="교육·온라인 강의 수강료" selected>'));
  assert.ok(h1.includes('<option value="연구인력 지원비" selected>'), '청구종류 칸도 반영');
  const h2 = html({ type: '회의비', use: '교육·온라인 강의 수강료', useType: '연구인력 지원비', ptcl: '', files: [] });
  assert.ok(!/<option value="교육·온라인 강의 수강료" selected>/.test(h2), '청구종류가 다르면 내용 표시 안 함');
  assert.ok(!R.prepFieldsHtml(KEY, META, { prep: {} }, { picks: PICKS, uses: [] }).includes('data-prep-use='), '목록이 비면 칸 없음');
});
test('카드: 파일 칩의 종류 = 인보이스·거래명세서·공문·기타 + 고른 지출 내용의 서류, 안 골랐으면 모든 서류 · 지금 종류는 목록에 없어도 남김 (2026-11-04)', () => {
  const ctx = { picks: PICKS, uses: USES, kindsFor: (use) => KRX_SETTINGS.attachKindsFor(D.attachKinds, D.expenseUses, use) };
  const opts = (e) => { const h = R.prepFieldsHtml(KEY, META, { prep: { [KEY]: e } }, ctx); const m = /data-prep-fkind=[^>]*>(.*?)<\/select>/.exec(h); return m ? Array.from(m[1].matchAll(/<option value="([^"]*)"/g), (x) => x[1]).filter(Boolean) : null; };
  const file = (kind) => [{ id: 'f1', name: 'a.png', size: 10, kind }];
  assert.deepStrictEqual(opts({ type: '연구활동비 기타비용', use: '표준·규격 문서 구매', useType: '연구활동비 기타비용', files: file('') }), ['인보이스', '거래명세서', '공문', '구매품', '견적서', '기타']);
  assert.deepStrictEqual(opts({ type: '연구인력 지원비', use: '교육·온라인 강의 수강료', useType: '연구인력 지원비', files: file('') }), ['인보이스', '거래명세서', '공문', '견적서', '수강증', '강의내용', '수료증', '기타']);
  assert.ok(opts({ type: '', files: file('') }).includes('구매품') && opts({ type: '', files: file('') }).includes('수강증'), '안 골랐으면 모든 서류');
  assert.deepStrictEqual(opts({ type: '연구활동비 기타비용', use: '표준·규격 문서 구매', useType: '연구활동비 기타비용', files: file('수강증') }).slice(-1), ['수강증'], '이미 고른 종류는 남김');
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); n++; console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; }
  }
  console.log(`\n${n} passed, ${failed} failed`);
})();
