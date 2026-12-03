/* 증빙 찾아오기 — 확장 중계 (백그라운드 전용, background.js 가 importScripts. 2026-12-02 사용자 "cdp 쓰지 말고 해줘" → chrome.debugger 로)
 * 디버그 포트(9333 등)로 연 Chrome 없이, 이 확장이 올라간 지금 브라우저의 탭에서 찾아오기를 한다. Help 서버의 Claude 가 쓰는 브라우저 손잡이(site-fetch/cdp.mjs)는 그대로이고,
 * 그 CDP 명령이 서버(POST /fetch/relay/call)를 거쳐 여기로 온다: GET /fetch/relay/next 로 받아 실행하고 POST /fetch/relay/result 로 결과·이벤트를 돌려준다(site-fetch/index.js relayRoute).
 *  - 탭 명령(세션 S<탭 id>, OOPIF 자식 세션은 그 세션 id 그대로): chrome.debugger.sendCommand — 붙어 있는 동안 Chrome 위에 "디버깅 중" 노란 줄이 뜬다(끝나면 떨어짐)
 *  - 브라우저 명령은 흉내: Target.getTargets(chrome.debugger.getTargets + tabs 의 openerTabId) · createTarget(tabs.create — 지금 창의 탭) · attachToTarget(debugger.attach) ·
 *    closeTarget · activateTarget · Browser.getWindowForTarget · setWindowBounds(chrome.windows) · Browser.setDownloadBehavior(chrome.downloads 지켜보기 — 사용자 내려받기 폴더에 받고
 *    완료 이벤트에 filePath 를 실어 보냄 → cdp.mjs 가 옮겨 담은 뒤 Relay.removeDownload 로 지움)
 *  - 막는 곳: 회사 시스템(*.krs.co.kr · rcms.go.kr)·이 PC 주소 탭에는 붙지 않고 그리로 이동하지 않는다(cdp.mjs 도 막지만 한 번 더)
 * 작업이 끝나면(서버가 end) 붙인 탭에서 모두 떨어진다. 워커가 다시 뜨면 lib/prep-fetch.js resume 이 run() 을 다시 부른다 */
