/* 받은 결재요청을 패널에서 바로 결재 (2026-12-30 사용자 "결재 누르면 여기서 결재 리스트 보여주고 페이지 넘어가지 않고 바로 결재할 수 있도록 … 결재 바로가기 버튼을 결재 버튼 누르면 보이게").
 * 미승인내역의 결재 칸을 누르면(state.expanded 의 KEY) 결재대기함 행과 [결재 바로가기](개인결재함)가 펼쳐지고, 행의 [결재] → 한 번 더 확인 → 백그라운드 inboxApprove.
 *
 * 결재는 개인결재함(rappr_0002_01) 화면의 **일괄결재**(btnBatchAppr_click → uf_checkApprEssenYn → uf_apprProc)를 한 건으로 그대로 따른다 (2026-12-30 화면 스크립트 확인):
 *   화면의 숨은 칸(USEFAC_SEQ_NO · USER_ID · APPR_ESSEN_SET · EQUIP_ESSEN_SET · AUDIT_* · PURCH_AUDIT_USE_YN · TAX_DCL_CLOS_APPL_CTRL_YN · APPR_PART_RT_CNTRL_YN)과
 *   rcomm_0064_01_r001 의 EXP_APPR_USE_YN 을 읽고 → 결재대기함 목록 rappr_0001_01_r015 에서 그 건(APPR_SEQ_NO)을 다시 찾아(이미 결재·회수됐으면 멈춤) →
 *   필수결재자(rappr_0001_01_r012 · r013) · 계상률 통제 · 감사 · 예산변경(rappr_0002_01_r002) · 분개(rappr_0001_01_r005) · 이지바로(rappr_0001_01_r008) · 부가세(rappr_0001_01_r014) 점검 →
 *   rappr_0000_01_c001 { REC_APPR: [행] }. 화면이 일괄결재에서 빼는 건(사비입금신청 P34 · 인건비풀 P28 · 공람 · 점검에 걸린 건)과 지재권(PT·TT — 화면은 다른 서비스 c004)은 하지 않고 까닭을 돌려준다 — 그런 건은 [결재 바로가기]로.
 * 점검 서비스가 실패하면 화면은 그냥 넘어가지만 여기서는 멈춘다(확인하지 못한 채 결재하지 않음).
 * 백그라운드(approve — KRX_API 를 받아 씀)와 패널(html · bind) 양쪽에 올린다 */
