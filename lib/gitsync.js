/* GitHub 새 커밋 확인·받기 — 패널 제목 줄의 **업데이트** 단추 (2026-10-23 사용자 "최신 깃이 올라오면 버튼이 생기고 누르면 브릿지 이용해서 업데이트 … rerp workspace 둘다").
 * kr_ext_workspace 의 gitsync.js(네이티브 메시징 다리)와 같은 일을 이 확장은 Help 서버(브릿지)로 한다: help-server/gitsync.js — GET /git(확인) · POST /git/pull(받기). 브라우저 확장은 git 을 띄울 수 없다.
 *
 * 세 곳에서 쓴다 (manifest 의 eClass content script · popup/popup.html · background.js importScripts 모두 lib/render.js 앞):
 *  - 백그라운드(background.js): check(url, force) 가 조회(refresh)마다 LLM 연결 확인에 이어 서버에 묻고(10분 안이면 마지막 결과 — 서버도 받아 오기는 10분에 한 번) storage.local.gitStatus 에 둔다.
 *    pull(url) 이 받고, 받은 것에 확장 파일이 있으면 reload 표시를 남긴다(그 뒤로는 다시 불러올 때까지 확인하지 않음). offline() 은 서버가 없거나 이 기능이 없는(이전 버전) 서버일 때 상태를 비워 단추를 숨긴다.
 *  - 패널(lib/render.js 제목 줄): button(state) — state.git 으로 단추 HTML. kr_ext_workspace 의 git 아이콘과 같게(2026-11-04 사용자 "git 최신화 인지 알려주는 아이콘" · "이거랑 똑같게"):
 *      Help 서버(브릿지)가 닿으면 **늘 보이고**(닿지 않으면 숨김 — B 아이콘이 대신 보임) 누르면 다시 확인한다. 귀퉁이 수는 새 커밋 수.
 *      same: 그냥 로고(최신) · error: 흐린 로고(서버는 있으나 확인 실패) · new: 켜진 색, 누르면 받기 · blocked(고치고 있는 파일과 겹침)·diverged(여기에만 있는 커밋도 있음): 빨간 귀퉁이 수, 누르면 GitHub 쪽에 맞춰 받기(풍선 말에 여기 것을 어디에 남기는지 —
 *        2027-01-01 사용자 "동기가 늦었는데 현재 프로젝트랑 맞지 않은 경우 원격지에 맞도록 해줘", 그 전엔 누르면 다시 확인만) ·
 *      reload: 켜진 색 + 초록 귀퉁이 ✓(받기 완료 — 백그라운드가 저절로 다시 불러옴(2026-11-27, 설정 gitAutoReload — 기본 켜짐, 청구서 작성 중이면 끝난 뒤 — background.js gitReloadSoon), 누르면 바로; 설정을 끄면 누를 때만) · done: 초록 귀퉁이 ✓(받기 완료, 다시 불러올 것 없음 — 10분 동안, 누르면 다시 확인) ·
 *      busy: 확인하는 중·받는 중(깜박임 — 받기가 끝나면 다시 확인하지 않고 곧바로 ✓ 로, 워커가 죽어 남은 busy 는 BUSY_MAX 뒤 풀림)
 *      (2026-11-26 사용자 "완료되고 나서도 진행 표시가 나온는데 완료되면 완료되었다고 표기" — 그 전엔 받은 뒤 귀퉁이 ↻ 가 진행 중처럼 보였고, 받은 뒤 다시 확인하는 동안 깜박임이 이어졌다)
 *    notice(state): reload 일 때 본문 맨 위 알림 줄 "✓ 받기 완료 — …"(확장 새로고침 단추 — 같은 data-act="git", 2026-11-04 사용자 "상단에 extention 새로고침 알림")
 *  - content/eclass.js · popup/popup.js: bind(state, draw) 가 저장소를 읽고 변화를 따르며, act(state) 가 누른 뜻을 백그라운드 메시지({ type: 'gitPull' | 'gitReload' | 'gitCheck' })로 준다.
 * gitStatus = { url, at, ok, unreachable(서버 닿지 않음 — 숨김), branch, upstream, ahead, behind, commits[{ hash, subject }], dirty, overlap[], fetchError, fetchedAt, error, busy(''|'check'|'pull'), busyAt, pullError, reload(bool), reloadText, done({ at, text } — 받기 완료) }
 * 테스트: node tests/gitsync.test.js (가짜 chrome·fetch) */
