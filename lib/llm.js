/* LLM 연결 상태 (백그라운드 전용 — background.js 가 importScripts) — 이 PC 의 Help 서버(help-server/server.js)가 떠 있는지 GET /health 로 확인해 storage.local.llmStatus 에 둔다.
 * LLM 으로 하는 기능(청구 준비 자동 분류 = 첨부 서류 읽기 · 청구내역 작성, 증빙 찾아오기, Help Chat)은 이 상태가 ok 일 때만 패널·설정 페이지에서 켜진다:
 *  패널(lib/prep.js 가 state.llm 에 읽음 → render.js prepCtx.fetch) 은 [찾아오기]·[자주 사용 등록] 을 ok && fetch 일 때만 보이고, 설정 페이지(options.js) 는 LLM 설정 탭의 기능 구역과 증빙 찾아오기 탭을 ok 일 때만 활성화한다.
 *  llmStatus = { url, at, ok, model, classify(자동 분류 모델 — 빈 값이면 그 기능이 없는 옛 서버), classifyPtcl(청구내역 작성 가능), fetch(찾아오기 모델 — 빈 값이면 불가), fetchNote(불가 이유, 예 Node 22 필요), cli(claude CLI 버전), version(서버가 읽은 확장 버전), repo, busy, error }
 *  staff(참여연구원 변경 도우미 모델 — 빈 값이면 그 기능이 없는 옛 서버; 참여연구원 변경 탭의 채팅 popup/staff-chat.js 는 ok 이고 이 값이 있을 때만 입력란을 켬)는 0.8.8 부터, staffFiles(첨부 PDF·이미지를 받는 0.8.9 이후 서버 — 채팅의 📎 가 이것을 봄)는 0.8.9 부터,
 *  allow(연구수당 도우미 모델 — POST /allow 가 있는 서버; 연구수당 계산 탭의 같은 채팅이 봄)는 2026-10-21 부터.
 *  minutes(회의록 회의내용 작성 POST /minutes 가 있는 서버의 모델 — 패널 회의록 카드의 내용 칸 [AI], lib/prep-ai.js minutes 가 봄)는 2026-11-27 부터.
 *  git(GitHub 새 커밋 확인·받기 GET /git · POST /git/pull 이 있는 서버 — 패널 제목 줄의 업데이트 단추, lib/gitsync.js 가 봄)는 2026-10-23 부터.
 * 언제 확인하나: 조회(refresh)마다 · 패널의 자동 분류(lib/prep-ai.js checkHealth)와 찾아오기 시작(lib/prep-fetch.js) · 설정 페이지의 연결 확인·주기 확인('llmProbe'). TTL 안의 재요청은 마지막 결과를 그대로 준다(force 면 다시) */
