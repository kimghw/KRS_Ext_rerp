/* 급여·연구수당 구역의 "받기 예정 연구수당" (아직 HR 급여에 잡히지 않았지만 받을 예정인 금액) 저장소 + 입력 처리. eClass 콘텐츠스크립트 / 팝업 공용
 * storage.local.plannedAllowance = [ { id, name(메모: 과제·사유), amt(금액), ts } ]
 * 더 받을 수 있는 금액 = 한도 − 올해 지급 합계 − 받기 예정 합계. 실제로 지급되어 HR 급여명세서에 잡히면 사용자가 × 로 지운다.
 * R&D ERP·HR 에는 저장하지 않고 이 브라우저(확장 저장소)에만 남는다. 렌더러(render.js)는 state.payPlans / state.payEdit / state.payDraft / state.payError 를 읽는다
 * 임금 인상 가정(2026-11-06 사용자 "기본연봉 월지급액 8% (정률) +8만원(정액) 보통 이렇게 임금 인상율이 결정되거든. 연구수당 계산시 정률과 정액을 넣어서 연구수당 잔여 금액을 계산할 수 있도록 해줘. 간단한 아이콘 넣고 임시로 계산되는 금액으로"):
 *   storage.local.payRaise = { on, rate(정률 %), fixed(정액 원) } — ↑% 단추(data-act pay-raise)로 켜고 끄며 칸(data-pay raiseRate · raiseFixed)은 바꾸면 바로 저장. 켜져 있으면 render.js paySummary 가
 *   인상 뒤 월 기본연봉 = raisedBase(월 기본연봉 × (1 + 정률/100) + 정액) 로 한도·더 받을 수 있는 금액을 한 번 더 셈해(ps.raised) 패널의 급여 구역과 연구수당 계산 탭의 잔여 한도(HR·인상)에 임시 값으로 보인다.
 *   계획·문서(DOCX)·공유 파일에는 들어가지 않는다 */
