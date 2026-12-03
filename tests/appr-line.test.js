/* lib/appr-line.js (결의서 신청 결재선 — 위임전결 2026-11-26 · 과제별 결재 차례·약칭 결재선 2026-12-02) 테스트: 이름 있는 결재선 먼저 · 팝업과 같은 검사 · 지난번 넣은 사람 떼기 ·
 * 과제책임자 정보 · 결재 차례(과제책임자 · 팀장 · 더한 사람, 소장·원장, 기본 결재 차례) · 미리 보기 · 약칭 결재선 생성 계획 · 바탕 결재선 고르기. 실행: node tests/appr-line.test.js */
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

const TEAM = () => A.check(A.toRec([{ APPR_ORD: '1', DEPT_USER_GB: '2', APPR_USER_ID: 'T1', USER_NM: '팀장', APPRLINE_USER_GB: '2' },
  { APPR_ORD: '2', DEPT_USER_GB: '2', APPR_USER_ID: 'C1', USER_NM: '공람자', APPRLINE_USER_GB: '4' }])).rec;

test('stripAdded: 최근결재선에서 지난번 넣은 사람(과제책임자·더한 사람)을 뗀다 — 한 줄도 안 남으면 그대로, 옛 기록(id 하나)도', () => {
  const withOld = A.renumber([A.leadRow({ id: 'OLD', name: '옛책임자' })].concat(base(), [A.leadRow({ id: 'J1', name: '조주희' })]));
  const s = A.stripAdded(withOld, ['OLD', 'J1']);
  assert.strictEqual(ids(s), 'U1,U2,U3'); assert.strictEqual(ords(s), '1,2,3');
  assert.strictEqual(ids(A.stripAdded(withOld, 'OLD')), 'U1,U2,U3,J1');
  assert.strictEqual(ids(A.stripAdded(base(), [])), 'U1,U2,U3');
  assert.strictEqual(ids(A.stripAdded([A.leadRow({ id: 'OLD' })], ['OLD'])), 'OLD');   // 한 줄뿐이면 떼지 않음
});

test('leadOf: r004 + 인적정보 검색(사번 같은 행, 없으면 같은 이름 하나뿐일 때)', () => {
  assert.strictEqual(A.leadOf(null, []), null);
  assert.strictEqual(A.leadOf({ PRJ_RSPR_EMP_ID: '' }, []), null);
  const r004 = { PRJ_RSPR_EMP_ID: ' L1 ', PRJ_RSPR_EMP_NM: '책임자' };
  assert.deepStrictEqual(A.leadOf(r004, []), { id: 'L1', name: '책임자', dept: '', deptCd: '', pos: '', posCd: '' });
  const people = [{ EMP_NO: 'L9', EMP_NM: '책임자', DEPT_NM: '다른팀' }, { EMP_NO: 'L1', EMP_NM: '책임자', DEPT_NM: '연구팀', DEPT_CD: 'D5', POS_NM: 'P1', POS_CD: 'P1' }];
  assert.deepStrictEqual(A.leadOf(r004, people), { id: 'L1', name: '책임자', dept: '연구팀', deptCd: 'D5', pos: 'P1', posCd: 'P1' });
  assert.strictEqual(A.leadOf(r004, [{ EMP_NO: '99', EMP_NM: '책임자', DEPT_NM: '하나뿐' }]).dept, '하나뿐');
  assert.strictEqual(A.leadOf(r004, [{ EMP_NO: '98', EMP_NM: '책임자', DEPT_NM: 'a' }, { EMP_NO: '99', EMP_NM: '책임자', DEPT_NM: 'b' }]).dept, '');
});

