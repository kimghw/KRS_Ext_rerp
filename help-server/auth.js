/* Claude CLI 로그인 상태 (2026-12-30 사용자 "LLM 활성화 여부 표시 … 모니터링 하고 연결되면 실행") — GET /health 의 auth 칸.
 * 서버가 떠 있어도 CLI 로그인이 만료되면 찾아오기가 바로 실패하므로 `claude auth status`(모델 호출 없음)로 따로 본다.
 *  state: 'ok' | 'login'(로그인 필요·만료) | ''(아직 모름 — 옛 CLI 등). 계정 정보(이메일·조직)는 읽지도 내보내지도 않는다.
 *  실제 실행이 인증 오류로 끝나면(note) auth status 가 로그인됨이라 해도 'login' 으로 본다 — 다시 로그인해 만료 시각이 바뀌거나, 실행이 성공하거나, 30분이 지나면 풀림. */
const { execFile } = require('child_process');
const AUTH_RE = /failed to authenticate|claude auth login|run \/login|not logged in|oauth token (?:has )?expired/i;
const TTL_OK = 60000, TTL_BAD = 15000, FAIL_MS = 30 * 60000;

function parse(out) {
  try { const j = JSON.parse(String(out || '')); return typeof j.loggedIn === 'boolean' ? { loggedIn: j.loggedIn, exp: Date.parse(j.loginExpiresAt || '') || 0 } : null; } catch (e) { return null; }
}
function judge(st, fail, now) {
  if (fail && now - fail.at < FAIL_MS && (!st || st.exp === fail.exp)) return 'login';
  if (!st) return '';
  return st.loggedIn && !(st.exp && st.exp <= now) ? 'ok' : 'login';
}
/* opts: { bins(): [실행 파일 후보], env(): 환경 } */
function create(opts) {
  const run = opts.exec || execFile;
  let st = null, fail = null, at = 0, busy = false;
  const state = () => judge(st, fail, Date.now());
  function check() {
    if (busy) return;
    busy = true;
    const go = (bins) => run(bins[0], ['auth', 'status'], { env: opts.env(), windowsHide: true, timeout: 15000 }, (err, out) => {   // 로그인이 풀려 있으면 종료 코드가 1 이어도 JSON 은 나온다
      if (err && err.code === 'ENOENT' && bins.length > 1) return go(bins.slice(1));
      st = parse(out); at = Date.now(); busy = false;
    });
    go(opts.bins());
  }
  return {
    check,
    /* /health 가 부름: 지금 아는 상태를 바로 주고, 오래됐으면 뒤에서 다시 확인(다음 /health 에 반영) */
    get() { const s = state(); if (Date.now() - at > (s === 'ok' ? TTL_OK : TTL_BAD)) check(); return s; },
    /* 끝난 실행의 결과: 오류 글(없으면 성공) */
    note(error) { if (!error) fail = null; else if (AUTH_RE.test(error)) { fail = { at: Date.now(), exp: st ? st.exp : 0 }; } },
  };
}
module.exports = { create, parse, judge, AUTH_RE };
