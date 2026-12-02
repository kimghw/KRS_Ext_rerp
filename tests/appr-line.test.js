/* lib/appr-line.js (결의서 신청 결재선 — 위임전결, 2026-11-26) 테스트: 이름 있는 결재선 먼저 · 팝업과 같은 검사 · 지난번 넣은 과제책임자 떼기 ·
 * 과제책임자 정보(r004 + 인적정보 검색) · 본인이면 그대로 / 아니면 맨 앞에 / 이미 결재자면 그대로 / 이름만 같으면 멈춤. 실행: node tests/appr-line.test.js */
globalThis.self = globalThis;
const assert = require('assert');
require('../lib/appr-line.js');
const A = self.KRX_APPR_LINE;

let n = 0, failed = 0;
const test = (name, fn) => { n++; try { fn(); console.log('ok  -', name); } catch (e) { failed++; console.log('FAIL-', name, '\n     ', e && e.message); } };

// 저장된 결재선(appr0043_04 REC) — 실측 모양(2026-09-25): 사용자 행 3개, 모두 결재(2)
const ROWS = [
  { APPR_ORD: '1', DEPT_USER_GB: '2', APPR_USER_ID: 'U1', USER_NM: '가', APPR_POS_NM: 'G1', APPR_POS_CD: 'G1', DEPT_CD: 'D1', DEPT_NM: 'RST', APPRLINE_USER_GB: '2' },
  { APPR_ORD: '2', DEPT_USER_GB: '2', APPR_USER_ID: 'U2', USER_NM: '나', POS_NM: 'P2', APPR_POS_CD: 'P2', DEPT_CD: 'D2', DEPT_NM: 'MER', APPRLINE_USER_GB: '2' },
  { APPR_ORD: '3', DEPT_USER_GB: '2', APPR_USER_ID: 'U3', USER_NM: '다', APPR_POS_NM: 'C3', APPR_POS_CD: 'C3', DEPT_CD: 'D1', DEPT_NM: 'RST', APPRLINE_USER_GB: '2' }
];
const base = () => A.check(A.toRec(ROWS)).rec;
const ids = (rec) => rec.map((r) => r.APPR_USER_ID).join(',');
const ords = (rec) => rec.map((r) => r.APPR_ORD).join(',');
const ME = { id: 'ME', name: '나본인' };

test('orderOptions: 이름 있는 결재선 먼저, 최근결재선(0)은 마지막', () => {
  const o = A.orderOptions([{ key: '0', name: '최근결재선' }, { key: '1', name: 'HER' }, { key: '2', name: '구매' }]);
  assert.deepStrictEqual(o.map((x) => x.key), ['1', '2', '0']);
  assert.deepStrictEqual(A.orderOptions([{ key: '0', name: '최근결재선' }]).map((x) => x.key), ['0']);
  assert.deepStrictEqual(A.orderOptions(null), []);
});

test('toRec: 사용자 행은 사번·이름·직급, 부서 행은 부서명·부서코드만', () => {
  const rec = A.toRec(ROWS.concat([{ APPR_ORD: '4', DEPT_USER_GB: '1', APPR_USER_ID: 'X', USER_NM: '무시', DEPT_CD: 'D9', DEPT_NM: '감사팀', APPRLINE_USER_GB: '6', APPR_POS_CD: 'Z' }]));
  assert.strictEqual(rec[0].POS_NM, 'G1');   // APPR_POS_NM 우선
  assert.strictEqual(rec[1].POS_NM, 'P2');   // 없으면 POS_NM
  assert.deepStrictEqual(rec[3], { APPR_ORD: '4', DEPT_USER_GB: '1', POS_NM: '', USER_NM: '감사팀', APPR_USER_ID: '', DEPT_CD: 'D9', DEPT_NM: '감사팀', APPRLINE_USER_GB: '6', APPR_POS_CD: '', REQD_YN: 'N' });
});

test('check: 팝업과 같은 검사 — 결재자=공람자 중단, 중복 제거, 순번 연속', () => {
  assert.strictEqual(A.check(A.toRec(ROWS)).ok, true);
  const dupView = A.toRec(ROWS.concat([{ APPR_ORD: '4', DEPT_USER_GB: '2', APPR_USER_ID: 'U2', USER_NM: '나', APPRLINE_USER_GB: '4' }]));
  assert.match(A.check(dupView).error, /공람자/);
  const gap = A.toRec([ROWS[0], Object.assign({}, ROWS[2], { APPR_ORD: '3' })]);
  assert.match(A.check(gap).error, /순번/);
});

