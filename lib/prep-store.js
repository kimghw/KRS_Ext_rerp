/* 청구 준비 저장소 (백그라운드 전용, background.js 가 importScripts)
 * eClass 패널의 카드미청구 거래 행에서 미리 고른 청구종류(청구서 세목 빠른 선택 항목)와 끌어다 놓은 첨부 파일을 보관한다.
 *  메타: storage.local.claimPrep = { [key]: { key, appr(승인번호), card4(카드 뒤 4자리), prjNo, shop, amount, usedDate,
 *                                            type(청구종류 표시이름 | ''), typeBy?('user' | 'auto' — 누가 골랐나), typeAuto?: { why, ts, sig }(Claude 가 고른 이유·그때 입력, lib/prep-ai.js), use?(고른 지출 내용 — 설정 expenseUses), useType?(그때 넣은 청구종류 — 청구종류를 바꾸면 use 를 지움), ptcl(청구내역·적요 글 | ''), ptclBy?('user' | 'auto'), ptclAuto?: { why, ts, sig }(Claude 가 쓴 청구내역),
 *                                            files: [{ id, name, mime, size, ts, base?, kind?, kindBy?('user' | 'auto' | 'fetch' — 증빙 찾아오기로 받은 서류), kindWhy?, kindTried?(Claude 에 물어봄) }], attendees?: { part, inner, outer }(회의록 참석자), minutes?: { stDtm, endDtm, place, purpose, content, … }(회의록 내용), ts, attached: { ts, n } | null, missingSince?,
 *                                            run: { state: running|saved|applied|failed, stage, mode, ts, tabId, msg, saved, reqNo, reqCnt } | null (백그라운드 청구서 작성·신청 상태, background.js prepRun/prepRunResult) } }
 *        key = KRX_FMT.prepKey(승인번호, 카드번호) = "승인번호|뒤4자리". 패널(lib/prep.js)·ERP 청구서(content/rnd-claim.js)가 같은 키로 찾는다
 *  파일 내용: 확장 출처의 IndexedDB(krext › prepFiles, keyPath id)에 Blob 으로. 콘텐츠스크립트는 페이지 출처라 이 DB 를 못 보므로 메시지로 base64 를 주고받는다
 *  정리: 거래가 미청구 목록에서 사라지면(내역 추가 = 임시저장 뒤 등) missingSince 를 찍고 7일 뒤 지운다 — 그동안 패널의 "신청 대기" 목록에 남아 신청 버튼을 준다. 신청까지 끝난(run.state applied) 항목은 하루 뒤 지움.
 *  (cleanup, background refresh 마다). 메타에 없는 고아 Blob 도 10분 지나면 지움 */
