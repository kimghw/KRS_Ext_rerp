/* 결의서 신청의 결재선 — 기본결재선 "일반"(P11_BASE_APPRLINE_STGUP 90) 결재정보 팝업(appr0043_13) 대신 쓸 결재선을 짠다 (content/rnd-claim.js handleGeneralApprPopup).
 * 위임전결(2026-11-26 사용자 "과제 책임자랑 아닌거랑 위임전결이 다른데" · "과제 책임자 결재를 받아야 하는건 알고 있지?"):
 *   신청자가 그 과제의 과제책임자 본인이면 과제책임자 단계는 없고, 아니면 과제책임자(결재)를 넣는다(이미 결재자로 있으면 그 자리 그대로).
 *   과제책임자 = rcomm_0043_01_r004 {USEFAC_SEQ_NO, PRJ_NO} → PRJ_RSPR_EMP_ID · PRJ_RSPR_EMP_NM(ERP 결재선 팝업이 "과제책임자"(80) 결재자로 쓰는 값 — APPR_USER_ID 와 같은 ID),
 *   본인 = 팝업 문서의 USER_ID. ID 가 다른데 이름이 같으면 가리지 못한 것으로 보고 멈춘다(과제책임자 결재를 빠뜨리지 않게).
 * 과제별 결재 차례(2026-12-02 사용자 "과제책임자-팀장-(과제책임자가 소장 또는 원장인 경우)" · "과제책임자, 팀장 .. 이렇게 두고 사람 추가하고 드래그나 버튼눌러서 앞뒤 이동하게 해줘"):
 *   settings.apprRules[과제번호].order = [{ t: 'lead' }(과제책임자), { t: 'team' }(팀장 = 바탕 결재선의 결재자들), { t: 'user', id, name, dept, deptCd, pos, posCd }(더한 사람) …] 차례대로 (compose).
 *   order 가 없으면 기본 차례 — 과제책임자 → 팀장, 과제책임자의 직책(결재선 편집 팝업 사용자 검색 rappr_0005_01_r0002 의 DUTY_NM)이 소장·원장이면 팀장 → 과제책임자 (defaultOrder).
 *   바탕 결재선은 과제마다 고른 결재선 → 과제 약칭과 같은 이름의 결재선 → 기본 결재선 → 아래 차례 (choose). 바탕 결재선의 합의·공람 등은 맨 끝에 그대로.
 * 사람별 칸(2026-12-03 사용자 "한사람당 하나씩 해줘, 묶지말고" · "삭제하는 기능이 없네"): order 의 { t: 'base', name, off } = 바탕 결재선의 그 결재자 한 사람(off 면 이 과제에서는 뺌).
 *   사람별 칸이 하나라도 있으면 과제책임자·더한 사람도 자기 칸 자리에 놓이고(바탕 결재선에 있어도), { t: 'team' } 은 칸이 없는 나머지 결재자(바탕 결재선에 나중에 더해진 사람)만 받는다.
 *   설정 화면은 늘 사람별로 풀어 보이고(expand) 묶음 하나로 나타낼 수 있는 차례는 묶음으로 저장한다(collapse) — 사람별 칸이 없는 차례의 동작은 예전 그대로.
 * 바탕 결재선: 이름 있는 저장 결재선(결재선관리) 먼저, 최근결재선(KEY 0)은 마지막 — 최근결재선은 신청 때마다 appr0043_12 로 덮어써지므로 지난 과제의 사람이 남아 있을 수 있다.
 *   최근결재선을 바탕으로 쓸 때는 지난번 확장이 넣었던 사람(storage.local apprLeadAdded)을 뗀다 (stripAdded).
 * 공용(content script · 백그라운드 · 설정 페이지 · node 테스트), 부수 효과 없음. 테스트: node tests/appr-line.test.js */
