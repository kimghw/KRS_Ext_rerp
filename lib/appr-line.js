/* 결의서 신청의 결재선 — 기본결재선 "일반"(P11_BASE_APPRLINE_STGUP 90) 결재정보 팝업(appr0043_13) 대신 쓸 결재선을 짠다 (content/rnd-claim.js handleGeneralApprPopup).
 * 위임전결(2026-11-26 사용자 "과제 책임자랑 아닌거랑 위임전결이 다른데" · "과제 책임자 결재를 받아야 하는건 알고 있지?"):
 *   신청자가 그 과제의 과제책임자 본인이면 저장된 결재선 그대로, 아니면 과제책임자(결재)를 저장된 결재선 맨 앞에 넣는다(이미 결재자로 있으면 그대로).
 *   과제책임자가 원장·소장(부서가 연구소·연구원·기술원·센터·본부 직속)이면 맨 앞이 아니라 팀장(나와 같은 부서의 결재자) 다음에 넣는다(2026-12-02).
 *   저장된 결재선 가운데 과제책임자가 이미 결재자로 든 것이 있으면 그 결재선을 바탕으로 고른다(hasApprover — 책임자별로 저장해 둔 결재선의 순서 그대로).
 *   과제책임자 = rcomm_0043_01_r004 {USEFAC_SEQ_NO, PRJ_NO} → PRJ_RSPR_EMP_ID · PRJ_RSPR_EMP_NM(ERP 결재선 팝업이 "과제책임자"(80) 결재자로 쓰는 값 — APPR_USER_ID 와 같은 ID),
 *   본인 = 팝업 문서의 USER_ID. ID 가 다른데 이름이 같으면 가리지 못한 것으로 보고 멈춘다(과제책임자 결재를 빠뜨리지 않게).
 * 바탕 결재선: 이름 있는 저장 결재선(결재선관리) 먼저, 최근결재선(KEY 0)은 마지막 — 최근결재선은 신청 때마다 appr0043_12 로 덮어써지므로 지난 과제의 과제책임자가 남아 있을 수 있다.
 *   최근결재선을 바탕으로 쓸 때는 지난번 확장이 앞에 넣었던 과제책임자 행(storage.local apprLeadAdded)을 뗀다.
 * 공용(content script · node 테스트), 부수 효과 없음. 테스트: node tests/appr-line.test.js */