test('leadWith: 결재선 편집 팝업 사용자 검색 행(ID 같은 것)으로 부서·직위 코드와 직책', () => {
  const lead = { id: '12107', name: '윤세웅', dept: '', deptCd: '', pos: '', posCd: '' };
  const r = A.leadWith(lead, [{ USER_ID: '99', USER_NM: '윤세웅', DEPT_CD: 'X' }, { USER_ID: '12107', USER_NM: '윤세웅', DEPT_CD: 'HER', DEPT_NM: '수소전기추진연구팀', POS_CD: 'P3', POS_NM: 'P3', DUTY_NM: '팀원' }]);
  assert.deepStrictEqual([r.deptCd, r.dept, r.posCd, r.pos, r.duty], ['HER', '수소전기추진연구팀', 'P3', 'P3', '팀원']);
  assert.strictEqual(A.leadWith(lead, [{ USER_ID: '99' }]), lead);
});
test('personOf: 사용자 검색 행 → 설정에 두는 사람', () => {
  assert.deepStrictEqual(A.personOf({ USER_ID: ' 1 ', USER_NM: '조주희', DEPT_CD: 'HER', DEPT_NM: '팀', POS_CD: 'P3', POS_NM: 'P3', DUTY_NM: '팀원' }), { id: '1', name: '조주희', dept: '팀', deptCd: 'HER', pos: 'P3', posCd: 'P3' });
});

/* 결재 차례 (2026-12-02 사용자 "과제책임자-팀장-(과제책임자가 소장 또는 원장인 경우)" · "과제책임자, 팀장 .. 이렇게 두고 사람 추가하고 드래그나 버튼눌러서 앞뒤 이동" · "기본 결재선 … 새로운 과제 가 들어 오면 기본 결재선을 우선") */
const T = (list) => list.map((x) => (x.t === 'user' ? x.name : x.t)).join(',');
const J = { t: 'user', id: 'J1', name: '조주희' }, P = { t: 'user', id: 'P1', name: '앞사람', deptCd: 'D1', posCd: 'P2' };
test('orderOf: 기본 차례는 과제책임자 → 팀장, 직책이 소장·원장이면 팀장 → 과제책임자 · 옛 설정(lead · pre · post)도', () => {
  assert.strictEqual(T(A.orderOf({}, '팀원')), 'lead,team');
  assert.strictEqual(T(A.orderOf({}, '소장')), 'team,lead');
  assert.strictEqual(T(A.orderOf({}, '원장')), 'team,lead');
  assert.strictEqual(T(A.orderOf({ lead: 'last' }, '팀원')), 'team,lead');
  assert.strictEqual(T(A.orderOf({ lead: 'first', pre: [{ id: 'P1', name: '앞사람' }], post: [{ id: 'J1', name: '조주희' }] }, '소장')), '앞사람,lead,team,조주희');
  assert.strictEqual(T(A.orderOf({ order: [J, { t: 'team' }] }, '')), '조주희,lead,team', '빠진 과제책임자는 팀장 앞에');
  assert.strictEqual(T(A.orderOf({ order: [{ t: 'team' }, J, J, { t: 'bad' }] }, '소장')), 'team,lead,조주희', '중복·모르는 칸은 버리고, 소장이면 팀장 뒤');
});
test('orderOf: 과제 차례가 없으면 기본 결재 차례(dflt) — 소장·원장이면 과제책임자를 팀장 바로 뒤로, 과제 차례가 있으면 그것', () => {
  const d = [{ t: 'lead' }, { t: 'team' }, J];
  assert.strictEqual(T(A.orderOf({}, '팀원', d)), 'lead,team,조주희');
  assert.strictEqual(T(A.orderOf({}, '소장', d)), 'team,lead,조주희');
  assert.strictEqual(T(A.orderOf({ order: [{ t: 'team' }, { t: 'lead' }] }, '팀원', d)), 'team,lead');
  assert.strictEqual(T(A.orderOf({ lead: 'last' }, '팀원', d)), 'team,lead', '옛 설정이 있으면 그것');
});
test('orderToSave: 그 과제의 기본 차례와 같으면 null(저장 안 함), 다르면 사람 칸만 깔끔히', () => {
  const d = [{ t: 'lead' }, { t: 'team' }, J];
  assert.strictEqual(A.orderToSave([{ t: 'lead' }, { t: 'team' }], '팀원', []), null);
  assert.strictEqual(A.orderToSave([{ t: 'team' }, { t: 'lead' }], '소장', []), null, '소장이면 팀장 → 과제책임자가 기본');
  assert.strictEqual(A.orderToSave([{ t: 'lead' }, { t: 'team' }, Object.assign({ x: 1 }, J)], '팀원', d), null);
  assert.deepStrictEqual(A.orderToSave([Object.assign({ x: 1 }, J), { t: 'lead' }, { t: 'team' }], '팀원', d),
    [{ t: 'user', id: 'J1', name: '조주희', dept: '', deptCd: '', pos: '', posCd: '' }, { t: 'lead' }, { t: 'team' }]);
});