test('stripAdded: 최근결재선 맨 앞의 지난번 넣은 과제책임자만 뗀다', () => {
  const withOld = A.renumber([A.leadRow({ id: 'OLD', name: '옛책임자' })].concat(base()));
  const s = A.stripAdded(withOld, 'OLD');
  assert.strictEqual(ids(s), 'U1,U2,U3'); assert.strictEqual(ords(s), '1,2,3');
  assert.strictEqual(ids(A.stripAdded(base(), 'U2')), 'U1,U2,U3');   // 맨 앞이 아니면 그대로
  assert.strictEqual(ids(A.stripAdded(base(), '')), 'U1,U2,U3');
  assert.strictEqual(ids(A.stripAdded([A.leadRow({ id: 'OLD' })], 'OLD')), 'OLD');   // 한 줄뿐이면 떼지 않음
  const mid = A.stripAdded(base(), 'U2', 1);   // 팀장 다음에 넣었던 자리(idx)에 그대로 있으면 뗀다
  assert.strictEqual(ids(mid), 'U1,U3'); assert.strictEqual(ords(mid), '1,2');
  assert.strictEqual(ids(A.stripAdded(base(), 'U2', 2)), 'U1,U2,U3');   // 그 자리가 아니면 그대로
});

test('hasApprover: 그 사람이 결재자(2)로 든 결재선인가', () => {
  assert.strictEqual(A.hasApprover(ROWS, 'U2'), true);
  assert.strictEqual(A.hasApprover(ROWS, 'L1'), false);
  assert.strictEqual(A.hasApprover(ROWS.concat([{ APPR_USER_ID: 'L1', APPRLINE_USER_GB: '4' }]), 'L1'), false);   // 공람으로만
  assert.strictEqual(A.hasApprover(ROWS, ''), false); assert.strictEqual(A.hasApprover(null, 'U1'), false);
});

test('isHead: 부서가 연구소·연구원·기술원·센터·본부 직속이면 원장·소장급, 팀이면 아님', () => {
  for (const d of ['(사)한국선급 친환경선박해양연구소', '(사)한국선급 AI융합센터', '디지털기술원', '기술본부']) assert.strictEqual(A.isHead({ dept: d }), true, d);
  for (const d of ['(사)한국선급 선박해양기술팀', '(사)한국선급 연구지원팀', '', '런던사무소']) assert.strictEqual(A.isHead({ dept: d }), false, d);
  assert.strictEqual(A.isHead(null), false);
});

test('leadOf: r004 + 인적정보 검색(사번 같은 행, 없으면 같은 이름 하나뿐일 때)', () => {
  assert.strictEqual(A.leadOf(null, []), null);
  assert.strictEqual(A.leadOf({ PRJ_RSPR_EMP_ID: '' }, []), null);
  const r004 = { PRJ_RSPR_EMP_ID: ' L1 ', PRJ_RSPR_EMP_NM: '책임자' };
  assert.deepStrictEqual(A.leadOf(r004, []), { id: 'L1', name: '책임자', dept: '', deptCd: '', pos: '', posCd: '' });
  const people = [{ EMP_NO: 'L9', EMP_NM: '책임자', DEPT_NM: '다른팀' }, { EMP_NO: 'L1', EMP_NM: '책임자', DEPT_NM: '연구팀', DEPT_CD: 'D5', POS_NM: 'P1', POS_CD: 'P1' }];
  assert.deepStrictEqual(A.leadOf(r004, people), { id: 'L1', name: '책임자', dept: '연구팀', deptCd: 'D5', pos: 'P1', posCd: 'P1' });
  assert.strictEqual(A.leadOf(r004, [{ EMP_NO: '99', EMP_NM: '책임자', DEPT_NM: '하나뿐' }]).dept, '하나뿐');   // 사번 꼴이 달라도 같은 이름 한 명이면
  assert.strictEqual(A.leadOf(r004, [{ EMP_NO: '98', EMP_NM: '책임자', DEPT_NM: 'a' }, { EMP_NO: '99', EMP_NM: '책임자', DEPT_NM: 'b' }]).dept, '');   // 동명이인이면 고르지 않음
});

