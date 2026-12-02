/* rnd.krs.co.kr 페이지(MAIN world, 모든 프레임): .jct 서비스 호출을 가로채어 기록 (미승인내역 서비스 파악용), #krext 딥링크로 레이아웃 탭 열기·미청구 행 자동 선택,
 * 청구 준비 자동 처리(rnd-claim.js)용 confirm/alert 가로채기·결재선 팝업 가로채기·화면 함수 호출 브리지 */
(() => {
  if (window.__krextHooked) return;
  window.__krextHooked = true;
  /* ---- 딥링크는 SSO 표시(SYS_LOGIN=Y)를 붙인 POST 로 다시 연다 (2026-10-23) ----
   * 레이아웃을 GET 으로 열면 화면이 SSO_IN=N 으로 그려져 layoutMain.js fn_reqPw 가 ERP 자체 비밀번호(eClass 와 별개 계정) 검사를 한다:
   * 초기 비밀번호·초기화(PW_INIT_YN=Y)이거나 마지막 변경(rmain_0000_01_r001 PW_CHG_DATE)이 6개월 기준일(hidden CHNG_BASE_DT) 전이면 비밀번호 변경 창(blockUI)과 alert 가 떠
   * 딥링크 화면이 가려지고 백그라운드 탭의 청구 준비 자동 처리도 alert 에 멈춘다(계정마다 다름 — 이 PC 계정은 2026-07 에 바꿔 안 보였고 다른 PC 의 계정에서 뜸).
   * eClass 아이콘 진입(SSO)처럼 SYS_LOGIN=Y 를 POST 하면 SSO_IN=Y 로 그려져 검사를 건너뛴다 — 같은 주소·해시로 같은 출처 폼 POST(해시는 POST 뒤에도 남아 아래 deepLink 가 그대로 연다,
   * 2026-10-23 CDP 실측). 두 번째 로드는 해시의 krext_sso=1 로 알아보고 다시 하지 않는다. 안 되면 예전처럼 GET 으로 뜬 화면에서 연다 */
  if (window === window.top && /^\/rderp_layoutMain\.act$/i.test(location.pathname) && /(?:^#|&)krext=/.test(location.hash) && !/(?:^#|&)krext_sso=1(?:&|$)/.test(location.hash)) {
    try {
      const form = document.createElement('form');
      form.method = 'post';
      form.action = location.pathname + location.search + location.hash + '&krext_sso=1';
      for (const [k, v] of [['SYS_LOGIN', 'Y'], ['SSO_PAGE_GB', 'M']]) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; form.appendChild(i); }   // M = 결재함 자동 열기(A) 없이 메인화면
      window.stop();
      (document.documentElement || document.appendChild(document.createElement('html'))).appendChild(form);
      form.submit();
      return;
    } catch (e) {}
  }
  /* 시각은 반드시 now() 로: 청구서 화면 스크립트가 Date.now 를 덮어써(Date.now = function(){ return new Date(); }) 숫자가 아닌 Date 객체를 돌려준다.
   * 그 상태에서 Date.now() + 밀리초 는 문자열이 되어 "지금 < 만료" 비교가 늘 거짓 → 자동 모드가 꺼진 것처럼 confirm 이 진짜로 떠 백그라운드 탭에서 저장이 멈췄다 (2026-09-25 CDP 로 확인).
   * document_start 에는 아직 원본이라 붙들어 두고, 혹시 그것도 이상하면 new Date().getTime() */
  const nativeNow = Date.now;
  const now = () => { try { const v = nativeNow.call(Date); if (typeof v === 'number') return v; } catch (e) {} return new Date().getTime(); };
  let onCardList = null;   // 미청구 카드내역 조회(rcomm_0103_01_r001) 응답이 올 때마다 부를 함수(응답 글) — autoSelectRow 가 넣고, 맨 아래 XHR 훅이 부른다

  /* ---- 딥링크: eClass 패널에서 연 rderp_layoutMain.act#krext=... 를 레이아웃의 탭으로 열기 ----
   * req.menuId 가 있으면 그 메뉴 ID로 바로 연다(청구서·과제정보).
   * 없으면 로그인 사용자의 메뉴 트리(comm_0001_01_r005 → _urlToMenusMap, _jex_layout_global_var.menu)에서
   * 화면 URL(req.open) → 메뉴 이름(req.menuName) 순으로 찾아 그 메뉴의 ID·URL로 열고(메뉴 ID는 사용자마다 다를 수 있음),
   * 그래도 없으면 상단 메뉴(req.topMenuId, 예: 결재함 menu_id_7)를 클릭해 첫 하위 메뉴를 연다 */
  (function deepLink() {
    try {
      if (window !== window.top) return;
      const m = /(?:^#|&)krext=([^&]+)/.exec(location.hash || '');
      if (!m) return;
      let req = null;
      try { req = JSON.parse(decodeURIComponent(m[1])); } catch (e) { return; }
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      if (!req || !req.open) return;
      // krext_auto=add | add,apply | apply: 패널의 청구 준비 "청구서 작성"·"작성+신청"·"신청"(백그라운드 탭) — rnd-claim.js 가 세목·청구종류·첨부를 넣고 "내역 추가", 이어서 "신청"까지 누른다.
      // krext_appr 는 그 승인번호의 미청구 행을 자동 선택(autoSelectRow), krext_prep 은 행 선택 없이(이미 청구된 거래의 결의서 신청만) rnd-claim.js 가 준비 항목을 찾는 승인번호
      // krext_date(카드 사용일 YYYYMMDD)는 그 행이 화면의 기본 조회 기간(이번 달) 밖일 때 조회 시작일로 쓴다 (autoSelectRow)
      const extra = [req.q || '', req.appr ? 'krext_appr=' + encodeURIComponent(req.appr) : '', req.prep ? 'krext_prep=' + encodeURIComponent(req.prep) : '', req.card ? 'krext_card=' + encodeURIComponent(req.card) : '', req.date ? 'krext_date=' + encodeURIComponent(req.date) : '', req.auto ? 'krext_auto=' + encodeURIComponent(req.auto) : ''].filter(Boolean).join('&');
      const title = req.title || '청구서(카드)';
      const started = now();
      const withQuery = (path) => (extra ? path + (path.includes('?') ? '&' : '?') + extra : path);
      const url = withQuery('/' + req.open);
      const ownUrl = (v) => String((v && (v.URL || v.url)) || '').replace(/^\//, '');
      const norm = (s) => String(s || '').replace(/\s+/g, '');
      /* 메뉴 트리에서 화면 URL → 메뉴 이름(공백 무시, 완전 일치 → 포함) 순으로 찾기 */
      const findMenu = () => {
        const byUrl = (window._urlToMenusMap && window._urlToMenusMap[req.open]) || [];
        if (byUrl.length && byUrl[0].id) return byUrl[0];
        if (!req.menuName) return null;
        const leaves = [];
        const walk = (arr) => { for (const v of arr || []) { if (!v) continue; if (v.sub && v.sub.length) walk(v.sub); else if (ownUrl(v) && v.id) leaves.push(v); } };
        try { const g = window._jex_layout_global_var; walk(g && g.menu && g.menu.REC); } catch (e) {}
        const want = norm(req.menuName);
        return leaves.find((v) => norm(v.name) === want) || leaves.find((v) => norm(v.name).includes(want)) || null;
      };
      const timer = setInterval(() => {
        try {
          const menusReady = typeof window.manualYN !== 'undefined' && window._accessibleMenuMapReady;
          const canOpen = typeof window.openTab === 'function';
          if (menusReady && req.menuId && canOpen) {          // ERP 메인의 카드미청구 팝업과 같은 방식
            clearInterval(timer);
            window.openTab(req.menuId, title, url);
          } else if (menusReady && canOpen) {
            const menu = findMenu();
            const top = !menu && req.topMenuId ? document.getElementById(req.topMenuId) : null;
            if (menu) { clearInterval(timer); window.openTab(menu.id, title, withQuery('/' + ownUrl(menu))); }   // 메뉴 자신의 URL(고유 쿼리 포함)에 요청 쿼리를 덧붙임
            else if (top) { clearInterval(timer); top.click(); }
            else if (typeof window.openTabWithAuth === 'function') { clearInterval(timer); window.openTabWithAuth(title, req.open, extra); }   // 권한 없음 안내는 레이아웃이 표시
          } else if (now() - started > 30000) {
            clearInterval(timer);
            if (canOpen) window.openTab(req.menuId || '', title, url);
          }
        } catch (e) { clearInterval(timer); }
      }, 400);
    } catch (e) {}
  })();

  /* ---- 청구서(카드) 화면: krext_appr(승인번호)와 같은 미청구 행을 자동 선택 ----
   * 화면은 미청구 카드내역을 처음에 "이번 달 1일 ~ 오늘"(일자 구분 사용일자, uf_setCardDate: #START_DATE ← #PRE_YMD, #END_DATE ← #CUR_DATE)로만 조회하므로
   * 지난달에 쓴 건은 목록에 없다 (2026-10-01 CDP 확인: 9/22 사용 건이 10/1~10/1 조회 0건, 시작일을 9/22 로 주면 1건 → 자동 작성이 "미청구 행을 찾지 못했습니다"로 실패).
   * 조회 응답(rcomm_0103_01_r001)에 이 승인번호가 없으면 시작일을 카드 사용일(krext_date, 없으면 화면의 [6개월] 버튼과 같은 6개월 전)로 당겨 [조회](#btn_cardList)를 한 번 더 누른다 */
  (function autoSelectRow() {
    try {
      const sp = new URLSearchParams(location.search);
      const appr = (sp.get('krext_appr') || '').trim();
      if (!appr) return;
      const card4 = (sp.get('krext_card') || '').replace(/\D/g, '').slice(-4);
      const useDate = (sp.get('krext_date') || '').replace(/\D/g, '').slice(0, 8);
      const isLeaf = (el) => !el.children.length;
      const started = now();
      let done = false, widened = false;
      const p2 = (n) => String(n).padStart(2, '0');
      onCardList = (text) => {
        if (done || widened || String(text || '').includes('"' + appr + '"')) return;
        const mode = document.getElementById('CARD_DATE'), st = document.getElementById('START_DATE'), btn = document.getElementById('btn_cardList');
        if (!mode || mode.value !== '1' || !st || !btn) return;   // 사용일자 조회일 때만 (결제일자·결제예정월 조회는 사용일로 기간을 정할 수 없음)
        let from = useDate.length === 8 ? `${useDate.slice(0, 4)}-${useDate.slice(4, 6)}-${useDate.slice(6, 8)}` : '';
        if (!from) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 6); from = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(st.value) || st.value <= from) return;   // 이미 그 날짜까지 조회했는데 없음 — 이미 청구된 건
        widened = true;
        st.value = from;
        setTimeout(() => { try { btn.click(); } catch (e) {} }, 300);   // 화면이 이번 응답을 그리드에 넣은 뒤에
      };
      const tryClick = () => {
        if (done) return;
        const root = document.getElementById('myGrid2') || document.body;
        if (!root) return;
        const cells = Array.from(root.querySelectorAll('div,span,td')).filter((el) => isLeaf(el) && (el.textContent || '').trim() === appr);
        for (const cell of cells) {
          const row = cell.closest('[class*="row"]') || cell.parentElement;
          const rowText = row ? (row.textContent || '') : '';
          if (card4 && rowText && !rowText.replace(/\D/g, '').includes(card4)) continue;
          done = true;
          try { cell.scrollIntoView({ block: 'center' }); } catch (e) {}
          for (const type of ['mousedown', 'mouseup', 'click']) {
            cell.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
          }
          // 청구서 입력 도우미(rnd-claim.js, isolated world)에 "이 승인번호 행을 골랐다"고 알림 (DOM 속성은 world 를 넘어 보이므로 늦게 시작한 스크립트도 확인 가능)
          try { document.documentElement.dataset.krextRowSelected = appr; document.dispatchEvent(new CustomEvent('krext-row-selected', { detail: appr })); } catch (e) {}
          return;
        }
      };
      const obs = new MutationObserver(() => { tryClick(); if (done || now() - started > 40000) obs.disconnect(); });
      const start = () => { tryClick(); if (!done && document.body) obs.observe(document.body, { childList: true, subtree: true, characterData: true }); };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
    } catch (e) {}
  })();
  /* ---- 파일등록 팝업에서 청구서 입력 도우미(rnd-claim.js)가 "업로드"를 자동으로 누를 때: 그 직후 8초 동안 confirm() 을 자동 확인 ----
   * 청구 준비 자동 처리(krext-auto-mode, detail = 밀리초 문자열) 동안은 confirm() 을 자동 확인하고 alert() 은 화면을 막지 않고
   * 문구만 krext-alert 이벤트로 넘긴다 (백그라운드 탭에서 alert 가 뜨면 처리가 멈추므로). 끝나면 krext-auto-mode 를 "0" 으로 보내 해제 */
  (function autoConfirm() {
    try {
      let until = 0, autoUntil = 0, applyUntil = 0, deleteUntil = 0;
      // 백그라운드 탭 자동 작성(krext_auto)이면 행 자동 선택 단계의 alert 도 화면을 막지 않도록 처음부터 자동 모드 (rnd-claim.js 가 끝나면 "0" 으로 해제)
      try { if (new URLSearchParams(location.search).get('krext_auto')) autoUntil = now() + 300000; } catch (e) {}
      document.addEventListener('krext-auto-confirm', () => { until = now() + 8000; });
      document.addEventListener('krext-auto-mode', (ev) => { const ms = Number(ev && ev.detail) || 0; autoUntil = ms > 0 ? now() + ms : 0; });
      // 신청 단계(rnd-claim.js applyStep, detail = 밀리초): 그동안은 중복참여확인 뒤의 confirm("…신청하시겠습니까?")도 자동 확인하고 결재선 팝업 열기를 가로챈다(아래 wrapNewWin)
      document.addEventListener('krext-auto-apply', (ev) => { const ms = Number(ev && ev.detail) || 0; applyUntil = ms > 0 ? now() + ms : 0; if (ms > 0) wrapNewWin(); });
      // 임시저장 삭제 단계(rnd-claim.js runDeleteOnly): 청구내역 [삭제] 링크의 confirm("해당 청구내역을 삭제하시겠습니까?" / "결의 내역의 모든 정보가 삭제됩니다…")만 자동 확인. 엑셀 다운로드 등 다른 확인창은 취소
      document.addEventListener('krext-auto-delete', (ev) => { const ms = Number(ev && ev.detail) || 0; deleteUntil = ms > 0 ? now() + ms : 0; });
      const OC = window.confirm, OA = window.alert;
      // 자동 모드에서 저절로 확인하는 확인창은 흐름상 예상되는 것만("청구내역을 추가하시겠습니까?", "새로운 미청구 카드내역을 선택하시겠습니까?", 신청 단계의 "…신청하시겠습니까?").
      // 금액 불일치·심야 사용 등 다른 확인창은 진행하지 않고(취소) 문구를 "[확인 필요]" 로 넘겨 실패 사유가 되게 한다
      const SAFE_CONFIRM = /추가하시겠습니까|선택하시겠습니까/;
      const SAFE_APPLY = /신청하시겠습니까/;
      const SAFE_DELETE = /삭제하시겠습니까/;
      /* 결재선 팝업 가로채기: 신청(#btn_apprProc → ctl.call_Appl_Popup)은 gw.common.jexNewWin("/rcomm_0043_01.act" 또는 "/appr0043_13.act", 창이름, 폭, 높이, params) 로
       * 결재선 팝업을 열고(params 는 POST 폼 값: BASE_APPRLINE_STGUP, APPR_DEPT_CD, PRJ_NO, PROC_TYP_CD, APPL_CONT, VIEW_NM) 팝업이 opener.uf_rcomm_0043_01Params(popKey, 결재선) 를 부른다.
       * 백그라운드 탭에서는 팝업이 차단되므로 신청 단계 동안은 창을 열지 않고 krext-appr-popup(detail = JSON {url, params}) 만 보낸다 — rnd-claim.js 가 팝업의 일을 대신하고 그 콜백을 부른다 */
      let wrapped = false;
      function wrapNewWin() {
        if (wrapped) return;
        const gw = window.gw;
        if (!gw || !gw.common || typeof gw.common.jexNewWin !== 'function') return;
        wrapped = true;
        const ON = gw.common.jexNewWin;
        gw.common.jexNewWin = function (url) {
          if (now() < applyUntil && /(?:rcomm_0043_01|appr0043_13)\.act/.test(String(url || ''))) {
            try { document.dispatchEvent(new CustomEvent('krext-appr-popup', { detail: JSON.stringify({ url: String(url), params: arguments[4] || {} }) })); } catch (e) {}
            return null;
          }
          return ON.apply(this, arguments);
        };
      }
      window.confirm = function (msg) {
        if (now() < until) return true;
        if (now() < autoUntil) {
          const text = String(msg == null ? '' : msg);
          if (SAFE_CONFIRM.test(text) || (now() < applyUntil && SAFE_APPLY.test(text)) || (now() < deleteUntil && SAFE_DELETE.test(text))) return true;
          try { document.documentElement.dataset.krextAlert = '[확인 필요] ' + text; } catch (e) {}
          try { document.dispatchEvent(new CustomEvent('krext-alert', { detail: '[확인 필요] ' + text })); } catch (e) {}
          return false;
        }
        return OC.apply(this, arguments);
      };
      // 자동 처리 중 화면 스크립트가 예외로 죽으면(클릭 처리기 안의 TypeError 등) alert 도 요청도 없이 멈추므로, 그 오류 문구를 alert 처럼 넘겨 실패 사유가 되게 한다
      const onErr = (ev) => {
        if (now() >= autoUntil) return;
        let text = '';
        try {
          if (ev && ev.type === 'unhandledrejection') text = '[스크립트 오류] ' + String((ev.reason && (ev.reason.stack || ev.reason.message)) || ev.reason);
          else text = '[스크립트 오류] ' + String((ev && ev.message) || '') + (ev && ev.filename ? ` (${String(ev.filename).split('/').pop()}:${ev.lineno || 0})` : '');
        } catch (e) { return; }
        try { document.documentElement.dataset.krextAlert = text.slice(0, 300); } catch (e) {}
        try { document.dispatchEvent(new CustomEvent('krext-alert', { detail: text.slice(0, 300) })); } catch (e) {}
      };
      window.addEventListener('error', onErr);
      window.addEventListener('unhandledrejection', onErr);
      window.alert = function (msg) {
        if (now() < autoUntil) {
          const text = String(msg == null ? '' : msg);
          try { document.documentElement.dataset.krextAlert = text; } catch (e) {}   // 늦게 시작한 스크립트도 마지막 문구를 볼 수 있게
          try { document.dispatchEvent(new CustomEvent('krext-alert', { detail: text })); } catch (e) {}
          return undefined;
        }
        return OA.apply(this, arguments);
      };
    } catch (e) {}
  })();
  /* ---- 청구서 입력 도우미가 화면의 함수를 부르거나 전역값을 읽을 때 (isolated world 는 페이지 함수·변수를 못 봄):
   * krext-call(detail = JSON {id, fn:"ctl.doUploadAttfile", args:[…]}) → window 에서 fn 경로를 찾아 호출, {id, get:"dbclick"} → 그 경로의 값(원시값만, 객체는 "[object]")
   * 결과는 krext-call-result(detail = JSON {id, ok, error, value}) ---- */
  (function callBridge() {
    try {
      document.addEventListener('krext-call', (ev) => {
        let req = null;
        try { req = JSON.parse(String(ev && ev.detail || '')); } catch (e) { return; }
        if (!req || (!req.fn && !req.get)) return;
        const reply = (ok, error, value) => { try { document.dispatchEvent(new CustomEvent('krext-call-result', { detail: JSON.stringify({ id: req.id, ok, error: error ? String(error) : '', value: value === undefined ? null : value }) })); } catch (e) {} };
        try {
          const path = String(req.fn || req.get).split('.');
          let ctx = window, fn = window;
          for (const p of path) { ctx = fn; fn = fn == null ? undefined : fn[p]; }
          if (req.get) { reply(true, '', fn === undefined ? null : (typeof fn === 'function' ? '[function]' : (fn !== null && typeof fn === 'object') ? '[object]' : fn)); return; }
          if (typeof fn !== 'function') { reply(false, '함수 없음: ' + req.fn); return; }
          fn.apply(ctx, Array.isArray(req.args) ? req.args : []);
          reply(true, '');
        } catch (e) { reply(false, (e && e.message) || e); }
      });
      /* 청구서(카드)의 미청구 카드 그리드에 체크된 행 수 → <html data-krext-card-checked> (그리드가 없는 화면이면 빈 값). DOM 이벤트는 동기라 도우미가 보낸 직후 바로 읽는다.
       * 화면의 비목 change 핸들러가 이 수가 1이 아니면 값을 되돌리며 alert 하므로, 도우미가 기본값을 넣기 전에 묻는다 (rnd-claim.js cardRowNeeded) */
      document.addEventListener('krext-card-checked', () => {
        let n = '';
        try { const g = typeof grid2 !== 'undefined' ? grid2 : null; if (g && g.checkMgr && typeof g.checkMgr.getCheckList === 'function') n = String(g.checkMgr.getCheckList().length); } catch (e) {}
        try { document.documentElement.dataset.krextCardChecked = n; } catch (e) {}
      });
    } catch (e) {}
  })();
  /* ---- 비밀번호 변경 창 닫기 (rnd-pwhide.js 가 krext-pw-skip 을 보냄): 레이아웃이 $.blockUI({ message: $('#div_chng_pw') }) 로 띄운 창을
   * ERP 가 변경 성공 뒤(fn_chngPw) 하는 그대로 닫는다 — 깔개·입력 차단을 걷고, 이 창을 기다리던 공지 팝업을 이어 연다. 서버 호출 없음 ---- */
  (function pwSkip() {
    try {
      document.addEventListener('krext-pw-skip', () => {
        try { $.unblockUI(); } catch (e) {}
        try { if (typeof UnifiedPopupManager !== 'undefined') { UnifiedPopupManager.waitingForPasswordPopup = false; UnifiedPopupManager.tryInitAfterAllPopups(); } } catch (e) {}
      });
    } catch (e) {}
  })();
  /* ---- window.open 이 팝업 차단으로 막히면(null 반환) 같은 출처의 모든 프레임에 krext-popup-blocked 를 알린다 (첨부 창을 자동으로 열 때 안내용) ---- */
  (function popupBlockedNotice() {
    try {
      const OO = window.open;
      window.open = function () {
        const w = OO.apply(this, arguments);
        if (!w) {
          try {
            const seen = new Set();
            const walk = (win) => {
              let d = null; try { d = win.document; } catch (e) { return; }
              if (!d || seen.has(d)) return; seen.add(d);
              try { d.dispatchEvent(new Event('krext-popup-blocked')); } catch (e) {}
              for (let i = 0; i < win.frames.length; i++) walk(win.frames[i]);
            };
            let top = window; try { top = window.top; } catch (e) {}
            walk(top); walk(window);
          } catch (e) {}
        }
        return w;
      };
    } catch (e) {}
  })();

  /* ---- 과제책임자/과제명 드롭다운(content/rnd-prjpick.js)에서 고른 과제를 팝업 없이 화면에 적용 ----
   * 화면의 돋보기(조회) 버튼은 rderp.common.popPrjInfo(params) 또는 popPrjInfo_ones(params) 로 과제 검색 팝업(rcomm_0009_03.act)을 열고,
   * 팝업은 고른 행(조회 서비스 rcomm_0009_03_r003 의 REC 행 그대로)을 opener 의 RTN_FUNC(기본 uf_rcomm_0009_01Params)(POP_KEY, 행) 으로 돌려준다.
   * popPrjInfo_ones 는 SEARCH_NM 이 있으면 먼저 같은 서비스를 불러 1건이면 팝업 없이 콜백을 부른다 (2026-09-27 rderp_common.js 실측).
   * 드롭다운이 고르면(krext-prj-pick, 조회 버튼 요소에 발생, detail = JSON {id, prjNo, prjNm}) 그 버튼을 눌러 화면 처리기가 만든 params(GUBUN·PRJ_AUTH·DSQL·RTN_FUNC …)를
   * 두 함수 가로채기로 받고, _ones 와 같은 입력(SEARCH_NM 은 과제번호 — 서비스가 번호 검색을 지원하며 회의사전신청 화면도 그렇게 쓴다)으로 rcomm_0009_03_r003 을 불러
   * 과제번호가 같은 행이 딱 하나면 RTN_FUNC 에 넘긴다. 없으면(진행상태 전체로 한 번 더) 과제명을, 연차가 여러 건이면 과제번호를 검색어로 채워 원래 팝업을 연다.
   * 결과는 krext-prj-pick-result(detail = JSON {id, ok, error, prjNo, prjNm}) */
  (function prjPick() {
    try {
      let pending = null;   // { id, prjNo, prjNm, until }
      let wrapped = false;
      const reply = (id, ok, error, row) => { try { document.dispatchEvent(new CustomEvent('krext-prj-pick-result', { detail: JSON.stringify({ id, ok, error: error ? String(error) : '', prjNo: row ? String(row.PRJ_NO || '') : '', prjNm: row ? String(row.PRJ_NM || '') : '' }) })); } catch (e) {} };
      const isnull = (v, d) => (v == null || v === '') ? (d == null ? '' : d) : String(v);   // 화면 공통 gfn_isnull(값, 기본값)
      const resolve = (path) => { let ctx = window, fn = window; for (const p of String(path || '').split('.')) { ctx = fn; fn = fn == null ? undefined : fn[p]; } return typeof fn === 'function' ? { fn, ctx } : null; };
      function wrap() {
        if (wrapped) return true;
        const c = window.rderp && window.rderp.common;
        if (!c || typeof c.popPrjInfo !== 'function') return false;
        wrapped = true;
        for (const name of ['popPrjInfo', 'popPrjInfo_ones']) {
          const orig = c[name];
          if (typeof orig !== 'function') continue;
          c[name] = function (params) {
            const p = pending;
            if (p && now() < p.until) {
              pending = null;
              const ctx = this;
              params = params || {};
              lookup(p, params, (ps) => orig.call(ctx, ps));
              return;
            }
            return orig.apply(this, arguments);
          };
        }
        return true;
      }
      /* 팝업의 조회 서비스를 화면의 jex.web.Ajax 로 호출 (비동기 "2"). cb(행 배열 | null(오류) | 'timeout') */
      function query(web, input, cb) {
        let done = false;
        const finish = (v) => { if (!done) { done = true; cb(v); } };
        try {
          web.Ajax('rcomm_0009_03_r003', input, (data) => {
            try { if (web.isError(data)) return finish(null); finish(Array.isArray(data && data.REC) ? data.REC : []); } catch (e) { finish(null); }
          }, 'jct', '2');
        } catch (e) { finish(null); }
        setTimeout(() => finish('timeout'), 20000);
      }
      function lookup(p, params, openPopup) {
        const fallback = (why, searchNm) => { try { params.SEARCH_NM = searchNm; params.SEARCH_YN = 'Y'; } catch (e) {} reply(p.id, false, why); try { openPopup(params); } catch (e) {} };
        const rtnName = isnull(params.RTN_FUNC) || 'uf_rcomm_0009_01Params';
        const target = resolve(rtnName);
        if (!target) return fallback('화면에 콜백 ' + rtnName + ' 이(가) 없어 팝업을 엽니다', p.prjNm);
        const web = window.jex && window.jex.web;
        if (!web || typeof web.Ajax !== 'function' || typeof web.isError !== 'function') return fallback('화면 공통 jex.web 이 없어 팝업을 엽니다', p.prjNm);
        const base = {   // rderp.common.popPrjInfo_ones 의 즉시 조회 입력과 동일 (SEARCH_NM 만 과제번호)
          SEARCH_NM: p.prjNo, SEARCH_GB: isnull(params.SEARCH_GB, isnull(params.SEL_MODE) === 'C' ? '30' : '10'), GUBUN: isnull(params.GUBUN),
          PRJ_AUTH: isnull(params.GUBUN2) === 'Y' ? '99' : isnull(params.PRJ_AUTH), DEPT_AUTH: isnull(params.DEPT_AUTH), PRJ_CATE_CD: isnull(params.PRJ_CATE_CD),
          SEARCH_GB1: '1', MENU_SEQ: isnull(window.rderp_menu_seq), BIZ_NO: isnull(params.BIZ_NO), CFRC_YN: isnull(params.CFRC_YN),
          DSQL: isnull(params.DSQL) + ' ' + isnull(params.DSQL2) + ' ' + (isnull(params.PRE_SCREEN) === 'rtask_0013_09' ? " AND A.BGT_STD_CD <> '20'" : '')
        };
        const match = (recs) => (recs || []).filter((r) => String(r.PRJ_NO || '').trim() === p.prjNo);
        const apply = (rows) => {
          if (rows.length > 1) return fallback('연차가 여러 건이라 팝업에서 골라 주세요', p.prjNo);
          const row = rows[0];
          const key = params.POP_KEY;
          const popKey = (key == null || key === '') ? undefined : (/^\d+$/.test(String(key)) ? Number(key) : String(key));   // _ones 는 eval 로 숫자 그대로 넘긴다
          try { target.fn.call(target.ctx, popKey, row); }
          catch (e) { reply(p.id, false, '화면 콜백(' + rtnName + ') 오류: ' + ((e && e.message) || e), row); return; }
          reply(p.id, true, '', row);
        };
        query(web, base, (recs) => {
          if (recs === 'timeout') return reply(p.id, false, '과제 조회 응답이 없습니다');
          if (recs === null) return fallback('과제 조회 오류 — 팝업을 엽니다', p.prjNm);
          const hit = match(recs);
          if (hit.length) return apply(hit);
          if (base.SEARCH_GB === '') return fallback('과제를 찾지 못해 팝업을 엽니다', p.prjNm);
          query(web, Object.assign({}, base, { SEARCH_GB: '' }), (recs2) => {   // 진행이 아닌 과제(완료 등)면 진행상태 전체로 한 번 더
            if (recs2 === 'timeout') return reply(p.id, false, '과제 조회 응답이 없습니다');
            const hit2 = match(recs2 === null ? [] : recs2);
            if (!hit2.length) return fallback('과제를 찾지 못해 팝업을 엽니다', p.prjNm);
            apply(hit2);
          });
        });
      }
      document.addEventListener('krext-prj-pick', (ev) => {
        let req = null;
        try { req = JSON.parse(String((ev && ev.detail) || '')); } catch (e) { return; }
        if (!req || !req.prjNo) return;
        const btn = ev.target;
        if (!wrap()) { reply(req.id, false, '화면 공통 스크립트(rderp.common.popPrjInfo)가 없습니다'); return; }
        pending = { id: req.id, prjNo: String(req.prjNo).trim(), prjNm: String(req.prjNm || ''), until: now() + 10000 };
        try { if (!btn || typeof btn.click !== 'function') throw new Error('조회 버튼 없음'); btn.click(); }
        catch (e) { pending = null; reply(req.id, false, (e && e.message) || e); return; }
        // 버튼 처리기가 두 함수 중 하나를 불렀으면 pending 이 비워졌다. 아니면(다른 팝업을 쓰는 화면·처리기 없음) 해제하고 알린다
        setTimeout(() => { if (pending && pending.id === req.id) { pending = null; reply(req.id, false, '이 화면의 조회 버튼은 과제 검색 팝업(popPrjInfo)을 쓰지 않습니다'); } }, 1000);
      });
    } catch (e) {}
  })();

  const MAX_REQ = 3000, MAX_RES = 8000;
  const isJct = (u) => /\.jct(\?|$)/i.test(String(u || ''));
  const svcOf = (u) => String(u || '').split('?')[0].split('/').pop().replace(/\.jct$/i, '');

  function post(entry) { try { window.postMessage({ __krext: 'jct', entry }, location.origin); } catch (e) {} }

  function decodeJsonParam(body) {
    try {
      if (body == null) return '';
      if (typeof body !== 'string') {
        if (body instanceof URLSearchParams) body = body.toString();
        else return '[non-string body]';
      }
      const m = /(?:^|&)_JSON_=([^&]*)/.exec(body);
      if (!m) return body.slice(0, MAX_REQ);
      let v = m[1].replace(/\+/g, ' ');
      for (let i = 0; i < 2; i++) { try { v = decodeURIComponent(v); } catch (e) { break; } }
      return v.slice(0, MAX_REQ);
    } catch (e) { return ''; }
  }

  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__krext = { method: String(method || 'GET'), url: String(url || '') };
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const info = this.__krext;
    if (info && isJct(info.url)) {
      info.request = decodeJsonParam(body);
      this.addEventListener('loadend', () => {
        let text = '';
        try { if (!this.responseType || this.responseType === 'text') text = this.responseText || ''; } catch (e) {}
        if (onCardList && svcOf(info.url) === 'rcomm_0103_01_r001' && this.status === 200) { try { onCardList(text); } catch (e) {} }
        post({ ts: now(), frame: location.pathname + location.search, service: svcOf(info.url), url: info.url,
               method: info.method, request: info.request, status: this.status, response: text.slice(0, MAX_RES) });
      });
    }
    return XS.apply(this, arguments);
  };

  const OF = window.fetch;
  if (typeof OF === 'function') {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : ((input && input.url) || '');
      const p = OF.apply(this, arguments);
      if (isJct(url)) {
        p.then((res) => {
          try {
            res.clone().text().then((t) => post({ ts: now(), frame: location.pathname + location.search, service: svcOf(url), url,
              method: (init && init.method) || 'GET', request: decodeJsonParam(init && init.body), status: res.status, response: t.slice(0, MAX_RES) }));
          } catch (e) {}
        }).catch(() => {});
      }
      return p;
    };
  }
})();