(function (g) {
  'use strict';
  const s = (v) => String(v == null ? '' : v).trim();

  /* appr0043_05 의 [{key, name}] — 이름 있는 결재선 먼저, 최근결재선(0)은 마지막 */
  function orderOptions(opts) {
    const list = Array.isArray(opts) ? opts : [];
    return list.filter((o) => s(o.key) !== '0').concat(list.filter((o) => s(o.key) === '0'));
  }

  /* 팝업 표의 행(appr0043_04 REC) → 등록 입력(appr0043_12 REC): 부서(DEPT_USER_GB 1)는 부서명·부서코드만, 사용자(2)는 사번·이름·직급 */
  function toRec(rows) {
    return (Array.isArray(rows) ? rows : []).map((r) => {
      const dept = s(r.DEPT_USER_GB) === '1';
      return { APPR_ORD: s(r.APPR_ORD), DEPT_USER_GB: s(r.DEPT_USER_GB), POS_NM: dept ? '' : s(r.APPR_POS_NM || r.POS_NM), USER_NM: dept ? s(r.DEPT_NM) : s(r.USER_NM),
        APPR_USER_ID: dept ? '' : s(r.APPR_USER_ID), DEPT_CD: s(r.DEPT_CD), DEPT_NM: s(r.DEPT_NM), APPRLINE_USER_GB: s(r.APPRLINE_USER_GB), APPR_POS_CD: dept ? '' : s(r.APPR_POS_CD), REQD_YN: 'N' };
    });
  }

  const renumber = (rec) => rec.map((r, i) => Object.assign({}, r, { APPR_ORD: String(i + 1) }));

  /* 팝업(uf_rcomm_0043_13Params)과 같은 검사: 같은 사람이 결재자·공람자면 중단, 그 밖의 중복은 뒤 행 제거, 순번은 1부터 연속 */
  function check(rec) {
    const kept = [];
    for (const r of rec || []) {
      const dup = kept.find((k) => k.APPR_USER_ID === r.APPR_USER_ID);
      if (dup && r.APPRLINE_USER_GB === '4') return { ok: false, error: '결재자와 공람자를 동일인으로 지정할 수 없습니다 (결재선을 고치세요)' };
      if (!dup) kept.push(r);
    }
    if (kept.map((r) => Number(r.APPR_ORD)).sort((a, b) => a - b).some((n, i) => n !== i + 1)) return { ok: false, error: '결재자 순번이 1부터 연속이 아닙니다 (결재선을 고치세요)' };
    return { ok: true, rec: kept };
  }

  /* 최근결재선을 바탕으로 쓸 때: 지난번 확장이 넣었던 과제책임자(addedId)가 아직 그 자리(idx — 맨 앞 0, 원장·소장이면 팀장 다음)에 있으면 뗀다 */
  function stripAdded(rec, addedId, idx) {
    const id = s(addedId), i = Number(idx) || 0;
    if (id && rec.length > 1 && rec[i] && rec[i].APPR_USER_ID === id) return renumber(rec.filter((_, k) => k !== i));
    return rec;
  }

  /* 저장된 결재선의 행(appr0043_04 REC)에 그 사람이 결재자(2)로 있는가 — 과제책임자가 이미 든 저장 결재선을 먼저 고르는 데 쓴다 */
  const hasApprover = (rows, id) => !!s(id) && (Array.isArray(rows) ? rows : []).some((r) => s(r.APPR_USER_ID) === s(id) && s(r.APPRLINE_USER_GB) === '2');

  /* 원장·소장급인가 — rERP 에는 직책이 없어(POS_NM 은 직급 P1·G3 꼴) 소속 부서가 팀이 아니라 연구소·연구원·기술원·센터·본부 직속이면 그 장으로 본다
   * (2026-12-02 기록된 결재선: 소장 "(사)한국선급 친환경선박해양연구소" · 센터장 "(사)한국선급 AI융합센터" · 팀장 "(사)한국선급 선박해양기술팀") */
  const isHead = (lead) => /(연구소|연구원|기술원|센터|본부)$/.test(s(lead && lead.dept));

  /* 과제책임자: r004 응답 d + (있으면) 인적정보 검색 행 people(rcomm_0008_01 REC — EMP_NO · EMP_NM · DEPT_NM · POS_NM …)에서 부서·직급을 채운다.
   * 검색 행은 사번이 같은 것, 없으면 이름이 같은 사람이 하나뿐일 때만 */
  function leadOf(d, people) {
    const id = s(d && d.PRJ_RSPR_EMP_ID);
    if (!id) return null;
    const name = s(d.PRJ_RSPR_EMP_NM);
    const list = Array.isArray(people) ? people : [];
    const same = name ? list.filter((x) => s(x.EMP_NM) === name) : [];
    const p = list.find((x) => s(x.EMP_NO) === id || s(x.USER_ID) === id) || (same.length === 1 ? same[0] : {});
    return { id, name: name || s(p.EMP_NM),
      dept: s(d.PRJ_RSPR_EMP_DEPT_NM || d.PRJ_RSPR_DEPT_NM || d.DEPT_NM || p.DEPT_NM), deptCd: s(d.PRJ_RSPR_EMP_DEPT_CD || d.PRJ_RSPR_DEPT_CD || d.DEPT_CD || p.DEPT_CD),
      pos: s(d.PRJ_RSPR_POS_NM || d.POS_NM || p.POS_NM), posCd: s(d.PRJ_RSPR_POS_CD || d.APPR_POS_CD || d.POS_CD || p.APPR_POS_CD || p.POS_CD) };
  }

  const leadRow = (lead) => ({ APPR_ORD: '1', DEPT_USER_GB: '2', POS_NM: lead.pos || '', USER_NM: lead.name || '', APPR_USER_ID: lead.id, DEPT_CD: lead.deptCd || '', DEPT_NM: lead.dept || '',
    APPRLINE_USER_GB: '2', APPR_POS_CD: lead.posCd || '', REQD_YN: 'N' });

  /* 본인이 과제책임자인가: 'self' · 'other' · 'ambiguous'(ID 는 다른데 이름이 같음) */
  function whoIs(me, lead) {
    const myId = s(me && me.id), myNm = s(me && me.name);
    if (myId && myId === lead.id) return 'self';
    if (myNm && lead.name && myNm === lead.name) return 'ambiguous';
    return 'other';
  }

  /* 위임전결: 바탕 결재선 rec(check 를 거친 것)에 과제책임자 결재를 맞춘다. me = { id, name, deptCd(내 부서 코드 — 팀장 찾기) }.
   * 넣는 자리: 보통은 맨 앞, 과제책임자가 원장·소장(isHead)이면 팀장 다음(2026-12-02 사용자 "과제 책임자가 원장 또는 소장이면 팀장 다음에 과제책임자가 들어 가야") —
   *   팀장 = 결재선에서 나와 같은 부서(DEPT_CD)인 마지막 결재자. 과제책임자의 부서나 팀장을 못 가리면 멈춘다(순서를 틀리게 올리지 않게).
   * → { ok, rec, mode: 'self'(본인이 책임자 — 그대로) | 'already'(이미 결재자) | 'added'(넣음), after(팀장 다음에 넣었으면 그 팀장 이름), lead } 또는 { ok: false, error } */
  function withLead(rec, me, lead) {
    if (!lead || !lead.id) return { ok: false, error: '과제책임자를 확인하지 못했습니다 — 과제책임자 결재가 필요한지 알 수 없어 멈춥니다 (탭에서 신청 버튼으로 결재선을 고르세요)' };
    const who = whoIs(me, lead);
    if (who === 'self') return { ok: true, rec, mode: 'self', lead };
    if (who === 'ambiguous') return { ok: false, error: `과제책임자(${lead.name})가 본인과 이름은 같은데 ID 가 달라 본인인지 가리지 못했습니다 — 탭에서 신청 버튼으로 결재선을 고르세요` };
    const at = rec.findIndex((r) => r.APPR_USER_ID === lead.id);
    if (at >= 0 && rec[at].APPRLINE_USER_GB === '2') return { ok: true, rec, mode: 'already', lead };
    const rest = at >= 0 ? rec.filter((_, i) => i !== at) : rec;   // 합의·공람 등으로만 있으면 그 행을 빼고 결재자로
    const full = lead.dept ? lead : Object.assign({}, lead, at >= 0 ? { dept: rec[at].DEPT_NM, deptCd: rec[at].DEPT_CD } : {});
    if (!full.dept) return { ok: false, error: `과제책임자(${lead.name})의 부서를 확인하지 못해 결재 순서(팀장 앞·뒤)를 정하지 못했습니다 — 탭에서 신청 버튼으로 결재선을 고르세요` };
    if (!isHead(full)) return { ok: true, rec: renumber([leadRow(full)].concat(rest)), mode: 'added', lead };
    const myId = s(me && me.id), myDept = s(me && me.deptCd);
    let tl = -1;
    rest.forEach((r, i) => { if (myDept && r.DEPT_USER_GB === '2' && r.APPRLINE_USER_GB === '2' && r.DEPT_CD === myDept && r.APPR_USER_ID !== myId) tl = i; });
    if (tl < 0) return { ok: false, error: `과제책임자(${lead.name} · ${full.dept})는 팀장 다음에 결재해야 하는데 결재선에서 팀장(나와 같은 부서의 결재자)을 찾지 못했습니다 — 탭에서 신청 버튼으로 결재선을 고르세요` };
    return { ok: true, rec: renumber(rest.slice(0, tl + 1).concat([leadRow(full)], rest.slice(tl + 1))), mode: 'added', after: rest[tl].USER_NM, lead };
  }

  g.KRX_APPR_LINE = { orderOptions, toRec, check, stripAdded, hasApprover, isHead, leadOf, leadRow, whoIs, withLead, renumber };
})(typeof self !== 'undefined' ? self : this);
