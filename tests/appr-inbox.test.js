/* lib/appr-inbox.js — 패널에서 받은 결재요청을 바로 결재: 개인결재함 화면(rappr_0002_01.js)의 일괄결재와 같은 점검·같은 입력인지, 목록 그리기·단추 흐름.
 * 가짜 call 로만 돈다(실 R&D ERP 에 쓰지 않음). 실행: node tests/appr-inbox.test.js */
globalThis.self = globalThis;
const path = require('path');
const assert = require('assert');
const root = path.join(__dirname, '..');
for (const f of ['lib/format.js', 'lib/appr-inbox.js', 'lib/render.js']) require(path.join(root, f));
const A = KRX_APPR_INBOX, R = KRX_RENDER;
let n = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);

// 2026-12-30 실측 화면 HTML 의 숨은 칸(값만 바꿈) · 결재함 목록 행(rappr_0001_01_r015)
const PAGE = `<html><body>
<input type="hidden" id="APPRBOX_TYPE"					name="APPRBOX_TYPE"					value="2" />
<input type="hidden" id="USEFAC_SEQ_NO"   				name="USEFAC_SEQ_NO"     			value="10"/>
<input type="hidden" id="USER_ID"         				name="USER_ID"           			value="U1"/>
<input type="hidden" id="APPR_ESSEN_SET"  				name="APPR_ESSEN_SET"    			value=""/>
<input type="hidden" id="EQUIP_ESSEN_SET" 				name="EQUIP_ESSEN_SET"   			value=""/>
<input type="hidden" id="AUDIT_USE_YN"					name="AUDIT_USE_YN"					value="N"/>
<input type="hidden" id="AUDIT_STD_GB"					name="AUDIT_STD_GB"					value=""/>
<input type="hidden" id="AUDIT_TGT_AMT"					name="AUDIT_TGT_AMT"				value="0"/>
<input type="hidden" id="PURCH_AUDIT_USE_YN"			name="PURCH_AUDIT_USE_YN"			value="N"/>
<input type="hidden" id="TAX_DCL_CLOS_APPL_CTRL_YN"		name="TAX_DCL_CLOS_APPL_CTRL_YN"	value="N"/>
<input type="hidden" id="APPR_PART_RT_CNTRL_YN"			name="APPR_PART_RT_CNTRL_YN"		value="Y"/>
<input type="hidden" id="EXP_APPR_USE_YN" 				name="EXP_APPR_USE_YN"   			value="" />
</body></html>`;
const row = (v) => Object.assign({ APPR_SEQ_NO: '12984', APPR_STS_SEQ_NO: '3', APPR_STS: '2', APPRLINE_KIND: '2', PROC_TYP_CD: 'P10', PRJ_NO: '2026-0000-01', REQ_CNT: '60', SLIP_DT: '', EXP_DOC_TYP_CD: '10',
  BASIS_DOC_APPR_SEQ_NO: '0', PRJ_CARD_DIV_CD: '150', PART_RT_CNTRL_YN: 'Y', BGT_MOD_CNTRL_YN: 'N', AUDIT_APPL_SEQ: '0', AUDIT_DIV_CD: '', AUDIT_TGT_YN: 'N', REQ_DOC_NO: '17', REQ_AMT: '345670',
  DOC_NO: '2026-12-0001', DRAFT_USER_NM: '김신청' }, v);
const cfg = (v) => Object.assign({ USEFAC_SEQ_NO: '10', USER_ID: 'U1', APPR_ESSEN_SET: '', EQUIP_ESSEN_SET: '', AUDIT_USE_YN: 'N', AUDIT_STD_GB: '', AUDIT_TGT_AMT: '0', PURCH_AUDIT_USE_YN: 'N', TAX_DCL_CLOS_APPL_CTRL_YN: 'N', APPR_PART_RT_CNTRL_YN: 'Y', EXP_APPR_USE_YN: 'Y' }, v);
/* 가짜 서비스: 답 { [서비스]: 값 | (input) => 값 } — 부른 차례를 calls 에 */
const fake = (answers) => {
  const calls = [];
  const call = async (svc, input) => {
    calls.push([svc, input]);
    const a = Object.prototype.hasOwnProperty.call(answers || {}, svc) ? answers[svc] : {};
    const v = typeof a === 'function' ? a(input) : a;
    if (v instanceof Error) throw v;
    return v;
  };
  return { call, calls, names: () => calls.map((c) => c[0]) };
};
const deps = (f, rows, page) => ({ call: f.call, page: async () => (page === undefined ? PAGE : page), listInput: () => ({ APPRBOX_GB: '2' }) });
const svcErr = (msg) => Object.assign(new Error(`rappr_0000_01_c001: ${msg}`), { kind: 'service' });

