/* 구독 자동 청구 (2026-11-19, 백그라운드 전용 — background.js 가 importScripts 하고 init({ prepRun }) · refresh 끝에 scan(data)).
 * 사용자 "구독은 표기하고 동일한 것이면 자동으로 청구하는 기능도 넣어줘" — 범위: 신청(결재요청)까지 · 동일 = 가맹점+과제가 같고 금액이 지난번의 ±20% · 새 거래가 보이면 자동.
 *  대상: 미청구 목록(과제별 카드)의 거래 중 가맹점이 "자주 사용" 의 **구독**(fetchSites kind subscription)이고, 내 카드(사용자 이름이 data.myNames)이며, 취소·중복 의심이 아닌 것.
 *  동일 판정: 같은 가맹점 등록(id)·같은 과제·**같은 카드(끝 4자리)** 로 신청까지 끝난 지난 청구(storage.local.subClaimHist[사이트 id|과제번호|카드 끝 4자리|줄])가 있고, **결제일이 지난번과 같은 날**(매월 — 달 길이에 맞춰 당기고 ±2일, 해외 결제의 시차)이며 |금액 − 지난 금액| ≤ 지난 금액의 20%.
 *            같은 카드로 결제일이 다른 구독·같은 날 계정만 다른 구독은 지난 청구를 줄(결제일·금액)마다 따로 두고 이번 거래를 맞는 줄과 짝짓는다 — 같은 날 여러 건이어도 직접으로 돌리지 않고 신청 직전 승인번호 확인으로 거래를 가림
 *            (2026-11-27 사용자 "같은카드, 같은 날짜면 실행하고 … 승인번호는 봐야지" · "같은 날짜에 계정만 다르고 구독할수 있잖아" · "승인번호 확인하면 직접처리하지 않아도 되지").
 *            (2026-11-27 사용자 "계속 결재는 카드는 동일해야 하고" — 그 전 키는 사이트 id|과제번호라 카드를 바꾸거나 두 장으로 결제해도 같은 지난 청구로 봤다. 옛 키는 backfill 이 청구 준비 항목에서 카드를 찾아 옮기고, 못 찾으면 쓰지 않음)
 *  하는 일(거래 하나씩): ① 청구 준비에 지난번의 지출 내용·청구종류·청구내역을 넣음(청구내역의 "YYYY년 M월"은 찾아온 인보이스의 청구 기간, 없으면 사용일의 달 차이만큼 옮김)
 *                     ② 필요 서류가 없으면 증빙 찾아오기(lib/prep-fetch.js → Help 서버) — 끝까지 기다려 필요 서류가 다 붙어야 다음으로 (없으면 멈추고 이유)
 *                     ③ 찾아온 서류는 청구서 번호만 대조(checkDoc — 앞부분이 줄의 지난 청구서와 같은 계정인지 · 같은 청구서를 다른 거래에 쓰지 않았는지;
 *                        2026-11-27 사용자 "청구서 번호만 확인하자") → 신청 직전에 미청구 목록을 다시 읽어(deps.fetchCards — 찾아오기가 길게는 25분 걸려 그 사이 직접 청구·취소됐을 수 있음) 그 승인번호·카드 끝 4자리 건이 하나 그대로 있고
 *                        금액이 같으며 승인취소가 없는지 한 번 확인(checkTx, 2026-11-27 사용자 "청구할때 승인번호 확인은 한번해야할거 같은데") — 아니면 멈추고 이유
 *                     ④ 작성+신청(background.js prepRun 'add,apply' — 사용자가 누르는 것과 같은 길) → 결과(신청됨/실패)를 기다림.
 *  기록: storage.local.subAuto[준비 키] = { state: running | done | failed | skip, stage(fetch|apply), msg, ts, site, label, prjNo }. 한 거래는 한 번만(done·failed 는 다시 안 함 — 패널에서 직접).
 *        skip(지난 청구 없음·금액 차이 등)은 다음 조회 때 다시 판정한다(그 사이 지난 청구가 생길 수 있음).
 *  지난 청구 기록: claimPrep 의 항목이 신청됨(run.state applied)이 되면 그 가맹점이 구독 등록이면 subClaimHist 에 남김(storage.onChanged) — 처음 뜰 때 남아 있는 신청됨 항목도 한 번 훑음.
 *  깃 공유 청구 틀(2026-12-22, lib/sub-share.js — 저장소의 shared/sub-claims.json): 이 카드로 청구한 적이 없는 구독 거래는 자동 신청하지 않지만, 깃으로 받은 그 가맹점의 틀이 있으면 청구 준비 칸을 미리 채운다(prefill).
 *  대기와 다시 시작(2026-12-30 사용자 "LLM … 모니터링 하고 이게 연결되면 실행되게"): 거래와 무관한 이유 — Claude 로그인 만료(login) · Help 서버 꺼짐·끊김(offline) · 다른 거래를 찾는 중(busy) — 이면
 *        실패로 끝내지 않고 state 'wait' 로 두었다가 다음 조회 때 처음부터 다시 한다. background.js llmWatch 가 1분마다 연결을 보고 풀리면 바로 조회한다. 찾아오기를 실제로 시작한 것은 MAX_TRIES 번까지.
 *        작성·신청 단계(④)에서 멈춘 것은 이중 청구를 막으려 다시 하지 않는다(retry: false). 그 앞에서 멈춘 것은 목록의 [다시 시도](retry())로.
 *  끄기: 설정 › LLM 설정 › 구독 자동 청구(help.subAuto) */