const KRX_GIT = (() => {
  const g = typeof self !== 'undefined' ? self : globalThis;
  const KEY = 'gitStatus';
  const CHECK_MS = 10 * 60000;                       // 조회마다 불려도 이 안에서는 서버에 다시 묻지 않는다
  const CHECK_TIMEOUT = 50000, PULL_TIMEOUT = 90000;  // 확인은 서버의 git fetch(최대 20초) 뒤에 답한다 · 받기는 pull(최대 60초)
  const SHOW_COMMITS = 5;                            // 풍선 말에 적는 새 커밋 줄 수
  const DONE_MS = CHECK_MS;                          // 받기 완료(✓)를 두는 시간 — 그 뒤 조회의 확인부터 그냥 로고
  const BUSY_MAX = PULL_TIMEOUT + 30000;             // 이보다 오래된 busy 는 끝난 것으로 본다(받는 도중 워커가 죽으면 저장소에 busy 가 남는다)
  const busyNow = (s) => !!(s && s.busy && !(s.busyAt && Date.now() - s.busyAt > BUSY_MAX));
  const doneLive = (s) => !!(s && s.done && s.done.at && Date.now() - s.done.at < DONE_MS);
  const DEFAULT_URL = 'http://127.0.0.1:8106';
  const base = (u) => (g.KRX_LLM && g.KRX_LLM.baseUrl ? g.KRX_LLM.baseUrl(u) : String(u || DEFAULT_URL).trim().replace(/\/+$/, '') || DEFAULT_URL);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hhmm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  // 받기: GitHub 로고(Octicons mark-github — 2026-10-26 사용자 "깃이 최신화상태가 아니면 깃허브 로고를 넣어주고 이걸 클릭하면 최신화")
  const ICON_GITHUB = '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
  let last = null;      // 마지막 상태 (메모리 — 워커가 다시 뜨면 저장소에서)
  let inflight = null;  // 진행 중인 확인

  /* ---------- 순수: 상태 → 단추 모양 · 받은 결과 → 말 ---------- */

  /**
   * 상태(gitStatus)를 단추의 모양으로. mode — off: 숨김(서버 닿지 않음·아직 모름) · error: 흐림(확인 실패) · same: GitHub 과 같음 · new: 새 커밋(누르면 받기) ·
   * blocked: 새 커밋이 고치고 있는 파일과 겹침 · diverged: 여기에만 있는 커밋도 있어 갈라짐 · reload: 받기 완료, 반영하려면 다시 불러와야 함(귀퉁이 ✓) ·
   * done: 받기 완료, 다시 불러올 것 없음(귀퉁이 ✓ — DONE_MS 동안) · busy: 확인·받는 중. count 는 귀퉁이 글자.
   * @returns {{mode: string, count: string, title: string}}
   */
  function view(s) {
    if (!s) return { mode: 'off', count: '', title: '' };
    const doneAt = s.done && s.done.at ? ` (${hhmm(s.done.at)})` : '';
    if (s.reload) return { mode: 'reload', count: '✓', title: `받기 완료${doneAt} — ${s.reloadText || 'GitHub 에서 받은 것을 반영하려면 확장을 다시 불러와야 합니다.'}\n누르면 확장을 다시 불러옵니다 (패널이 닫힙니다 — 다시 열면 됩니다).` };
    if (busyNow(s)) return { mode: 'busy', count: '', title: s.busy === 'pull' ? 'GitHub 에서 받는 중…' : 'GitHub 새 커밋 확인 중…' };
    if (s.unreachable) return { mode: 'off', count: '', title: '' };
    if (!s.ok) return { mode: 'error', count: '', title: `GitHub 확인 실패 — ${s.error || '알 수 없는 오류'}\n누르면 다시 확인합니다.` };
    const when = s.at ? ` · ${hhmm(s.at)} 확인` : '';
    const stale = s.fetchError ? `\n(받아 오기 실패: ${s.fetchError} — 마지막으로 받아 둔 것과 비교했습니다)` : '';
    const failed = s.pullError ? `${s.pullError}\n\n` : '';
    const behind = Number(s.behind) || 0, ahead = Number(s.ahead) || 0;
    if (behind > 0) {
      const count = behind > 99 ? '99+' : String(behind);
      const list = (s.commits || []).slice(0, SHOW_COMMITS).map((c) => `· ${c.hash} ${c.subject}`).join('\n');
      const more = behind > SHOW_COMMITS ? `\n… 외 ${behind - SHOW_COMMITS}개` : '';
      const head = `${failed}GitHub(${s.upstream || 'origin'})에 새 커밋 ${behind}개${when}`;
      if (ahead > 0) return { mode: 'diverged', count, title: `${head} — 누르면 GitHub 쪽에 맞춥니다\n${list}${more}\n\n여기에만 있는 커밋 ${ahead}개는 받은 것 위에 다시 얹습니다 — 부딪치면 GitHub 쪽으로 맞추고 그 커밋은 가지(gitsync/…)로 남깁니다.${s.dirty ? ` 고치고 있는 파일 ${s.dirty}개는 잠시 치웠다가 다시 얹습니다(부딪치면 git stash 에 남깁니다).` : ''}${stale}` };
      if (s.overlap && s.overlap.length) {
        const files = `${s.overlap.slice(0, 5).join(', ')}${s.overlap.length > 5 ? ` 외 ${s.overlap.length - 5}개` : ''}`;
        return { mode: 'blocked', count, title: `${head} — 누르면 GitHub 쪽에 맞춥니다\n${list}${more}\n\n고치고 있는 파일이 받을 커밋과 겹칩니다(${files}) — 잠시 치웠다가 받은 뒤 다시 얹고, 줄이 부딪치면 그 파일은 받은 것으로 두고 고치던 것은 git stash 에 남깁니다.${stale}` };
      }
      return { mode: 'new', count, title: `${head} — 누르면 받습니다(git pull, Help 서버)\n${list}${more}${s.dirty ? `\n\n고치고 있는 파일 ${s.dirty}개는 그대로 둡니다.` : ''}${stale}` };
    }
    if (doneLive(s)) return { mode: 'done', count: '✓', title: `받기 완료${doneAt} — ${s.done.text || 'GitHub 과 같습니다.'}\n누르면 다시 확인합니다.` };
    return { mode: 'same', count: '', title: `${failed}GitHub(${s.upstream || 'origin'})과 같습니다${when}${ahead ? ` · 여기에만 있는 커밋 ${ahead}개(올리기는 하지 않습니다)` : ''} — 누르면 다시 확인합니다.${stale}` };
  }

  /** 받은 결과(POST /git/pull)를 한 줄 말로. reload 면 확장을 다시 불러와야 반영된다. opts.auto === false(설정 gitAutoReload 끔)면 "누르면 다시 불러옴" 으로 */
  function said(r, opts) {
    const auto = !(opts && opts.auto === false);
    if (!r || !r.ok) return { ok: false, reload: false, text: `GitHub 에서 받지 못했습니다 — ${(r && r.error) || 'Help 서버가 답하지 않았습니다'}` };
    if (!r.pulled) return { ok: true, reload: false, text: '이미 GitHub 과 같습니다.' };
    const server = !r.server ? '' : r.restart === 'later' ? ' Help 서버는 하던 일(채팅·분류·찾아오기)을 마치면 스스로 다시 뜹니다.' : ' Help 서버는 스스로 다시 뜹니다.';
    // 이 폴더와 맞지 않아 GitHub 쪽에 맞춘 것(help-server/gitsync.js gitPull 의 mode · kept) — 여기 것을 어디에 남겼는지 (2027-01-01)
    const k = r.kept || {};
    const kf = k.files && k.files.length ? `(${k.files.slice(0, 5).join(', ')}${k.files.length > 5 ? ` 외 ${k.files.length - 5}개` : ''})` : '';
    const fit = (r.mode === 'rebase' ? ` 여기에만 있던 커밋 ${Number(r.ahead) || 0}개는 받은 것 위에 다시 얹었습니다.` : '')
      + (k.branch ? ` 여기에만 있던 커밋은 받은 것과 부딪쳐 GitHub 쪽으로 맞췄습니다 — 그 커밋은 가지 ${k.branch} 에 남겨 두었습니다.` : '')
      + (k.stash ? ` 고치던 것 가운데 부딪친 파일${kf}은 받은 것으로 두었습니다 — 고치던 것은 git stash(${k.stash})에 남겨 두었습니다.` : '');
    return {
      ok: true, reload: !!r.reload,
      text: `GitHub 에서 커밋 ${r.pulled}개를 받았습니다(${r.from} → ${r.to}, 파일 ${r.fileCount}개)`
        + (r.reload ? (auto ? ' — 확장을 곧 저절로 다시 불러옵니다(패널이 닫힙니다 · 청구서 작성 중이면 끝난 뒤, 기다리기 싫으면 ✓ 를 누름).' : ' — 단추를 한 번 더 누르면 확장을 다시 불러옵니다(패널이 닫힙니다).') : '.')
        + fit + server + (r.deps ? ' package.json 이 바뀌었습니다 — 저장소 폴더에서 npm install 을 돌리세요.' : ''),
    };
  }

  /* ---------- 패널 ---------- */

  /** 제목 줄 단추 HTML — 서버가 닿지 않으면(off) 빈 문자열 (lib/render.js 제목 줄) */
  function button(state) {
    const v = view(state && state.git);
    if (v.mode === 'off') return '';
    const first = v.title.split('\n')[0];
    return `<button type="button" class="krext-btn krext-btn-git krext-git-${v.mode}" data-act="git" title="${esc(v.title)}" aria-label="${esc(first)}"${v.mode === 'busy' ? ' disabled' : ''}>${ICON_GITHUB}${v.count ? `<span class="krext-git-count">${esc(v.count)}</span>` : ''}</button>`;
  }
  /** 본문 맨 위 알림 줄 — 받은 것을 반영하려면 확장을 새로고침해야 할 때만 (누르면 gitReload) */
  function notice(state) {
    const s = state && state.git;
    if (!s || !s.reload) return '';
    return `<div class="krext-msg krext-git-note"><span><b>✓ 받기 완료</b> — ${esc(s.reloadText || 'GitHub 에서 받은 것을 반영하려면 확장을 새로고침해야 합니다.')}</span><button type="button" class="krext-plan-btn" data-act="git" title="확장을 다시 불러옵니다 (패널이 닫힙니다 — 다시 열면 됩니다)">확장 새로고침</button></div>`;
  }
  /** 단추를 눌렀을 때 백그라운드에 보낼 메시지 — new·blocked·diverged 면 받기(뒤의 둘은 서버가 GitHub 쪽에 맞춤), reload 면 확장 다시 불러오기, 그 밖에는 다시 확인. busy 면 null */
  function act(state) {
    const v = view(state && state.git);
    if (v.mode === 'busy') return null;
    if (v.mode === 'reload') return { type: 'gitReload' };
    if (v.mode === 'new' || v.mode === 'blocked' || v.mode === 'diverged') return { type: 'gitPull' };
    return { type: 'gitCheck', force: true };
  }
  /** 패널 상태에 저장소의 gitStatus 를 넣고(state.git) 바뀌면 다시 그린다 */
  function bind(state, draw) {
    try { chrome.storage.local.get(KEY).then((r) => { state.git = (r && r[KEY]) || null; draw(); }, () => {}); } catch (e) {}
    try { chrome.storage.onChanged.addListener((ch, area) => { try { if (area === 'local' && ch[KEY]) { state.git = ch[KEY].newValue || null; draw(); } } catch (e) {} }); } catch (e) {}
  }

  /* ---------- 백그라운드 ---------- */

  async function load() {
    if (last) return last;
    try { last = (await chrome.storage.local.get(KEY))[KEY] || null; } catch (e) {}
    return last;
  }
  const same = (a, b) => JSON.stringify(Object.assign({}, a, { at: 0, fetchedAt: 0 })) === JSON.stringify(Object.assign({}, b, { at: 0, fetchedAt: 0 }));
  /** 상태를 저장한다 — 모양이 같으면(시각만 다르면) 저장소는 건드리지 않는다(패널이 다시 그리지 않게) */
  async function save(st) {
    const prev = last;
    last = st;
    if (prev && same(prev, st)) return st;
    try { await chrome.storage.local.set({ [KEY]: st }); } catch (e) {}
    return st;
  }
  async function fetchJson(url, init, ms) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms);
    try {
      const res = await fetch(url, Object.assign({ cache: 'no-store', signal: ac.signal }, init || {}));
      let j = null;
      try { j = await res.json(); } catch (e) {}
      if (j && typeof j === 'object') return j;
      return { ok: false, error: `Help 서버 응답 ${res.status}` };
    } finally { clearTimeout(t); }
  }
  /** GET /git 응답 → 상태 */
  function shape(url, j, err) {
    const at = Date.now();
    if (!j) return { url, at, ok: false, unreachable: true, error: err || `연결할 수 없습니다 (${url})`, busy: '' };
    if (!j.ok) return { url, at, ok: false, error: j.error || `Help 서버 오류 (${url})`, busy: '' };
    return {
      url, at, ok: true, branch: String(j.branch || ''), upstream: String(j.upstream || ''), ahead: Number(j.ahead) || 0, behind: Number(j.behind) || 0,
      commits: (Array.isArray(j.commits) ? j.commits : []).slice(0, 10).map((c) => ({ hash: String(c.hash || ''), subject: String(c.subject || '') })),
      dirty: Number(j.dirty) || 0, overlap: (Array.isArray(j.overlap) ? j.overlap : []).map(String), fetchError: String(j.fetchError || ''), fetchedAt: Number(j.fetchedAt) || 0, busy: '',
    };
  }
  /**
   * GitHub 새 커밋 확인 — Help 서버 GET /git. force 면 10분 안이어도 다시 묻고 서버도 받아 오기부터(?fetch=1).
   * 받은 것을 아직 반영하지 않았으면(reload) 다시 불러올 때까지 그 표시를 그대로 둔다.
   * opts.quiet — 사용자가 누른 것이 아닌 확인(받은 뒤 서버가 다시 떴을 때 등): 깜박이지 않고, 받기 완료(✓)도 지우지 않는다(새 커밋이 생겼으면 지움).
   */
  async function check(url, force, opts) {
    const quiet = !!(opts && opts.quiet);
    url = base(url);
    const prev = await load();
    if (prev && prev.reload) return prev;
    if (!force && prev && prev.ok && prev.url === url && Date.now() - prev.at < CHECK_MS) return prev;
    if (inflight) return inflight;
    if (force && !quiet && prev && !busyNow(prev)) await save(Object.assign({}, prev, { busy: 'check', busyAt: Date.now() }));   // 누른 확인은 끝날 때까지 깜박인다(workspace 와 같게)
    inflight = (async () => {
      let j = null, err = '';
      try { j = await fetchJson(`${url}/git${force ? '?fetch=1' : ''}`, null, CHECK_TIMEOUT); } catch (e) { err = `연결할 수 없습니다 (${url})`; }
      const st = shape(url, j, err);
      if (!(force && !quiet) && doneLive(prev) && st.ok && !st.behind) st.done = prev.done;   // 받기 완료(✓)는 사용자가 누른 확인이나 10분이 지울 때까지
      return save(st);
    })();
    try { return await inflight; } finally { inflight = null; }
  }
  /** 확장이 다시 올라왔을 때(background onInstalled) — 받은 뒤의 ↻ 표시까지 지워 다음 조회에서 새로 확인한다 */
  async function reset() {
    last = null;
    try { await chrome.storage.local.remove(KEY); } catch (e) {}
  }
  /** 서버가 없거나 이 기능이 없는 서버 — 단추를 숨긴다 (reload 표시는 남기고, 받기 완료(done)는 서버가 다시 떴을 때 보이게 들고 있는다) */
  async function offline(url, why) {
    const prev = await load();
    if (prev && prev.reload) return prev;
    return save(Object.assign({ url: base(url), at: Date.now(), ok: false, unreachable: true, error: String(why || 'Help 서버 연결 안 됨'), busy: '' }, doneLive(prev) ? { done: prev.done } : {}));
  }
  /**
   * 받기 — Help 서버 POST /git/pull (git pull --ff-only). 받는 동안 busy 'pull' 을 저장해 단추가 깜박이고, 끝나면 곧바로 받기 완료(done ✓)를 저장한다 —
   * 확장 파일이 바뀌었으면 reload 표시(✓, 누르면 다시 불러오기)와 함께. 빨리 감기로 받았으니 올라간 곳과 같아 다시 확인하지 않는다(그 확인의 깜박임이 완료 뒤에도 진행 중처럼 보였다).
   * 실패면 깜박이지 않고 다시 확인한 상태에 pullError 를 붙인다.
   * @returns {Promise<{ok: boolean, reload: boolean, text: string, restart: string}>}
   */
  async function pull(url, opts) {   // opts.auto: 받은 뒤 백그라운드가 저절로 다시 불러오는지(설정 gitAutoReload) — 말만 바뀜
    url = base(url);
    const prev = await load();
    if (prev && prev.busy === 'pull' && busyNow(prev)) return { ok: false, reload: false, text: '받는 중입니다', restart: '' };
    if (prev && prev.reload) return { ok: true, reload: true, text: prev.reloadText || '', restart: '' };
    await save(Object.assign({}, prev && prev.ok ? prev : { url, ok: true }, { busy: 'pull', busyAt: Date.now(), pullError: '', done: null }));
    let r;
    try { r = await fetchJson(`${url}/git/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, PULL_TIMEOUT); }
    catch (e) { r = { ok: false, error: `Help 서버가 ${PULL_TIMEOUT / 1000}초 안에 답하지 않았습니다 (${url})` }; }
    const s = said(r, opts);
    const restart = (r && r.ok && r.restart) || '';
    const at = Date.now();
    if (s.ok && s.reload) {
      await save({ url, at, ok: true, branch: String(r.branch || (prev && prev.branch) || ''), upstream: String((prev && prev.upstream) || ''), ahead: 0, behind: 0, commits: [], dirty: 0, overlap: [], fetchError: '', fetchedAt: 0, busy: '', reload: true, reloadText: s.text, done: { at, text: s.text }, pulled: { from: r.from, to: r.to, pulled: r.pulled, files: r.files || [], fileCount: r.fileCount } });
      return { ok: true, reload: true, text: s.text, restart };
    }
    if (s.ok) {   // 받은 것이 없거나 서버·문서만 바뀜 — 받기 완료(✓). 서버가 다시 뜨는 중(restart)이어도 그대로(백그라운드가 몇 초 뒤 조용히 다시 확인)
      const was = prev && prev.ok ? prev : {};
      await save({ url, at, ok: true, branch: String(was.branch || ''), upstream: String(was.upstream || ''), ahead: r.pulled ? Number(r.ahead) || 0 : Number(was.ahead) || 0, behind: 0, commits: [], dirty: Number(was.dirty) || 0, overlap: [], fetchError: '', fetchedAt: 0, busy: '', pullError: '', done: { at, text: s.text } });
      return { ok: true, reload: false, text: s.text, restart };
    }
    await save(Object.assign({}, last, { busy: '' }));   // 실패 — 깜박임을 먼저 멈추고, 까닭(겹침·갈라짐 …)을 보이게 조용히 다시 확인
    const st = await check(url, true, { quiet: true });
    await save(Object.assign({}, st, { pullError: s.text }));
    return { ok: false, reload: false, text: s.text, restart };
  }

  const api = { KEY, CHECK_MS, view, said, button, notice, act, bind, check, offline, pull, load, reset };
  g.KRX_GIT = api;   // 다른 스크립트(render.js 의 g.KRX_GIT · eclass.js/popup.js 의 self.KRX_GIT)가 속성으로 찾는다 — 최상위 const 는 self 의 속성이 아니다
  return api;
})();