(function (g) {
  'use strict';
  const F = g.KRX_FMT;
  const KEY = '__inbox';
  const SHOW = 8;
  const esc = (v) => F.esc(v == null ? '' : String(v));
  /* 화면의 gfn_toString(값, 기본값): null·'null'·빈 글이면 기본값 */
  const S = (v, d) => { const s = (v == null || v === 'null') ? '' : String(v).trim(); return s === '' ? (d == null ? '' : String(d)) : s; };
  const N = (v) => Number(String(v == null ? '' : v).replace(/,/g, '')) || 0;

  /* ---------- 결재 (백그라운드) ---------- */
  const CFG_IDS = ['USEFAC_SEQ_NO', 'USER_ID', 'APPR_ESSEN_SET', 'EQUIP_ESSEN_SET', 'AUDIT_USE_YN', 'AUDIT_STD_GB', 'AUDIT_TGT_AMT', 'PURCH_AUDIT_USE_YN', 'TAX_DCL_CLOS_APPL_CTRL_YN', 'APPR_PART_RT_CNTRL_YN'];
  /* 개인결재함 화면 HTML 의 숨은 칸 → { id: 값 }. 결재함 화면이 아니면(로그인 페이지 등 — APPRBOX_TYPE 칸이 없음) null */
  function cfgFromHtml(html) {
    const out = {}; let seen = false;
    for (const m of String(html || '').matchAll(/<input\b[^>]*>/gi)) {
      const id = (/\bid\s*=\s*["']([^"']*)["']/i.exec(m[0]) || [])[1];
      if (!id) continue;
      if (id === 'APPRBOX_TYPE') seen = true;
      if (CFG_IDS.includes(id)) out[id] = String((/\bvalue\s*=\s*["']([^"']*)["']/i.exec(m[0]) || [])[1] || '').trim();
    }
    return seen ? out : null;
  }

  // 화면 스크립트의 목록 글 그대로 — 화면처럼 글 안에 들어 있는지(indexOf)로 본다
  const ESSEN = 'C10,C13,C20,E01,P10,P11,P12,P13,P14,P15,P20,P21,P22,P23,P24,P25,P26,P27,P28,P29,P33,P40,PT31';
  const ESSEN2 = 'P10,P11,P21,P23,P24,P34';
  const EZ = 'P10,P11,P20,P21,P22,P40';
  const ERP = ' — R&D ERP 개인결재함에서 결재하세요';

  /* 한 건을 일괄결재할 수 있는지 화면과 같은 차례로 점검 → { ok: true, rec(REC_APPR 한 줄) } | { ok: false, why } */
  async function plan(row, cfg, call) {
    const no = (why) => ({ ok: false, why: why + ERP });
    const c = (k) => S(cfg && cfg[k]);
    const typ = S(row.PROC_TYP_CD), prjNo = S(row.PRJ_NO), reqCnt = S(row.REQ_CNT, '0'), seq = S(row.APPR_SEQ_NO, '0');
    const expUse = c('EXP_APPR_USE_YN'), usefac = c('USEFAC_SEQ_NO');
    if (seq === '0') return no('결재 순번이 없는 건입니다');
    if (!usefac || !c('USER_ID')) return no('결재함 화면의 기준값을 읽지 못했습니다');

    // uf_checkApprEssenYn — 필수결재자가 결재선에 있는지 (기준정보에서 켠 기관만)
    if (ESSEN.indexOf(typ) > -1 && (expUse !== 'Y' || S(row.EXP_DOC_TYP_CD, '10') === '10')) {
      if (c('APPR_ESSEN_SET') === '10' || c('APPR_ESSEN_SET') === '30') {
        const d = await call('rappr_0001_01_r012', { USEFAC_SEQ_NO: usefac, APPR_USER_ID: c('USER_ID'), CHECK_CLS: '1', APPR_SEQ_NO: seq, PROC_TYP_CD: typ });
        if (S(d && d.ERR_CD) === '1030') return no('필수결재자가 결재선에 지정되어 있지 않습니다');
      }
      if (ESSEN2.indexOf(typ) > -1 && (c('EQUIP_ESSEN_SET') === '10' || c('EQUIP_ESSEN_SET') === '30')) {
        const d = await call('rappr_0001_01_r013', { USEFAC_SEQ_NO: usefac, APPR_USER_ID: c('USER_ID'), CHECK_CLS: '1', APPR_SEQ_NO: seq, PRJ_NO: prjNo });
        if (S(d && d.ERR_CD) === '1030') return no('필수결재자가 결재선에 지정되어 있지 않습니다');
      }
    }

    // uf_apprProc — 일괄결재에서 빼는 건
    if (typ === 'P34') return no('사비입금신청은 일괄결재 대상이 아닙니다');
    if (typ === 'P28') return no('인건비풀은 일괄결재 대상이 아닙니다');
    if ((typ.indexOf('PT') > -1 || typ.indexOf('TT') > -1) && typ !== 'PT31') return no('지재권 건은 여기서 결재하지 않습니다');
    if (S(row.APPRLINE_KIND) === '4') return no('공람 건입니다');
    if (typ === 'P26' && c('APPR_PART_RT_CNTRL_YN') !== 'N' && S(row.PART_RT_CNTRL_YN) === 'Y') return no('계상률 초과 여부 확인이 필요한 참여인력 건입니다');
    const audit = S(row.AUDIT_DIV_CD);
    if (typ === 'C10' && c('PURCH_AUDIT_USE_YN') === 'Y' && N(row.AUDIT_APPL_SEQ) > 0 && audit !== '' && audit !== '60') return no('감사 진행 중인 구매요청 건입니다');
    if (c('AUDIT_USE_YN') === 'Y' && S(row.AUDIT_TGT_YN) === 'Y') {
      if (c('AUDIT_STD_GB') !== '10' && audit !== '' && audit !== '60') return no('감사 중이거나 감사 반려된 건입니다');
      if (c('AUDIT_STD_GB') === '30' && S(row.AUDIT_APPL_SEQ) === '0' && N(row.REQ_AMT) >= N(c('AUDIT_TGT_AMT'))) return no('감사 대상 금액 이상인 건입니다');
    }
    if (typ === 'P27') {
      if (S(row.BGT_MOD_CNTRL_YN) === 'Y' && S(row.REQ_DOC_NO, '0') !== '1') return no('적합성 확인이 필요한 예산변경 건입니다');
      const d = await call('rappr_0002_01_r002', { PRJ_NO: prjNo, REQ_CNT: reqCnt });
      const gbn = S(Array.isArray(d && d.REC) && d.REC[0] ? d.REC[0].GBN : '');
      if (['EXP_CD', 'ATIT_CD', 'BGT_ITEM_CD', 'RND_CARD_EXP_CD'].includes(gbn)) return no('결재 팝업에서 비목·계정과목 등을 지정해야 하는 예산변경 건입니다');
    }
    const input = { USEFAC_SEQ_NO: usefac, PRJ_NO: prjNo, REQ_CNT: reqCnt, PROC_TYP_CD: typ };
    const jr = await call('rappr_0001_01_r005', input);
    if ((Array.isArray(jr && jr.REC) ? jr.REC : []).some((r) => S(r.ATIT_CD) === '' || S(r.ATIT_NM) === '')) return no('분개정보(계정과목)가 비어 있는 건입니다');
    if (EZ.indexOf(typ) > -1) {
      const d = await call('rappr_0001_01_r008', { USEFAC_SEQ_NO: usefac, APPR_SEQ_NO: seq });
      if (S(d && d.CNT, '0') !== '0') return no('이지바로 연계 과제는 결재 팝업에서 확인한 뒤 결재해야 합니다');
    }
    if ((typ === 'P10' || typ === 'P11') && c('TAX_DCL_CLOS_APPL_CTRL_YN') === 'Y') {
      const d = await call('rappr_0001_01_r014', input);
      if (S(d && d.VAT_AFTCS_REQ_RESN) !== '') return no('부가세 신고 마감 뒤 청구 건입니다');
    }
    return { ok: true, rec: {
      APPR_SEQ_NO: seq, APPR_STS_SEQ_NO: S(row.APPR_STS_SEQ_NO, '0'), PROC_TYP_CD: typ, PRJ_NO: prjNo, REQ_CNT: reqCnt, SLIP_DT: S(row.SLIP_DT), CARD_REQ_SLIP_DT: S(row.CARD_REQ_SLIP_DT),
      EXP_APPR_USE_YN: expUse, EXP_DOC_TYP_CD: S(row.EXP_DOC_TYP_CD), BASIS_DOC_APPR_SEQ_NO: S(row.BASIS_DOC_APPR_SEQ_NO, '0'), PRJ_CARD_DIV_CD: S(row.PRJ_CARD_DIV_CD) } };
  }

  /* 서비스 오류 글: "서비스ID: 글" 의 앞머리와 <br> 를 뺀다 */
  const errText = (e) => String((e && e.message) || e || '').replace(/^[a-z0-9_]+:\s*/i, '').replace(/<br\s*\/?>/gi, ' ').trim();
  const LOGIN = 'R&D ERP 로그인이 필요합니다 — eClass 의 R&D ERP 메뉴로 로그인한 뒤 다시 누르세요';

  /* deps { call(service, input), page(path) → 화면 HTML, listInput() → 결재대기함 조회 입력 }.
   * → { ok: true, docNo, amount, draftUser } | { ok: false, error, kind?('login'), gone?(결재대기함에 없음), blocked?(일괄결재 대상 아님), sent?(결재 요청은 보냈는데 결과를 모름) } */
  async function approve(apprSeqNo, deps) {
    const seq = S(apprSeqNo);
    if (!seq) return { ok: false, error: '결재할 건을 알 수 없습니다 — 패널을 새로 조회(↻)한 뒤 다시 누르세요' };
    let sent = false;
    try {
      const cfg = cfgFromHtml(await deps.page('rappr_0002_01.act'));
      if (!cfg) return { ok: false, kind: 'login', error: LOGIN };
      const exp = await deps.call('rcomm_0064_01_r001', {});
      cfg.EXP_APPR_USE_YN = S(exp && exp.EXP_APPR_USE_YN) === 'Y' ? 'Y' : 'N';
      const list = await deps.call('rappr_0001_01_r015', deps.listInput());
      const rows = (Array.isArray(list && list.REC) ? list.REC : []).filter((r) => S(r.APPR_SEQ_NO) === seq);
      if (!rows.length) return { ok: false, gone: true, error: '결재대기함에 없는 건입니다 — 이미 결재됐거나 신청자가 회수했습니다' };
      if (rows.length > 1) return { ok: false, blocked: true, error: '같은 결재 순번의 건이 여러 개입니다' + ERP };
      const row = rows[0];
      const p = await plan(row, cfg, deps.call);
      if (!p.ok) return { ok: false, blocked: true, error: p.why };
      sent = true;
      await deps.call('rappr_0000_01_c001', { REC_APPR: [p.rec] });
      // 화면과 같이: 회의사전신청(F03)이면 신청자에게 모바일 알림 (실패해도 결재는 끝난 것)
      if (p.rec.PROC_TYP_CD === 'F03') { try { await deps.call('rtask_0142_02_c003', { NOTI_CATE_CD: '12', PROC_TYP_CD: '20', PRJ_NO: p.rec.PRJ_NO, REQ_CNT: p.rec.REQ_CNT }); } catch (e) {} }
      return { ok: true, docNo: S(row.DOC_NO), amount: N(row.REQ_AMT), draftUser: S(row.DRAFT_USER_NM) };
    } catch (e) {
      const kind = (e && e.kind) || 'unknown';
      if (kind === 'login') return { ok: false, kind, sent, error: LOGIN };
      // 결재 요청을 보낸 뒤의 통신 오류는 결재됐는지 알 수 없다 — 서비스가 돌려준 오류(kind service)는 결재되지 않은 것
      if (sent && kind !== 'service') return { ok: false, kind, sent: true, error: `결재 결과를 확인하지 못했습니다 (${errText(e)}) — 목록을 다시 조회하니 남아 있으면 다시 누르세요` };
      return { ok: false, kind, sent, error: errText(e) || '결재하지 못했습니다' };
    }
  }

  /* ---------- 패널 ---------- */
  const isOpen = (state) => !!(state && state.expanded && state.expanded.has(KEY));
  const dateOf = (s) => { const d = F.digits(s || ''); return d.length >= 8 ? `${d.slice(4, 6)}.${d.slice(6, 8)}${d.length >= 12 ? ` ${d.slice(8, 10)}:${d.slice(10, 12)}` : ''}` : ''; };

  /* 결재 칸을 눌러 펼친 목록: 머리 줄(건수 · 결과 알림 · [결재 바로가기]) + 결재대기함 행. link { href, title } = 개인결재함 딥링크 (render.js approvalBoxLink) */
  function html(d, state, link) {
    if (!isOpen(state)) return '';
    const ib = (d && d.inbox) || null, items = (ib && ib.items) || [], acts = (state && state.inboxAct) || {};
    const note = state && state.inboxNote ? `<span class="krext-ib-note${state.inboxNote.err ? ' krext-err' : ''}">${esc(state.inboxNote.msg)}</span>` : '';
    const go = link && link.href ? `<a class="krext-plan-btn krext-ib-go" href="${esc(link.href)}" target="_blank" rel="noopener" title="${esc(link.title || 'R&D ERP 개인결재함 열기')}">결재 바로가기 ↗</a>` : '';
    const count = ib ? `받은 결재요청 ${F.money(items.length || ib.mine || 0)}건` : '받은 결재요청';
    let out = `<div class="krext-inbox krext-ib"><div class="krext-ib-head"><strong>${count}</strong>${note}${go}</div>`;
    if (!ib) out += `<div class="krext-sub krext-dim">${esc(d && d.inboxError ? `결재대기 조회 오류: ${d.inboxError}` : '결재대기 건은 사번을 감지한 뒤 조회됩니다 — R&D ERP 를 한 번 열면 자동 감지')}</div>`;
    else if (!items.length) out += `<div class="krext-sub krext-dim">${(ib.mine || 0) > 0 ? '목록을 받지 못했습니다 — [결재 바로가기]로 개인결재함에서 확인하세요' : '결재할 건이 없습니다'}</div>`;
    out += items.slice(0, SHOW).map((it) => {
      const seq = S(it.apprSeqNo), a = seq ? acts[seq] : null;
      const amt = it.amount != null ? F.money(it.amount) + '원' : '';
      const title = `${it.procTyp || ''} · ${it.prjNm || ''}${it.prjRspr ? ` (과제책임자 ${it.prjRspr})` : ''} · 문서번호 ${it.docNo || '-'} · 신청 ${dateOf(it.draftDate) || '-'} · 상태 ${it.status || '-'}${it.expStatus ? ' / ' + it.expStatus : ''}`;
      const cont = [dateOf(it.draftDate), it.cont].filter(Boolean).join(' · ');
      let act = '';
      if (!seq) act = '';   // 이전 버전이 받아 둔 목록(결재 순번 없음) — 새로 조회하면 단추가 나온다
      else if (a && a.step === 'busy') act = '<span class="krext-ib-acts krext-dim">결재 중…</span>';
      else if (a && a.step === 'ask') act = `<span class="krext-ib-ask"><span>${esc(`${it.draftUser || ''} ${amt}`.trim())} 건을 결재할까요?</span><button type="button" class="krext-plan-btn krext-ib-yes" data-act="ib-yes" data-seq="${esc(seq)}" title="R&D ERP 개인결재함의 일괄결재와 같은 점검을 거쳐 이 건을 결재합니다">결재</button><button type="button" class="krext-plan-btn" data-act="ib-no" data-seq="${esc(seq)}">취소</button></span>`;
      else act = `<span class="krext-ib-acts"><button type="button" class="krext-plan-btn" data-act="ib-ask" data-seq="${esc(seq)}" title="이 건을 여기서 결재 — 한 번 더 확인합니다">결재</button></span>`;
      const err = a && a.step === 'err' ? `<span class="krext-inbox-cont krext-err">${esc(a.msg)}</span>` : '';
      return `<div class="krext-inbox-row krext-ib-row" title="${esc(title)}"><b>${esc(it.draftUser || '-')}</b><span class="krext-inbox-what">${esc([it.procTyp, it.prjNm].filter(Boolean).join(' · '))}</span><span class="krext-inbox-amt">${amt}</span>${act}${cont ? `<span class="krext-inbox-cont">${esc(cont)}</span>` : ''}${err}</div>`;
    }).join('');
    if (items.length > SHOW) out += `<div class="krext-sub krext-dim">외 ${F.money(items.length - SHOW)}건 — [결재 바로가기]로 개인결재함에서 확인</div>`;
    return out + '</div>';
  }

  /* 행의 [결재](ib-ask) → 확인 줄 → [결재](ib-yes) → 백그라운드 inboxApprove. 끝나면 그 행을 바로 빼고(백그라운드가 이어서 다시 조회) 머리 줄에 결과를 남긴다 */
  function bind(host, state, draw) {
    host.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act^="ib-"]');
      if (!btn) return;
      ev.preventDefault();
      const act = btn.dataset.act, seq = String(btn.dataset.seq || '');
      if (!seq) return;
      const cur = (state.inboxAct && state.inboxAct[seq]) || null;
      if (act === 'ib-ask') { if (cur && cur.step === 'busy') return; state.inboxAct = Object.assign({}, busyOnly(state.inboxAct), { [seq]: { step: 'ask' } }); draw(); }
      else if (act === 'ib-no') { if (cur && cur.step === 'busy') return; state.inboxAct = busyOnly(state.inboxAct); draw(); }
      else if (act === 'ib-yes') { if (!cur || cur.step !== 'ask') return; run(state, draw, seq); }
    });
  }
  const busyOnly = (acts) => Object.fromEntries(Object.entries(acts || {}).filter(([, a]) => a && a.step === 'busy'));
  async function run(state, draw, seq) {
    const set = (a) => { const next = Object.assign({}, state.inboxAct); if (a) next[seq] = a; else delete next[seq]; state.inboxAct = next; };
    set({ step: 'busy' }); state.inboxNote = null; draw();
    let r;
    try { r = await chrome.runtime.sendMessage({ type: 'inboxApprove', apprSeqNo: seq }); }
    catch (e) { r = { ok: false, error: /context invalidated/i.test(String((e && e.message) || e)) ? '확장 프로그램이 업데이트되었습니다 — 페이지를 새로고침한 뒤 다시 누르세요' : String((e && e.message) || e) }; }
    if (!r || typeof r !== 'object') r = { ok: false, error: '응답이 없습니다' };
    if (r.ok || r.gone) {
      set(null);
      drop(state, seq);
      state.inboxNote = r.ok ? { msg: `결재 완료 — ${[r.draftUser, r.amount ? F.money(r.amount) + '원' : ''].filter(Boolean).join(' · ') || `문서 ${r.docNo || seq}`}` } : { msg: r.error, err: true };
    } else set({ step: 'err', msg: r.error || '결재하지 못했습니다' });
    draw();
  }
  /* 결재된 행을 지금 화면의 목록에서 뺀다 (다시 조회한 결과가 오기 전까지) */
  function drop(state, seq) {
    const d = state.data, ib = d && d.inbox;
    if (!ib || !Array.isArray(ib.items)) return;
    const items = ib.items.filter((it) => S(it.apprSeqNo) !== seq);
    if (items.length === ib.items.length) return;
    state.data = Object.assign({}, d, { inbox: Object.assign({}, ib, { items, mine: Math.max(0, (Number(ib.mine) || 0) - 1) }) });
  }

  g.KRX_APPR_INBOX = { KEY, cfgFromHtml, plan, approve, isOpen, html, bind, drop };
})(typeof self !== 'undefined' ? self : this);