const KRX_SUB_AUTO = (() => {
  const KEY = 'subAuto', HIST = 'subClaimHist', META = 'claimPrep';
  const TOL = 0.2, DAY_TOL = 2;
  const POLL = 3000, FETCH_WAIT = 25 * 60000, RUN_WAIT = 7 * 60000, KEEP = 40 * 24 * 3600000;
  const MAX_TRIES = 3;
  const AUTH_RE = /failed to authenticate|claude auth login|run \/login|not logged in|oauth token (?:has )?expired/i;
  const LOST_RE = /^Help 서버(?:와 연결이 끊겼습니다|가 다시 시작돼 작업을 잃었습니다|에 연결할 수 없습니다)/;
  const WAIT_MSG = {
    login: 'Claude 로그인 필요 — 이 PC 에서 claude auth login 으로 로그인하면 자동으로 다시 시작합니다',
    offline: 'Help 서버 연결 대기 — 연결되면 자동으로 다시 시작합니다',
    busy: '다른 거래의 증빙을 찾는 중 — 끝나면 자동으로 다시 시작합니다',
  };
  let deps = {};
  let busy = false;

  const get = async (k, d) => { try { const v = (await chrome.storage.local.get(k))[k]; return v == null ? d : v; } catch (e) { return d; } };
  async function patch(key, p) {
    const all = await get(KEY, {});
    if (p === null) delete all[key]; else all[key] = Object.assign({}, all[key] || {}, p, { ts: Date.now() });
    for (const [k, v] of Object.entries(all)) if (v && v.state !== 'running' && Date.now() - (v.ts || 0) > KEEP) delete all[k];
    await chrome.storage.local.set({ [KEY]: all });
    return all[key] || null;
  }
  /* LLM(Help 서버 + Claude 로그인)이 지금 막고 있는 이유: '' | 'offline' | 'login'. st = llmStatus, was = 전에 멈춘 이유 — 로그인 때문에 멈췄으면 로그인이 확인돼야(모름은 안 됨) 다시 한다 */
  function blocked(st, was) {
    if (!st) return '';
    if (!st.ok) return 'offline';
    return st.auth === 'login' || (was === 'login' && st.auth !== 'ok') ? 'login' : '';
  }
  /* 찾아오기 오류 글이 거래와 무관한 일시적 이유인가 */
  const transient = (msg) => (AUTH_RE.test(String(msg || '')) ? 'login' : LOST_RE.test(String(msg || '')) ? 'offline' : '');
  /* 처음부터 다시 해도 되는 기록인가 — 작성·신청 단계에서 멈춘 것은 아님. retry 칸이 없는 옛 기록은 찾아오기 단계에서 멈춘 것만 */
  const canRetry = (r) => !!r && (r.state === 'wait' || (r.state === 'failed' && (r.retry === true || (r.retry === undefined && r.stage === 'fetch'))));
  async function toWait(key, base, kind) {
    const cur = (await get(KEY, {}))[key];
    if (cur && cur.state === 'wait' && cur.wait === kind) return cur;   // 같은 이유로 계속 대기 — 저장소를 건드리지 않음
    return patch(key, Object.assign({}, base, { state: 'wait', wait: kind, stage: '', msg: WAIT_MSG[kind] }));
  }
  /* 다시 시작할 대기 거래가 있는가 (background.js llmWatch) — st 로 풀린 것만 */
  async function waiting(st) { return Object.values(await get(KEY, {})).some((r) => r && r.state === 'wait' && !blocked(st, r.wait)); }
  /* 목록의 [다시 시도] — 대기로 돌려놓으면 이어지는 조회(refresh → scan)가 조건부터 다시 판정한다 */
  async function retry(key) {
    const cur = (await get(KEY, {}))[key];
    if (!canRetry(cur)) return { ok: false, error: '다시 시도할 수 없는 거래입니다 — 청구 준비에서 직접 확인하세요' };
    const e = (await get(META, {}))[key];
    if (e && e.run) return { ok: false, error: '이미 작성·신청을 시작한 거래입니다 — 청구 준비에서 확인하세요' };
    await patch(key, { state: 'wait', wait: 'manual', stage: '', tries: 0, msg: '다시 시도 준비 중 — 미청구 목록을 확인한 뒤 시작합니다' });
    return { ok: true };
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ym = (d) => { const s = String(d || '').replace(/\D/g, ''); return s.length >= 6 ? { y: Number(s.slice(0, 4)), m: Number(s.slice(4, 6)) } : null; };

  /* ---------- 지난 청구 기록 ----------
   * subClaimHist[사이트 id|과제번호|카드 끝 4자리|줄 id] = { site, label, prjNo, card4, day(이 줄의 결제일 — 처음 청구한 날, 말일 맞춤의 기준), appr, amount, usedDate, type, use, ptcl, reqNo, ts, prev }
   * 줄 = 같은 카드의 구독 하나. 같은 카드로 결제일이 다른 구독(계정마다)·같은 날 계정만 다른 구독이 각각 한 줄이고, 이번 거래는 결제일(±DAY_TOL)·금액(±TOL)이 맞는 줄과 짝짓는다
   * (2026-11-27 사용자 "같은 카드로 다른날짜, 같은 날짜에 계정만 다르고 구독할수 있잖아"). 줄 id 는 그 줄을 처음 만든 청구의 승인번호 */
  const card4Of = (e) => KRX_FMT.digits((e && e.card4) || String((e && e.key) || '').split('|')[1] || '').slice(-4);
  const prefixOf = (siteId, prjNo, card4) => `${siteId}|${prjNo}|${card4}|`;
  const linesOf = (hist, siteId, prjNo, card4) => Object.entries(hist || {}).filter(([k, v]) => v && k.startsWith(prefixOf(siteId, prjNo, card4))).map(([k, v]) => Object.assign({}, v, { key: k }));
  /* 승인 시각 "HHMMSS"(또는 "HH:MM:SS") → 초. 모르거나 000000 이면 null */
  const secOf = (t) => { const s = String(t || '').replace(/\D/g, ''); if (s.length < 4 || /^0+$/.test(s)) return null; const h = Number(s.slice(0, 2)), m = Number(s.slice(2, 4)), x = Number(s.slice(4, 6)) || 0; return h < 24 && m < 60 ? h * 3600 + m * 60 + x : null; };
  const hms = (t) => String(t || '').replace(/\D/g, '').padEnd(6, '0').slice(0, 6);
  /* 두 승인 시각의 차이(초, 자정을 넘는 쪽도) — 하나라도 모르면 null */
  const timeGap = (a, b) => { const x = secOf(a), y = secOf(b); if (x == null || y == null) return null; const d = Math.abs(x - y); return Math.min(d, 86400 - d); };
  /* Stripe 청구서 번호 "ABCD1234-0019" 의 앞부분(계정마다 고정) — 모양이 다르면 '' (영수증 번호 1234-5678-0001 같은 것은 대조하지 않음) */
  const refPrefix = (ref) => { const m = /^#?([A-Z0-9]{4,})-(\d{3,})$/i.exec(String(ref || '').trim()); return m ? m[1].toUpperCase() : ''; };
  /* 찾아오기 결과(prepFetch 항목)의 청구서 번호: ref 칸, 없으면(2026-11-27 전 결과) matched 글의 "청구서 #ABCD1234-0019"·"Invoice number EFAB5678-0034"·"인보이스 ID G…" */
  function refOf(st) {
    if (!st) return '';
    if (st.ref) return String(st.ref).trim();
    const t = String(st.matched || '');
    const m = /(?:청구서|invoice)\s*(?:번호|number|no\.?)?\s*[:#]?\s*#?([A-Z0-9]{4,}-\d{3,})/i.exec(t) || /인보이스\s*ID\s*(G\d+)/i.exec(t);
    return m ? m[1] : '';
  }
  const dayNum = (d) => Number(String(d || '').replace(/\D/g, '').slice(6, 8)) || 0;
  const dateOf = (d) => { const s = String(d || '').replace(/\D/g, ''); return s.length >= 8 ? Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))) : null; };
  /* 결제일이 지난번과 같은 날인가: 지난 사용일에서 몇 달 뒤 그 줄의 결제일(anchor — 없으면 지난 사용일의 날, 짧은 달은 말일로 당김)과 이번 사용일의 차이(일).
   * 앞선 날·같은 날이면 null (같은 달은 다음 결제일과의 차이라 크게 나옴) */
  function dayGap(prevDate, curDate, anchor) {
    const p = dateOf(prevDate), c = dateOf(curDate);
    if (p == null || c == null || c <= p) return null;
    const pd = new Date(p), cd = new Date(c), day = Number(anchor) || pd.getUTCDate();
    const months = (cd.getUTCFullYear() - pd.getUTCFullYear()) * 12 + (cd.getUTCMonth() - pd.getUTCMonth());
    let best = null;
    for (const k of [months - 1, months, months + 1]) {
      if (k < 1) continue;
      const y = pd.getUTCFullYear(), m = pd.getUTCMonth() + k;
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const gap = Math.round(Math.abs(c - Date.UTC(y, m, Math.min(day, last))) / 86400000);
      if (best == null || gap < best) best = gap;
    }
    return best;
  }
  /* 이 거래(금액·사용일)가 그 줄의 다음 결제인가 */
  function fits(line, amount, usedDate) {
    const gap = dayGap(line.usedDate, usedDate, line.day);
    const a = Math.abs(Number(amount) || 0), b = Math.abs(Number(line.amount) || 0);
    const r = b ? (a - b) / b : Infinity;
    return { ok: gap != null && gap <= DAY_TOL && !!a && Math.abs(r) <= TOL, gap, r };
  }
  async function remember(e) {
    if (!e || !e.run || e.run.state !== 'applied' || !e.prjNo || !e.shop || !e.type) return false;
    const card4 = card4Of(e);
    if (!card4) return false;
    const site = KRX_SITES.match(await KRX_SITES.load(), e.shop);
    if (!site || site.kind !== 'subscription') return false;
    const hist = await get(HIST, {});
    const appr = String(e.appr || '');
    const legacy = `${site.id}|${e.prjNo}`;   // 2026-11-27 전 키(카드·줄 없음) — 같은 거래면 지움
    if (hist[legacy] && String(hist[legacy].appr || '') === appr) { delete hist[legacy]; await chrome.storage.local.set({ [HIST]: hist }); }
    const lines = linesOf(hist, site.id, e.prjNo, card4);
    const fetched = (await get('prepFetch', {}))[e.key] || null;
    const pre = refPrefix(refOf(fetched));   // 이번 청구서 번호의 앞부분(계정)
    let line = lines.find((l) => String(l.appr || '') === appr) || null;   // 같은 청구 — 청구종류·청구내역만 바뀜
    if (!line) {
      if (lines.some((l) => l.prev && String(l.prev.appr || '') === appr)) return false;   // 이미 다음 청구로 넘어간 줄의 옛 청구
      /* 같은 날 같은 금액의 두 계정: 청구서 번호 앞부분이 같은 줄에 남긴다 — 다른 계정으로 알려진 줄은 덮어쓰지 않음(2026-12-30, 그 전에는 날짜·금액만 봐서 계정이 뒤바뀔 수 있었음) */
      const own = (l) => !!pre && refPrefix(l.ref) === pre;
      const mine = lines.filter((l) => !pre || !refPrefix(l.ref) || own(l));
      const fit = mine.map((l) => ({ l, f: fits(l, e.amount, e.usedDate) })).filter((x) => x.f.ok)
        .sort((x, y) => own(y.l) - own(x.l) || String(x.l.usedDate).localeCompare(String(y.l.usedDate)) || Math.abs(x.f.r) - Math.abs(y.f.r));
      line = fit.length ? fit[0].l : null;
      if (!line && mine.some((l) => { const g = dayGap(e.usedDate, l.usedDate, l.day || dayNum(e.usedDate)); return g != null && g <= DAY_TOL && String(l.usedDate) > String(e.usedDate || ''); })) return false;   // 그 줄의 더 옛 결제 — 더 최근 청구가 이미 있음
    }
    if (line && line.appr === appr && line.type === e.type && line.ptcl === (e.ptcl || '')) return false;
    const k = line ? line.key : prefixOf(site.id, e.prjNo, card4) + (appr || String(Date.now()));
    const old = line ? hist[k] : null;
    hist[k] = { site: site.id, label: site.label, prjNo: e.prjNo, card4, day: (old && old.day) || dayNum(e.usedDate), appr, amount: Number(e.amount) || 0, usedDate: String(e.usedDate || ''),
      time: secOf(e.usedTime) != null ? hms(e.usedTime) : (old && old.time) || '',   // 승인 시각 — 같은 날 여러 건을 이 줄과 짝지을 때
      ref: refOf(fetched) || (old && old.ref) || '',                       // 찾아온 청구서 번호 — 다음 달 같은 계정의 청구서를 고르고 대조 (Stripe: 계정마다 고정된 앞부분)
      type: e.type, use: e.use || '', ptcl: e.ptcl || '', reqNo: String(e.run.reqNo || ''), ts: Date.now() };
    const prev = old && old.appr !== appr ? old : (old && old.prev) || null;   // 이 청구가 없어지면(forget) 되돌릴 그 전 청구 하나
    if (prev) hist[k].prev = Object.assign({}, prev, { prev: undefined });
    await chrome.storage.local.set({ [HIST]: hist });
    return true;
  }
  /* 그 승인번호의 청구가 없어짐(임시저장 삭제 · ERP 에서 결의서가 지워짐) → 그 거래로 남긴 지난 청구를 무르고 그 전 것이 있으면 되돌린다 */
  async function forget(appr) {
    const a = String(appr || '').trim();
    if (!a) return false;
    const hist = await get(HIST, {});
    let hit = false;
    for (const [k, v] of Object.entries(hist)) {
      if (!v || String(v.appr || '') !== a) continue;
      hit = true;
      if (v.prev && v.prev.appr !== a) hist[k] = v.prev; else delete hist[k];
    }
    if (hit) await chrome.storage.local.set({ [HIST]: hist });
    return hit;
  }
  /* 옛 키(사이트 id|과제번호 — 카드·줄 없음)를 줄 키로: 그 승인번호의 청구 준비 항목(키 승인번호|카드 끝 4자리)에서 카드를 찾는다. 못 찾으면 그대로 두고 판정에 쓰지 않음 */
  async function migrate() {
    const hist = await get(HIST, {}), meta = await get(META, {}), pf = await get('prepFetch', {});
    let changed = false;
    for (const [k, v] of Object.entries(hist)) {   // 청구서 번호가 빈 줄: 그 청구의 찾아오기 결과에서 채움 (ref 칸이 생기기 전 결과는 matched 글에서)
      if (!v || v.ref || !v.appr) continue;
      const pk = Object.keys(pf).find((x) => x.split('|')[0] === String(v.appr) && (!v.card4 || x.split('|')[1] === v.card4));
      const ref = pk ? refOf(pf[pk]) : '';
      if (ref) { v.ref = ref; changed = true; }
    }
    for (const [k, v] of Object.entries(hist)) {
      if (!v || k.split('|').length !== 2 || !v.appr) continue;
      const pk = Object.keys(meta).find((x) => x.split('|')[0] === String(v.appr));
      const card4 = pk ? card4Of(meta[pk]) : '';
      if (!card4) continue;
      hist[prefixOf(v.site, v.prjNo, card4) + v.appr] = Object.assign({}, v, { card4, day: v.day || dayNum(v.usedDate) });
      delete hist[k];
      changed = true;
    }
    if (changed) await chrome.storage.local.set({ [HIST]: hist });
  }
  async function backfill() {
    try { await migrate(); } catch (x) {}
    const list = Object.values(await get(META, {})).sort((a, b) => String((a && a.usedDate) || '').localeCompare(String((b && b.usedDate) || '')));   // 옛 청구부터 — 줄이 차례대로 이어지게
    for (const e of list) { try { await remember(e); } catch (x) {} }
  }

  /* ---------- 판정 ---------- */
  /* 지난 청구(그 줄)와 같은가: (usedDate 를 주면) 결제일 같은 날(±DAY_TOL) · 금액 ±20%. other = 같은 가맹점·과제의 다른 카드 지난 청구(있으면 이유에 적음) */
  function judge(amount, hist, other, usedDate) {
    if (!hist) return { ok: false, why: other ? `지난 청구는 다른 카드(끝 ${other.card4 || '?'})였음 — 카드가 같아야 자동, 이번은 직접 청구하면 다음 달부터 이 카드로 자동` : '이 카드로 이 과제에 신청한 지난 청구가 없음 — 이번은 직접 청구하면 다음 달부터 자동' };
    if (usedDate !== undefined) {
      const gap = dayGap(hist.usedDate, usedDate, hist.day);
      if (gap == null) return { ok: false, why: '결제일을 지난 청구와 비교할 수 없음 — 직접 확인' };
      if (gap > DAY_TOL) return { ok: false, why: `결제일이 지난 청구(매월 ${hist.day || dayNum(hist.usedDate) || '?'}일)와 ${gap}일 달라 직접 확인 필요(±${DAY_TOL}일까지 자동)` };
    }
    const a = Math.abs(Number(amount) || 0), b = Math.abs(Number(hist.amount) || 0);
    if (!a || !b) return { ok: false, why: '금액을 알 수 없음' };
    const r = (a - b) / b;
    if (Math.abs(r) > TOL) return { ok: false, why: `금액이 지난번(${b.toLocaleString('en-US')}원)과 ${Math.round(r * 100)}% 달라 직접 확인 필요(±${TOL * 100}%까지 자동)` };
    return { ok: true, why: `지난번 ${String(hist.usedDate).slice(0, 8)} ${b.toLocaleString('en-US')}원과 같은 구독(${r >= 0 ? '+' : ''}${Math.round(r * 1000) / 10}%)` };
  }
  /* 신청 직전 확인: 다시 읽은 미청구 목록(cards — KRX_API.fetchCards 꼴)에 그 승인번호·카드 끝 4자리 건이 하나 그대로 있고 금액이 같으며 승인취소(음수)가 없는가 */
  function checkTx(cards, meta) {
    const same = (Array.isArray(cards) ? cards : []).filter((c) => String((c && c.apprNo) || '').trim() === String(meta.appr || '').trim() && KRX_FMT.digits((c && (c.cardNo || c.tail)) || '').slice(-4) === meta.card4);
    if (!same.length) return { ok: false, why: `미청구 목록에 승인번호 ${meta.appr}(카드 끝 ${meta.card4}) 건이 없음 — 그 사이 청구됐거나 취소됨` };
    if (same.some((c) => (Number(c.amount) || 0) < 0)) return { ok: false, why: `승인번호 ${meta.appr} 에 승인취소가 있음` };
    if (same.length > 1) return { ok: false, why: `승인번호 ${meta.appr}(카드 끝 ${meta.card4}) 건이 ${same.length}개 — 직접 확인` };
    const a = Number(same[0].amount) || 0, b = Number(meta.amount) || 0;
    if (a !== b) return { ok: false, why: `승인번호 ${meta.appr} 의 금액이 바뀜(${b.toLocaleString('en-US')} → ${a.toLocaleString('en-US')}원)` };
    return { ok: true };
  }
  /* 찾아온 서류는 **청구서 번호만** 대조한다 (2026-11-27 사용자 "청구서 번호만 확인하자" — Azure·ChatGPT 서류에는 카드 승인번호가 없음을 실측):
   *  st = prepFetch[key], all = prepFetch 전체, line = 짝지은 구독 줄.
   *  ① 청구서 번호 앞부분(Stripe — 계정마다 고정)이 줄의 지난 청구서와 다르면(다른 계정) ② 같은 청구서 번호를 다른 거래에 이미 가져왔으면 멈춘다. 번호를 모르면 대조하지 않음 */
  /*  2026-12-30 사용자 "(ABCD1234-0020 -- 이것만 관리하면 되는거 아니냐?": 지난 청구 기록(hist = subClaimHist, 지워지지 않음)의 번호와 견준다 — 앞부분이 같으면 뒤 숫자가 지난번보다 커야 하고,
   *  다른 줄에서 이미 쓴 번호면 멈춤. 지난 청구에 번호가 있는데 이번에 못 읽었으면 멈춤(찾아온 서류일 때만 — 사용자가 직접 붙인 서류는 대조하지 않음) */
  function checkDoc(st, meta, key, all, line, hist) {
    const ref = refOf(st);
    if (!ref) return st && st.state === 'done' && line && line.ref ? { ok: false, why: `찾아온 서류에서 청구서 번호를 읽지 못함(지난 청구서 ${line.ref}) — 직접 확인` } : { ok: true };
    const p0 = refPrefix(line && line.ref), p1 = refPrefix(ref);
    if (p0 && p1 && p0 !== p1) return { ok: false, why: `찾아온 청구서(${ref})가 이 구독의 계정(지난 청구서 ${line.ref})과 다름 — 같은 날 다른 계정의 결제일 수 있음` };
    const seq = (r) => Number((/-(\d+)$/.exec(String(r || '').trim()) || [])[1]);
    if (p0 && p0 === p1 && seq(ref) <= seq(line.ref)) return { ok: false, why: `찾아온 청구서(${ref})가 지난번에 청구한 것(${line.ref})과 같거나 더 옛것 — 이번 달 청구서가 아님` };
    const norm = (r) => String(r || '').replace(/[\s#-]/g, '').toUpperCase();
    for (const v of [line].concat(Object.values(hist || {})).flatMap((x) => (x ? [x, x.prev] : []))) {
      if (v && v.ref && norm(v.ref) === norm(ref)) return { ok: false, why: `이미 청구한 청구서(${ref}, 승인번호 ${v.appr || '?'})를 다시 가져옴` };
    }
    for (const [k, v] of Object.entries(all || {})) {
      if (k === key || !v) continue;
      if (norm(refOf(v)) === norm(ref)) return { ok: false, why: `같은 청구서(${ref})를 다른 거래(승인번호 ${String(k).split('|')[0]})에 이미 가져옴` };
    }
    return { ok: true };
  }
  /* 청구내역의 기간 글 바꾸기: target {y, m}(인보이스 청구 기간) 이 있으면 "YYYY년 M월"·"M월 사용분"을 그 달로, 없으면 지난 사용일→이번 사용일의 달 수만큼 옮김 */
  function retime(ptcl, opt) {
    const s = String(ptcl || '');
    const o = opt || {};
    let shift = 0, target = o.target || null;
    if (!target) {
      const a = ym(o.fromDate), b = ym(o.toDate);
      if (!a || !b) return s;
      shift = (b.y - a.y) * 12 + (b.m - a.m);
      if (!shift) return s;
    }
    const move = (y, m) => { if (target) return target; const t = y * 12 + (m - 1) + shift; return { y: Math.floor(t / 12), m: (t % 12) + 1 }; };
    /* "2026년 11월 24일~12월 24일" 처럼 끝 달에 연도가 없는 기간도 시작 달과 같은 만큼 옮긴다(해를 넘기면 끝 달에 연도를 적음) — 2026-12-30: 시작 달만 옮겨 "12월 24일~12월 24일" 이 되던 것 */
    let out = s.replace(/(\d{4})\s*년\s*(\d{1,2})\s*월(?:(\s*(?:\d{1,2}\s*일)?\s*[~∼～–-]\s*)(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월)?/g, (_, y, m, mid, y2, m2) => {
      const a = Number(y) * 12 + Number(m) - 1, t = move(Number(y), Number(m)), head = `${t.y}년 ${t.m}월`;
      if (!m2) return head;
      const b = (y2 ? Number(y2) : Number(y) + (Number(m2) < Number(m) ? 1 : 0)) * 12 + Number(m2) - 1;
      const e = b + (t.y * 12 + t.m - 1 - a), ey = Math.floor(e / 12);
      return `${head}${mid}${y2 || ey !== t.y ? `${ey}년 ` : ''}${(e % 12) + 1}월`;
    });
    if (out === s) {
      const base = ym(o.fromDate) || { y: 2000 };
      out = s.replace(/(^|[^\d.])(\d{1,2})\s*월(\s*(?:사용|이용|구독|분))/g, (all, pre, m, post) => { const mm = Number(m); if (mm < 1 || mm > 12) return all; const t = move(base.y, mm); return `${pre}${t.m}월${post}`; });
    }
    return out;
  }
  /* 찾아온 서류 결과(prepFetch.matched / item)의 "청구 기간 2026-10-01 ~ 2026-10-31" → { y, m } */
  function periodOf(st) {
    const t = `${(st && st.matched) || ''} ${(st && st.item) || ''}`;
    const m = /(?:청구 기간|기간)\s*(\d{4})-(\d{2})-\d{2}\s*~\s*(\d{4})-(\d{2})-\d{2}/.exec(t) || /\((\d{4})-(\d{2})-\d{2}\s*~\s*(\d{4})-(\d{2})-\d{2}\)/.exec(t);
    if (!m) return null;
    if (m[1] !== m[3] || m[2] !== m[4]) return null;   // 여러 달에 걸치면 바꾸지 않음
    return { y: Number(m[1]), m: Number(m[2]) };
  }

  /* 미청구 목록에서 후보: [{ key, meta, site, tx }] */
  function candidates(data, sites) {
    const out = [];
    const mine = new Set((data.myNames || []).map((x) => String(x || '').trim()).filter(Boolean));
    for (const p of data.projects || []) {
      for (const c of p.cards || []) {
        const key = KRX_FMT.prepKey(c && c.apprNo, c && (c.cardNo || c.tail));
        if (!key) continue;
        const site = KRX_SITES.match(sites, c.shop);
        if (!site || site.kind !== 'subscription') continue;
        const meta = { appr: String(c.apprNo || ''), card4: KRX_FMT.digits(c.cardNo || c.tail).slice(-4), prjNo: p.prjNo || c.prjNo || '', shop: String(c.shop || ''), amount: c.amount, usedDate: String(c.usedDate || ''), usedTime: String(c.usedTime || ''), abroad: c.abroad === '국외' };
        let skip = '';
        if (c.cancel || c.cancelled || (Number(c.amount) || 0) <= 0) skip = '취소·환불 건';
        else if (c.dupSuspect) skip = '중복 의심 건';
        else if (!mine.size) skip = '내 이름을 아직 몰라 내 카드인지 알 수 없음';
        else if (!mine.has(String(c.user || '').trim())) skip = `다른 사람(${c.user || '?'})의 카드`;
        if (!out.some((x) => x.key === key)) out.push({ key, meta, site, skip });
      }
    }
    return out;
  }

  /* 깃 공유 청구 틀(저장소의 shared/sub-claims.json — lib/sub-share.js, deps.shared(site) → { type, use, ptcl, ym } | null)로 청구 준비 칸을 미리 채운다 (2026-12-22):
   * 이 카드로 청구한 적이 없는 구독 거래에만, 사용자가 고르지 않은 칸만. 자동 신청은 하지 않는다 — 틀이 있으면 true (이유 글에 적음) */
  async function prefill(c) {
    if (!deps.shared) return false;
    let t = null;
    try { t = await deps.shared(c.site); } catch (x) {}
    if (!t || !t.type) return false;
    let e = (await get(META, {}))[c.key] || null;
    if (e && e.run) return true;
    if (!e || e.typeBy !== 'user') {
      if (t.use) await KRX_PREP_STORE.setUse(c.key, c.meta, t.use, t.type);
      else await KRX_PREP_STORE.setType(c.key, c.meta, t.type);
    }
    e = (await get(META, {}))[c.key] || null;
    const text = t.ptcl ? retime(t.ptcl, { fromDate: t.ym ? `${t.ym}01` : '', toDate: c.meta.usedDate }) : '';
    if (text && (!e || e.ptclBy !== 'user')) await KRX_PREP_STORE.setPtcl(c.key, c.meta, text);
    return true;
  }

  /* ---------- 돌리기 ---------- */
  /* opts.manual: 사용자가 ↻ 새로고침을 누른 조회 — 로그인·연결 때문에 멈춘(failed) 거래도 처음부터 다시 한다(2026-12-30 사용자 "리프레쉬 하면 다시 조회 되어야지"). 서류 없음·불일치·신청 단계 실패는 아님 */
  async function scan(data, opts) {
    if (busy || !data || data.loginRequired || data.error) return;
    const s = await KRX_SETTINGS.load();
    const h = s.help || {};
    if (h.subAuto === false || h.fetch === false) return;
    busy = true;
    try {
      const sites = await KRX_SITES.load();
      const list = candidates(data, sites);
      if (!list.length) return;
      const [auto, prep, fetchSt, hist] = await Promise.all([get(KEY, {}), get(META, {}), get('prepFetch', {}), get(HIST, {})]);
      const todo = [], ready = [];
      for (const c of list) {
        let cur = auto[c.key];
        if (opts && opts.manual && cur && cur.state === 'failed' && canRetry(cur) && (cur.temp || transient(cur.msg)) && !(prep[c.key] && prep[c.key].run)) cur = await patch(c.key, { state: 'wait', wait: 'manual', stage: '', tries: 0, msg: '새로고침 — 다시 시작합니다' });
        if (cur && cur.state === 'running' && Date.now() - (cur.ts || 0) > 40 * 60000) { await patch(c.key, { state: 'failed', retry: cur.stage !== 'apply', stage: '', msg: '자동 청구가 중간에 멈춤(확장이 다시 시작됨) — 패널에서 직접' }); continue; }
        if (cur && cur.state !== 'skip' && cur.state !== 'wait') continue;   // 한 번만 (진행 중·끝남·실패) — 대기는 다시
        const e = prep[c.key];
        c.cur = cur; c.base = { site: c.site.id, label: c.site.label, prjNo: c.meta.prjNo };
        if (c.skip) { if (!cur || cur.msg !== c.skip) await patch(c.key, Object.assign(c.base, { state: 'skip', msg: c.skip })); continue; }
        if (e && e.run) { if (!cur || cur.msg !== '이미 작성·신청을 시작한 거래') await patch(c.key, Object.assign(c.base, { state: 'skip', msg: '이미 작성·신청을 시작한 거래' })); continue; }
        if (fetchSt[c.key] && fetchSt[c.key].state === 'running') continue;
        c.lines = c.meta.card4 ? linesOf(hist, c.site.id, c.meta.prjNo, c.meta.card4) : [];
        c.fit = c.lines.map((l) => ({ l, f: fits(l, c.meta.amount, c.meta.usedDate) })).filter((x) => x.f.ok);
        ready.push(c);
      }
      /* 짝짓기: 거래마다 결제일·금액이 맞는 줄 — 같은 날 여러 건(계정만 다른 구독)이면 이 조회에서 아직 안 쓴 줄, 금액이 가까운 줄부터.
       * 겹쳐도 직접으로 돌리지 않는다 — 신청 직전에 그 거래의 승인번호를 다시 확인하므로 거래가 섞이지 않음(2026-11-27 사용자 "승인번호 확인하면 직접처리하지 않아도 되지") */
      /* 같은 날 같은 금액(계정만 다른 구독)이면 금액으로는 못 가르므로 승인 시각으로: 구독 갱신은 보통 처음 가입한 시각 근처라, 줄의 지난 승인 시각(line.time)과
       * 가까운 거래부터 짝짓는다(2026-11-27 사용자 "결재 시간을 맞춰야 하나? 같이 2개 된 경우 어떻게 구분하지" — ChatGPT·Claude). 시각을 모르면 금액이 가까운 줄부터 */
      const assign = new Map(), usedLine = new Set(), pairs = [];
      for (const c of ready) for (const x of c.fit) { const tg = timeGap(x.l.time, c.meta.usedTime); pairs.push({ c, l: x.l, t: tg == null ? 1e9 : tg, g: x.f.gap == null ? 99 : x.f.gap, r: Math.abs(x.f.r) }); }   // g: 줄의 결제일과의 차이(일) — 5일·6일처럼 붙은 두 구독이 엇갈리지 않게 금액보다 먼저
      pairs.sort((a, b) => a.t - b.t || a.g - b.g || a.r - b.r);
      for (const p of pairs) if (!assign.has(p.c.key) && !usedLine.has(p.l.key)) { assign.set(p.c.key, p.l); usedLine.add(p.l.key); }
      for (const c of ready) {
        let hh = null, j;
        if (!c.lines.length) {
          const other = Object.values(hist).find((v) => v && v.site === c.site.id && v.prjNo === c.meta.prjNo && v.card4 && v.card4 !== c.meta.card4) || null;
          j = judge(c.meta.amount, null, other, c.meta.usedDate);
          if (!other && await prefill(c)) j.why = `${j.why} · 깃 공유 청구 틀로 청구 준비(지출 내용·청구종류·청구내역)를 채움 — 확인하고 청구`;
        } else if (!c.fit.length) {
          const near = c.lines.map((l) => ({ l, g: dayGap(l.usedDate, c.meta.usedDate, l.day) })).sort((x, y) => (x.g == null ? 99 : x.g) - (y.g == null ? 99 : y.g))[0].l;
          j = judge(c.meta.amount, near, null, c.meta.usedDate);
          if (j.ok) j = { ok: false, why: '지난 청구와 맞는 구독을 찾지 못함 — 직접 확인' };
          if (c.lines.length > 1) j.why = `${j.why} (이 카드의 ${c.site.label} 구독 ${c.lines.length}개와 비교)`;
        } else {
          hh = assign.get(c.key) || c.fit.slice().sort((x, y) => Math.abs(x.f.r) - Math.abs(y.f.r))[0].l;   // 줄보다 거래가 많으면 금액이 가까운 줄을 같이 씀
          j = judge(c.meta.amount, hh, null, c.meta.usedDate);
        }
        if (!j.ok) { if (!c.cur || c.cur.msg !== j.why) await patch(c.key, Object.assign(c.base, { state: 'skip', msg: j.why })); continue; }
        todo.push(Object.assign(c, { hist: hh, why: j.why }));
      }
      for (const c of todo) {
        try { await processOne(c, h); }
        catch (e) { await patch(c.key, { state: 'failed', retry: false, msg: `자동 청구 오류: ${String((e && e.message) || e).slice(0, 200)}` }); }
      }
    } finally { busy = false; }
  }

  async function processOne(c, h) {
    const { key, meta, site, hist } = c;
    const base = { site: site.id, label: site.label, prjNo: meta.prjNo, why: c.why };
    // ① 지난번 값 채우기 (사용자가 이미 고른 것은 그대로)
    let e = (await get(META, {}))[key] || null;
    if (!e || !e.type || e.typeBy !== 'user') {
      if (hist.use) await KRX_PREP_STORE.setUse(key, meta, hist.use, hist.type);
      else await KRX_PREP_STORE.setType(key, meta, hist.type);
    }
    e = (await get(META, {}))[key] || null;
    /* 2026-12-30 전 retime 이 시작 달만 옮겨 넣은 글(12월 24일~12월 24일)은 사용자가 쓴 것이 아니므로 다시 만든다 */
    const halfMoved = () => { const a = ym(hist.usedDate), b = ym(meta.usedDate); if (!a || !b) return ''; const d = (b.y - a.y) * 12 + b.m - a.m; return String(hist.ptcl || '').replace(/(\d{4})\s*년\s*(\d{1,2})\s*월/g, (_, y, m) => { const t = Number(y) * 12 + Number(m) - 1 + d; return `${Math.floor(t / 12)}년 ${(t % 12) + 1}월`; }); };
    if (!e || !e.ptcl || e.ptclBy !== 'user' || e.ptcl === halfMoved()) await KRX_PREP_STORE.setPtcl(key, meta, retime(hist.ptcl, { fromDate: hist.usedDate, toDate: meta.usedDate }));
    // ② 필요 서류 찾아오기
    const need = KRX_SITES.docsOf(site, h.fetchDocs);
    const lack = () => { const have = new Set(((e && e.files) || []).map((f) => f.kind).filter(Boolean)); return need.filter((d) => !have.has(d)); };
    e = (await get(META, {}))[key] || null;
    if (lack().length) {
      const was = (c.cur && c.cur.state === 'wait' && c.cur.wait) || '';
      const block = deps.llm ? blocked(await deps.llm().catch(() => null), was) : '';
      if (block) return toWait(key, base, block);   // LLM 이 안 되면 시작하지 않고 기다림
      const tries = ((c.cur && c.cur.state === 'wait' && c.cur.tries) || 0) + 1;
      await patch(key, Object.assign(base, { state: 'running', stage: 'fetch', msg: `${site.label} 에서 ${lack().join('·')} 찾는 중` }));
      const r = await KRX_PREP_FETCH.start(key, Object.assign({}, meta, { prevRef: hist.ref || '' }));   // prevRef: 같은 계정의 청구서를 고르게
      if (r && !r.ok && (r.kind === 'offline' || r.kind === 'busy')) return toWait(key, base, r.kind);
      if (!r || !r.ok) return patch(key, { state: 'failed', retry: true, msg: `증빙 찾아오기를 시작하지 못함: ${(r && r.error) || '응답 없음'}` });
      await patch(key, { tries, temp: '' });
      const t0 = Date.now();
      let st = null;
      for (;;) {
        await sleep(POLL);
        st = (await get('prepFetch', {}))[key] || null;
        if (!st || st.state !== 'running') break;
        if (Date.now() - t0 > FETCH_WAIT) return patch(key, { state: 'failed', retry: true, msg: '증빙 찾아오기가 너무 오래 걸려 멈춤 — 패널에서 확인' });
      }
      e = (await get(META, {}))[key] || null;
      const still = lack();
      const temp = still.length && st && st.state === 'error' ? transient(st.msg) : '';
      if (temp && tries < MAX_TRIES) return toWait(key, base, temp);
      if (temp) return patch(key, { state: 'failed', retry: true, temp, msg: `${temp === 'login' ? 'Claude 로그인 오류' : 'Help 서버 연결 끊김'}로 ${tries}번 멈춤 — 연결을 확인한 뒤 다시 시도하세요` });
      if (still.length) return patch(key, { state: 'failed', retry: true, msg: `증빙을 찾지 못해 멈춤(${still.join('·')}): ${(st && (st.msg || (st.missing || []).map((m) => `${m.kind} ${m.reason}`).join(', '))) || '결과 없음'}` });
      const period = periodOf(st);
      if (period && e && (e.ptclBy !== 'user' || e.ptcl === retime(hist.ptcl, { fromDate: hist.usedDate, toDate: meta.usedDate }))) {
        const fixed = retime(hist.ptcl, { target: period });
        if (fixed && fixed !== e.ptcl) await KRX_PREP_STORE.setPtcl(key, meta, fixed);
      }
    }
    // ③-1 찾아온 서류가 이 거래 것인지 (서류에 보인 승인번호·카드 · 같은 영수증·파일을 다른 거래에)
    const allFetch = await get('prepFetch', {});
    const doc = checkDoc(allFetch[key], meta, key, allFetch, hist, await get(HIST, {}));
    if (!doc.ok) return patch(key, { state: 'failed', retry: true, stage: '', msg: `찾아온 서류 확인에서 멈춤: ${doc.why}` });
    // ③-2 신청 직전 승인번호 확인 (미청구 목록을 다시 읽어)
    await patch(key, Object.assign(base, { state: 'running', stage: 'check', msg: `승인번호 ${meta.appr} 확인 중` }));
    let cards = null;
    try { if (!deps.fetchCards) throw new Error('미청구 목록을 다시 읽을 수 없음'); cards = await deps.fetchCards(meta.prjNo); }
    catch (x) { return patch(key, { state: 'failed', retry: true, stage: '', msg: `신청 전 승인번호 확인 실패 — ${String((x && x.message) || x).slice(0, 200)}` }); }
    const chk = checkTx(cards, meta);
    if (!chk.ok) return patch(key, { state: 'failed', retry: true, stage: '', msg: `신청 전 승인번호 확인에서 멈춤: ${chk.why}` });
    // ④ 작성 + 신청
    await patch(key, Object.assign(base, { state: 'running', stage: 'apply', msg: '청구서 작성·신청 중' }));
    const r = await deps.prepRun(key, 'add,apply');
    if (!r || !r.ok) return patch(key, { state: 'failed', retry: false, msg: `작성·신청을 시작하지 못함: ${(r && r.error) || '응답 없음'}` });
    const t0 = Date.now();
    for (;;) {
      await sleep(POLL);
      const cur = (await get(META, {}))[key] || null;
      const run = cur && cur.run;
      if (run && run.state === 'applied') return patch(key, { state: 'done', stage: '', msg: `자동 청구 완료 — ${run.msg || '신청됨'}`, reqNo: String(run.reqNo || '') });
      if (run && run.state !== 'running') return patch(key, { state: 'failed', retry: false, stage: '', msg: `자동 청구가 끝나지 않음(${run.state === 'saved' ? '임시저장까지만' : '실패'}): ${run.msg || ''}`.trim() });
      if (!cur) return patch(key, { state: 'failed', retry: false, stage: '', msg: '청구 준비 항목이 사라짐' });
      if (Date.now() - t0 > RUN_WAIT) return patch(key, { state: 'failed', retry: false, stage: '', msg: '작성·신청 결과를 받지 못함 — 패널의 탭 보기로 확인' });
    }
  }

  function init(d) {
    deps = d || {};
    try {
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== 'local' || !ch[META]) return;
        const now = ch[META].newValue || {}, old = ch[META].oldValue || {};
        for (const [k, e] of Object.entries(now)) {
          const was = old[k] && old[k].run && old[k].run.state;
          if (e && e.run && e.run.state === 'applied' && was !== 'applied') remember(e).catch(() => {});
        }
      });
    } catch (e) {}
    backfill().catch(() => {});
  }

  return { init, scan, retry, waiting, blocked, transient, canRetry, prefill, remember, forget, judge, dayGap, fits, timeGap, refPrefix, refOf, checkTx, checkDoc, retime, periodOf, candidates, migrate, KEY, HIST };
})();