(function (g) {
  const F = g.KRX_FMT;
  const KEY = 'plannedAllowance';
  const RAISE_KEY = 'payRaise';
  const EMPTY = () => ({ name: '', amt: '' });
  const sumOf = (list) => (list || []).reduce((s, e) => s + (F.num(e.amt) || 0), 0);
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  async function load() { try { return (await chrome.storage.local.get(KEY))[KEY] || []; } catch (e) { return []; } }
  async function save(list) { await chrome.storage.local.set({ [KEY]: list }); }
  /* 임금 인상 가정 — { on, rate(0~100 %), fixed(원 ≥ 0) }. 모양이 아니면 꺼진 기본값 */
  const RAISE_EMPTY = () => ({ on: false, rate: null, fixed: null });
  const numOf = (v) => { if (v == null) return null; const s = String(v).replace(/[,\s%원]/g, ''); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };   // 비었거나 숫자가 아니면 null(F.num 은 0)
  function normalizeRaise(raw) {
    if (!raw || typeof raw !== 'object') return RAISE_EMPTY();
    const r = numOf(raw.rate), f = numOf(raw.fixed);
    return { on: raw.on === true, rate: r != null && r >= 0 && r <= 100 ? r : null, fixed: f != null && f >= 0 ? Math.round(f) : null };
  }
  async function loadRaise() { try { return normalizeRaise((await chrome.storage.local.get(RAISE_KEY))[RAISE_KEY]); } catch (e) { return RAISE_EMPTY(); } }
  async function saveRaise(raise) { await chrome.storage.local.set({ [RAISE_KEY]: normalizeRaise(raise) }); }
  /* 인상 뒤 월 기본연봉 = base × (1 + 정률/100) + 정액 (원 반올림). 꺼져 있거나 정률·정액이 둘 다 없거나 base 를 모르면 null */
  function raisedBase(base, raise) {
    const r = normalizeRaise(raise);
    if (!r.on || base == null || Number.isNaN(Number(base))) return null;
    if (!r.rate && !r.fixed) return null;
    return Math.round(Number(base) * (1 + (r.rate || 0) / 100) + (r.fixed || 0));
  }
  /* "정률 8% + 정액 80,000원" — 툴팁·알림 글 */
  const raiseLabel = (raise) => { const r = normalizeRaise(raise); return [r.rate ? `정률 ${r.rate}%` : '', r.fixed ? `정액 ${F.money(r.fixed)}원` : ''].filter(Boolean).join(' + ') || '정률·정액 없음'; };

  /* 패널(host)에 위임 리스너를 붙인다. draw() 는 렌더러 호출. state.payPlans 는 미리 load() 로 채워 둔다.
   * data-act: pay-toggle(보기/숨기기, 열 때 HR 읽기) · pay-refresh(↻ 모든 달 다시 읽기) · pay-open(＋ 버튼) · pay-edit/pay-del(data-id) · pay-save · pay-cancel, 입력칸 data-pay: name(메모) / amt(금액)
   *   · pay-raise(↑% 임금 인상 가정 켜기/끄기 — 패널 급여 구역과 연구수당 계산 탭 공용), 입력칸 data-pay: raiseRate(정률 %) / raiseFixed(정액 원) — change 때 저장·다시 그림 */
  function bind(host, state, draw) {
    if (!Array.isArray(state.payPlans)) state.payPlans = [];
    if (!state.payRaise || typeof state.payRaise !== 'object') state.payRaise = RAISE_EMPTY();
    const persistRaise = () => { try { const r = saveRaise(state.payRaise); if (r && r.catch) r.catch(() => {}); } catch (e) {} };
    const input = (f) => host.querySelector(`[data-pay="${f}"]`);
    const focus = (f) => { const el = input(f); if (el) { el.focus(); try { el.select(); } catch (e) {} } };
    const persist = () => { try { const r = save(state.payPlans); if (r && r.catch) r.catch(() => {}); } catch (e) {} };
    const close = () => { state.payEdit = null; state.payDraft = null; state.payError = ''; };
    /* 구역을 열 때와 ↻ 를 누를 때 그때 HR 급여명세서를 읽는다 (백그라운드 hrCollectNow — 주기 갱신은 없음. 급여는 한 달에 한 번 바뀜).
     * all 이면 모든 달을 다시 읽고, 아니면 목록만 다시 받아 새로 생기거나 소득합계가 바뀐 달만 조회. 결과·오류(로그인 필요 등)는 hrPay.status 로 캐시에 실려 와 다시 그려진다 */
    function collect(all) {
      if (state.payLoading) return;
      state.payLoading = true;
      let p = null;
      try { p = chrome.runtime.sendMessage({ type: 'hrCollectNow', all: !!all }); } catch (e) { p = null; }
      Promise.resolve(p).catch(() => {}).then(() => { state.payLoading = false; draw(); });
    }

    function submit() {
      const pe = state.payEdit; if (!pe) return;
      const d = state.payDraft || EMPTY();
      const amt = F.num(d.amt);
      if (!(amt > 0)) { state.payError = '금액을 입력하세요'; draw(); focus('amt'); return; }
      const entry = { id: pe.id || newId(), name: String(d.name || '').trim(), amt, ts: Date.now() };
      const i = state.payPlans.findIndex((e) => e.id === entry.id);
      if (i >= 0) state.payPlans[i] = entry; else state.payPlans.push(entry);
      close(); persist(); draw();
    }

    host.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act^="pay-"]'); if (!btn) return;
      ev.preventDefault();
      const act = btn.dataset.act, id = btn.dataset.id;
      if (act === 'pay-toggle') { state.payOpen = !state.payOpen; if (!state.payOpen) close(); else collect(false); draw(); }   // 급여·연구수당 구역 보기/숨기기 (저장하지 않음: 새로 열면 숨김). 열 때 HR 을 읽어 옴
      else if (act === 'pay-refresh') { collect(true); draw(); }   // ↻: 모든 달 다시 읽기
      else if (act === 'pay-open') { state.payEdit = { id: null }; state.payDraft = EMPTY(); state.payError = ''; draw(); focus('name'); }
      else if (act === 'pay-edit') {
        const e = state.payPlans.find((x) => x.id === id); if (!e) return;
        state.payEdit = { id }; state.payDraft = { name: e.name || '', amt: e.amt ? F.money(e.amt) : '' }; state.payError = ''; draw(); focus('amt');
      }
      else if (act === 'pay-cancel') { close(); draw(); }
      else if (act === 'pay-raise') {   // ↑% 임금 인상 가정 — 켤 때 정률·정액이 비어 있으면 흔한 값(8% + 80,000원)을 미리 넣어 바로 보이게
        const r = state.payRaise = normalizeRaise(state.payRaise); r.on = !r.on;
        if (r.on && r.rate == null && r.fixed == null) { r.rate = 8; r.fixed = 80000; }
        persistRaise(); draw(); if (r.on) focus('raiseRate');
      }
      else if (act === 'pay-save') { submit(); }
      else if (act === 'pay-del') {
        state.payPlans = state.payPlans.filter((e) => e.id !== id);
        if (state.payEdit && state.payEdit.id === id) close();
        persist(); draw();
      }
    });
    const raiseField = (el) => (el && el.dataset && (el.dataset.pay === 'raiseRate' || el.dataset.pay === 'raiseFixed') ? el.dataset.pay : '');
    host.addEventListener('input', (ev) => {
      const el = ev.target; const f = el && el.dataset ? el.dataset.pay : null; if (!f || raiseField(el)) return;   // 인상 가정 칸은 change 때(아래) 저장
      (state.payDraft || (state.payDraft = EMPTY()))[f] = el.value;
    });
    // 임금 인상 가정 칸 — 벗어나거나 Enter 면 정리해서 저장하고 다시 그림(인상 뒤 금액이 그 자리에서 바뀜)
    host.addEventListener('change', (ev) => {
      const f = raiseField(ev.target); if (!f) return;
      const r = state.payRaise = normalizeRaise(state.payRaise);
      const v = numOf(ev.target.value);
      if (f === 'raiseRate') r.rate = v != null && v >= 0 && v <= 100 ? v : null; else r.fixed = v != null && v >= 0 ? Math.round(v) : null;
      persistRaise(); draw();
    });
    host.addEventListener('keydown', (ev) => {
      const el = ev.target; if (!el || !el.dataset || !el.dataset.pay) return;
      if (raiseField(el)) { if (ev.key === 'Enter') { ev.preventDefault(); el.dispatchEvent(new Event('change', { bubbles: true })); } return; }
      if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); close(); draw(); }
    });
    // 금액 칸은 포커스를 벗어나면 천 단위 구분 기호로 정리
    host.addEventListener('focusout', (ev) => {
      const el = ev.target; if (!el || !el.dataset || el.dataset.pay !== 'amt') return;
      const v = F.num(el.value); el.value = v ? F.money(v) : '';
      if (state.payDraft) state.payDraft.amt = el.value;
    });
    // 다른 창(팝업 ↔ eClass)에서 바꾼 값 반영
    try {
      chrome.storage.onChanged.addListener((ch, area) => {
        try {
          if (area !== 'local') return;
          if (ch[KEY]) { state.payPlans = ch[KEY].newValue || []; draw(); }
          if (ch[RAISE_KEY]) { state.payRaise = normalizeRaise(ch[RAISE_KEY].newValue); draw(); }   // 다른 창(패널 ↔ 연구수당 계산 탭)에서 켜고 끈 것
        } catch (e) {}
      });
    } catch (e) {}
  }

  g.KRX_PAY = { KEY, RAISE_KEY, sumOf, load, save, loadRaise, saveRaise, normalizeRaise, raisedBase, raiseLabel, bind };
})(typeof self !== 'undefined' ? self : this);
