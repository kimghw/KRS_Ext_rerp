/* rnd.krs.co.kr (isolated world, 모든 프레임): 로그인 뒤 화면 가운데 뜨는 ERP 의 "비밀번호 변경" 창(기존비밀번호·신규비밀번호·비밀번호확인 + [변경])을 닫는다.
 * KR 은 eClass SSO 로만 들어가 ERP 비밀번호를 쓸 일이 없는데 ERP 가 들어갈 때마다 변경을 요구한다 (2026-10-23 사용자 "비밀번호 변경하라고 나오는데 안나오게 해줘").
 * 레이아웃(rderp_layoutMain)의 fn_reqPw 가 $.blockUI({ message: $('#div_chng_pw') }) 로 띄운다 — jquery.blockUI 가 body 에 어두운 깔개(.blockOverlay)와 상자(.blockMsg)를 붙이고
 * 문서의 마우스·키 입력을 막으므로, 상자만 숨기면(첫 판, 마크업을 몰라 라벨 문구로 찾아 숨김) 깔개와 입력 차단이 남아 화면이 어둡고 눌리지 않았다
 * (2026-10-28 사용자 "화면이 어둡게 되면서 활성화가 안되는데" — 레이아웃 스크립트를 Chrome 캐시에서 읽어 확인).
 * 그래서 상자 안에 #div_chng_pw 가 들어오면 MAIN world(rnd-hook.js)에 krext-pw-skip 을 보내 ERP 가 변경 성공 뒤 하는 그대로 닫는다(서버에는 보내지 않음).
 * 메뉴에서 탭으로 연 비밀번호 변경 화면은 blockUI 상자가 아니라 그대로. 설정 hidePwChange(기본 켜짐)로 끈다 — 바꾸면 다음에 여는 화면부터. */
(() => {
  if (window.__krextPwHide) return;
  window.__krextPwHide = true;
  if (!document.getElementById('div_chng_pw')) return;   // 레이아웃 문서에만 있음
  let sent = null;   // 닫으라고 보낸 상자 — 닫히는 동안 다시 보내지 않게(다시 띄우면 새 상자)
  const check = () => {
    const box = document.querySelector('.blockMsg #div_chng_pw');
    const msg = box && box.closest('.blockMsg');
    if (!msg || msg === sent) return;
    sent = msg;
    document.dispatchEvent(new CustomEvent('krext-pw-skip'));
  };
  (async () => {
    try { const s = await self.KRX_SETTINGS.load(); if (s.hidePwChange === false) return; } catch (e) {}   // 확장 컨텍스트가 사라진 경우 등은 켜진 것으로
    check();
    new MutationObserver(check).observe(document.body, { childList: true });   // blockUI 는 깔개·상자를 body 에 바로 붙인다
  })();
})();