(function (g) {
  'use strict';
  const s = (v) => String(v == null ? '' : v).trim();

  /* appr0043_05 의 [{key, name}] — 이름 있는 결재선 먼저, 최근결재선(0)은 마지막 */
  function orderOptions(opts) {
    const list = Array.isArray(opts) ? opts : [];
    return list.filter((o) => s(o.key) !== '0').concat(list.filter((o) => s(o.key) === '0'));
  }

  /* 바탕 결재선 고르기 (2026-12-02 사용자 "설정에서 과제 별로 위임전결 설정하고 약칭으로 저장 … 그 과제 할때 그 위임전결을 사용"):
   * want = 설정 › 과제 선택에서 그 과제에 고른 결재선 이름(settings.apprRules[과제번호].line), alias = 과제 약칭(storage.local.projectAliases[과제번호]), dflt = 기본 결재선 이름(settings.apprLineDefault).
   * want 가 있으면 그 이름의 결재선만, 없으면 약칭과 같은 이름의 결재선만, 그것도 없으면 기본 결재선만, 기본도 정하지 않았으면 orderOptions 전부(첫 결재선부터).
   * 설정한 이름(want · dflt)이 목록에 없으면 멈춘다 — 다른 결재선으로 올리지 않게. 이름은 띄어쓰기·대소문자를 무시하고 견주며 최근결재선(KEY 0)은 고르지 않는다.
   * → { ok, opts, src: 'setting' | 'alias' | 'default' | '' } 또는 { ok: false, error } */
  const nameKey = (v) => s(v).replace(/\s+/g, '').toLowerCase();
  function choose(opts, want, alias, dflt) {
    const list = orderOptions(opts);
    const named = list.filter((o) => s(o.key) !== '0');
    const find = (v) => named.find((x) => nameKey(x.name) === nameKey(v)) || null;
    const missing = (what, v) => ({ ok: false, error: `${what} "${s(v)}" 이 R&D ERP 결재선관리에 없습니다 (있는 결재선: ${named.map((x) => x.name).join(', ') || '없음'}) — 설정 › 과제 선택에서 다시 고르세요` });
    if (nameKey(want)) { const o = find(want); return o ? { ok: true, opts: [o], src: 'setting' } : missing('이 과제에 고른 결재선', want); }
    const a = nameKey(alias) ? find(alias) : null;
    if (a) return { ok: true, opts: [a], src: 'alias' };
    if (nameKey(dflt)) { const o = find(dflt); return o ? { ok: true, opts: [o], src: 'default' } : missing('기본 결재선', dflt); }
    return { ok: true, opts: list, src: '' };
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

  /* 최근결재선을 바탕으로 쓸 때: 지난번 확장이 넣었던 사람(ids — 과제책임자·더한 사람)을 뗀다. 한 줄도 안 남으면 그대로 */
  function stripAdded(rec, ids) {
    const set = new Set((Array.isArray(ids) ? ids : [ids]).map(s).filter(Boolean));
    if (!set.size) return rec;
    const rest = rec.filter((r) => !set.has(s(r.APPR_USER_ID)));
    return rest.length && rest.length < rec.length ? renumber(rest) : rec;
  }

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

  /* 결재선 편집 팝업의 사용자 검색(rappr_0005_01_r0002 REC — USER_ID · USER_NM · DEPT_CD · DEPT_NM · POS_CD · POS_NM · DUTY_NM)으로 과제책임자 부서·직위·직책 채우기 (ID 가 같은 행만) */
  function leadWith(lead, users) {
    if (!lead) return lead;
    const u = (Array.isArray(users) ? users : []).find((x) => s(x.USER_ID) === lead.id);
    return u ? Object.assign({}, lead, { dept: s(u.DEPT_NM) || lead.dept, deptCd: s(u.DEPT_CD) || lead.deptCd, pos: s(u.POS_NM) || lead.pos, posCd: s(u.POS_CD) || lead.posCd, duty: s(u.DUTY_NM) || lead.duty || '' }) : lead;
  }
  /* 사용자 검색 행 → 설정에 두는 사람 { id, name, dept, deptCd, pos, posCd } */
  const personOf = (u) => ({ id: s(u && u.USER_ID), name: s(u && u.USER_NM), dept: s(u && u.DEPT_NM), deptCd: s(u && u.DEPT_CD), pos: s(u && u.POS_NM), posCd: s(u && u.POS_CD) });

  /* 결재 차례 — 과제책임자 직책이 소장·원장이면 팀장 → 과제책임자, 아니면 과제책임자 → 팀장 (2026-12-02 실측: 직책 DUTY_NM 소장 707 · 원장 413 · 팀장 500 · 팀원 1000) */
  const isHigh = (duty) => /소장|원장/.test(s(duty));
  const defaultOrder = (duty) => (isHigh(duty) ? [{ t: 'team' }, { t: 'lead' }] : [{ t: 'lead' }, { t: 'team' }]);
  /* 설정의 차례 → 늘 과제책임자·팀장이 하나씩 있는 [{ t, … }]. 과제 차례(rule.order)가 없으면 기본 결재 차례(dflt — settings.apprOrderDefault, 2026-12-02 사용자
   * "기본 결재선 도 선택해서 새로운 과제 가 들어 오면 기본 결재선을 우선 사용하도록")를 쓰되 과제책임자가 소장·원장이면 과제책임자를 팀장 바로 뒤로. 옛 설정(lead · pre · post — 2026-12-02 낮)도 읽는다 */
  // ponytail: 사람별 칸은 이름으로 짝짓는다(설정 화면이 아는 것은 결재선의 결재자 이름뿐) — 한 결재선에 동명이인이 있으면 둘째는 나머지 묶음으로 감. 그때는 apprLineList 에 ID 를 실어 ID 로
  const keyOf = (x) => (x.t === 'user' ? 'u:' + s(x.id) : x.t === 'base' ? 'b:' + s(x.name) : x.t);
  function orderOf(rule, duty, dflt) {
    const r = rule || {};
    const valid = (arr) => (Array.isArray(arr) ? arr : []).filter((x) => x && (x.t === 'lead' || x.t === 'team' || (x.t === 'user' && s(x.id)) || (x.t === 'base' && s(x.name))));
    let list;
    if (valid(r.order).length) list = valid(r.order);
    else if (!r.lead && !(r.pre || []).length && !(r.post || []).length && valid(dflt).length) {
      list = valid(dflt).map((x) => Object.assign({}, x));
      const li = list.findIndex((x) => x.t === 'lead'), ti = list.findIndex((x) => x.t === 'team');
      if (isHigh(duty) && li >= 0 && ti >= 0 && li < ti) { const [l] = list.splice(li, 1); list.splice(list.findIndex((x) => x.t === 'team') + 1, 0, l); }
    } else {
      const base = r.lead === 'last' ? [{ t: 'team' }, { t: 'lead' }] : r.lead === 'first' ? [{ t: 'lead' }, { t: 'team' }] : defaultOrder(duty);
      const user = (p) => Object.assign({ t: 'user' }, p);
      list = (Array.isArray(r.pre) ? r.pre : []).map(user).concat(base, (Array.isArray(r.post) ? r.post : []).map(user));
    }
    const seen = new Set();
    list = list.filter((x) => { const k = keyOf(x); if (seen.has(k)) return false; seen.add(k); return true; });
    if (!seen.has('team')) list.push({ t: 'team' });
    if (!seen.has('lead')) { const i = list.findIndex((x) => x.t === 'team'); list.splice(isHigh(duty) ? i + 1 : i, 0, { t: 'lead' }); }
    return list;
  }
  /* 설정에 저장할 모양 — 그 과제의 기본 차례(dflt 를 반영한 것)와 같으면 null(= 저장 안 함, 기본 결재 차례·직책을 따라감) */
  const ordKey = (list) => list.map((x) => keyOf(x) + (x.off ? '!' : '')).join(',');
  function orderToSave(order, duty, dflt) {
    const list = orderOf({ order }, duty);
    return ordKey(list) === ordKey(orderOf({}, duty, dflt)) ? null
      : list.map((x) => (x.t === 'user' ? { t: 'user', id: s(x.id), name: s(x.name), dept: s(x.dept), deptCd: s(x.deptCd), pos: s(x.pos), posCd: s(x.posCd) }
        : x.t === 'base' ? Object.assign({ t: 'base', name: s(x.name) }, x.off ? { off: true } : {}) : { t: x.t }));
  }

  /* 결재선 짜기: 바탕 결재선 base(check 를 거친 것)의 결재자(2)를 팀장 자리에, 과제책임자·더한 사람을 order 차례대로, 바탕의 합의·공람 등은 맨 끝에.
   * 신청자 본인은 넣지 않고(본인이 과제책임자면 그 단계가 빠짐), 이미 들어간 사람은 다시 넣지 않는다(과제책임자가 바탕 결재선에 결재자로 있으면 바탕 자리).
   * 사람별 칸({ t: 'base' })이 있으면(split): 그 결재자는 그 칸 자리(off 면 뺌), 과제책임자·더한 사람도 바탕 결재선에 있든 없든 자기 칸 자리(바탕에 있으면 바탕 행 그대로), 팀장 칸은 칸 없는 나머지만.
   * → { ok, rec, mode: 'self' | 'already' | 'added', lead, added:[더한 사람 이름] } 또는 { ok: false, error } */
  function compose(base, me, lead, order) {
    if (!lead || !lead.id) return { ok: false, error: '과제책임자를 확인하지 못했습니다 — 과제책임자 결재가 필요한지 알 수 없어 멈춥니다 (탭에서 신청 버튼으로 결재선을 고르세요)' };
    const who = whoIs(me, lead);
    if (who === 'ambiguous') return { ok: false, error: `과제책임자(${lead.name})가 본인과 이름은 같은데 ID 가 달라 본인인지 가리지 못했습니다 — 탭에서 신청 버튼으로 결재선을 고르세요` };
    const rows = Array.isArray(base) ? base : [];
    const appr = rows.filter((r) => s(r.APPRLINE_USER_GB) === '2');
    const myId = s(me && me.id);
    const out = [], added = [];
    const has = (id) => out.some((r) => r.APPR_USER_ID === id);
    const inBase = (id) => appr.some((r) => r.APPR_USER_ID === id);
    const already = who !== 'self' && inBase(lead.id);
    const list = orderOf({ order }, lead.duty);
    const split = list.some((x) => x.t === 'base');
    const named = new Set(list.filter((x) => x.t === 'base').map((x) => s(x.name)));   // 사람별 칸이 있는 결재자 이름 (뺀 사람 포함)
    const own = new Set();   // 자기 칸(과제책임자·더한 사람)이 있어 팀장 칸에서 빠지는 ID
    if (split) { if (who !== 'self') own.add(lead.id); for (const x of list) if (x.t === 'user' && s(x.id) !== myId) own.add(s(x.id)); }
    const row = (id) => appr.find((r) => r.APPR_USER_ID === id);
    for (const x of list) {
      if (x.t === 'team') { for (const r of appr) if (!has(r.APPR_USER_ID) && !named.has(s(r.USER_NM)) && !own.has(r.APPR_USER_ID)) out.push(r); }
      else if (x.t === 'base') { const r = x.off ? null : appr.find((b) => s(b.USER_NM) === s(x.name) && !has(b.APPR_USER_ID)); if (r) out.push(r); }
      else if (x.t === 'lead') { if (who !== 'self' && !has(lead.id) && (split || !already)) out.push(row(lead.id) || leadRow(lead)); }
      else { const id = s(x.id); if (id && id !== myId && !has(id) && id !== lead.id && (split || !inBase(id))) { out.push(row(id) || leadRow(x)); if (!inBase(id)) added.push(s(x.name)); } }
    }
    for (const r of rows) if (s(r.APPRLINE_USER_GB) !== '2' && !has(r.APPR_USER_ID)) out.push(r);   // 합의·공람 등 — 결재자로 들어간 사람이면 빼고
    return { ok: true, rec: renumber(out), mode: who === 'self' ? 'self' : already ? 'already' : 'added', lead, added };
  }

  /* 설정 페이지 미리 보기: 결재 차례 글 — team = 바탕 결재선의 결재자 이름 [(합의) 등 꼬리표 포함 — 꼬리표 붙은 것은 끝에], lead = 과제책임자 이름, me = 내 이름, order = 차례 */
  /* 차례 칸마다 실제로 올라가는 사람 — 설정 페이지 위임전결 칸의 번호 배지(2026-12-02 사용자 "숫자로 순서대로")와 preview 가 같은 셈을 쓰도록 한 곳에.
   * → { steps: [{ x, names: [이 칸이 올리는 이름], skip: '' | 'self'(본인) | 'dup'(이미 결재선·앞 칸에 있음) | 'off'(뺀 사람) }], tail: [꼬리표 붙은 이름], self } */
  const teamNames = (team) => (Array.isArray(team) ? team : String(team || '').split('→')).map(s).filter(Boolean);
  const tagged = (x) => /\(.+\)$/.test(x);
  function steps(team, lead, me, order, duty) {
    const names = teamNames(team);
    const appr = names.filter((x) => !tagged(x)), tail = names.filter(tagged);
    const L = s(lead), M = s(me), self = !!(L && M && M === L);
    const all = orderOf({ order }, duty);
    const split = all.some((x) => x.t === 'base');   // compose 와 같은 셈 — 사람별 칸이 있으면 누구든 자기 칸 자리
    const named = new Set(all.filter((x) => x.t === 'base').map((x) => s(x.name)));
    const own = new Set();
    if (split) { if (L && !self) own.add(L); for (const x of all) if (x.t === 'user' && s(x.name) !== M) own.add(s(x.name)); }
    const out = [], list = [];
    const has = (n) => out.includes(n);
    for (const x of all) {
      const got = [];
      let skip = '';
      const put = (n) => { out.push(n); got.push(n); };
      if (x.t === 'team') { for (const n of appr) if (!has(n) && !named.has(n) && !own.has(n)) put(n); if (!got.length && appr.length && !split) skip = 'dup'; }
      else if (x.t === 'base') { const n = s(x.name); if (x.off) skip = 'off'; else if (appr.includes(n) && !has(n)) put(n); else skip = 'dup'; }
      else if (x.t === 'lead') { if (self) skip = 'self'; else if (L && !has(L) && (split || !appr.includes(L))) put(L); else if (L) skip = 'dup'; }
      else { const n = s(x.name); if (n && n === M) skip = 'self'; else if (n && !has(n) && n !== L && (split || !appr.includes(n))) put(n); else if (n) skip = 'dup'; }
      list.push({ x, names: got, skip });
    }
    return { steps: list, tail: tail.filter((x) => !has(x.replace(/\(.+\)$/, ''))), self };
  }
  /* 설정 화면용 — 팀장 묶음을 사람별 칸으로 푼다: 묶음 자리에 바탕 결재선의 결재자를 한 사람씩({ t: 'base', name }). team · lead · me 는 steps 와 같은 이름들.
   * 사람별 칸이 없던 차례(묶음)는 올라가는 차례가 그대로이게 — 바탕 결재선에 든 과제책임자·더한 사람의 칸을 결재선 자리로 옮긴다. 바탕 결재선에 없는 사람별 칸은 버린다.
   * 결재자 이름을 모르거나(결재선을 아직 못 불러옴) 풀 사람이 없으면 묶음 그대로 */
  function expand(order, team, lead, me) {
    const list = Array.isArray(order) ? order : [];
    const appr = teamNames(team).filter((x) => !tagged(x)), L = s(lead), M = s(me);
    if (!appr.length) return list;
    const split = list.some((x) => x.t === 'base');
    const named = new Set(list.filter((x) => x.t === 'base').map((x) => s(x.name)));
    const chipOf = (n) => (n === M ? null : n === L ? list.find((x) => x.t === 'lead') : list.find((x) => x.t === 'user' && s(x.name) === n)) || null;   // 그 사람의 자기 칸
    const out = list.flatMap((x) => {
      if (x.t === 'team') return appr.filter((n) => !named.has(n) && !(split && chipOf(n))).map((n) => (!split && chipOf(n)) || { t: 'base', name: n });
      if (x.t === 'base') return appr.includes(s(x.name)) ? [x] : [];
      const n = x.t === 'lead' ? L : s(x.name);
      return !split && appr.includes(n) && chipOf(n) === x ? [] : [x];   // 묶음 차례에서는 결재선 자리로 옮겨짐(위)
    });
    return out.some((x) => x.t === 'base') ? out : list.filter((x) => x.t !== 'base' || appr.includes(s(x.name)));
  }
  /* 저장용 — 사람별로 푼 차례가 팀장 묶음 하나로 나타낼 수 있는 것이면(다시 풀면 같은 차례) 묶음으로 되돌린다: 바탕 결재선이 바뀌어도 따라가고 기본 결재 차례와 견줄 수 있게 */
  function collapse(order, team, lead, me) {
    const v = expand(order, team, lead, me);
    const i = v.findIndex((x) => x.t === 'base');
    if (i < 0) return v;
    const c = v.filter((x) => x.t !== 'base' && x.t !== 'team');
    c.splice(i, 0, { t: 'team' });
    return ordKey(expand(c, team, lead, me)) === ordKey(v) ? c : v;
  }
  function preview(team, lead, me, order, duty) {
    const r = steps(team, lead, me, order, duty);
    const text = r.steps.flatMap((p) => p.names).concat(r.tail).join(' → ');
    return r.self ? (text ? `${text} (본인이 과제책임자)` : '(본인이 과제책임자)') : text;
  }

  /* 약칭 결재선 자동 생성 (2026-12-02 사용자 "결재선 자동 생성하도록 해줘" · "결재선 이름과 약칭이 동일하면 그 결재선으로 결재하면 될듯 ..기존에 저장된게 있을 수 있으니깐"):
   * 결재선 이름 = 과제 약칭으로 과제와 짝짓는다. 바탕 결재선(과제에 고른 결재선 → 기본 결재선 → 약칭 이름이 아닌 첫 결재선)을 compose 한 줄을 약칭 이름으로 만든다
   * (background.js apprLineMake → appr0043_08 — 결재선 편집 팝업의 "결재선 신규 등록"). 같은 이름의 결재선이 이미 있으면: 확장이 만든 것(mine — storage.local.apprLinesMade 에
   * 이름이 있음)이면 고칠 수 있게(update — appr0043_32, 내용이 같으면 그대로), 사용자가 직접 만든 것이면 건드리지 않는다(exists).
   * → { make: false, why: 'noAlias' | 'exists', line } | { make: true, base: opt, update: opt | null } | { make: false, error } */
  function genPlan(opts, alias, rule, dflt, aliasNames, mine) {
    const named = (Array.isArray(opts) ? opts : []).filter((o) => s(o.key) !== '0' && s(o.name));
    if (!nameKey(alias)) return { make: false, why: 'noAlias' };
    const same = named.find((o) => nameKey(o.name) === nameKey(alias)) || null;
    if (same && !(mine && mine[nameKey(alias)])) return { make: false, why: 'exists', line: same };
    const r = rule || {};
    const find = (v) => named.find((o) => nameKey(o.name) === nameKey(v)) || null;
    const out = (o) => ({ make: true, base: o, update: same });
    if (nameKey(r.line)) { const o = find(r.line); return o ? out(o) : { make: false, error: `이 과제에 고른 결재선 "${s(r.line)}" 이 결재선관리에 없습니다` }; }
    if (nameKey(dflt)) { const o = find(dflt); return o ? out(o) : { make: false, error: `기본 결재선 "${s(dflt)}" 이 결재선관리에 없습니다` }; }
    const skip = new Set((aliasNames || []).map(nameKey));
    const o = named.find((x) => !skip.has(nameKey(x.name)));
    return o ? out(o) : { make: false, error: '바탕으로 쓸 결재선이 없습니다 — R&D ERP 결재선관리에 팀장 결재선을 먼저 저장하세요' };
  }
  /* 결재선 내용 비교용 글 — 차례대로 결재자 ID:구분 */
  const sig = (rec) => (rec || []).map((r) => `${s(r.APPR_USER_ID)}:${s(r.APPRLINE_USER_GB)}`).join('|');

  g.KRX_APPR_LINE = { orderOptions, choose, nameKey, toRec, check, stripAdded, leadOf, leadRow, whoIs, leadWith, personOf, isHigh, defaultOrder, orderOf, orderToSave, compose, steps, expand, collapse, preview, genPlan, sig, renumber };
})(typeof self !== 'undefined' ? self : this);