const KRX_LLM = (() => {
  const KEY = 'llmStatus';
  const TTL = 30000, HEALTH_MS = 2500;
  const DEFAULT_URL = 'http://127.0.0.1:8106';
  const baseUrl = (u) => { const s = String(u || '').trim().replace(/\/+$/, ''); return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(s) ? s : DEFAULT_URL; };   // 이 PC 만 (popup/help.js 와 같음)
  let last = null;        // 마지막 결과 (메모리 — 워커가 다시 뜨면 저장소에서)
  let inflight = null;    // 진행 중인 확인 (같은 주소의 동시 요청은 하나로)

  async function fetchJson(url, ms) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: ac.signal });
      let j = null;
      try { j = await res.json(); } catch (e) {}
      return j && typeof j === 'object' ? j : { ok: false, error: `Help 서버 응답 ${res.status}` };
    } finally { clearTimeout(t); }
  }
  /* /health 응답 → 상태. 서버가 아니거나(name 이 krx-help 가 아님) 연결이 안 되면 ok: false 와 이유 */
  function shape(url, j, err) {
    const ok = !!(j && j.ok && j.name === 'krx-help');
    return {
      url, at: Date.now(), ok,
      model: ok ? String(j.model || '') : '', classify: ok ? String(j.classify || '') : '', classifyPtcl: !!(ok && j.classifyPtcl),
      fetch: ok ? String(j.fetch || '') : '', fetchNote: ok ? String(j.fetchNote || '') : '', fetchRelay: !!(ok && j.fetchRelay), cli: ok ? String(j.cli || '') : '',
      version: ok ? String(j.version || '') : '', repo: ok ? String(j.repo || '') : '', busy: ok ? String(j.busy || '') : '', staff: ok ? String(j.staff || '') : '', staffFiles: !!(ok && j.staffFiles), allow: ok ? String(j.allow || '') : '', minutes: ok ? String(j.minutes || '') : '', git: !!(ok && j.git),
      auth: ok ? String(j.auth || '') : '',   // Claude CLI 로그인: 'ok' | 'login'(필요·만료) | ''(모름 — 옛 서버이거나 아직 확인 전) (2026-12-30)
      error: ok ? '' : (j && j.error ? `거절됨: ${j.error}` : err || `연결할 수 없습니다 (${url}) — 이 PC 에서 node help-server/server.js 를 실행하세요`),
    };
  }
  async function probe(url, force) {
    url = baseUrl(url);
    if (!last) { try { const s = (await chrome.storage.local.get(KEY))[KEY]; if (s && s.url) last = s; } catch (e) {} }
    if (!force && last && last.url === url && Date.now() - last.at < TTL) return last;
    if (inflight && inflight.url === url) return inflight.p;
    const p = (async () => {
      let j = null, err = '';
      try { j = await fetchJson(`${url}/health`, HEALTH_MS); } catch (e) { j = null; err = `연결할 수 없습니다 (${url}) — 이 PC 에서 node help-server/server.js 를 실행하세요`; }
      const st = shape(url, j, err);
      const changed = !last || last.url !== st.url || last.ok !== st.ok || last.classify !== st.classify || last.classifyPtcl !== st.classifyPtcl || last.fetch !== st.fetch || last.staff !== st.staff || last.staffFiles !== st.staffFiles || last.allow !== st.allow || last.minutes !== st.minutes || last.git !== st.git || last.auth !== st.auth || last.cli !== st.cli || last.error !== st.error;
      last = st;
      try { if (changed || !(await chrome.storage.local.get(KEY))[KEY]) await chrome.storage.local.set({ [KEY]: st }); } catch (e) {}   // 같은 결과면 저장소를 건드리지 않음 (패널이 다시 그리지 않게)
      try { if (st.ok && st.repo && (await chrome.storage.local.get('helpRepo')).helpRepo !== st.repo) await chrome.storage.local.set({ helpRepo: st.repo }); } catch (e) {}   // 마지막으로 본 저장소 경로 — [서버 실행] 의 실행기 등록 명령에 넣음 (background.js helpStart)
      return st;
    })();
    inflight = { url, p };
    try { return await p; } finally { if (inflight && inflight.p === p) inflight = null; }
  }
  /* 마지막 상태 (확인하지 않음) */
  async function status() { if (last) return last; try { return (await chrome.storage.local.get(KEY))[KEY] || null; } catch (e) { return null; } }
  /* Help 서버 자동 실행(background.js helpAutoStart, 2026-11-27 사용자 "누르지 말고 자동으로 눌러주게") — 지난 시도(storage.local.helpAuto = { at, ok, code })로 지금 다시 해도 되나.
   * 띄우는 데 성공했는데 다시 없어졌으면(서버 창을 닫음·PC 잠자기) 1분 뒤부터, 띄우기 실패(포트 충돌·바로 끝남)는 10분, 실행기가 등록 안 됨(NOHOST)은 30분 뒤에 다시 */
  const AUTO_GAP = { ok: 60000, fail: 10 * 60000, nohost: 30 * 60000 };
  function autoDue(prev, now) {
    if (!prev || !prev.at) return true;
    const gap = prev.code === 'NOHOST' ? AUTO_GAP.nohost : prev.ok ? AUTO_GAP.ok : AUTO_GAP.fail;
    return (now || Date.now()) - prev.at >= gap;
  }
  return { KEY, TTL, baseUrl, probe, status, autoDue, AUTO_GAP };
})();