const KRX_PREP_STORE = (() => {
  const DB = 'krext', STORE = 'prepFiles', VER = 1, META = 'claimPrep';
  const MISSING_TTL = 7 * 24 * 3600 * 1000;
  const APPLIED_TTL = 24 * 3600 * 1000;   // 신청까지 끝난 항목
  const ORPHAN_TTL = 10 * 60 * 1000;
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }); };
      r.onsuccess = () => { const db = r.result; db.onclose = () => { dbp = null; }; db.onversionchange = () => { try { db.close(); } catch (e) {} dbp = null; }; res(db); };
      r.onerror = () => { dbp = null; rej(r.error || new Error('IndexedDB 열기 실패')); };
      r.onblocked = () => { dbp = null; rej(new Error('IndexedDB 열기 차단')); };
    });
    return dbp;
  }
  const req = (mode, fn) => open().then((db) => new Promise((res, rej) => {
    let t;
    try { t = db.transaction(STORE, mode); } catch (e) { dbp = null; rej(e); return; }
    const r = fn(t.objectStore(STORE));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const put = (rec) => req('readwrite', (s) => s.put(rec));
  const get = (id) => req('readonly', (s) => s.get(id));
  const del = (id) => req('readwrite', (s) => s.delete(id));
  /* 모든 레코드의 { id, ts } (Blob 은 읽지 않음) */
  const index = () => open().then((db) => new Promise((res, rej) => {
    const out = [];
    let t;
    try { t = db.transaction(STORE, 'readonly'); } catch (e) { dbp = null; rej(e); return; }
    const r = t.objectStore(STORE).openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) { res(out); return; } out.push({ id: c.key, ts: (c.value && c.value.ts) || 0 }); c.continue(); };
    r.onerror = () => rej(r.error);
  }));

  function b64ToBytes(b64) {
    const bin = atob(String(b64 || '').replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function blobToB64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  async function loadMeta() { try { return (await chrome.storage.local.get(META))[META] || {}; } catch (e) { return {}; } }
  async function saveMeta(m) { await chrome.storage.local.set({ [META]: m }); }
  /* 항목을 만들거나 가져오며 거래 정보(승인번호·카드·과제·가맹점·금액·사용일)를 갱신 */
  function ensure(m, key, meta) {
    const e = m[key] || (m[key] = { key, type: '', files: [], ts: Date.now(), attached: null });
    if (!Array.isArray(e.files)) e.files = [];
    if (typeof e.ptcl !== 'string') e.ptcl = '';
    for (const k of ['appr', 'card4', 'prjNo', 'shop', 'amount', 'usedDate', 'usedTime']) if (meta && meta[k] != null && meta[k] !== '') e[k] = meta[k];   // usedTime(승인 시각): 구독 자동 청구가 같은 날 여러 건을 계정 줄과 짝지을 때 (lib/sub-auto.js, 2026-11-27)
    if (!e.appr || !e.card4) { const [a, c] = String(key).split('|'); if (!e.appr) e.appr = a || ''; if (!e.card4) e.card4 = c || ''; }
    delete e.missingSince;
    return e;
  }
  const isEmpty = (e) => !e || (!e.type && !e.use && !e.ptcl && !(e.files || []).length && !e.attendees && !e.minutes);
  /* 내용이 바뀌면 지난 작성 결과 표시는 지운다 — 단, 이미 내역 추가(임시저장)·신청된 결과는 거래 상태라 남긴다 */
  const resetRun = (e) => { if (e.run && e.run.state !== 'running' && !e.run.saved && e.run.state !== 'done' && e.run.state !== 'saved' && e.run.state !== 'applied') e.run = null; };

  async function setType(key, meta, type) {   // 패널에서 사용자가 고름 → 그 뒤로는 Claude 자동 분류가 바꾸지 않는다 (typeFree)
    const m = await loadMeta();
    const e = ensure(m, key, meta);
    e.type = String(type || '').trim();
    e.typeBy = 'user'; delete e.typeAuto;
    if (e.use && e.useType !== e.type) { delete e.use; delete e.useType; }   // 고른 지출 내용과 다른 청구종류로 바꾸면 지출 내용은 지운다
    e.ts = Date.now();
    resetRun(e);
    if (isEmpty(e)) delete m[key];
    await saveMeta(m);
    return m[key] || null;
  }
  /* 지출 내용(설정 claimHelper.expenseUses "지출 내용=청구종류") 고르기 → 그 청구종류(세세목)를 사용자가 고른 것으로 넣는다(typeBy 'user'). use 는 고른 내용, useType 은 그때 넣은 청구종류.
   * type 이 비면(목록에 없는 내용) 청구종류는 두고 내용만. 빈 값이면 내용만 지운다(청구종류는 그대로) — 2026-11-04 사용자 "지출 내용을 선택하면 세세목이 반영" */
  async function setUse(key, meta, use, type) {
    const m = await loadMeta();
    const e = ensure(m, key, meta);
    const u = String(use || '').trim(), t = String(type || '').trim();
    if (!u) { delete e.use; delete e.useType; }
    else {
      e.use = u;
      if (t) { e.type = t; e.typeBy = 'user'; delete e.typeAuto; }
      e.useType = e.type || '';
    }
    e.ts = Date.now();
    resetRun(e);
    if (isEmpty(e)) delete m[key];
    await saveMeta(m);
    return m[key] || null;
  }
  /* 청구내역(적요) 글: 청구서 폼의 청구내역 칸(#REQ_PTCL, 화면 필수값)에 그대로 넣는다.
   * 사용자가 적은 글(ptclBy 'user')은 Claude 가 바꾸지 않는다. 비우면 표시를 지워 Claude 가 다시 쓸 수 있다 (ptclFree, lib/prep-ai.js) */
  async function setPtcl(key, meta, text) {
    const m = await loadMeta();
    const e = ensure(m, key, meta);
    e.ptcl = String(text || '').trim();
    if (e.ptcl) e.ptclBy = 'user'; else delete e.ptclBy;
    delete e.ptclAuto;
    e.ts = Date.now();
    resetRun(e);
    if (isEmpty(e)) delete m[key];
    await saveMeta(m);
    return m[key] || null;
  }
  /* 회의록 참석자(패널 참석자 카드 — 식사비처럼 종류가 식비인 청구종류): { part: [{ empNo, name, dept, from, to }](참여인력), inner: [{ empNo, name, dept }](내부참석자), outer: [{ name, dept }](외부참석자) }.
   * 회의록 팝업(content/rnd-meeting.js)이 화면 콜백으로 그대로 넣는다. 청구내역 자체와는 무관하므로 작성 상태(run)는 건드리지 않는다 */
  async function setAttendees(key, meta, att) {
    const m = await loadMeta();
    const e = ensure(m, key, meta);
    const clean = (list, keys) => (Array.isArray(list) ? list : []).map((x) => { const o = {}; for (const k of keys) o[k] = String((x && x[k]) || '').trim(); return o; }).filter((x) => x.name || x.empNo);
    const a = { part: clean(att && att.part, ['empNo', 'name', 'dept', 'from', 'to']), inner: clean(att && att.inner, ['empNo', 'name', 'dept']), outer: clean(att && att.outer, ['name', 'dept']) };
    if (a.part.length || a.inner.length || a.outer.length) e.attendees = a; else delete e.attendees;
    e.ts = Date.now();
    if (isEmpty(e)) delete m[key];
    await saveMeta(m);
    return m[key] || null;
  }
  /* 회의록 내용(패널 회의록 카드): { stDtm, endDtm(HH:MM), place, purpose, content, costPtcl, rmk(비고/휴일사유), mcUser(진행자), snack(다과 B), etc(기타 C), preApplReqCnt(회의사전신청 순번), preApplModReason }.
   * 청구서 도우미(content/rnd-claim.js registerMinutes)가 팝업 없이 회의록 저장 서비스(rcomm_0071_01_c001)로 등록할 때, 또는 팝업(content/rnd-meeting.js)에 미리 넣을 때 쓴다 */
  async function setMinutes(key, meta, m) {
    const all = await loadMeta();
    const e = ensure(all, key, meta);
    const str = (k, max) => String((m && m[k]) == null ? '' : m[k]).trim().slice(0, max);
    const num = (k) => { const v = m && m[k]; if (v == null || v === '') return null; const n = Number(String(v).replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : null; };
    const out = { stDtm: str('stDtm', 5), endDtm: str('endDtm', 5), place: str('place', 100), purpose: str('purpose', 2000), content: str('content', 2000), costPtcl: str('costPtcl', 200), rmk: str('rmk', 300), mcUser: str('mcUser', 30),
      snack: num('snack'), etc: num('etc'), preApplReqCnt: str('preApplReqCnt', 20), preApplModReason: str('preApplModReason', 300) };
    if (Object.values(out).every((v) => v === '' || v === null)) delete e.minutes; else e.minutes = out;
    e.ts = Date.now();
    if (isEmpty(e)) delete all[key];
    await saveMeta(all);
    return all[key] || null;
  }
  /* 백그라운드 탭 자동 작성·신청("청구서 작성" / "작성+신청" / "신청") 상태: { state: running | saved | applied | failed, stage, mode, ts, tabId, msg, saved, reqNo, reqCnt } (이전 버전은 done = saved) */
  async function setRun(key, run) {
    const m = await loadMeta();
    const e = m[key];
    if (!e) return null;
    e.run = run || null;
    await saveMeta(m);
    return e;
  }
  /* files: [{ name, mime, size, b64 }] → Blob 저장 + 메타 files 추가. 파일이 새로 들어오면 attached 표시는 지운다 (다시 첨부 대상) */
  /* 파일의 출처(캡처한 탭·찾아온 페이지의 주소와 제목) — 파일 칩의 ↗ 링크와 Claude 청구내역의 참고. 없으면 빈 객체(메타를 늘리지 않음) */
  const source = (f) => (f && f.url ? { url: String(f.url).slice(0, 500), title: String(f.title || '').replace(/\s+/g, ' ').trim().slice(0, 200) } : {});
  async function addFiles(key, meta, files) {
    const m = await loadMeta();
    const e = ensure(m, key, meta);
    for (const f of files || []) {
      if (!f || !f.name) continue;
      const bytes = b64ToBytes(f.b64);
      const id = newId();
      const mime = String(f.mime || '') || 'application/octet-stream';
      await put({ id, key, name: String(f.name), mime, size: bytes.length, blob: new Blob([bytes], { type: mime }), ts: Date.now() });
      e.files.push(Object.assign({ id, name: String(f.name), mime, size: bytes.length, ts: Date.now() }, source(f)));
    }
    e.ts = Date.now();
    e.attached = null;
    resetRun(e);
    await saveMeta(m);
    return m[key] || null;
  }
  /* 첨부 파일 종류(설정 attachKinds: 거래명세서 · 교육내용 · 수료증 …)를 고르면 파일 이름을 "<종류>_…" 로 바꾼다. 원래 이름은 base 에 두어 종류를 바꾸거나 지우면(빈 값) 되돌린다.
   *   capture_<사이트>_<시각>.png(화면 캡처) → <종류>_<사이트>_<시각>.png, 그 밖의 파일 → <종류>_<원래 이름>. 원래 이름이 이미 "<종류>_" 로 시작하면 그대로.
   * 메타의 name 이 곧 ERP 에 올리는 이름(getEntry → content/rnd-claim.js new File(…, f.name)) */
  function kindName(base, kind) {
    const b = String(base || ''), k = String(kind || '').replace(/[\\/:*?"<>|\r\n\t]+/g, '_').trim();
    if (!k) return b;
    if (b === k || b.startsWith(k + '_') || b.startsWith(k + '.')) return b;
    if (/^capture_/i.test(b)) return k + b.slice('capture'.length);
    return `${k}_${b}`;
  }
  /* 확장자 없는 이름은 ERP 첨부가 받지 않는다(content/rnd-claim.js alwaysDenied → "올릴 수 있는 파일 없음") — 받은 파일 이름(orig)의 확장자, 없으면 mime 으로 붙인다.
   * 2026-11-20: Azure 청구 API 경로가 base 를 확장자 없이 줘 "거래명세서_Azure_인보이스_G….": 확장자 없는 이름으로 저장되던 것 — 이미 저장된 항목은 getEntry 가 올릴 때 고친다 */
  const MIME_EXT = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
  const hasExt = (n) => /\.[A-Za-z0-9]{1,8}$/.test(String(n || ''));
  function withExt(name, orig, mime) {
    const n = String(name || '');
    if (!n || hasExt(n)) return n;
    const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(orig || ''));
    const ext = m ? m[1] : MIME_EXT[String(mime || '').split(';')[0].trim().toLowerCase()];
    return ext ? `${n}.${ext}` : n;
  }
  async function setFileKind(key, id, kind) {
    const m = await loadMeta();
    const e = m[key];
    const f = e && (e.files || []).find((x) => x.id === id);
    if (!f) return m[key] || null;
    if (!f.base) f.base = f.name;
    f.kind = String(kind || '').trim();
    f.name = kindName(f.base, f.kind);
    f.kindBy = 'user'; f.kindTried = true; delete f.kindWhy;   // 사용자가 고름 (빈 값으로 되돌린 것도) → Claude 자동 분류가 다시 묻지 않는다
    e.ts = Date.now();
    await saveMeta(m);
    return e;
  }
  /* Claude 자동 분류가 청구종류를 정해도 되는가: 항목이 없거나, 작성 중·임시저장·신청된 거래가 아니고 청구종류가 비었거나(사용자가 비운 것 제외) Claude 가 고른 것 */
  const claimedRun = (r) => !!r && (r.state === 'running' || !!r.saved || r.state === 'done' || r.state === 'saved' || r.state === 'applied');
  const typeFree = (e) => !e || (!claimedRun(e.run) && (e.typeBy === 'auto' || (!e.type && e.typeBy !== 'user')));
  /* Claude 가 청구내역을 써도 되는가: 작성 중·임시저장·신청된 거래가 아니고 비었거나 Claude 가 쓴 것 (ptclBy 없이 글이 있으면 0.8.5 전에 사용자가 적은 것) */
  const ptclFree = (e) => !e || (!claimedRun(e.run) && e.ptclBy !== 'user' && (!e.ptcl || e.ptclBy === 'auto'));
  /* Claude 가 쓴 청구내역을 다시 쓸지 가르는 입력 — 청구종류와 첨부 파일 목록 (새 서류가 오거나 청구종류를 바꾸면 다시 씀) */
  const ptclSig = (e) => JSON.stringify([String((e && e.type) || ''), ((e && e.files) || []).map((f) => f.id)]);
  /* Claude 자동 분류 결과 넣기 (lib/prep-ai.js): r = { type: { value, reason } | null, ptcl: { value, reason } | null, sig, files: [{ id, kind, reason }], tried: [물어본 파일 id] }.
   * 묻는 동안 사용자가 고른 값은 그대로 둔다(청구종류는 typeFree, 청구내역은 ptclFree, 파일은 종류가 비어 있을 때만). 물어본 파일은 kindTried 로 표시해 다시 묻지 않는다.
   * 청구종류를 못 골랐으면(value '') 항목을 새로 만들지 않고, Claude 가 전에 고른 값은 두되 같은 입력으로 다시 묻지 않게 sig 만 갱신. 청구내역도 같고, 그 sig 는 넣은 뒤의 청구종류·파일(ptclSig)
   * → { entry, typeSet, ptclSet, kinds: [{ id, kind }] } */
  async function applyAuto(key, meta, r) {
    const m = await loadMeta();
    let typeSet = false, ptclSet = false, changed = false;
    const kinds = [];
    const t = r && r.type;
    if (t && t.value && typeFree(m[key])) {
      const e = ensure(m, key, meta);
      if (e.type !== t.value) { e.type = t.value; resetRun(e); }
      e.typeBy = 'auto'; e.typeAuto = { why: String(t.reason || '').slice(0, 200), ts: Date.now(), sig: String(r.sig || '') };
      e.ts = Date.now(); typeSet = changed = true;
    } else if (t && m[key] && m[key].typeBy === 'auto' && typeFree(m[key])) {
      m[key].typeAuto = Object.assign({}, m[key].typeAuto, { sig: String(r.sig || '') }); changed = true;
    }
    const p = r && r.ptcl;
    const pv = p ? String(p.value || '').replace(/\s+/g, ' ').trim().slice(0, 500) : '';
    if (pv && (r.force ? !(m[key] && claimedRun(m[key].run)) : ptclFree(m[key]))) {   // force([AI] 단추): 사용자가 적은 글도 덮는다 — 작성 중·임시저장·신청된 거래만 빼고
      const e = ensure(m, key, meta);
      if (e.ptcl !== pv) { e.ptcl = pv; resetRun(e); }
      e.ptclBy = 'auto'; e.ptclAuto = { why: String(p.reason || '').slice(0, 200), ts: Date.now(), sig: ptclSig(e) };
      e.ts = Date.now(); ptclSet = changed = true;
    } else if (p && m[key] && m[key].ptclBy === 'auto' && ptclFree(m[key])) {
      m[key].ptclAuto = Object.assign({}, m[key].ptclAuto, { sig: ptclSig(m[key]) }); changed = true;
    }
    const e = m[key];
    const tried = new Set((r && r.tried) || []);
    if (e) for (const f of e.files || []) {
      if (!tried.has(f.id)) continue;
      f.kindTried = true; changed = true;
      const hit = ((r && r.files) || []).find((x) => x && x.id === f.id);
      if (!hit || !hit.kind || f.kind) continue;
      if (!f.base) f.base = f.name;
      f.kind = String(hit.kind); f.name = kindName(f.base, f.kind);
      f.kindBy = 'auto'; f.kindWhy = String(hit.reason || '').slice(0, 200);
      kinds.push({ id: f.id, kind: f.kind });
    }
    if (changed) await saveMeta(m);
    return { entry: m[key] || null, typeSet, ptclSet, kinds };
  }
  /* 증빙 찾아오기(lib/prep-fetch.js)가 받아 온 서류: files = [{ name, base, kind, why, mime, blob }] → Blob 저장 + 메타 files 추가.
   * 종류(kind)는 서류 이름(거래명세서·수강증·강의내용 …) 그대로 정해 두고(kindBy 'fetch', Claude 자동 분류가 다시 묻지 않게 kindTried) 이름은 site-fetch 가 붙인 "<종류>_<사이트>_<시각>.<확장자>".
   * base 는 종류를 바꿀 때 이름을 다시 만들 원래 이름 — 받은 파일 이름이 있으면 그것, 화면을 PDF·이미지로 만든 것은 "capture_<사이트>_<시각>" (kindName 규칙) → { entry, added } */
  async function addFetched(key, meta, files, why) {
    const m = await loadMeta();
    const e = ensure(m, key, meta);
    let added = 0;
    for (const f of files || []) {
      if (!f || !f.name || !f.blob || !f.blob.size) continue;
      const id = newId();
      const mime = String(f.mime || f.blob.type || '') || 'application/octet-stream';
      const kind = String(f.kind || '').trim();
      const base = withExt(String(f.base || '') || f.name, f.name, mime);
      const name = kind ? kindName(base, kind) : String(f.name);
      await put({ id, key, name, mime, size: f.blob.size, blob: f.blob, ts: Date.now() });
      e.files.push(Object.assign({ id, name, mime, size: f.blob.size, ts: Date.now(), base, kind, kindBy: kind ? 'fetch' : undefined, kindWhy: [why, f.why].filter(Boolean).join(' — ').slice(0, 200), kindTried: true }, source(f)));
      added++;
    }
    if (!added) return { entry: m[key] || null, added };
    e.ts = Date.now();
    e.attached = null;
    resetRun(e);
    await saveMeta(m);
    return { entry: m[key], added };
  }
  /* 파일 하나의 저장 레코드 { id, key, name, mime, size, blob, ts } (Claude 자동 분류가 내용을 보낼 때) */
  const fileRecord = (id) => get(id);
  /* 파일 하나를 base64 로 (파일 칩 이름 클릭 → popup/file.html 이 보여 줌). 없으면 null */
  async function fileB64(id) {
    let rec = null;
    try { rec = await get(String(id || '')); } catch (x) {}
    if (!rec || !rec.blob) return null;
    return { name: rec.name, mime: rec.mime || rec.blob.type || 'application/octet-stream', size: rec.size, b64: await blobToB64(rec.blob) };
  }
  async function removeFile(key, id) {
    const m = await loadMeta();
    const e = m[key];
    if (!e) return null;
    e.files = (e.files || []).filter((f) => f.id !== id);
    try { await del(id); } catch (x) {}
    if (isEmpty(e)) delete m[key];
    await saveMeta(m);
    return m[key] || null;
  }
  async function clear(key) {
    const m = await loadMeta();
    const e = m[key];
    if (!e) return false;
    for (const f of e.files || []) { try { await del(f.id); } catch (x) {} }
    delete m[key];
    await saveMeta(m);
    return true;
  }
  async function clearAll() {
    const m = await loadMeta();
    for (const e of Object.values(m)) for (const f of e.files || []) { try { await del(f.id); } catch (x) {} }
    try { for (const r of await index()) { try { await del(r.id); } catch (x) {} } } catch (x) {}
    await saveMeta({});
    return true;
  }
  /* 승인번호(+카드 뒤 4자리)로 찾기. 키가 정확히 맞는 항목 → 승인번호만 맞는 항목. withFiles 면 Blob 을 base64 로 실어 보낸다 (Blob 이 사라진 파일은 missing) */
  async function getEntry(appr, card4, withFiles) {
    const m = await loadMeta();
    const a = String(appr || '').trim(), c = String(card4 || '').replace(/\D/g, '').slice(-4);
    const e = (a && (m[`${a}|${c}`] || Object.values(m).find((x) => x && String(x.appr || '') === a))) || null;
    if (!e) return { entry: null, files: [] };
    const files = [];
    if (withFiles) for (const f of e.files || []) {
      let rec = null;
      try { rec = await get(f.id); } catch (x) {}
      if (!rec || !rec.blob) { files.push({ id: f.id, name: f.name, mime: f.mime, size: f.size, missing: true }); continue; }
      files.push({ id: f.id, name: withExt(f.name, rec.name, f.mime || rec.mime), mime: f.mime || rec.mime, size: f.size, b64: await blobToB64(rec.blob) });
    }
    return { entry: e, files };
  }
  async function markAttached(key, n) {
    const m = await loadMeta();
    const e = m[key];
    if (!e) return null;
    e.attached = { ts: Date.now(), n: Number(n) || (e.files || []).length };
    await saveMeta(m);
    return e;
  }
  /* currentKeys: 지금 미청구 목록에 있는 거래 키. 없는 항목은 missingSince 를 찍고 7일 지나면 삭제(신청 대기 목록에 그동안 남음). 신청까지 끝난 항목은 하루 지나면 삭제. 메타에 없는 고아 Blob 은 10분 지나면 삭제 */
  async function cleanup(currentKeys) {
    const m = await loadMeta();
    const now = Date.now();
    let changed = false;
    for (const [k, e] of Object.entries(m)) {
      if (e.run && e.run.state === 'applied' && now - (e.run.ts || 0) > APPLIED_TTL) {
        for (const f of e.files || []) { try { await del(f.id); } catch (x) {} }
        delete m[k]; changed = true; continue;
      }
      if (currentKeys.has(k)) { if (e.missingSince) { delete e.missingSince; changed = true; } continue; }
      if (!e.missingSince) { e.missingSince = now; changed = true; continue; }
      if (now - e.missingSince > MISSING_TTL) {
        for (const f of e.files || []) { try { await del(f.id); } catch (x) {} }
        delete m[k]; changed = true;
      }
    }
    if (changed) await saveMeta(m);
    try {
      const known = new Set(Object.values(m).flatMap((e) => (e.files || []).map((f) => f.id)));
      for (const r of await index()) if (!known.has(r.id) && now - (r.ts || 0) > ORPHAN_TTL) { try { await del(r.id); } catch (x) {} }
    } catch (x) {}
  }
  /* 저장 현황 (설정 페이지): 항목 수 · 파일 수 · 용량 */
  async function stats() {
    const m = await loadMeta();
    let files = 0, bytes = 0;
    for (const e of Object.values(m)) for (const f of e.files || []) { files++; bytes += Number(f.size) || 0; }
    return { entries: Object.keys(m).length, files, bytes };
  }
  /* 승인번호(+카드 뒤 4자리)로 키 찾기 (ERP 청구서가 보고할 때 키를 모르는 경우) */
  async function keyFor(appr, card4) {
    const r = await getEntry(appr, card4, false);
    return r.entry ? r.entry.key : '';
  }
  return { META, loadMeta, setType, setUse, setPtcl, setAttendees, setMinutes, setRun, addFiles, addFetched, removeFile, setFileKind, kindName, withExt, typeFree, ptclFree, ptclSig, applyAuto, fileRecord, fileB64, clear, clearAll, getEntry, keyFor, markAttached, cleanup, stats };
})();