test('compose: 차례대로 — 팀장 자리에 바탕 결재자, 과제책임자·더한 사람, 바탕의 합의·공람은 끝', () => {
  const lead = { id: 'L1', name: '책임자', dept: '연구팀', deptCd: 'D5', pos: 'P1', posCd: 'P1' };
  let r = A.compose(TEAM(), ME, lead, [{ t: 'lead' }, { t: 'team' }, J]);
  assert.deepStrictEqual([r.ok, r.mode, ids(r.rec), ords(r.rec), r.added], [true, 'added', 'L1,T1,J1,C1', '1,2,3,4', ['조주희']]);
  assert.deepStrictEqual(r.rec[0], { APPR_ORD: '1', DEPT_USER_GB: '2', POS_NM: 'P1', USER_NM: '책임자', APPR_USER_ID: 'L1', DEPT_CD: 'D5', DEPT_NM: '연구팀', APPRLINE_USER_GB: '2', APPR_POS_CD: 'P1', REQD_YN: 'N' });
  assert.deepStrictEqual([r.rec[2].APPRLINE_USER_GB, r.rec[3].APPRLINE_USER_GB], ['2', '4']);
  assert.strictEqual(A.check(r.rec).ok, true);
  r = A.compose(TEAM(), ME, lead, [P, { t: 'team' }, { t: 'lead' }]);
  assert.deepStrictEqual([ids(r.rec), r.rec[0].DEPT_CD, r.rec[0].APPR_POS_CD], ['P1,T1,L1,C1', 'D1', 'P2']);
  r = A.compose(base(), ME, lead, [{ t: 'team' }, { t: 'lead' }]);
  assert.strictEqual(ids(r.rec), 'U1,U2,U3,L1', '바탕 결재자 여럿 = 팀장 자리 통째로');
});
test('compose: 본인이 과제책임자면 그 단계 없음 · 과제책임자가 바탕에 결재자로 있으면 그 자리 · 본인·이미 있는 사람은 다시 넣지 않음', () => {
  let r = A.compose(TEAM(), { id: 'L1', name: '책임자' }, { id: 'L1', name: '책임자' }, [{ t: 'lead' }, { t: 'team' }, J]);
  assert.deepStrictEqual([r.mode, ids(r.rec)], ['self', 'T1,J1,C1']);
  r = A.compose(TEAM(), ME, { id: 'T1', name: '팀장' }, [{ t: 'lead' }, { t: 'team' }]);
  assert.deepStrictEqual([r.mode, ids(r.rec)], ['already', 'T1,C1']);
  r = A.compose(TEAM(), ME, { id: 'L1', name: '책임자' }, [{ t: 'lead' }, { t: 'team' }, { t: 'user', id: 'ME', name: '나본인' }, { t: 'user', id: 'T1', name: '팀장' }, { t: 'user', id: 'L1', name: '책임자' }]);
  assert.deepStrictEqual([ids(r.rec), r.added], ['L1,T1,C1', []]);
  const rows = A.toRec(ROWS.slice(0, 2).concat([{ APPR_ORD: '3', DEPT_USER_GB: '2', APPR_USER_ID: 'L1', USER_NM: '책임자', APPRLINE_USER_GB: '4' }]));
  r = A.compose(A.check(rows).rec, ME, { id: 'L1', name: '책임자' }, [{ t: 'lead' }, { t: 'team' }]);
  assert.deepStrictEqual([r.mode, ids(r.rec), r.rec[0].APPRLINE_USER_GB], ['added', 'L1,U1,U2', '2'], '공람으로만 있던 과제책임자는 결재자로');
});
test('compose: 과제책임자를 모르거나 이름만 같고 ID 가 다르면 멈춘다', () => {
  assert.match(A.compose(base(), ME, null, []).error, /과제책임자를 확인하지 못했습니다/);
  assert.match(A.compose(base(), ME, { id: 'OTHER', name: '나본인' }, []).error, /가리지 못했습니다/);
  assert.strictEqual(A.compose(base(), { id: 'ME', name: '' }, { id: 'L1', name: '책임자' }, []).mode, 'added');   // 내 이름을 몰라도 ID 로
});
test('preview: 설정 페이지의 결재 차례 글', () => {
  assert.strictEqual(A.preview('노길태', '윤세웅', '김거화', [{ t: 'lead' }, { t: 'team' }]), '윤세웅 → 노길태');
  assert.strictEqual(A.preview('노길태', '박기도', '김거화', [], '소장'), '노길태 → 박기도');
  assert.strictEqual(A.preview('노길태', '노길태', '김거화', []), '노길태', '책임자가 팀장');
  assert.strictEqual(A.preview('노길태', '김거화', '김거화', [{ t: 'lead' }, { t: 'team' }, J]), '노길태 → 조주희 (본인이 과제책임자)');
  assert.strictEqual(A.preview('노길태 → 홍길동(공람)', '윤세웅', '', [P, { t: 'team' }, { t: 'lead' }, J]), '앞사람 → 노길태 → 윤세웅 → 조주희 → 홍길동(공람)');
});

