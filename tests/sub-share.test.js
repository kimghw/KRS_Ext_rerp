/* 구독 청구 틀의 깃 공유(lib/sub-share.js — 저장소의 shared/sub-claims.json, 2026-12-22 사용자 "자동으로 영수증을 처리 하는 건은 깃에 같이 공유 … 구독 서비스에 한해서" → 청구 틀만) ·
 * 받은 틀로 청구 준비 채우기(lib/sub-auto.js prefill) · 보완요청 목록 가리기(lib/rnd-api.js scopeSupplements, 같은 날 "책임자가 아니면 내가 신청/작성한 지출이 아닌 경우 보이지 않게").
 * 파일에 과제번호·카드·금액·승인번호·청구서 번호가 들어가지 않는지, 구독만 올리는지, 저장소의 다른 가맹점 틀을 지우지 않는지. 실행: node tests/sub-share.test.js */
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
}, sync: { get: async () => ({}), set: async () => {} }, onChanged: { addListener: () => {} } }, runtime: { lastError: null } };
for (const f of ['lib/format.js', 'lib/settings.js', 'lib/rnd-api.js', 'lib/fetch-sites.js', 'lib/sub-share.js']) vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const calls = [];
const prepOf = (key, meta) => { const m = store.claimPrep || (store.claimPrep = {}); return m[key] || (m[key] = Object.assign({ key, files: [], type: '', ptcl: '' }, meta)); };
globalThis.KRX_PREP_STORE = {
  setUse: async (key, meta, use, type) => { const e = prepOf(key, meta); e.use = use; e.type = type; e.typeBy = 'user'; calls.push(`use ${use}=${type}`); },
  setType: async (key, meta, type) => { const e = prepOf(key, meta); e.type = type; e.typeBy = 'user'; calls.push(`type ${type}`); },
  setPtcl: async (key, meta, text) => { const e = prepOf(key, meta); e.ptcl = text; e.ptclBy = 'user'; calls.push(`ptcl ${text}`); },
};
globalThis.KRX_PREP_FETCH = { start: async () => { calls.push('fetch'); return { ok: false }; } };
vm.runInThisContext(fs.readFileSync(path.join(root, 'lib/sub-auto.js'), 'utf8'), { filename: 'lib/sub-auto.js' });
const S = KRX_SUB_SHARE, A = KRX_SUB_AUTO;

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

const GPT = { id: 's-gpt', label: 'ChatGPT', match: 'openai', url: 'https://chatgpt.com/', kind: 'subscription', docs: [] };
const INF = { id: 's-inf', label: '인프런', match: '인프랩', url: 'https://www.inflearn.com/', kind: 'lecture', docs: [] };
const line = (o) => Object.assign({ site: 's-gpt', label: 'ChatGPT', prjNo: 'P2026-001', card4: '1234', day: 5, appr: '77778888', amount: 31900, usedDate: '20261105', time: '101500', ref: 'ABCD1234-0019',
  type: '소프트웨어 사용료', use: 'AI 구독', ptcl: '2026년 11월 ChatGPT 구독료', reqNo: '41', ts: 200 }, o || {});

