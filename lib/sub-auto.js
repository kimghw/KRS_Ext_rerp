/* 구독 자동 청구 (2026-11-19, 백그라운드 전용 — background.js 가 importScripts 하고 init({ prepRun }) · refresh 끝에 scan(data)).
 * 사용자 "구독은 표기하고 동일한 것이면 자동으로 청구하는 기능도 넣어줘" — 범위: 신청(결재요청)까지 · 동일 = 가맹점+과제가 같고 금액이 지난번의 ±20% · 새 거래가 보이면 자동.
 *  대상: 미청구 목록(과제별 카드)의 거래 중 가맹점이 "자주 사용" 의 **구독**(fetchSites kind subscription)이고, 내 카드(사용자 이름이 data.myNames)이며, 취소·중복 의심이 아닌 것.
 *  동일 판정: 같은 가맹점 등록(id)·같은 과제로 신청까지 끝난 지난 청구(storage.local.subClaimHist[사이트 id|과제번호])가 있고 |금액 − 지난 금액| ≤ 지난 금액의 20%.
 *  하는 일(거래 하나씩): ① 청구 준비에 지난번의 지출 내용·청구종류·청구내역을 넣음(청구내역의 "YYYY년 M월"은 찾아온 인보이스의 청구 기간, 없으면 사용일의 달 차이만큼 옮김)
 *                     ② 필요 서류가 없으면 증빙 찾아오기(lib/prep-fetch.js → Help 서버) — 끝까지 기다려 필요 서류가 다 붙어야 다음으로 (없으면 멈추고 이유)
 *                     ③ 작성+신청(background.js prepRun 'add,apply' — 사용자가 누르는 것과 같은 길) → 결과(신청됨/실패)를 기다림.
 *  기록: storage.local.subAuto[준비 키] = { state: running | done | failed | skip, stage(fetch|apply), msg, ts, site, label, prjNo }. 한 거래는 한 번만(done·failed 는 다시 안 함 — 패널에서 직접).
 *        skip(지난 청구 없음·금액 차이 등)은 다음 조회 때 다시 판정한다(그 사이 지난 청구가 생길 수 있음).
 *  지난 청구 기록: claimPrep 의 항목이 신청됨(run.state applied)이 되면 그 가맹점이 구독 등록이면 subClaimHist 에 남김(storage.onChanged) — 처음 뜰 때 남아 있는 신청됨 항목도 한 번 훑음.
 *  끄기: 설정 › LLM 설정 › 구독 자동 청구(help.subAuto) */