/* 설정 페이지 위임전결 칸의 번호 배지 (2026-12-02 사용자 "숫자로 순서대로") — 칸마다 올라가는 사람, preview 와 같은 셈 */
test('steps: 본인인 과제책임자·중복은 빠지고 번호는 실제 차례대로, 팀장 결재선이 둘이면 두 사람', () => {
  const H = { t: 'user', id: 'H1', name: '장화섭' }, S = { t: 'user', id: 'S1', name: '손정미' };
  const order = [J, { t: 'lead' }, { t: 'team' }, H, S];
  const r = A.steps('노길태', '김거화', '김거화', order);
  assert.deepStrictEqual(r.steps.map((p) => [p.names.join(','), p.skip]), [['조주희', ''], ['', 'self'], ['노길태', ''], ['장화섭', ''], ['손정미', '']]);
  assert.strictEqual(r.steps.flatMap((p) => p.names).join(' → '), A.preview('노길태', '김거화', '김거화', order).replace(' (본인이 과제책임자)', ''));
  const d = A.steps('노길태 → 윤세웅', '윤세웅', '', [{ t: 'team' }, { t: 'lead' }, { t: 'user', id: 'N1', name: '노길태' }]);
  assert.deepStrictEqual(d.steps.map((p) => [p.names.length, p.skip]), [[2, ''], [0, 'dup'], [0, 'dup']], '책임자가 결재선에 있음 · 더한 사람이 결재선과 중복');
});

/* 약칭 결재선 자동 생성 (2026-12-02 사용자 "결재선 자동 생성하도록 해줘" · "결재선 이름과 약칭이 동일하면 그 결재선으로 … 기존에 저장된게 있을 수 있으니깐") */
test('genPlan: 약칭 이름 결재선이 있으면 만들지 않음, 없으면 바탕 = 고른 결재선 → 기본 → 약칭 이름이 아닌 첫 결재선', () => {
  const opts = [{ key: '0', name: '최근결재선' }, { key: '1', name: 'SSCB' }, { key: '2', name: 'HER' }, { key: '3', name: '본부장 전결' }];
  assert.deepStrictEqual(A.genPlan(opts, '', {}, '', []), { make: false, why: 'noAlias' });
  assert.strictEqual(A.genPlan(opts, 'sscb', {}, '', []).why, 'exists', '이미 있으면 그대로 (띄어쓰기·대소문자 무시)');
  assert.strictEqual(A.genPlan(opts, 'SOC', { line: '본부장전결' }, 'HER', []).base.key, '3');
  assert.strictEqual(A.genPlan(opts, 'SOC', {}, 'HER', []).base.key, '2');
  assert.strictEqual(A.genPlan(opts, 'SOC', {}, '', ['SSCB', 'SOC']).base.key, '2', '다른 과제의 약칭 결재선은 바탕으로 쓰지 않음');
  assert.match(A.genPlan(opts, 'SOC', { line: '없음' }, '', []).error, /없음/);
  assert.match(A.genPlan([{ key: '1', name: 'SSCB' }], 'SOC', {}, '', ['SSCB']).error, /바탕으로 쓸 결재선이 없습니다/);
});
test('genPlan: 같은 이름이 확장이 만든 결재선(mine)이면 고칠 대상(update), 직접 만든 것이면 그대로 · sig', () => {
  const opts = [{ key: '1', name: 'SSCB' }, { key: '2', name: 'HER' }];
  const r = A.genPlan(opts, 'SSCB', {}, '', ['SSCB'], { sscb: { at: 1 } });
  assert.deepStrictEqual([r.make, r.base.key, r.update.key], [true, '2', '1']);
  assert.strictEqual(A.genPlan(opts, 'SSCB', {}, '', ['SSCB'], {}).why, 'exists');
  assert.strictEqual(A.genPlan(opts, 'SOC', {}, '', ['SSCB'], {}).update, null, '없으면 새로');
  assert.strictEqual(A.sig(TEAM()), 'T1:2|C1:4');
});