test('cfgFromHtml: 숨은 칸을 읽고(값이 빈 칸 포함), 결재함 화면이 아니면 null', () => {
  const c = A.cfgFromHtml(PAGE);
  assert.strictEqual(c.USEFAC_SEQ_NO, '10'); assert.strictEqual(c.USER_ID, 'U1'); assert.strictEqual(c.APPR_ESSEN_SET, ''); assert.strictEqual(c.APPR_PART_RT_CNTRL_YN, 'Y');
  assert.strictEqual(c.EXP_APPR_USE_YN, undefined, 'EXP_APPR_USE_YN 은 화면이 서비스로 채우는 값이라 HTML 에서 읽지 않음');
  assert.strictEqual(A.cfgFromHtml('<html><form id="login"><input id="USER_ID" value="x"></form></html>'), null);
  assert.strictEqual(A.cfgFromHtml(''), null);
});

test('plan: 일반청구(P10)는 분개 → 이지바로 점검 뒤 화면 uf_apprProc 과 같은 REC_APPR 한 줄', async () => {
  const f = fake({ rappr_0001_01_r005: { REC: [{ ATIT_CD: '5110', ATIT_NM: '연구활동비' }] }, rappr_0001_01_r008: { CNT: '0' } });
  const p = await A.plan(row(), cfg(), f.call);
  assert.strictEqual(p.ok, true);
  assert.deepStrictEqual(f.names(), ['rappr_0001_01_r005', 'rappr_0001_01_r008']);
  assert.deepStrictEqual(f.calls[0][1], { USEFAC_SEQ_NO: '10', PRJ_NO: '2026-0000-01', REQ_CNT: '60', PROC_TYP_CD: 'P10' });
  assert.deepStrictEqual(f.calls[1][1], { USEFAC_SEQ_NO: '10', APPR_SEQ_NO: '12984' });
  assert.deepStrictEqual(p.rec, { APPR_SEQ_NO: '12984', APPR_STS_SEQ_NO: '3', PROC_TYP_CD: 'P10', PRJ_NO: '2026-0000-01', REQ_CNT: '60', SLIP_DT: '', CARD_REQ_SLIP_DT: '', EXP_APPR_USE_YN: 'Y', EXP_DOC_TYP_CD: '10', BASIS_DOC_APPR_SEQ_NO: '0', PRJ_CARD_DIV_CD: '150' });
});

test('plan: 화면이 일괄결재에서 빼는 건은 까닭과 함께 막음 — 서비스를 부르기 전에', async () => {
  for (const [v, re] of [[{ PROC_TYP_CD: 'P34' }, /사비입금/], [{ PROC_TYP_CD: 'P28' }, /인건비풀/], [{ PROC_TYP_CD: 'PT16' }, /지재권/], [{ PROC_TYP_CD: 'TT01' }, /지재권/], [{ APPRLINE_KIND: '4' }, /공람/],
    [{ PROC_TYP_CD: 'P26', PART_RT_CNTRL_YN: 'Y' }, /계상률/], [{ APPR_SEQ_NO: '' }, /결재 순번/]]) {
    const f = fake({});
    const p = await A.plan(row(v), cfg(), f.call);
    assert.strictEqual(p.ok, false, JSON.stringify(v)); assert.ok(re.test(p.why), p.why); assert.ok(/개인결재함/.test(p.why));
    assert.deepStrictEqual(f.names(), [], JSON.stringify(v));
  }
  // 참여인력(P26)도 계상률 통제를 끈 기관(APPR_PART_RT_CNTRL_YN N)이면 통과 — 이지바로 대상 업무가 아니라 분개만 봄
  const f = fake({ rappr_0001_01_r005: { REC: [] } });
  assert.strictEqual((await A.plan(row({ PROC_TYP_CD: 'P26' }), cfg({ APPR_PART_RT_CNTRL_YN: 'N' }), f.call)).ok, true);
  assert.deepStrictEqual(f.names(), ['rappr_0001_01_r005']);
  // 산학협력단 분과(PT31)는 지재권 예외
  assert.strictEqual((await A.plan(row({ PROC_TYP_CD: 'PT31' }), cfg(), fake({ rappr_0001_01_r005: { REC: [] } }).call)).ok, true);
});

