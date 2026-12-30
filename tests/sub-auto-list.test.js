/* 자동 청구 목록: 구독 줄 보존·오래된 처리 결과 분리·설정·텍스트 이스케이프.
 * 실행: node tests/sub-auto-list.test.js */
globalThis.self = globalThis;
const assert = require('assert');
require('../lib/format.js');
require('../lib/sub-auto-list.js');
const L = globalThis.KRX_SUB_LIST;
let passed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }
const history = (v) => Object.assign({ site: 'azure', label: 'Azure', prjNo: 'P1', card4: '5678', day: 9, amount: 100000, usedDate: '20261209', appr: 'A1', type: '연구실 운영비', ptcl: '구독료', ts: 100 }, v);
const state = (v) => Object.assign({
  subClaimHist: { 'azure|P1|5678|A1': history() }, subAuto: {}, prep: {},
  fetchSites: [{ id: 'azure', label: 'Microsoft Azure', kind: 'subscription' }],
  data: { projects: [{ prjNo: 'P1', prjNm: '개발 과제', cards: [] }] },
  subAutoSettings: { on: true, fetch: true, autoRefresh: true, refreshMinutes: 10 },
  llm: { ok: true, fetch: true },
}, v);

test('같은 가맹점·과제·카드·결제일의 별도 구독 줄을 합치지 않음', () => {
  const s = state({ subClaimHist: { a: history({ ref: 'ACCOUNT1-001' }), b: history({ appr: 'A2', ref: 'ACCOUNT2-001' }) } });
  const out = L.html(s);
  assert.strictEqual(L.count(s), 2);
  assert.strictEqual((out.match(/기준 저장됨/g) || []).length, 2);
  assert(out.includes('ACCOUNT1-001') && out.includes('ACCOUNT2-001'));
  assert(out.includes('매월 9일 ±2일') && out.includes('100,000원 ±20%'));
});
test('거래·과제가 현재 조회에서 없어도 기준은 남고 과제번호로 표시', () => {
  const s = state({ data: { projects: [] }, prep: {} });
  assert.strictEqual(L.count(s), 1);
  const out = L.html(s);
  assert(out.includes('P1') && out.includes('카드 **** 5678') && out.includes('2026-12-09'));
});
test('삭제된 가맹점·구독 아님·카드 없음은 기준에 남기고 제외 이유 표시', () => {
  const gone = state({ fetchSites: [] });
  assert.strictEqual(L.count(gone), 1);
  assert(L.html(gone).includes('자동 청구 제외: 가맹점 등록 없음'));
  const changed = state({ fetchSites: [{ id: 'azure', kind: 'other' }], subClaimHist: { a: history({ card4: '' }) } });
  const out = L.html(changed);
  assert.strictEqual(L.count(changed), 1);
  assert(out.includes('가맹점 종류가 구독이 아님') && out.includes('카드 정보 없음'));
});
test('실제 설정 끔·자동 갱신 끔·서버 연결 실패를 표시', () => {
  const out = L.html(state({ subAutoSettings: { on: false, fetch: false, autoRefresh: false } }));
  assert(out.includes('구독 자동 청구 꺼짐'));
  assert(out.includes('증빙 찾아오기 꺼짐 — 자동 청구도 실행되지 않습니다'));
  assert(out.includes('자동 갱신 꺼짐'));
  assert(L.html(state({ llm: { ok: false } })).includes('Help 서버 꺼짐'));
  assert(L.html(state({ llm: { ok: true, fetch: 'm', auth: 'login' } })).includes('Claude 로그인 필요'));
  assert(L.html(state({ subAutoSettings: undefined })).includes('자동 청구 설정 확인 중'));
});
test('다시 시도 단추: 찾아오기 단계·연결 대기만, 신청 단계에서 멈춘 것·이미 작성한 것은 없음', () => {
  const has = (r, prep) => L.html(state({ subAuto: { 'A1|5678': Object.assign({ site: 'azure', prjNo: 'P1', ts: 1 }, r) }, prep: prep || {} })).includes('prep-sub-retry');
  assert(has({ state: 'failed', stage: 'fetch' })); assert(has({ state: 'wait', wait: 'login' })); assert(has({ state: 'failed', retry: true, stage: '' }));
  assert(!has({ state: 'failed', retry: false })); assert(!has({ state: 'failed', stage: '' })); assert(!has({ state: 'skip' }));
  assert(!has({ state: 'wait' }, { 'A1|5678': { run: { state: 'saved' } } }));
});
test('제목 줄 B: 정상이면 숨김 · 로그인 필요면 붉은색 · 서버 꺼짐·모름은 흐린 B', () => {
  const b = (llm) => KRX_RENDER.llmSetupBtn({ llm }, {});
  assert.strictEqual(b({ ok: true, auth: 'ok' }), '');
  assert(b({ ok: true, auth: 'login' }).includes('krext-btn-login') && b({ ok: true, auth: 'login' }).endsWith('>B</button>'));
  for (const l of [{ ok: false }, { ok: true }]) assert(b(l).endsWith('>B</button>') && !b(l).includes('krext-btn-login'));
});
test('수동 신청 뒤 남은 skip·다른 카드 실패를 구독 기준 상태와 섞지 않음', () => {
  const out = L.html(state({ subAuto: {
    'A1|5678': { site: 'azure', prjNo: 'P1', state: 'skip', msg: '지난 청구 없음', ts: 100 },
    'OTHER|9999': { site: 'azure', prjNo: 'P1', state: 'failed', msg: '증빙 없음', ts: 200 },
  } }));
  const hist = out.split('최근 처리 기록')[0], runs = out.slice(out.indexOf('최근 처리 기록'));
  assert(hist.includes('기준 저장됨') && !hist.includes('지난 청구 없음') && !hist.includes('증빙 없음'));
  assert(runs.includes('자동 안 함') && runs.includes('자동 청구 멈춤'));
  assert(runs.indexOf('OTHER') < runs.indexOf('승인번호 A1'));
});
test('최근 기록은 최신 20건과 생략 개수를 알 수 있게 표시', () => {
  const subAuto = {};
  for (let i = 1; i <= 22; i++) subAuto[`A${i}|5678`] = { state: 'done', ts: i, msg: `처리-${i}-끝` };
  const out = L.html(state({ subAuto }));
  assert(out.includes('전체 22건 중 최근 20건'));
  assert(out.includes('처리-22-끝') && out.includes('처리-3-끝'));
  assert(!out.includes('처리-2-끝') && !out.includes('처리-1-끝'));
});
test('같은 거래가 나중에 신청 완료되면 현재 상태를 우선 표시하고 당시 자동 판단은 보존', () => {
  const s = state({
    subAuto: {
      'APPLIED|5678': { site: 'azure', state: 'skip', msg: '지난 청구 없음', ts: 6 },
      'RECOVERED|5678': { site: 'azure', state: 'failed', msg: '증빙 없음', ts: 5 },
      'SAVED|5678': { site: 'azure', state: 'failed', msg: '서버 연결 실패', ts: 4 },
      'RUNNING|5678': { site: 'azure', state: 'skip', msg: '직접 확인 필요', ts: 3 },
      'UNMATCHED|5678': { site: 'azure', state: 'skip', msg: '다른 거래', ts: 2 },
      'DONE|5678': { site: 'azure', state: 'done', msg: '자동으로 신청됨', ts: 1 },
    },
    prep: {
      'APPLIED|5678': { run: { state: 'applied', reqNo: 'R-MANUAL' } },
      'RECOVERED|5678': { run: { state: 'applied' } },
      'SAVED|5678': { run: { state: 'saved' } },
      'RUNNING|5678': { run: { state: 'running' } },
      'UNMATCHED|9999': { run: { state: 'applied' } },
      'DONE|5678': { run: { state: 'applied' } },
    },
  });
  const before = JSON.stringify(s), out = L.html(s);
  const rows = Array.from(out.matchAll(/<tr>([\s\S]*?)<\/tr>/g), (m) => m[1]);
  const row = (approval) => rows.find((r) => r.includes(`승인번호 ${approval} ·`));
  const status = (approval) => /class="krext-sublist-status[^\"]*">([^<]*)<\/span>/.exec(row(approval))[1];
  assert.strictEqual(status('APPLIED'), '신청 완료');
  assert(row('APPLIED').includes('당시 자동 안 함: 지난 청구 없음') && row('APPLIED').includes('청구번호 R-MANUAL'));
  assert.strictEqual(status('RECOVERED'), '신청 완료');
  assert(row('RECOVERED').includes('당시 자동 청구 멈춤: 증빙 없음'));
  assert(!row('RECOVERED').includes('krext-sublist-status krext-err'));
  assert.strictEqual(status('SAVED'), '자동 청구 멈춤', '임시저장만으로 신청 완료 표시 금지');
  assert.strictEqual(status('RUNNING'), '자동 안 함', '진행 중인 신청을 완료로 표시 금지');
  assert.strictEqual(status('UNMATCHED'), '자동 안 함', '승인번호가 같아도 카드가 다른 기록은 적용 금지');
  assert.strictEqual(status('DONE'), '자동 청구 완료', '자동 완료 상태는 그대로');
  assert.strictEqual(JSON.stringify(s), before, '실제 자동 처리와 신청 기록은 변경하지 않음');
});
test('저장된 텍스트는 HTML로 실행되지 않으며 링크를 만들지 않음', () => {
  const bad = '<img src=x onerror="alert(1)">&';
  const out = L.html(state({
    fetchSites: [{ id: 'azure', label: bad, kind: 'subscription' }],
    subClaimHist: { a: history({ ptcl: bad, ref: bad }) },
    data: { projects: [{ prjNo: 'P1', alias: bad }] },
    subAuto: { [`${bad}|5678`]: { site: 'azure', state: 'failed', msg: bad, reqNo: bad } },
  }));
  assert(!out.includes('<img') && !out.includes('<a '));
  assert(out.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;'));
});
test('잘못된 저장값을 세지 않고 빈 목록에 최초 신청 안내', () => {
  const s = state({ subClaimHist: { a: null, b: [], c: 'bad', d: {}, e: { site: 'azure', prjNo: 'P1' } }, subAuto: null });
  assert.strictEqual(L.count(s), 0);
  const out = L.html(s);
  assert(out.includes('처음 한 번 작성＋신청을 완료하면'));
  assert(!out.includes('NaN') && !out.includes('undefined'));
  assert.strictEqual(L.count(), 0);
  assert(L.html().includes('저장된 구독 기준이 없습니다'));
});
/* 실제 패널 바인딩과 렌더러도 실행한다. Chrome 저장소만 메모리로 대체하며
 * runtime 호출은 기록만 해서 청구나 ERP 작업을 요청하지 않았는지도 확인한다. */
let local = {}, synced = {}, listeners = [], sent = [];
const copy = (v) => JSON.parse(JSON.stringify(v));
const areaStore = (getStore) => ({
  get: async (keys) => {
    const source = getStore(), out = {};
    for (const key of Array.isArray(keys) ? keys : [keys]) if (key in source) out[key] = copy(source[key]);
    return out;
  },
  set: async (v) => Object.assign(getStore(), copy(v)),
});
globalThis.chrome = {
  storage: {
    local: areaStore(() => local), sync: areaStore(() => synced),
    onChanged: { addListener: (fn) => listeners.push(fn) },
  },
  runtime: { sendMessage: async (msg) => { sent.push(msg); return { ok: true }; } },
};
require('../lib/settings.js');
require('../lib/fetch-sites.js');
require('../lib/prep.js');
require('../lib/render.js');
const host = () => ({
  innerHTML: '', classList: { toggle() {} }, addEventListener() {},
  querySelector: () => null, querySelectorAll: () => [], contains: () => false,
});
const settle = () => new Promise((resolve) => setImmediate(resolve));
const emit = (changes, area = 'local') => listeners.forEach((fn) => fn(changes, area));

test('PREP 바인딩: sync 설정과 로컬 구독 기준을 처음 읽고 변경 이벤트로 즉시 반영', async () => {
  const initial = state();
  local = { subClaimHist: initial.subClaimHist, subAuto: {}, fetchSites: initial.fetchSites, llmStatus: initial.llm };
  synced = { settings: { help: { subAuto: false, fetch: true }, autoRefresh: false, refreshMinutes: 7 } };
  listeners = []; sent = [];
  const s = { data: { projects: [] } };
  let draws = 0;
  KRX_PREP.bind(host(), s, () => draws++);
  await settle();
  assert.strictEqual(L.count(s), 1);
  assert.strictEqual(s.fetchSites[0].id, 'azure');
  assert.deepStrictEqual(s.subAutoSettings, { on: false, fetch: true, autoRefresh: false, refreshMinutes: 7 });
  assert(L.html(s).includes('구독 자동 청구 꺼짐'));
  const before = draws;
  const next = { a: history(), b: history({ appr: 'A2' }) };
  emit({ subClaimHist: { newValue: next }, subAuto: { newValue: { 'A2|5678': { state: 'running', msg: '서류 찾는 중' } } } });
  assert.strictEqual(L.count(s), 2);
  assert(draws > before && L.html(s).includes('서류 찾는 중'));
  emit({ subClaimHist: { newValue: {} } }, 'sync');
  assert.strictEqual(L.count(s), 2, '구독 기록은 local 영역의 변경만 반영');
  emit({ settings: { newValue: { help: { subAuto: true, fetch: false }, autoRefresh: true, refreshMinutes: 3 } } }, 'sync');
  assert.deepStrictEqual(s.subAutoSettings, { on: true, fetch: false, autoRefresh: true, refreshMinutes: 3 }, '실제 설정 저장은 sync 영역');
  assert(L.html(s).includes('증빙 찾아오기 꺼짐'));
  emit({ settings: { newValue: { help: { subAuto: false }, refreshMinutes: 2 } } }, 'local');
  assert.strictEqual(s.subAutoSettings.on, false, 'sync 사용 불가시 local 설정 변경도 반영');
  emit({ subClaimHist: {} });
  assert.strictEqual(L.count(s), 0, '저장소에서 구독 기준이 제거되면 목록도 비움');
  assert.deepStrictEqual(sent, [], '목록 로드와 변경 표시만으로 ERP 작업을 요청하지 않음');
});

test('실제 렌더러: eClass·팝업의 기본 현황에서 이름 있는 자동 청구 목록 링크 제공', () => {
  for (const mode of ['inline', 'popup']) {
    const s = state({ mode, section: 'cards', expanded: new Set(), data: { settings: {}, projects: [], totalCount: 0, totalAmount: 0 } });
    const el = host();
    KRX_RENDER.render(el, s);
    const links = Array.from(el.innerHTML.matchAll(/<a\b[^>]*data-section="sub-auto"[^>]*>([\s\S]*?)<\/a>/g), (m) => m[1].replace(/<[^>]+>/g, ''));
    assert(links.length && links.every((label) => label.includes('자동 청구')), `${mode}의 구독 목록 링크는 읽을 수 있는 이름이 필요`);
    assert.strictEqual(KRX_RENDER.secOf('sub-auto'), 'sub-auto');
    s.section = KRX_RENDER.secOf('sub-auto');
    KRX_RENDER.render(el, s);
    assert(el.innerHTML.includes('krext-sublist-history') && el.innerHTML.includes('Microsoft Azure'));
    assert(!el.innerHTML.includes('krext-cols'), '자동 청구 목록은 전체 본문에 표시');
  }
});

test('실제 렌더러: ERP 로그인 필요·조회 데이터가 없어도 저장된 자동 청구 기준 열기', () => {
  for (const data of [null, { loginRequired: true, projects: [], totalCount: 0 }]) {
    const s = state({ section: 'sub-auto', mode: 'popup', expanded: new Set(), data });
    const el = host();
    KRX_RENDER.render(el, s);
    assert(el.innerHTML.includes('저장된 구독 기준 1건'));
    assert(el.innerHTML.includes('카드 **** 5678') && el.innerHTML.includes('P1'));
    if (data) assert(el.innerHTML.includes('R&amp;D ERP 로그인이 필요합니다'));
  }
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log('ok  ', name); }
    catch (e) { console.error('FAIL', name, e.stack); process.exitCode = 1; }
  }
  console.log(`\n${passed} passed, ${queue.length - passed} failed`);
})();