test('withLead: 신청자가 과제책임자 본인이면 저장된 결재선 그대로', () => {
  const r = A.withLead(base(), ME, { id: 'ME', name: '나본인' });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.mode, 'self'); assert.strictEqual(ids(r.rec), 'U1,U2,U3');
});

test('withLead: 과제책임자가 아니면 과제책임자(결재)를 맨 앞에 넣고 순번을 다시 매긴다', () => {
  const lead = { id: 'L1', name: '책임자', dept: '연구팀', deptCd: 'D5', pos: 'P1', posCd: 'P1' };
  const r = A.withLead(base(), ME, lead);
  assert.strictEqual(r.mode, 'added'); assert.strictEqual(ids(r.rec), 'L1,U1,U2,U3'); assert.strictEqual(ords(r.rec), '1,2,3,4');
  assert.deepStrictEqual(r.rec[0], { APPR_ORD: '1', DEPT_USER_GB: '2', POS_NM: 'P1', USER_NM: '책임자', APPR_USER_ID: 'L1', DEPT_CD: 'D5', DEPT_NM: '연구팀', APPRLINE_USER_GB: '2', APPR_POS_CD: 'P1', REQD_YN: 'N' });
  assert.strictEqual(A.check(r.rec).ok, true);
});

test('withLead: 과제책임자가 이미 결재자로 있으면 그대로(순서 유지)', () => {
  const r = A.withLead(base(), ME, { id: 'U2', name: '나' });
  assert.strictEqual(r.mode, 'already'); assert.strictEqual(ids(r.rec), 'U1,U2,U3');
});

test('withLead: 과제책임자가 합의·공람으로만 있으면 그 행을 빼고 결재자로 맨 앞에', () => {
  const rows = A.toRec(ROWS.slice(0, 2).concat([{ APPR_ORD: '3', DEPT_USER_GB: '2', APPR_USER_ID: 'L1', USER_NM: '책임자', DEPT_CD: 'D5', DEPT_NM: '연구팀', APPRLINE_USER_GB: '4' }]));
  const r = A.withLead(A.check(rows).rec, ME, { id: 'L1', name: '책임자' });   // 부서는 그 행에서
  assert.strictEqual(r.mode, 'added'); assert.strictEqual(ids(r.rec), 'L1,U1,U2'); assert.strictEqual(r.rec[0].APPRLINE_USER_GB, '2'); assert.strictEqual(ords(r.rec), '1,2,3');
  assert.strictEqual(r.rec[0].DEPT_NM, '연구팀');
});

test('withLead: 과제책임자를 모르거나 이름만 같고 ID 가 다르면 멈춘다', () => {
  assert.match(A.withLead(base(), ME, null).error, /과제책임자를 확인하지 못했습니다/);
  assert.match(A.withLead(base(), ME, { id: 'OTHER', name: '나본인' }).error, /가리지 못했습니다/);
  assert.strictEqual(A.withLead(base(), { id: 'ME', name: '' }, { id: 'L1', name: '책임자', dept: '연구팀' }).mode, 'added');   // 내 이름을 몰라도 ID 로
  assert.match(A.withLead(base(), ME, { id: 'L1', name: '책임자' }).error, /부서를 확인하지 못해/);   // 부서를 모르면 팀장 앞·뒤를 못 정함
});

// 2026-12-02 기록된 결재선 모양: 연구지원팀 담당 → 팀장(내 부서) → 연구지원팀
const LINE = [
  { APPR_ORD: '1', DEPT_USER_GB: '2', APPR_USER_ID: 'S1', USER_NM: '지원1', APPR_POS_NM: 'G3', APPR_POS_CD: 'G3', DEPT_CD: 'RST', DEPT_NM: '(사)한국선급 연구지원팀', APPRLINE_USER_GB: '2' },
  { APPR_ORD: '2', DEPT_USER_GB: '2', APPR_USER_ID: 'T1', USER_NM: '팀장', APPR_POS_NM: 'P1', APPR_POS_CD: 'P1', DEPT_CD: 'SPR', DEPT_NM: '(사)한국선급 선박해양기술팀', APPRLINE_USER_GB: '2' },
  { APPR_ORD: '3', DEPT_USER_GB: '2', APPR_USER_ID: 'S2', USER_NM: '지원2', APPR_POS_NM: 'C3', APPR_POS_CD: 'C3', DEPT_CD: 'RST', DEPT_NM: '(사)한국선급 연구지원팀', APPRLINE_USER_GB: '2' }
];
const line = (rows) => A.check(A.toRec(rows || LINE)).rec;
const MINE = { id: 'ME', name: '나본인', deptCd: 'SPR' };
const HEAD = { id: 'H1', name: '소장', dept: '(사)한국선급 친환경선박해양연구소', deptCd: 'RNZ', pos: 'P1', posCd: 'P1' };