/* 과제별 위임전결 (2026-12-02): 과제에 고른 결재선 → 약칭과 같은 이름 → 기본 결재선 → 첫 결재선 */
const OPTS = [{ key: '0', name: '최근결재선' }, { key: '3', name: '일반' }, { key: '5', name: 'SSCB' }, { key: '7', name: '본부장 전결' }];
const names = (r) => r.opts.map((o) => o.name).join(',');
test('choose: 과제에 고른 결재선이 먼저(띄어쓰기·대소문자 무시), 그다음 약칭, 그다음 기본', () => {
  let r = A.choose(OPTS, '본부장전결', 'SSCB', '일반');
  assert.deepStrictEqual([r.ok, r.src, names(r)], [true, 'setting', '본부장 전결']);
  r = A.choose(OPTS, '', 'sscb', '일반');
  assert.deepStrictEqual([r.src, names(r)], ['alias', 'SSCB']);
  r = A.choose(OPTS, '', 'MWSB', '일반');
  assert.deepStrictEqual([r.src, names(r)], ['default', '일반']);
});
test('choose: 아무것도 정하지 않으면 예전 차례(이름 있는 결재선 먼저, 최근결재선 마지막)', () => {
  const r = A.choose(OPTS, '', '', '');
  assert.deepStrictEqual([r.ok, r.src, names(r)], [true, '', '일반,SSCB,본부장 전결,최근결재선']);
});
test('choose: 고른 결재선·기본 결재선이 목록에 없으면 다른 결재선으로 올리지 않고 멈춤, 최근결재선은 고르지 않음', () => {
  let r = A.choose(OPTS, '없는결재선', 'SSCB', '일반');
  assert.strictEqual(r.ok, false); assert.match(r.error, /없는결재선/); assert.match(r.error, /일반, SSCB, 본부장 전결/);
  r = A.choose(OPTS, '', '', '지운기본');
  assert.strictEqual(r.ok, false); assert.match(r.error, /기본 결재선 "지운기본"/);
  r = A.choose(OPTS, '최근결재선', '', '');
  assert.strictEqual(r.ok, false);
  r = A.choose(OPTS, '', '최근결재선', '');   // 약칭이 우연히 최근결재선이어도 고르지 않음
  assert.strictEqual(r.src, '');
});

/* 사람별 칸 (2026-12-03 사용자 "한사람당 하나씩 해줘, 묶지말고" · "삭제하는 기능이 없네") — 바탕 결재선 가(U1) → 나(U2) → 다(U3) */
const B = (name, off) => (off ? { t: 'base', name, off: true } : { t: 'base', name });
const K = (list) => list.map((x) => (x.t === 'lead' || x.t === 'team' ? x.t : x.name + (x.off ? '!' : ''))).join(',');
const LEAD = { id: 'L1', name: '책임자', dept: '센터', deptCd: 'D9' };