test('plan: 분개 빈 줄 · 이지바로 · 부가세 · 감사 · 필수결재자 · 예산변경 점검', async () => {
  let p = await A.plan(row(), cfg(), fake({ rappr_0001_01_r005: { REC: [{ ATIT_CD: '5110', ATIT_NM: '' }] } }).call);
  assert.ok(!p.ok && /분개/.test(p.why), p.why);
  p = await A.plan(row(), cfg(), fake({ rappr_0001_01_r008: { CNT: '2' } }).call);
  assert.ok(!p.ok && /이지바로/.test(p.why), p.why);
  let f = fake({ rappr_0001_01_r014: { VAT_AFTCS_REQ_RESN: '마감 후 청구' } });
  p = await A.plan(row(), cfg({ TAX_DCL_CLOS_APPL_CTRL_YN: 'Y' }), f.call);
  assert.ok(!p.ok && /부가세/.test(p.why), p.why); assert.ok(f.names().includes('rappr_0001_01_r014'));
  p = await A.plan(row({ AUDIT_TGT_YN: 'Y', AUDIT_DIV_CD: '10' }), cfg({ AUDIT_USE_YN: 'Y', AUDIT_STD_GB: '20' }), fake({}).call);
  assert.ok(!p.ok && /감사/.test(p.why), p.why);
  p = await A.plan(row({ AUDIT_TGT_YN: 'Y' }), cfg({ AUDIT_USE_YN: 'Y', AUDIT_STD_GB: '30', AUDIT_TGT_AMT: '300,000' }), fake({}).call);
  assert.ok(!p.ok && /감사 대상 금액/.test(p.why), p.why);
  // 필수결재자: 기준(APPR_ESSEN_SET 10·30)을 켠 기관만 r012 를 부르고 1030 이면 막음
  f = fake({ rappr_0001_01_r012: { ERR_CD: '1030' } });
  p = await A.plan(row(), cfg({ APPR_ESSEN_SET: '10' }), f.call);
  assert.ok(!p.ok && /필수결재자/.test(p.why), p.why);
  assert.deepStrictEqual(f.calls[0], ['rappr_0001_01_r012', { USEFAC_SEQ_NO: '10', APPR_USER_ID: 'U1', CHECK_CLS: '1', APPR_SEQ_NO: '12984', PROC_TYP_CD: 'P10' }]);
  f = fake({ rappr_0001_01_r013: { ERR_CD: '1030' } });
  p = await A.plan(row(), cfg({ EQUIP_ESSEN_SET: '30' }), f.call);
  assert.ok(!p.ok && /필수결재자/.test(p.why)); assert.deepStrictEqual(f.names(), ['rappr_0001_01_r013']);
  // 결의서 전자결재를 쓰는 기관의 결의서(EXP_DOC_TYP_CD 20)는 필수결재자 점검 대상이 아님
  f = fake({ rappr_0001_01_r012: { ERR_CD: '1030' } });
  assert.strictEqual((await A.plan(row({ EXP_DOC_TYP_CD: '20' }), cfg({ APPR_ESSEN_SET: '10' }), f.call)).ok, true);
  // 예산변경(P27)
  p = await A.plan(row({ PROC_TYP_CD: 'P27', BGT_MOD_CNTRL_YN: 'Y' }), cfg(), fake({}).call);
  assert.ok(!p.ok && /예산변경/.test(p.why), p.why);
  f = fake({ rappr_0002_01_r002: { REC: [{ GBN: 'ATIT_CD' }] } });
  p = await A.plan(row({ PROC_TYP_CD: 'P27' }), cfg(), f.call);
  assert.ok(!p.ok && /예산변경/.test(p.why)); assert.deepStrictEqual(f.calls[0], ['rappr_0002_01_r002', { PRJ_NO: '2026-0000-01', REQ_CNT: '60' }]);
});

