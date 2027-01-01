/* eclass.krs.co.kr 홈: R&D ERP 현황 패널 삽입
 * panelMode 'inline' : 본문(Popup Notice 카드 위)에 카드 형태로 삽입. 삽입 위치를 못 찾으면 float 로 대체
 * panelMode 'float'  : 우측 상단에 띄움
 * eclassPanel false  : 넣지 않음(툴바 팝업만 사용)
 * 설정을 저장하면(storage.onChanged) 열려 있는 화면에서 새로고침 없이 바로 반영: 끄면 숨기고 켜면 보이거나 만들고, 위치(본문 삽입 ↔ 우측 상단)를 바꾸면 패널을 그 자리로 옮긴다 */
(async () => {
  if (document.getElementById('krext-panel')) return;

  /* 표시를 꺼 둔 채 열린 화면: 설정에서 다시 켤 때까지 기다린다 (그때 저장된 설정으로 이어서 패널을 만듦) */
  function waitPanelOn() {
    return new Promise((resolve) => {
      try {
        const onChange = (ch) => {
          try {
            if (!ch.settings || !ch.settings.newValue || ch.settings.newValue.eclassPanel === false) return;
            chrome.storage.onChanged.removeListener(onChange);
            resolve(ch.settings.newValue);
          } catch (e) {}
        };
        chrome.storage.onChanged.addListener(onChange);
      } catch (e) {}   // 등록이 안 되면(확장 교체 등) 그대로 대기 — 새로고침하면 됨
    });
  }

  let settings = null;
  try { settings = await KRX_SETTINGS.load(); } catch (e) {}
  if (settings && settings.eclassPanel === false) {
    try { const p = chrome.runtime.sendMessage({ type: 'getData', eclassHome: true }); if (p && p.catch) p.catch(() => {}); } catch (e) {}   // 패널은 안 보여도 eClass 로그인이 됐음을 알려 "eClass 로그인 필요" 캐시(배지·사이드 패널)를 바로 풀게
    const saved = await waitPanelOn();
    if (document.getElementById('krext-panel')) return;
    try { settings = KRX_SETTINGS.merge(KRX_SETTINGS.DEFAULTS, saved); } catch (e) { settings = saved; }
  }
  let wantInline = !settings || settings.panelMode !== 'float';   // 현재 설정의 표시 위치 (설정이 바뀌면 갱신)

  const host = document.createElement('div');
  host.id = 'krext-panel';
  host.className = 'krext-panel';

  /* 본문 삽입 위치 찾기: "Popup Notice" 카드 → 그 카드가 든 bootstrap row 의 **앞**(패널만의 row 로. rowClass = 그 row 의 여백 class).
   * row 안에 col 로 넣으면 eClass 가 팝업 공지가 없는 날 그 row(#divPopupInfo)를 display:none 으로 숨겨 패널까지 안 보인다 (2026-10-06 확인).
   * row 가 아니면 카드 앞. 넣을 자리의 조상이 숨겨져 있으면 본문 컨테이너 맨 앞 */
  function findInlineAnchor() {
    const isRow = (el) => el && el.classList && el.classList.contains('row');
    const hidden = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).display === 'none') return true; return false; };
    const leaf = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6,div,span,p,strong'))
      .find((el) => el.children.length === 0 && /^popup\s*notice$/i.test((el.textContent || '').trim()));
    if (leaf) {
      const card = leaf.closest('.card') || leaf.closest('.card-box') || leaf.closest('section') || leaf.parentElement;
      if (card && card !== document.body) {
        let node = card;
        while (node.parentElement && node.parentElement !== document.body && !isRow(node.parentElement)) node = node.parentElement;
        const row = isRow(node.parentElement) ? node.parentElement : null;
        if (row && !hidden(row.parentElement)) {
          const rowClass = row.className.split(/\s+/).filter((c) => c === 'row' || /^[pm][tbxylrse]?-(n?\d+|auto)$/.test(c)).join(' ');   // row + 여백 유틸리티만 (숨김 class 는 따라 쓰지 않음)
          return { parent: row.parentElement, before: row, rowClass };
        }
        if (!row && !hidden(card.parentElement)) return { parent: card.parentElement, before: card };
      }
    }
    const main = document.querySelector('.content-page .container-fluid, .content-page .content, .content-page, .page-content, main, #content, .container-fluid');
    if (main) return { parent: main, before: main.firstElementChild };
    return null;
  }

  /* 본문이 늦게 그려지는 경우를 위해 최대 4초 대기 */
  async function waitInlineAnchor() {
    for (let i = 0; i < 14; i++) {
      const a = findInlineAnchor();
      if (a) return a;
      await new Promise((r) => setTimeout(r, 300));
    }
    return null;
  }

  /* 패널을 감싼 요소(.krext-row > .col-12.krext-col). 없으면 null */
  const wrapper = () => host.closest('.krext-row') || host.closest('.krext-col');
  /* 패널을 본문 위치(a)에 넣는다. a.rowClass 가 있으면 bootstrap row(.krext-row) > col(.krext-col) 로 감싸 그 자리 앞에 넣는다 */
  function mountInline(a) {
    const old = wrapper();
    host.classList.add('krext-inline'); host.classList.remove('krext-float');
    if (a.rowClass != null) {
      const row = document.createElement('div');
      row.className = (a.rowClass || 'row') + ' krext-row';
      const col = document.createElement('div');
      col.className = 'col-12 krext-col';
      col.appendChild(host); row.appendChild(col);
      a.parent.insertBefore(row, a.before);
    } else {
      a.parent.insertBefore(host, a.before);
    }
    if (old && old !== wrapper()) old.remove();   // 이전 자리의 빈 row/col 정리
  }
  /* 패널을 우측 상단(body 끝, CSS position: fixed)으로 옮긴다 */
  function mountFloat() {
    const old = wrapper();
    host.classList.add('krext-float'); host.classList.remove('krext-inline');
    document.body.appendChild(host);
    if (old) old.remove();
  }
  let visible = true;   // 설정 eclassPanel. 숨김은 감싼 row/col 이 있으면 거기에(빈 row 가 여백을 남기지 않게), 아니면 host 에 건다
  function applyVisible() {
    host.style.display = visible ? '' : 'none';
    const w = wrapper();
    if (w) w.style.display = visible ? '' : 'none';
  }

  /* 설정의 표시 위치대로 패널을 놓는다(처음 한 번, 그리고 설정이 바뀔 때마다). 본문 삽입 위치를 못 찾으면 우측 상단으로 대체.
   * 위치를 찾는 동안(최대 4초) 설정이 또 바뀌면 나중 호출만 적용 */
  let placeSeq = 0;
  async function place() {
    const seq = ++placeSeq;
    const a = wantInline ? await waitInlineAnchor() : null;
    if (seq !== placeSeq) return;
    if (a) mountInline(a); else mountFloat();
    state.mode = a ? 'inline' : 'page';
    applyVisible();
  }
  /* 저장된 설정을 열려 있는 화면에 반영: eclassPanel 로 표시/숨김, panelMode 가 바뀌었으면 패널을 옮김 */
  function applySettings(s) {
    visible = s.eclassPanel !== false;
    applyVisible();
    const want = s.panelMode !== 'float';
    if (want !== wantInline) { wantInline = want; place(); }
  }

  const state = { mode: 'page', loading: true, data: null, fatal: null, collapsed: true /* 페이지에서는 늘 접힌 채로 시작 — 펼친 것은 이 화면에서만 (2027-01-01 사용자 "rerp 는 탭에서 펼치지 말아줘") */, expanded: new Set(), prepRows: new Set() /* 청구 준비 줄을 연 거래(준비 키) — 거래 행 클릭으로 토글 (lib/prep.js prep-row) */, rndUrl: null, view: 'project', section: 'cards', version: '',
    plans: {}, planEdit: null, planDraft: null, planError: '' };   // 예상 비용 (lib/plan.js)
  await place();
  try { state.version = chrome.runtime.getManifest().version; } catch (e) {}
  try {
    const local = await chrome.storage.local.get(['cache', 'panelView', 'panelSection']);
    try { chrome.storage.local.remove('panelCollapsed').catch(() => {}); } catch (e) {}   // 전에 기억해 두던 접힘 — 이제 읽지 않는다 (2027-01-01: 늘 접힌 채로 시작)
    state.data = local.cache || null;
    state.view = local.panelView === 'card' ? 'card' : 'project';
    state.section = KRX_RENDER.secOf(local.panelSection);   // 카드미청구 · 과제집행비율 · 연구내용
  } catch (e) {}
  try { state.plans = await KRX_PLAN.load(); } catch (e) {}
  try { state.payPlans = await KRX_PAY.load(); } catch (e) {}   // 받기 예정 연구수당 (lib/pay.js)
  try { state.payRaise = await KRX_PAY.loadRaise(); } catch (e) {}   // 임금 인상 가정(정률·정액 — lib/pay.js payRaise, 2026-11-06)
  try { state.partPlans = await KRX_PART.load(); } catch (e) {}   // 예비 참여율(참여 계획) (lib/part.js)
  try { state.prep = await KRX_PREP.load(); } catch (e) {}        // 청구 준비: 거래별 청구종류·첨부 파일 (lib/prep.js)
  try { state.research = await KRX_RESEARCH.load(); } catch (e) {}   // 연구개발계획서(연구내용) 참조 — 패널의 연구내용 탭 (lib/research.js, render.js researchSection)
  try { state.staffPlans = await KRX_STAFF.load(); } catch (e) {}   // 사업비 관리 화면(제목 줄 아이콘): 과제마다 연차별 예산·참여연구원 계획 (lib/staff.js, lib/staff-ui.js — 0.8.7)
  const anchors = Array.from(document.querySelectorAll('a[href]'));
  const link = anchors.find((x) => /rnd\.krs\.co\.kr/i.test(x.href));
  state.rndUrl = link ? link.href : null;
  // 하단 HR System 열기 (없으면 설정의 HR System 링크): eClass 홈 메뉴 HR › Main Page 는 href 없이 onclick="openNewWindow('…/External/SSOMessage')" 로 SSO 중계 페이지를 연다 (PGMID 가 붙은 것은 HR 하위 화면)
  const hrLink = anchors.find((x) => /hr\.krs\.co\.kr|\/External\/SSOMessage/i.test(x.href));
  let hrUrl = hrLink ? hrLink.href : null;
  if (!hrUrl) {
    for (const el of document.querySelectorAll('[onclick*="SSOMessage"]')) {
      const m = (el.getAttribute('onclick') || '').match(/https?:\/\/[^'"\s)]*\/External\/SSOMessage(?:\?[^'"\s)]*)?/i);
      if (m && !/PGMID=/i.test(m[0])) { hrUrl = m[0]; break; }
    }
  }
  state.hrUrl = hrUrl;

  const draw = () => KRX_RENDER.render(host, state);
  KRX_PLAN.bind(host, state, draw);   // 과제집행비율 표의 예상 비용 입력(＋/수정/삭제) 처리
  KRX_PAY.bind(host, state, draw);    // 급여·연구수당 구역의 받기 예정 연구수당 입력(＋/수정/삭제) 처리
  KRX_PART.bind(host, state, draw);   // 과제 참여율 표의 참여 계획 입력(＋/수정/삭제, 기간 달력) 처리
  KRX_PREP.bind(host, state, draw);   // 카드미청구 거래 행 밑 둘째 줄의 청구 준비(청구종류 select, 청구내역 입력란, 파일 드래그 앤 드롭·지우기, 청구서 작성) 처리
  if (self.KRX_GIT) KRX_GIT.bind(state, draw);   // 제목 줄 업데이트 단추(GitHub 새 커밋 — lib/gitsync.js): storage.local.gitStatus → state.git (2026-10-23)
  if (self.KRX_APPR_INBOX) KRX_APPR_INBOX.bind(host, state, draw);   // 미승인내역 결재 칸을 눌러 펼친 받은 결재요청 목록의 [결재] — 바로 결재 (lib/appr-inbox.js → background.js inboxApprove, 2026-12-30)
  KRX_RESEARCH.bind(host, state, draw);   // 연구내용 줄: 설정 페이지에서 계획서를 넣고 빼면 다시 그림, 복사 버튼
  KRX_STAFF_UI.bind(host, state, draw);   // 제목 줄 사업비 관리 화면(state.page): 과제 칩·연차 칩·기간, 예산 줄, 사람 표의 칸·✎ 폼·더하기·빼기, 초기화, rERP 조회(백그라운드 callService), 복사

  /* 확장이 새로고침/업데이트되면 이 스크립트는 확장과 연결이 끊긴다(Extension context invalidated). 예외 대신 안내 표시 */
  const alive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  const showStale = () => {
    if (host.querySelector('.krext-stale')) return;
    const n = document.createElement('div');
    n.className = 'krext-msg krext-warn krext-stale';
    n.innerHTML = '확장 프로그램이 업데이트되었습니다. <a href="#" onclick="location.reload();return false;">페이지를 새로고침</a>하면 다시 동작합니다.';
    const head = host.querySelector('.krext-head');
    if (head) head.insertAdjacentElement('afterend', n); else host.prepend(n);
  };

  /* chrome.* 호출은 확장이 교체된 뒤(context invalidated) 동기 예외를 던질 수 있어 모두 감싼다 */
  const safe = (fn) => { try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch (e) { showStale(); } };

  host.addEventListener('click', (ev) => {
    try {
      const btn = ev.target.closest('[data-act]');
      if (!btn) return;
      if (!alive()) { if (btn.dataset.act !== 'rcms') ev.preventDefault(); showStale(); return; }   // RCMS 열기는 링크라 그대로 열림 (자동 로그인만 빠짐)
      const act = btn.dataset.act;
      if (act === 'refresh') { ev.preventDefault(); load(true); }
      else if (act === 'settings') { ev.preventDefault(); safe(() => chrome.runtime.sendMessage({ type: 'openOptions' })); }
      else if (act === 'appr-settings') { ev.preventDefault(); safe(() => chrome.runtime.sendMessage({ type: 'openOptions', hash: 'appr' })); }   // 하단 "위임전결 설정" → 설정 › 과제 선택의 위임전결 (options.js fetchFromHash #appr, 2026-12-02)
      else if (act === 'git') { ev.preventDefault(); safe(() => { const m = self.KRX_GIT && KRX_GIT.act(state); return m ? chrome.runtime.sendMessage(m) : null; }); }   // 제목 줄 업데이트 단추(lib/gitsync.js): 새 커밋이면 받기(gitPull) · 받은 뒤 ↻ 면 확장 다시 불러오기(gitReload) · 그 밖에는 다시 확인(gitCheck) (2026-10-23)
      else if (act === 'llm-prompt') { ev.preventDefault(); safe(() => KRX_RENDER.copyLlmPrompt(btn, state, 'eClass 패널 제목 줄')); }   // 제목 줄 B(브릿지) 아이콘(Help 서버가 없을 때만) → 연결 지침(lib/help-setup.js 의 설정 프롬프트)을 클립보드에, 잠깐 ✓ (2026-10-23 사용자 "B를 클릭하면 연결 지침을 복사하게 해줘")
      else if (act === 'help-start') { ev.preventDefault(); safe(() => KRX_RENDER.startHelp(state, draw)); }   // 제목 줄 [서버 실행](Help 서버가 없을 때만) → background.js helpStart (네이티브 호스트로 서버를 창 없이, 2026-11-27)
      else if (act === 'toggle') { if (ev.target.closest('a')) return; ev.preventDefault(); state.collapsed = !state.collapsed; draw(); }   // 이 화면에서만 — 기억하지 않는다: 다음에 열면 다시 접혀 있다 (2027-01-01)
      else if (act === 'bgt-all') { ev.preventDefault(); const k = btn.dataset.prj; if (!state.bgtAll) state.bgtAll = new Set(); if (state.bgtAll.has(k)) state.bgtAll.delete(k); else state.bgtAll.add(k); draw(); }   // 과제집행비율 표 머리글 톱니 — 설정에서 제외한 비목도 보이기 (lib/render.js budgetTable, 저장 안 함)
      else if (act === 'prj') { ev.preventDefault(); const k = btn.dataset.prj; if (state.expanded.has(k)) state.expanded.delete(k); else state.expanded.add(k); draw(); }
      else if (act === 'view') { ev.preventDefault(); state.view = btn.dataset.view === 'card' ? 'card' : 'project'; safe(() => chrome.storage.local.set({ panelView: state.view })); draw(); }
      else if (act === 'section') {   // 본문 스위치 또는 헤더 칩(미청구/집행비율). 접힌 패널이면 펼친다
        ev.preventDefault(); state.section = KRX_RENDER.secOf(btn.dataset.section);
        if (state.section === 'sub-auto') state.page = '';
        state.collapsed = false;   // 이번 화면에서만 펼침 (2026-12-29 — 2027-01-01 부터는 제목 줄·∧ 로 편 것도 이 화면에서만)
        safe(() => chrome.storage.local.set({ panelSection: state.section })); draw();
      }
      else if (act === 'claim') { if (ev.target.closest('a')) return; ev.preventDefault(); if (btn.dataset.href) window.open(btn.dataset.href, '_blank', 'noopener'); }
      else if (act === 'rcms') {   // 하단 RCMS 열기: 백그라운드가 탭을 열고 그 탭에 자동 로그인을 건다 (background.js openRcms). 안 되면 링크 주소를 그대로 연다
        ev.preventDefault();
        const open = () => window.open(btn.href, '_blank', 'noopener');
        chrome.runtime.sendMessage({ type: 'openRcms' }).then((r) => { if (!r || !r.ok) open(); }, open);
      }
    } catch (e) { showStale(); }
  });

  async function load(force) {
    if (!alive()) { state.loading = false; draw(); showStale(); return; }
    state.loading = true; state.fatal = null; draw();
    try {
      const res = await chrome.runtime.sendMessage({ type: 'getData', force: !!force, full: !!force, eclassHome: true });   // ↻: 참여인력(계상률) 캐시(2시간)도 건너뛰고 다시 조회 · eclassHome: 이 화면은 eClass 에 로그인돼 있어야 열리므로 "eClass 로그인 필요" 캐시면 바로 SSO 재시도 (background.js refresh)
      if (res && (res.ts || !res.error)) state.data = res; else state.fatal = (res && res.error) || '응답 없음';   // ts 가 있으면 조회 결과(조회 오류는 그 안의 error 로 한 번만 — popup.js 와 같음)
    } catch (e) {
      const msg = String((e && e.message) || e);
      state.fatal = /context invalidated/i.test(msg) ? null : msg;
      if (!state.fatal) { state.loading = false; draw(); showStale(); return; }
    }
    state.loading = false; draw();
  }

  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      try { if (area === 'local' && ch.cache && ch.cache.newValue) { state.data = ch.cache.newValue; if (!state.loading) draw(); } } catch (e) {}
      // 설정 저장(설정은 sync, 안 되면 local) → 새로고침 없이 바로 반영: "eClass 홈에 패널 표시"를 끄면 숨기고 켜면 보임, 표시 위치(본문 삽입/우측 상단)가 바뀌면 패널을 옮김
      try { if (ch.settings && ch.settings.newValue) applySettings(ch.settings.newValue); } catch (e) {}
    });
  } catch (e) {}
  /* 오래 가려져 Chrome 이 멈춰 둔 eClass 탭에는 storage.onChanged 가 탭이 다시 보일 때까지 전달되지 않는다(2026-09-28 CDP 로 확인: 보이는 순간 밀린 이벤트가 한꺼번에 옴. 막 가려진 탭에는 바로 옴).
   * 밀린 이벤트가 버려지는 경우(탭 절전 등)도 있을 수 있어, 탭이 다시 보이면 저장된 설정을 읽어 한 번 더 맞춘다 */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !alive()) return;
    try { KRX_SETTINGS.load().then(applySettings).catch(() => {}); } catch (e) {}
  });

  draw();
  try { load(false); } catch (e) { showStale(); }
})();