test('compose: 사람별 칸이 있으면 과제책임자를 결재자 사이에 넣고, 뺀 사람(off)은 빠지고, 칸 없는 결재자는 팀장 칸(끝)으로', () => {
  let r = A.compose(base(), ME, LEAD, [B('가'), B('나'), { t: 'lead' }, B('다')]);
  assert.deepStrictEqual([r.mode, ids(r.rec), ords(r.rec)], ['added', 'U1,U2,L1,U3', '1,2,3,4']);
  assert.strictEqual(A.check(r.rec).ok, true);
  r = A.compose(base(), ME, LEAD, [B('가'), { t: 'lead' }, B('나', true), B('다')]);
  assert.strictEqual(ids(r.rec), 'U1,L1,U3', '뺀 사람은 올리지 않음');
  r = A.compose(base(), ME, LEAD, [B('다'), { t: 'lead' }, B('없는사람')]);
  assert.strictEqual(ids(r.rec), 'U3,L1,U1,U2', '칸 없는 가·나는 끝의 팀장 칸, 결재선에 없는 사람별 칸은 무시');
  assert.strictEqual(ids(A.compose(base(), { id: 'L1', name: '책임자' }, LEAD, [B('나'), { t: 'lead' }, B('가'), B('다')]).rec), 'U2,U1,U3', '본인이 과제책임자면 그 단계 없음');
});

test('compose: 사람별 칸이 있으면 바탕 결재선에 이미 든 과제책임자·더한 사람도 자기 칸 자리 (확장이 만든 약칭 결재선을 바탕으로 다시 짜도 같은 차례)', () => {
  const order = [B('가'), J, { t: 'lead' }, B('나'), B('다')];
  const made = A.compose(base(), ME, LEAD, order);   // 약칭 결재선으로 등록되는 줄
  assert.deepStrictEqual([ids(made.rec), made.added], ['U1,J1,L1,U2,U3', ['조주희']]);
  const again = A.compose(A.check(made.rec).rec, ME, LEAD, order);   // 신청 때는 그 약칭 결재선이 바탕
  assert.deepStrictEqual([again.mode, ids(again.rec), again.added], ['already', 'U1,J1,L1,U2,U3', []]);
  assert.deepStrictEqual(again.rec[2], made.rec[2], '바탕 결재선의 행 그대로');
  const moved = A.compose(A.check(made.rec).rec, ME, LEAD, [{ t: 'lead' }, B('가'), B('나'), B('다'), J]);   // 약칭 결재선을 아직 못 고쳤어도 칸 차례대로
  assert.strictEqual(ids(moved.rec), 'L1,U1,U2,U3,J1');
});

test('steps · preview: 사람별 칸도 compose 와 같은 셈 — 뺀 사람은 off, 결재선에 없는 칸은 dup', () => {
  const order = [B('가'), { t: 'lead' }, B('나', true), B('다'), B('없는사람')];
  const r = A.steps('가 → 나 → 다 → 라(공람)', '책임자', '나본인', order);
  assert.deepStrictEqual(r.steps.map((p) => [p.names.join(','), p.skip]), [['가', ''], ['책임자', ''], ['', 'off'], ['다', ''], ['', 'dup'], ['', '']]);   // 끝은 orderOf 가 붙인 팀장 칸(나머지 없음)
  assert.strictEqual(A.preview('가 → 나 → 다 → 라(공람)', '책임자', '나본인', order), '가 → 책임자 → 다 → 라(공람)');
  assert.strictEqual(A.preview('가 → 책임자 → 나', '책임자', '', [{ t: 'lead' }, B('가'), B('나')]), '책임자 → 가 → 나', '결재선에 든 과제책임자도 칸 자리');
});