test('approve: 화면 값 → 전자결재 사용여부 → 목록에서 그 건 → 점검 → rappr_0000_01_c001 한 건', async () => {
  const f = fake({ rcomm_0064_01_r001: { EXP_APPR_USE_YN: 'Y' }, rappr_0001_01_r015: { REC: [row({ APPR_SEQ_NO: '1' }), row()] }, rappr_0001_01_r005: { REC: [] }, rappr_0001_01_r008: { CNT: '0' }, rappr_0000_01_c001: {} });
  const r = await A.approve('12984', deps(f));
  assert.deepStrictEqual(r, { ok: true, docNo: '2026-12-0001', amount: 345670, draftUser: '김신청' });
  assert.deepStrictEqual(f.names(), ['rcomm_0064_01_r001', 'rappr_0001_01_r015', 'rappr_0001_01_r005', 'rappr_0001_01_r008', 'rappr_0000_01_c001']);
  assert.deepStrictEqual(f.calls[1][1], { APPRBOX_GB: '2' });
  const sent = f.calls[4][1];
  assert.strictEqual(sent.REC_APPR.length, 1); assert.strictEqual(sent.REC_APPR[0].APPR_SEQ_NO, '12984'); assert.strictEqual(sent.REC_APPR[0].EXP_APPR_USE_YN, 'Y');
});

test('approve: 회의사전신청(F03)은 결재 뒤 화면처럼 모바일 알림, 알림이 실패해도 결재는 성공', async () => {
  const f = fake({ rcomm_0064_01_r001: { EXP_APPR_USE_YN: 'N' }, rappr_0001_01_r015: { REC: [row({ PROC_TYP_CD: 'F03' })] }, rappr_0001_01_r005: { REC: [] }, rtask_0142_02_c003: new Error('x') });
  const r = await A.approve('12984', deps(f));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(f.calls.slice(-2).map((c) => c[0]), ['rappr_0000_01_c001', 'rtask_0142_02_c003']);
  assert.deepStrictEqual(f.calls[f.calls.length - 1][1], { NOTI_CATE_CD: '12', PROC_TYP_CD: '20', PRJ_NO: '2026-0000-01', REQ_CNT: '60' });
  assert.strictEqual(f.calls[f.calls.length - 2][1].REC_APPR[0].EXP_APPR_USE_YN, 'N');
});

test('approve: 결재하지 않는 경우 — 로그인 · 목록에 없음 · 점검에 걸림 · 순번 없음 · 점검 서비스 실패 — 에는 c001 을 부르지 않음', async () => {
  let f = fake({});
  let r = await A.approve('12984', deps(f, null, '<html><body>로그인</body></html>'));
  assert.ok(!r.ok && r.kind === 'login'); assert.deepStrictEqual(f.names(), []);
  f = fake({ rappr_0001_01_r015: { REC: [row({ APPR_SEQ_NO: '7' })] } });
  r = await A.approve('12984', deps(f));
  assert.ok(!r.ok && r.gone && /이미 결재/.test(r.error)); assert.ok(!f.names().includes('rappr_0000_01_c001'));
  f = fake({ rappr_0001_01_r015: { REC: [row({ PROC_TYP_CD: 'P34' })] } });
  r = await A.approve('12984', deps(f));
  assert.ok(!r.ok && r.blocked && /사비입금/.test(r.error)); assert.ok(!f.names().includes('rappr_0000_01_c001'));
  f = fake({ rappr_0001_01_r015: { REC: [row(), row()] } });
  r = await A.approve('12984', deps(f));
  assert.ok(!r.ok && r.blocked); assert.ok(!f.names().includes('rappr_0000_01_c001'));
  r = await A.approve('', deps(fake({})));
  assert.ok(!r.ok && !r.sent);
  f = fake({ rappr_0001_01_r015: { REC: [row()] }, rappr_0001_01_r005: Object.assign(new Error('rappr_0001_01_r005: 조회 오류'), { kind: 'service' }) });
  r = await A.approve('12984', deps(f));
  assert.ok(!r.ok && !r.sent && r.error === '조회 오류', JSON.stringify(r)); assert.ok(!f.names().includes('rappr_0000_01_c001'));
  f = fake({ rappr_0001_01_r015: Object.assign(new Error('로그인 페이지가 반환되었습니다.'), { kind: 'login' }) });
  r = await A.approve('12984', deps(f));
  assert.ok(!r.ok && r.kind === 'login' && /로그인이 필요/.test(r.error));
});

test('approve: 결재 서비스가 거절하면 그 글을(<br>·서비스 이름 없이), 통신이 끊기면 결과를 모른다고(sent) 알림', async () => {
  const base = { rappr_0001_01_r015: { REC: [row()] }, rappr_0001_01_r005: { REC: [] } };
  let r = await A.approve('12984', deps(fake(Object.assign({}, base, { rappr_0000_01_c001: svcErr('예산이 부족합니다.<br>확인하세요') }))));
  assert.deepStrictEqual([r.ok, r.sent, r.error], [false, true, '예산이 부족합니다. 확인하세요']);
  r = await A.approve('12984', deps(fake(Object.assign({}, base, { rappr_0000_01_c001: Object.assign(new Error('네트워크 오류: Failed to fetch'), { kind: 'network' }) }))));
  assert.ok(!r.ok && r.sent && /결재 결과를 확인하지 못했습니다/.test(r.error), r.error);
});