const KRX_SUB_AUTO = (() => {
  const KEY = 'subAuto', HIST = 'subClaimHist', META = 'claimPrep';
  const TOL = 0.2;
  const POLL = 3000, FETCH_WAIT = 25 * 60000, RUN_WAIT = 7 * 60000, KEEP = 40 * 24 * 3600000;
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
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ym = (d) => { const s = String(d || '').replace(/\D/g, ''); return s.length >= 6 ? { y: Number(s.slice(0, 4)), m: Number(s.slice(4, 6)) } : null; };

  /* ---------- 지난 청구 기록 ---------- */
  async function remember(e) {
    if (!e || !e.run || e.run.state !== 'applied' || !e.prjNo || !e.shop || !e.type) return false;
    const site = KRX_SITES.match(await KRX_SITES.load(), e.shop);
    if (!site || site.kind !== 'subscription') return false;
    const hist = await get(HIST, {});
    const k = `${site.id}|${e.prjNo}`, old = hist[k];
    if (old && String(old.usedDate || '') > String(e.usedDate || '')) return false;   // 더 최근 청구가 이미 있음
    if (old && old.appr === e.appr && old.type === e.type && old.ptcl === (e.ptcl || '')) return false;
    hist[k] = { site: site.id, label: site.label, prjNo: e.prjNo, appr: e.appr || '', amount: Number(e.amount) || 0, usedDate: String(e.usedDate || ''), type: e.type, use: e.use || '', ptcl: e.ptcl || '', reqNo: String(e.run.reqNo || ''), ts: Date.now() };
    const prev = old && old.appr !== (e.appr || '') ? old : (old && old.prev) || null;   // 이 청구가 없어지면(forget) 되돌릴 그 전 청구 하나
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
  async function backfill() { for (const e of Object.values(await get(META, {}))) { try { await remember(e); } catch (x) {} } }

  /* ---------- 판정 ---------- */
  /* 지난 청구와 같은가: 금액 ±20% (같은 가맹점 등록·과제는 hist 키로 이미 맞춤) */
  function judge(amount, hist) {
    if (!hist) return { ok: false, why: '이 과제로 신청한 지난 청구가 없음 — 이번은 직접 청구하면 다음 달부터 자동' };
    const a = Math.abs(Number(amount) || 0), b = Math.abs(Number(hist.amount) || 0);
    if (!a || !b) return { ok: false, why: '금액을 알 수 없음' };
    const r = (a - b) / b;
    if (Math.abs(r) > TOL) return { ok: false, why: `금액이 지난번(${b.toLocaleString('en-US')}원)과 ${Math.round(r * 100)}% 달라 직접 확인 필요(±${TOL * 100}%까지 자동)` };
    return { ok: true, why: `지난번 ${String(hist.usedDate).slice(0, 8)} ${b.toLocaleString('en-US')}원과 같은 구독(${r >= 0 ? '+' : ''}${Math.round(r * 1000) / 10}%)` };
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
    let out = s.replace(/(\d{4})\s*년\s*(\d{1,2})\s*월/g, (_, y, m) => { const t = move(Number(y), Number(m)); return `${t.y}년 ${t.m}월`; });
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

  /* ---------- 돌리기 ---------- */
  async function scan(data) {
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
      const todo = [];
      for (const c of list) {
        const cur = auto[c.key];
        if (cur && cur.state === 'running' && Date.now() - (cur.ts || 0) > 40 * 60000) { await patch(c.key, { state: 'failed', stage: '', msg: '자동 청구가 중간에 멈춤(확장이 다시 시작됨) — 패널에서 직접' }); continue; }
        if (cur && cur.state !== 'skip') continue;   // 한 번만 (진행 중·끝남·실패)
        const e = prep[c.key];
        const base = { site: c.site.id, label: c.site.label, prjNo: c.meta.prjNo };
        if (c.skip) { if (!cur || cur.msg !== c.skip) await patch(c.key, Object.assign(base, { state: 'skip', msg: c.skip })); continue; }
        if (e && e.run) { if (!cur || cur.msg !== '이미 작성·신청을 시작한 거래') await patch(c.key, Object.assign(base, { state: 'skip', msg: '이미 작성·신청을 시작한 거래' })); continue; }
        if (fetchSt[c.key] && fetchSt[c.key].state === 'running') continue;
        const hh = hist[`${c.site.id}|${c.meta.prjNo}`];
        const j = judge(c.meta.amount, hh);
        if (!j.ok) { if (!cur || cur.msg !== j.why) await patch(c.key, Object.assign(base, { state: 'skip', msg: j.why })); continue; }
        todo.push(Object.assign(c, { hist: hh, why: j.why }));
      }
      for (const c of todo) {
        try { await processOne(c, h); }
        catch (e) { await patch(c.key, { state: 'failed', msg: `자동 청구 오류: ${String((e && e.message) || e).slice(0, 200)}` }); }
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
    if (!e || !e.ptcl || e.ptclBy !== 'user') await KRX_PREP_STORE.setPtcl(key, meta, retime(hist.ptcl, { fromDate: hist.usedDate, toDate: meta.usedDate }));
    // ② 필요 서류 찾아오기
    const need = KRX_SITES.docsOf(site, h.fetchDocs);
    const lack = () => { const have = new Set(((e && e.files) || []).map((f) => f.kind).filter(Boolean)); return need.filter((d) => !have.has(d)); };
    e = (await get(META, {}))[key] || null;
    if (lack().length) {
      await patch(key, Object.assign(base, { state: 'running', stage: 'fetch', msg: `${site.label} 에서 ${lack().join('·')} 찾는 중` }));
      const r = await KRX_PREP_FETCH.start(key, meta);
      if (!r || !r.ok) return patch(key, { state: 'failed', msg: `증빙 찾아오기를 시작하지 못함: ${(r && r.error) || '응답 없음'}` });
      const t0 = Date.now();
      let st = null;
      for (;;) {
        await sleep(POLL);
        st = (await get('prepFetch', {}))[key] || null;
        if (!st || st.state !== 'running') break;
        if (Date.now() - t0 > FETCH_WAIT) return patch(key, { state: 'failed', msg: '증빙 찾아오기가 너무 오래 걸려 멈춤 — 패널에서 확인' });
      }
      e = (await get(META, {}))[key] || null;
      const still = lack();
      if (still.length) return patch(key, { state: 'failed', msg: `증빙을 찾지 못해 멈춤(${still.join('·')}): ${(st && (st.msg || (st.missing || []).map((m) => `${m.kind} ${m.reason}`).join(', '))) || '결과 없음'}` });
      const period = periodOf(st);
      if (period && e && (e.ptclBy !== 'user' || e.ptcl === retime(hist.ptcl, { fromDate: hist.usedDate, toDate: meta.usedDate }))) {
        const fixed = retime(hist.ptcl, { target: period });
        if (fixed && fixed !== e.ptcl) await KRX_PREP_STORE.setPtcl(key, meta, fixed);
      }
    }
    // ③ 작성 + 신청
    await patch(key, Object.assign(base, { state: 'running', stage: 'apply', msg: '청구서 작성·신청 중' }));
    const r = await deps.prepRun(key, 'add,apply');
    if (!r || !r.ok) return patch(key, { state: 'failed', msg: `작성·신청을 시작하지 못함: ${(r && r.error) || '응답 없음'}` });
    const t0 = Date.now();
    for (;;) {
      await sleep(POLL);
      const cur = (await get(META, {}))[key] || null;
      const run = cur && cur.run;
      if (run && run.state === 'applied') return patch(key, { state: 'done', stage: '', msg: `자동 청구 완료 — ${run.msg || '신청됨'}`, reqNo: String(run.reqNo || '') });
      if (run && run.state !== 'running') return patch(key, { state: 'failed', stage: '', msg: `자동 청구가 끝나지 않음(${run.state === 'saved' ? '임시저장까지만' : '실패'}): ${run.msg || ''}`.trim() });
      if (!cur) return patch(key, { state: 'failed', stage: '', msg: '청구 준비 항목이 사라짐' });
      if (Date.now() - t0 > RUN_WAIT) return patch(key, { state: 'failed', stage: '', msg: '작성·신청 결과를 받지 못함 — 패널의 탭 보기로 확인' });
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

  return { init, scan, remember, forget, judge, retime, periodOf, candidates, KEY, HIST };
})();