test('withLead: 과제책임자가 원장·소장이면 맨 앞이 아니라 팀장(나와 같은 부서의 결재자) 다음에', () => {
  const r = A.withLead(line(), MINE, HEAD);
  assert.strictEqual(r.mode, 'added'); assert.strictEqual(r.after, '팀장');
  assert.strictEqual(ids(r.rec), 'S1,T1,H1,S2'); assert.strictEqual(ords(r.rec), '1,2,3,4');
  assert.strictEqual(r.rec[2].APPRLINE_USER_GB, '2'); assert.strictEqual(r.rec[2].DEPT_CD, 'RNZ');
  assert.strictEqual(A.check(r.rec).ok, true);
  const center = A.withLead(line(), MINE, Object.assign({}, HEAD, { dept: '(사)한국선급 AI융합센터', deptCd: 'DGT' }));
  assert.strictEqual(ids(center.rec), 'S1,T1,H1,S2');
  const member = A.withLead(line(), MINE, { id: 'L1', name: '책임자', dept: '(사)한국선급 자율운항연구팀' });   // 팀 소속 책임자는 지금처럼 맨 앞
  assert.strictEqual(ids(member.rec), 'L1,S1,T1,S2'); assert.strictEqual(member.after, undefined);
});

test('withLead: 원장·소장이 이미 결재자면 그대로, 공람으로만 있으면 팀장 다음 결재자로', () => {
  const saved = LINE.slice(0, 2).concat([Object.assign({}, LINE[2], { APPR_ORD: '4' }), { APPR_ORD: '3', DEPT_USER_GB: '2', APPR_USER_ID: 'H1', USER_NM: '소장', DEPT_CD: 'RNZ', DEPT_NM: HEAD.dept, APPRLINE_USER_GB: '2' }]);
  const a = A.withLead(line(saved), MINE, HEAD);
  assert.strictEqual(a.mode, 'already'); assert.strictEqual(ids(a.rec), 'S1,T1,S2,H1');   // 저장된 순서를 건드리지 않음
  const view = LINE.concat([{ APPR_ORD: '4', DEPT_USER_GB: '2', APPR_USER_ID: 'H1', USER_NM: '소장', DEPT_CD: 'RNZ', DEPT_NM: HEAD.dept, APPRLINE_USER_GB: '4' }]);
  const b = A.withLead(line(view), MINE, { id: 'H1', name: '소장' });   // 부서는 그 행에서
  assert.strictEqual(ids(b.rec), 'S1,T1,H1,S2'); assert.strictEqual(b.rec[2].APPRLINE_USER_GB, '2');
});

test('withLead: 원장·소장인데 팀장을 못 찾으면(내 부서를 모름 · 결재선에 내 부서 결재자가 없음 · 나뿐임) 멈춘다', () => {
  assert.match(A.withLead(line(), { id: 'ME', name: '나본인' }, HEAD).error, /팀장.*찾지 못했습니다/);
  assert.match(A.withLead(line(), { id: 'ME', name: '나본인', deptCd: 'XXX' }, HEAD).error, /팀장.*찾지 못했습니다/);
  assert.match(A.withLead(line(), { id: 'T1', name: '팀장', deptCd: 'SPR' }, HEAD).error, /팀장.*찾지 못했습니다/);   // 내 부서 결재자가 나 자신뿐
  const dept = LINE.slice(0, 2).concat([{ APPR_ORD: '3', DEPT_USER_GB: '1', DEPT_CD: 'SPR', DEPT_NM: '(사)한국선급 선박해양기술팀', APPRLINE_USER_GB: '5' }]);
  assert.strictEqual(ids(A.withLead(line(dept), MINE, HEAD).rec), 'S1,T1,H1,');   // 부서 행(접수)은 팀장으로 보지 않음
});

console.log(`\n${n - failed}/${n} 통과`);
if (failed) process.exit(1);