test('파일에는 구독 가맹점의 청구 틀만 — 과제번호·카드·금액·승인번호·청구서 번호 없음', () => {
  const hist = { 's-gpt|P2026-001|1234|77778888': line(), 's-inf|P2026-001|1234|1': line({ site: 's-inf', type: '교육훈련비', ptcl: '강의', appr: '1' }) };
  const items = S.build(hist, [GPT, INF], []);
  assert.strictEqual(items.length, 1, '구독만');
  const text = S.textOf(items), j = JSON.parse(text);
  assert.strictEqual(j.kind, 'subClaims');
  assert.deepStrictEqual(Object.keys(j.items[0]).sort(), ['at', 'label', 'match', 'type', 'use']);
  assert.deepStrictEqual(j.items[0], { label: 'ChatGPT', match: 'openai', type: '소프트웨어 사용료', use: 'AI 구독', at: 200 });
  for (const bad of ['구독료', '"ptcl"', 'P2026-001', '1234', '77778888', '31900', 'ABCD1234', '20261105', '"reqNo"', '"day"']) assert.ok(!text.includes(bad), `${bad} 가 들어감`);
  assert.deepStrictEqual(S.parse(text).items, items);
  assert.strictEqual(S.parse(JSON.stringify({ kind: 'subClaims', items: [{ label: 'ChatGPT', match: 'openai', type: 'T', ptcl: '연구 내용' }] })).items[0].ptcl, undefined, '옛 파일의 청구내역도 버림');
  assert.strictEqual(S.parse('{"kind":"fetchSites","sites":[]}'), null);
});
test('가맹점마다 가장 최근 줄 하나 · 저장소의 다른 가맹점 틀은 남기고 같은 가맹점은 나중 것', () => {
  const hist = { a: line({ ts: 100, ptcl: '옛 글' }), b: line({ ts: 300, use: '새 내용', card4: '9999' }) };
  const keep = [{ label: 'Claude', match: 'anthropic', type: '소프트웨어 사용료', use: '', ptcl: 'Claude 구독료', ym: '202610', at: 50 },
    { label: 'ChatGPT', match: 'openai', type: '옛 종류', use: '', ptcl: '', ym: '202601', at: 10 }];
  const items = S.build(hist, [GPT], keep);
  assert.deepStrictEqual(items.map((x) => x.label), ['ChatGPT', 'Claude']);
  assert.strictEqual(items[0].use, '새 내용');
  const newer = S.build(hist, [GPT], [Object.assign({}, keep[1], { at: 999 })]);
  assert.strictEqual(newer[0].type, '옛 종류', '저장소 쪽이 나중이면 그것');
  assert.strictEqual(S.pick(items, { label: 'OpenAI', match: 'OPENAI, chatgpt' }).use, '새 내용');
  assert.strictEqual(S.pick(items, { label: 'GitHub', match: 'github' }), null);
});
test('받은 틀로 청구 준비 채우기: 지난 청구가 없는 구독 거래 — 자동 신청·찾아오기는 하지 않음', async () => {
  store = { fetchSites: [GPT], claimPrep: {}, subAuto: {}, subClaimHist: {} };
  calls.length = 0;
  const items = S.build({ a: line() }, [GPT], []);
  let ran = 0;
  A.init({ prepRun: async () => { ran++; return { ok: true }; }, shared: async (site) => S.pick(items, site), fetchCards: async () => [] });
  const data = { myNames: ['김가나'], projects: [{ prjNo: 'P2026-777', cards: [{ apprNo: '11112222', cardNo: '5555-0000-0000-4321', shop: 'OPENAI *CHATGPT SUBSCR', amount: 32500, usedDate: '20261205', usedTime: '101600', user: '김가나' }] }] };
  await A.scan(data);
  const key = Object.keys(store.claimPrep)[0];
  assert.deepStrictEqual(calls, ['use AI 구독=소프트웨어 사용료'], '청구내역은 비워 둠 — LLM 이나 직접');
  assert.strictEqual(ran, 0, '자동 신청 없음');
  const st = store.subAuto[key];
  assert.strictEqual(st.state, 'skip');
  assert.ok(/지난 청구가 없음/.test(st.msg) && /깃 공유 청구 틀/.test(st.msg), st.msg);
  await A.scan(data);   // 다시 조회해도 사용자가 고른 것으로 남아 다시 쓰지 않음
  assert.strictEqual(calls.length, 1);
  store.claimPrep = {}; store.subAuto = {}; calls.length = 0;
  A.init({ prepRun: async () => ({ ok: true }), shared: async () => null });
  await A.scan(data);
  assert.deepStrictEqual(calls, []);
  assert.ok(!/깃 공유/.test(Object.values(store.subAuto)[0].msg));
});
test('보완요청 목록: 책임자인 과제는 남이 올린 건도, 아니면 내가 올린 건만', () => {
  const sup = { ts: 1, items: [
    { docNo: 'A', prjRspr: '김가나', draftUser: '박다라' },   // 내가 책임자 — 남이 올림 → 보임
    { docNo: 'B', prjRspr: '이마바', draftUser: '김가나' },   // 내가 올림 → 보임
    { docNo: 'C', prjRspr: '이마바', draftUser: '박다라' },   // 책임자도 신청자도 아님 → 숨김
    { docNo: 'D', prjRspr: '이마바', draftUser: '' },         // 신청자를 모름 → 보임
  ] };
  const r = KRX_API.scopeSupplements(sup, ['김가나']);
  assert.deepStrictEqual(r.items.map((x) => x.docNo), ['A', 'B', 'D']);
  assert.strictEqual(r.hidden, 1);
  assert.deepStrictEqual([r.items[0].mine, r.items[0].lead, r.items[1].mine, r.items[1].lead], [false, true, true, false]);
  assert.strictEqual(KRX_API.scopeSupplements(sup, []), sup, '내 이름을 모르면 그대로');
  assert.strictEqual(sup.items.length, 4, '원본은 그대로');
});
test('배선: 백그라운드·서버·설정 페이지', () => {
  const bg = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
  assert.ok(bg.includes("'lib/sub-share.js'") && /shared: subShared/.test(bg) && /async function subShared\(/.test(bg));
  const sv = fs.readFileSync(path.join(root, 'help-server/server.js'), 'utf8');
  assert.ok(sv.includes("'/git/share-sub'"));
  assert.ok(/^shared\/[\w.-]+\.json$/.test(S.FILE));
  assert.ok(fs.readFileSync(path.join(root, 'options/options.html'), 'utf8').includes('lib/sub-share.js'));
  assert.ok(fs.readFileSync(path.join(root, 'options/options.js'), 'utf8').includes("'/git/share-sub'"));
  assert.ok(require(path.join(root, 'lib/sub-share.js')).KRX_SUB_SHARE || KRX_SUB_SHARE, '서버의 require');
});

test('깃에 올리는 가맹점 메모에 섞인 청구서·영수증·인보이스 번호는 가림', () => {
  const t = KRX_SITES.gitText([Object.assign({}, GPT, { hint: '청구서 ABCD1234-0001 참고', howto: '영수증 1234-5678-0001, 인보이스 G100000001 → /settings/billing 2026-12-24' })]);
  assert.ok(!/ABCD1234-0001|1234-5678-0001|G100000001/.test(t) && t.includes('/settings/billing 2026-12-24'), t);
});
(async () => {
  for (const [name, fn] of queue) { n++; try { await fn(); console.log(`ok ${n} - ${name}`); } catch (e) { failed++; console.log(`not ok ${n} - ${name}\n  ${(e && e.stack) || e}`); } }
  console.log(`\n${n - failed}/${n} passed`);
  process.exit(failed ? 1 : 0);
})();
