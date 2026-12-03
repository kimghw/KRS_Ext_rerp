/* lib/rnd-api.js collect() — 카드 미청구 목록에서 취소쌍(같은 카드·일시·금액의 승인 + 승인취소)도, 짝 없는 승인취소(마이너스)도 뺀다 (2026-12-03 사용자 "사용액이 -(마이너스) 인건 아에 안보이게").
 * 사용일자 조회 시작은 기본 3개월 전 (2026-11-26 사용자 "카드 취소된 경우는 더이상 표기되지 않아도 될거 같은데 그리고 3개월 지난 것은 안보이게").
 * 가짜 chrome.storage · 가짜 fetch(R&D ERP .jct 규약)로 collect() 를 끝까지 돌린다. 네트워크 없음. 실행: node tests/rnd-api-cancel.test.js */
globalThis.self = globalThis;
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');

const mem = {};
const area = {
  get: async (keys) => { const ks = keys == null ? Object.keys(mem) : [].concat(keys); const o = {}; for (const k of ks) if (k in mem) o[k] = mem[k]; return o; },
  set: async (obj) => { Object.assign(mem, obj); },
  remove: async (keys) => { for (const k of [].concat(keys)) delete mem[k]; }
};
globalThis.chrome = { storage: { local: area, sync: area }, runtime: { lastError: null } };

for (const f of ['lib/format.js', 'lib/settings.js', 'lib/rnd-api.js']) require(path.join(root, f));
const API = KRX_API, F = KRX_FMT;

let n = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); n++; console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; } };

const calls = [];
function fakeFetch(routes) {
  return async (url, init) => {
    const service = (/\/([^/]+)\.jct$/.exec(String(url)) || [])[1] || '';
    let input = {};
    try { input = JSON.parse(decodeURIComponent(decodeURIComponent(String((init && init.body) || '').replace(/^_JSON_=/, '')))); } catch (e) {}
    calls.push({ service, input });
    const r = routes[service];
    const data = typeof r === 'function' ? r(input) : (r || { REC: [] });
    const buf = Buffer.from(JSON.stringify(Object.assign({ COMMON_HEAD: { ERROR: false } }, data)), 'utf8');
    return { status: 200, headers: { get: (k) => (/content-type/i.test(k) ? 'application/json;charset=UTF-8' : null) },
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
  };
}
const prj = (no) => ({ PRJ_NO: no, PRJ_NM: '과제 ' + no, PRJ_RSPR_EMP_NM: '장책임', PROG_STS_NM: '진행', ANL: '1', RCH_ST_DT: '20260101', RCH_END_DT: '20261231' });
const tx = (prjNo, card, date, time, shop, cost, appr) => ({ PRJ_NO: prjNo, CARD_NO: card, USED_DATE: date, USED_TIME: time, SHOP_NAME: shop, USED_COST: String(cost), APPRNO: appr, USER_NM: '장책임', PRJ_CARD_DIV_NM: '법인' });
const settingsOf = (over) => Object.assign({}, KRX_SETTINGS.DEFAULTS, {
  onlyMyProjects: false, accountRule: false, projectStatusKeyword: '진행', excludedProjects: [],
  adv: Object.assign({}, KRX_SETTINGS.DEFAULTS.adv || {}, { budgetService: '' })
}, over || {});

(async () => {
  await test('취소쌍(승인 + 같은 일시·금액의 승인취소)도 짝 없는 승인취소(마이너스)도 목록·건수·카드별 묶음에서 빠진다', async () => {
    calls.length = 0;
    const A = '2026-0101-01', B = '2026-0102-01';
    globalThis.fetch = fakeFetch({
      rcomm_0009_01_r001: { REC: [prj(A), prj(B)] },
      rtask_0008_t05_01_r001: (input) => ({ REC: {
        [A]: [
          tx(A, '1111222200465842', '20261119', '145908', '네이버파이낸셜', 52870, '19202710'),
          tx(A, '1111222200465842', '20260916', '132039', '네이버파이낸셜', -89200, '11001410'),   // 짝 없는 승인취소 — 이것도 뺌
          tx(A, '1111222200465842', '20260828', '000000', 'OPENAI', 277666, '00200520')
        ],
        [B]: [
          tx(B, '1111222200486996', '20260828', '143326', '네이버파이낸셜', 31920, '03200710'),
          tx(B, '1111222200486996', '20260828', '143326', '네이버파이낸셜', -31920, '03200710'),   // 위와 취소쌍 — 둘 다 뺌
          tx(B, '1111222200486996', '20260828', '000000', 'ANTHROPIC', 309446, '00400710')
        ]
      }[input.PRJ_NO] || [] })
    });
    const out = await API.collect(settingsOf());
    assert.strictEqual(out.error, null); assert.strictEqual(out.loginRequired, false);
    const pa = out.projects.find((p) => p.prjNo === A), pb = out.projects.find((p) => p.prjNo === B);
    assert.deepStrictEqual(pa.cards.map((c) => c.amount), [52870, 277666], '짝 없는 승인취소(마이너스)도 빠짐');
    assert.deepStrictEqual([pa.count, pa.amount], [2, 52870 + 277666]);
    assert.strictEqual(out.negHidden, 1, '머리글의 "마이너스 N건 숨김"');
    assert.deepStrictEqual(pb.cards.map((c) => c.amount), [309446], '취소쌍 둘 다 빠짐');
    assert.deepStrictEqual([pb.count, pb.amount], [1, 309446]);
    assert.ok(out.projects.every((p) => p.cards.every((c) => !c.cancel && !c.cancelled)), '남은 행에 취소 표시 없음');
    assert.strictEqual(out.cancelPairs, 1, '머리글의 "취소된 거래 N건 숨김"');
    assert.deepStrictEqual([out.totalCount, out.sumCount], [3, 3]);
    assert.strictEqual(out.totalAmount, 52870 + 277666 + 309446);
    assert.deepStrictEqual(out.cards.map((c) => [c.digits.slice(-8), c.count]).sort(), [['00465842', 2], ['00486996', 1]], '카드별 보기도 같은 건수');
    assert.strictEqual(pb.unbilledOwnCount, 1);
  });

  await test('사용일자 조회는 기본 3개월 전부터 (설정 monthsBack)', async () => {
    const cardCall = calls.find((c) => c.service === 'rtask_0008_t05_01_r001');
    assert.ok(cardCall, '카드 사용내역 조회');
    assert.strictEqual(cardCall.input.START_DATE, F.ymd(F.addMonths(new Date(), -3)));
    calls.length = 0;
    await API.collect(settingsOf({ monthsBack: 6 }));
    assert.strictEqual(calls.find((c) => c.service === 'rtask_0008_t05_01_r001').input.START_DATE, F.ymd(F.addMonths(new Date(), -6)), '설정에서 바꾼 값은 그대로');
  });

  console.log(`\n${n} passed, ${failed} failed`);
})();