/* ---------- 패널 ---------- */
const item = (v) => Object.assign({ apprSeqNo: '12984', procTypCd: 'P10', docNo: 'D-1', procTyp: '청구서작성', prjNm: 'AB급 과제', prjRspr: '김책임', amount: 345670, cont: '회의비 <b>', draftUser: '김신청', draftDate: '20261230091324', status: '결재대기', expStatus: '', dept: '', online: '' }, v);
const LINK = { href: 'https://rnd.krs.co.kr/x#krext=1', title: '개인결재함 열기' };
const open = (v) => Object.assign({ expanded: new Set([A.KEY]) }, v);

test('html: 결재 칸을 누르기 전에는 아무것도 없고, 누르면 목록과 [결재 바로가기] — 건이 없어도 바로가기는 보임', () => {
  const d = { inbox: { mine: 1, items: [item()] } };
  assert.strictEqual(A.html(d, { expanded: new Set() }, LINK), '');
  const out = A.html(d, open(), LINK);
  assert.ok(out.includes('받은 결재요청 1건') && out.includes('결재 바로가기') && out.includes('href="https://rnd.krs.co.kr/x#krext=1"'));
  assert.ok(out.includes('data-act="ib-ask" data-seq="12984"') && out.includes('345,670원') && out.includes('김신청') && out.includes('12.30 09:13'));
  assert.ok(out.includes('회의비 &lt;b&gt;') && !out.includes('회의비 <b>'), '글은 이스케이프');
  const none = A.html({ inbox: { mine: 0, items: [] } }, open(), LINK);
  assert.ok(none.includes('결재할 건이 없습니다') && none.includes('결재 바로가기') && !none.includes('data-act="ib-ask"'));
  assert.ok(A.html({ inbox: null, inboxError: '조회 실패' }, open(), LINK).includes('결재대기 조회 오류: 조회 실패'));
  assert.ok(A.html({ inbox: { mine: 2, items: [], itemsError: 'x' } }, open(), LINK).includes('목록을 받지 못했습니다'));
});

test('html: [결재] → 확인 줄(결재·취소) → 결재 중 → 오류 글, 순번 없는 옛 목록은 단추 없음, 8건 넘으면 나머지 수', () => {
  const d = { inbox: { mine: 1, items: [item()] } };
  const ask = A.html(d, open({ inboxAct: { 12984: { step: 'ask' } } }), LINK);
  assert.ok(ask.includes('data-act="ib-yes"') && ask.includes('data-act="ib-no"') && ask.includes('결재할까요?') && !ask.includes('data-act="ib-ask"'));
  const busy = A.html(d, open({ inboxAct: { 12984: { step: 'busy' } } }), LINK);
  assert.ok(busy.includes('결재 중…') && !busy.includes('data-act="ib-'));
  const err = A.html(d, open({ inboxAct: { 12984: { step: 'err', msg: '분개정보가 비어 있는 건입니다' } } }), LINK);
  assert.ok(err.includes('분개정보가 비어 있는 건입니다') && err.includes('data-act="ib-ask"'), '오류 뒤에는 다시 누를 수 있음');
  assert.ok(!A.html({ inbox: { mine: 1, items: [item({ apprSeqNo: '' })] } }, open(), LINK).includes('data-act="ib-'));
  const many = A.html({ inbox: { mine: 10, items: Array.from({ length: 10 }, (_, i) => item({ apprSeqNo: String(i + 1) })) } }, open(), LINK);
  assert.strictEqual((many.match(/data-act="ib-ask"/g) || []).length, 8); assert.ok(many.includes('외 2건'));
  assert.ok(A.html(d, open({ inboxNote: { msg: '결재 완료 — 김신청 · 345,670원' } }), LINK).includes('결재 완료 — 김신청'));
});

