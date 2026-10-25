/* rnd.krs.co.kr (isolated world, 모든 프레임): 로그인 뒤 화면 가운데 뜨는 ERP 의 "비밀번호 변경" 층(기존비밀번호·신규비밀번호·비밀번호확인 + [변경])을 숨긴다.
 * KR 은 eClass SSO 로만 들어가 ERP 비밀번호를 쓸 일이 없는데 ERP 가 들어갈 때마다 변경을 요구한다 (2026-10-23 사용자 "비밀번호 변경하라고 나오는데 안나오게 해줘").
 * 로그인한 레이아웃은 세션 없이 받을 수 없어 그 층의 요소 ID 는 모른다 — 그래서 라벨 문구로 찾는다(과제 드롭다운 rnd-prjpick.js 와 같은 방식):
 *   보이는 password 입력칸이 있고, 그 칸에서 올라가며 password 칸 3개 이상과 "기존비밀번호"·"신규비밀번호"·"비밀번호확인" 글을 모두 담은 가장 작은 조상이 비밀번호 변경 폼.
 * 숨기는 것: 폼이 iframe 안이면(같은 출처라 부모 문서에 닿음) 부모 문서에서 그 iframe 을 감싼 층(position absolute/fixed 인 가장 바깥 조상, 없으면 iframe 자체), 같은 문서면 폼을 감싼 층.
 *   메뉴에서 탭으로 연 비밀번호 변경 화면(큰 iframe)은 그대로 두도록 층이 창의 70% 보다 작을 때만 숨긴다. jex.div 가 까는 어두운 깔개(#_jex_div_bg)도 같이.
 *   ponytail: 창 전체를 덮는 깔개 안에 상자를 둔 모양(큰 층)은 숨기지 않는다 — 실제 마크업을 CDP 로 확인하면 ID 로 바꿀 것.
 * ERP 가 다시 보이면(display 를 바꾸면) 다시 숨긴다(MutationObserver). 설정 hidePwChange(기본 켜짐)로 끈다 — 바꾸면 다음에 여는 화면부터. */
(() => {
  if (window.__krextPwHide) return;
  window.__krextPwHide = true;
  const S = self.KRX_SETTINGS;
  const LABELS = ['기존비밀번호', '신규비밀번호', '비밀번호확인'];
  const PW = 'input[type=password]';
  const norm = (s) => String(s || '').replace(/\s+/g, '');
  const hasLabels = (el) => { const t = norm(el.innerText || el.textContent); return LABELS.every((l) => t.includes(l)); };
  const hide = (el) => { if (!el || el.style.display === 'none') return false; el.style.setProperty('display', 'none', 'important'); return true; };
  const positioned = (el) => { const p = el.ownerDocument.defaultView.getComputedStyle(el).position; return p === 'absolute' || p === 'fixed'; };
  const small = (el) => { const r = el.getBoundingClientRect(), w = el.ownerDocument.defaultView; return r.width > 0 && r.height > 0 && r.width < w.innerWidth * 0.7 && r.height < w.innerHeight * 0.7; };
  /* el 을 감싼 가장 바깥 층(body 제외, el 자신 포함), 없으면 null */
  const layerOf = (el) => { let found = null; for (let n = el; n && n !== el.ownerDocument.body; n = n.parentElement) if (positioned(n)) found = n; return found; };

  /* 비밀번호 변경 폼(세 칸과 라벨을 모두 담은 가장 작은 조상), 없으면 null */
  function findForm() {
    const first = Array.from(document.querySelectorAll(PW)).find((i) => i.offsetParent !== null);
    if (!first) return null;
    let box = first;
    while (box && box !== document.body && !(box.querySelectorAll(PW).length >= 3 && hasLabels(box))) box = box.parentElement;
    return box && box !== document.body ? box : null;
  }

  function check() {
    const box = findForm();
    if (!box) return;
    let fe = null;
    try { fe = window !== window.parent ? window.frameElement : null; } catch (e) {}   // 다른 출처의 부모면 닿지 않음
    const layer = fe ? (layerOf(fe) || fe) : (layerOf(box) || box);
    if (!small(layer)) return;   // 화면 탭으로 연 비밀번호 변경 화면 등 큰 것은 그대로
    const hid = hide(layer);
    if (fe) hide(fe);
    try { hide(layer.ownerDocument.getElementById('_jex_div_bg')); } catch (e) {}
    if (hid) { try { console.debug('[krext pwhide] 비밀번호 변경 층을 숨겼습니다'); } catch (e) {} }
  }

  (async () => {
    try { const s = await S.load(); if (s.hidePwChange === false) return; } catch (e) {}   // 확장 컨텍스트가 사라진 경우 등은 켜진 것으로
    check();
    for (const ms of [1000, 3000, 8000]) setTimeout(check, ms);
    let timer = null;
    const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(check, 300); });
    if (document.body) obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  })();
})();