const KRX_FETCH_RELAY = (() => {
  const BLOCK_HOST = /(^|\.)krs\.co\.kr$|(^|\.)rcms\.go\.kr$|^localhost$|^127\.\d+\.\d+\.\d+$|^\[?::1\]?$|^0\.0\.0\.0$/i;
  const EVENTS = new Set(['Page.javascriptDialogOpening', 'Target.attachedToTarget', 'Target.detachedFromTarget']);   // cdp.mjs 가 듣는 것만 보냄
  const loops = new Map();     // 작업 id → { url }
  const attached = new Set();  // 붙인 탭 id
  const child = new Map();     // OOPIF 자식 세션 id → 탭 id
  let cur = null;              // 지금 중계 중인 작업 { url, id }
  let dlWatch = false;
  const dlSeen = new Set();
  let evBuf = [], evTimer = 0;

  const blocked = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) && BLOCK_HOST.test(x.hostname); } catch (e) { return false; } };
  const tabOf = (id) => { const m = /^[TS](\d+)$/.exec(String(id || '')); return m ? Number(m[1]) : 0; };
  const has = () => typeof chrome !== 'undefined' && !!chrome.debugger;
  async function post(path, body, ms) {
    if (!cur) return null;
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), ms || 30000);
    try { const r = await fetch(`${cur.url}${path}`, { method: 'POST', cache: 'no-store', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return await r.json().catch(() => null); }
    catch (e) { return null; } finally { clearTimeout(t); }
  }
  function emit(method, params, sessionId) {
    if (!cur) return;
    evBuf.push({ method, params: params || {}, sessionId: sessionId || '' });
    if (!evTimer) evTimer = setTimeout(() => { evTimer = 0; const events = evBuf.splice(0); if (cur && events.length) post('/fetch/relay/result', { id: cur.id, results: [], events }); }, 80);
  }

  /* ---------- chrome.debugger 이벤트 · 내려받기 (최상위에서 한 번 등록) ---------- */
  if (has()) {
    chrome.debugger.onEvent.addListener((source, method, params) => {
      if (!cur || !source || !attached.has(source.tabId)) return;
      if (method === 'Target.attachedToTarget' && params && params.sessionId) child.set(params.sessionId, source.tabId);
      if (method === 'Target.detachedFromTarget' && params && params.sessionId) child.delete(params.sessionId);
      if (EVENTS.has(method)) emit(method, params, source.sessionId || `S${source.tabId}`);
    });
    chrome.debugger.onDetach.addListener((source) => { if (source && source.tabId) attached.delete(source.tabId); });
  }
  if (typeof chrome !== 'undefined' && chrome.downloads) {
    chrome.downloads.onCreated.addListener((item) => {
      if (!cur || !dlWatch || !item) return;
      dlSeen.add(item.id);
      emit('Browser.downloadWillBegin', { guid: String(item.id), url: item.finalUrl || item.url || '', suggestedFilename: String(item.filename || '').split(/[\\/]/).pop() || '' });
    });
    chrome.downloads.onChanged.addListener(async (d) => {
      if (!cur || !d || !dlSeen.has(d.id) || !d.state) return;
      if (d.state.current === 'complete') {
        let it = null;
        try { it = ((await chrome.downloads.search({ id: d.id })) || [])[0]; } catch (e) {}
        emit('Browser.downloadProgress', { guid: String(d.id), state: 'completed', filePath: (it && it.filename) || '', suggestedFilename: it ? String(it.filename || '').split(/[\\/]/).pop() : '' });
      } else if (d.state.current === 'interrupted') emit('Browser.downloadProgress', { guid: String(d.id), state: 'canceled' });
    });
  }

  /* ---------- 명령 실행 ---------- */
  async function attachTab(tabId) {
    if (attached.has(tabId)) return;
    const t = await chrome.tabs.get(tabId);
    if (t && blocked(t.url || t.pendingUrl || '')) throw new Error('회사 시스템·이 PC 주소의 탭에는 붙지 않습니다');
    await chrome.debugger.attach({ tabId }, '1.3');
    attached.add(tabId);
  }
  async function detachAll() {
    for (const tabId of Array.from(attached)) { try { await chrome.debugger.detach({ tabId }); } catch (e) {} attached.delete(tabId); }
    child.clear();
  }
  async function focusWindow() {
    try { const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }); if (w && w.id != null) return w.id; } catch (e) {}
    try { const all = await chrome.windows.getAll({ windowTypes: ['normal'] }); if (all[0]) return all[0].id; } catch (e) {}
    return undefined;
  }
  async function browserCall(method, p) {
    switch (method) {
      case 'Target.getTargets': {
        const ts = await chrome.debugger.getTargets();
        let opener = new Map();
        try { for (const t of await chrome.tabs.query({})) if (t.openerTabId != null) opener.set(t.id, t.openerTabId); } catch (e) {}
        return { targetInfos: ts.filter((t) => t.type === 'page' && t.tabId != null).map((t) => Object.assign({ targetId: `T${t.tabId}`, type: 'page', url: t.url || '', title: t.title || '', attached: attached.has(t.tabId) }, opener.has(t.tabId) ? { openerId: `T${opener.get(t.tabId)}` } : {})) };
      }
      case 'Target.createTarget': {
        const url = String(p.url || 'about:blank');
        if (blocked(url)) throw new Error('회사 시스템·이 PC 주소는 열지 않습니다');
        if (p.newWindow) { const w = await chrome.windows.create({ url, focused: !p.background }); return { targetId: `T${w.tabs[0].id}` }; }
        const t = await chrome.tabs.create({ url, active: !p.background, windowId: await focusWindow() });
        return { targetId: `T${t.id}` };
      }
      case 'Target.attachToTarget': { const id = tabOf(p.targetId); if (!id) throw new Error('탭이 아닙니다'); await attachTab(id); return { sessionId: `S${id}` }; }
      case 'Target.closeTarget': { const id = tabOf(p.targetId); if (attached.has(id)) { try { await chrome.debugger.detach({ tabId: id }); } catch (e) {} attached.delete(id); } await chrome.tabs.remove(id); return { success: true }; }
      case 'Target.activateTarget': { const t = await chrome.tabs.update(tabOf(p.targetId), { active: true }); try { await chrome.windows.update(t.windowId, { focused: true }); } catch (e) {} return {}; }
      case 'Browser.getWindowForTarget': {
        const t = await chrome.tabs.get(tabOf(p.targetId));
        const w = await chrome.windows.get(t.windowId);
        return { windowId: w.id, bounds: { left: w.left, top: w.top, width: w.width, height: w.height, windowState: w.state } };
      }
      case 'Browser.setWindowBounds': {
        const b = p.bounds || {};
        await chrome.windows.update(p.windowId, b.windowState ? { state: b.windowState } : { left: b.left, top: b.top, width: b.width, height: b.height });
        return {};
      }
      case 'Browser.setDownloadBehavior': dlWatch = p.behavior && p.behavior !== 'default'; if (!dlWatch) dlSeen.clear(); return {};
      case 'Relay.removeDownload': { const id = Number(p.guid); try { await chrome.downloads.removeFile(id); } catch (e) {} try { await chrome.downloads.erase({ id }); } catch (e) {} dlSeen.delete(id); return {}; }
      default: throw new Error(`확장 중계에서 쓸 수 없는 명령: ${method}`);
    }
  }
  async function exec(c) {
    const p = c.params || {};
    if (!c.sessionId) return browserCall(c.method, p);
    if (c.method === 'Page.navigate' && blocked(p.url)) throw new Error('회사 시스템·이 PC 주소로는 가지 않습니다');
    const tabId = tabOf(c.sessionId) || child.get(c.sessionId);
    if (!tabId) throw new Error('세션이 없습니다 — 탭이 닫혔을 수 있습니다');
    if (!attached.has(tabId)) await attachTab(tabId);   // 워커가 다시 떴거나 사용자가 노란 줄에서 취소한 뒤
    const target = /^S\d+$/.test(c.sessionId) ? { tabId } : { tabId, sessionId: c.sessionId };
    return (await chrome.debugger.sendCommand(target, c.method, p)) || {};
  }

  /* 작업 하나를 중계: 서버가 end 를 주거나 작업이 없어질 때까지 */
  function run(url, id) {
    if (!has() || !url || !id) return Promise.resolve(false);
    if (loops.has(id)) return loops.get(id);
    const p = (async () => {
      cur = { url, id };
      let fails = 0;
      while (cur && cur.id === id) {
        let r = null;
        try {
          const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 30000);
          try { const res = await fetch(`${url}/fetch/relay/next?id=${encodeURIComponent(id)}`, { cache: 'no-store', signal: ac.signal }); r = await res.json().catch(() => null); if (res.status === 404) break; }
          finally { clearTimeout(t); }
        } catch (e) { r = null; }
        if (!r || !r.ok) { if (++fails > 20) break; await new Promise((x) => setTimeout(x, 1500)); continue; }
        fails = 0;
        if (r.end) break;
        for (const c of r.calls || []) {   // 하나씩 끝나는 대로 돌려줌 (느린 PDF 가 다른 명령을 막지 않게)
          exec(c).then((result) => ({ n: c.n, result }), (e) => ({ n: c.n, error: String((e && e.message) || e) }))
            .then((x) => post('/fetch/relay/result', { id, results: [x], events: [] }, 120000));
        }
      }
    })().catch(() => {}).finally(async () => {
      loops.delete(id);
      if (cur && cur.id === id) { cur = null; dlWatch = false; dlSeen.clear(); await detachAll(); }
      return true;
    });
    loops.set(id, p);
    return p;
  }
  return { run, available: has, _test: { tabOf, blocked } };
})();