test('expand: 팀장 묶음을 사람별 칸으로 — 묶음 차례는 올라가는 차례가 그대로이게(결재선에 든 과제책임자·더한 사람은 결재선 자리)', () => {
  assert.strictEqual(K(A.expand([{ t: 'lead' }, { t: 'team' }, J], '가 → 나 → 다 → 라(공람)', '책임자', '나본인')), 'lead,가,나,다,조주희');
  assert.strictEqual(K(A.expand([{ t: 'team' }, { t: 'lead' }], '가 → 나', '책임자', '')), '가,나,lead');
  const inLine = A.expand([{ t: 'lead' }, { t: 'team' }, J], '가 → 책임자 → 조주희 → 나', '책임자', '나본인');
  assert.strictEqual(K(inLine), '가,lead,조주희,나');
  for (const [team, lead, me, order] of [['가 → 책임자 → 조주희 → 나', '책임자', '나본인', [{ t: 'lead' }, { t: 'team' }, J]], ['가 → 나', '가', '가', [{ t: 'lead' }, { t: 'team' }]], ['가 → 나 → 다', '책임자', '', [P, { t: 'team' }, { t: 'lead' }]]])
    assert.strictEqual(A.preview(team, lead, me, A.expand(order, team, lead, me)), A.preview(team, lead, me, order), `푼 차례 = 묶음 차례 (${team})`);
  assert.strictEqual(K(A.expand([{ t: 'lead' }, { t: 'team' }], '가 → 나', '가', '가')), 'lead,가,나', '본인이 과제책임자면 결재선의 본인은 결재자 칸 그대로');
  assert.strictEqual(K(A.expand([B('나'), { t: 'lead' }, B('가', true), B('옛사람'), { t: 'team' }], '가 → 나 → 다', '책임자', '')), '나,lead,가!,다', '이미 푼 차례: 칸 없는 사람만 팀장 자리에, 결재선에 없는 칸은 버림');
  assert.strictEqual(K(A.expand([{ t: 'lead' }, { t: 'team' }], '', '책임자', '')), 'lead,team', '결재자 이름을 모르면 그대로');
  assert.strictEqual(K(A.expand([{ t: 'lead' }, { t: 'team' }], '책임자', '책임자', '')), 'lead,team', '풀 사람이 없으면(결재선이 과제책임자뿐) 그대로');
});

test('collapse: 묶음으로 나타낼 수 있으면 묶음으로, 사이에 끼웠거나 뺀 사람이 있으면 사람별 칸 그대로 · orderToSave 가 사람별 칸을 간직', () => {
  const who = '가 → 나 → 다';
  assert.strictEqual(K(A.collapse([{ t: 'lead' }, B('가'), B('나'), B('다'), J], who, '책임자', '')), 'lead,team,조주희');
  assert.strictEqual(A.orderToSave(A.collapse([{ t: 'lead' }, B('가'), B('나'), B('다')], who, '책임자', ''), '팀원', []), null, '기본 차례와 같으면 저장 안 함');
  assert.strictEqual(K(A.collapse([B('가'), B('나'), { t: 'lead' }, B('다')], who, '책임자', '')), '가,나,lead,다');
  assert.strictEqual(K(A.collapse([{ t: 'lead' }, B('나'), B('가'), B('다')], who, '책임자', '')), 'lead,나,가,다', '결재선과 차례가 다르면 그대로');
  assert.strictEqual(K(A.collapse([{ t: 'lead' }, B('가'), B('나', true), B('다')], who, '책임자', '')), 'lead,가,나!,다', '뺀 사람이 있으면 그대로');
  assert.strictEqual(K(A.collapse([B('가'), { t: 'lead' }, B('나')], '가 → 책임자 → 나', '책임자', '')), 'team,lead', '결재선에 든 과제책임자가 결재선 자리면 묶음');
  assert.strictEqual(K(A.collapse([{ t: 'lead' }, B('가'), B('나')], '가 → 책임자 → 나', '책임자', '')), 'lead,가,나', '결재선 자리에서 옮겼으면 사람별 칸');
  assert.deepStrictEqual(A.orderToSave([B('가'), { t: 'lead' }, Object.assign({ x: 1 }, B('나', true)), B('다')], '팀원', []), [B('가'), { t: 'lead' }, B('나', true), B('다'), { t: 'team' }]);
  assert.strictEqual(K(A.orderOf({ order: [B('가'), B('가'), { t: 'base', name: '' }, { t: 'lead' }] }, '')), '가,lead,team', '같은 이름 칸은 하나, 이름 없는 칸은 버림');
});

console.log(`\n${n - failed}/${n} 통과`);
if (failed) process.exit(1);