test('bind: 확인을 거쳐야만 inboxApprove 를 보내고, 성공하면 그 행을 빼고 결과를 남김 · 실패하면 행에 까닭', async () => {
  const sent = [];
  let answer = { ok: true, draftUser: '김신청', amount: 345670, docNo: 'D-1' };
  globalThis.chrome = { runtime: { sendMessage: async (m) => { sent.push(m); return answer; } } };
  let handler = null, draws = 0;
  const host = { addEventListener: (t, fn) => { handler = fn; } };
  const state = { expanded: new Set([A.KEY]), data: { inbox: { mine: 2, items: [item(), item({ apprSeqNo: '5' })] } } };
  A.bind(host, state, () => { draws++; });
  const click = (act, seq) => handler({ preventDefault() {}, target: { closest: (sel) => (sel === '[data-act^="ib-"]' ? { dataset: { act, seq } } : null) } });
  click('ib-yes', '12984');   // 확인 줄 없이 온 결재는 무시
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(sent, []);
  click('ib-ask', '12984'); assert.deepStrictEqual(state.inboxAct, { 12984: { step: 'ask' } });
  click('ib-ask', '5'); assert.deepStrictEqual(state.inboxAct, { 5: { step: 'ask' } }, '확인 줄은 한 번에 한 건');
  click('ib-no', '5'); assert.deepStrictEqual(state.inboxAct, {});
  click('ib-ask', '12984'); click('ib-yes', '12984');
  assert.strictEqual(state.inboxAct['12984'].step, 'busy');
  click('ib-yes', '12984');   // 결재 중 다시 눌러도 한 번만
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(sent, [{ type: 'inboxApprove', apprSeqNo: '12984' }]);
  assert.deepStrictEqual(state.data.inbox.items.map((it) => it.apprSeqNo), ['5']); assert.strictEqual(state.data.inbox.mine, 1);
  assert.deepStrictEqual(state.inboxNote, { msg: '결재 완료 — 김신청 · 345,670원' }); assert.deepStrictEqual(state.inboxAct, {});
  answer = { ok: false, blocked: true, error: '공람 건입니다 — R&D ERP 개인결재함에서 결재하세요' };
  click('ib-ask', '5'); click('ib-yes', '5');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepStrictEqual(state.inboxAct, { 5: { step: 'err', msg: answer.error } }); assert.strictEqual(state.data.inbox.items.length, 1);
  answer = { ok: false, gone: true, error: '결재대기함에 없는 건입니다 — 이미 결재됐거나 신청자가 회수했습니다' };
  click('ib-ask', '5'); click('ib-yes', '5');
  await new Promise((r) => setTimeout(r, 0));
  assert.strictEqual(state.data.inbox.items.length, 0); assert.ok(state.inboxNote.err && /이미 결재/.test(state.inboxNote.msg));
  assert.ok(draws > 0);
  delete globalThis.chrome;
});

test('render: 결재 칸은 개인결재함 링크가 아니라 목록을 펼치는 칸, 펼치면 바로가기가 개인결재함 딥링크', () => {
  const host = { innerHTML: '', classList: { toggle() {}, add() {}, remove() {} }, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, dataset: {} };
  const data = { ts: Date.now(), projects: [], totalCount: 0, totalAmount: 0, unapproved: { ts: Date.now(), temp: 0, supplement: 0, apply: 1, purchase: 0 }, inbox: { ts: Date.now(), mine: 1, dept: 0, items: [item()] } };
  const draw = (state) => { try { R.render(host, state); } catch (e) { return null; } return host.innerHTML; };
  const closed = draw({ mode: 'popup', loading: false, data, expanded: new Set(), section: 'cards', view: 'project' });
  if (closed == null) { console.log('     (render 는 DOM 이 필요해 건너뜀)'); return; }
  assert.ok(/data-act="prj" data-prj="__inbox" aria-expanded="false"/.test(closed), '결재 칸이 펼치기 칸');
  assert.ok(!closed.includes('krext-ib-go') && !closed.includes('data-act="ib-ask"'), '누르기 전에는 목록·바로가기 없음');
  const opened = draw({ mode: 'popup', loading: false, data, expanded: new Set([A.KEY]), section: 'cards', view: 'project' });
  assert.ok(/data-prj="__inbox" aria-expanded="true"/.test(opened) && opened.includes('krext-ib-go') && opened.includes('결재 바로가기 ↗') && opened.includes('data-act="ib-ask"'));
  assert.ok(/rappr_0002_01\.act/.test(decodeURIComponent(opened.slice(opened.indexOf('krext-ib-go')))), '바로가기 = 개인결재함');
});

(async () => {
  let failed = 0;
  for (const [name, fn] of queue) {
    try { await fn(); n++; console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; }
  }
  console.log(`${n}/${queue.length} 통과${failed ? ` · 실패 ${failed}` : ''}`);
})();
