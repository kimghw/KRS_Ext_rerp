/* 서비스워커: 데이터 수집/캐시, 배지, 캡처 로그 저장, 주기 갱신 */
importScripts('lib/format.js', 'lib/settings.js', 'lib/rnd-api.js', 'lib/hr-api.js', 'lib/llm.js', 'lib/gitsync.js', 'lib/mcp-client.js', 'lib/teams-mcp.js', 'lib/prep-store.js', 'lib/classify-core.js', 'lib/minutes-core.js', 'lib/claude-api.js', 'lib/prep-ai.js', 'lib/fetch-sites.js', 'lib/fetch-relay.js', 'lib/prep-fetch.js', 'lib/sub-auto.js', 'lib/sub-share.js', 'lib/rcms.js', 'lib/appr-line.js', 'lib/appr-inbox.js',   // llm: Help 서버(LLM) 연결 상태 → storage.local.llmStatus · classify-core·claude-api: 자동 분류를 Claude API 로 직접 (0.8.6) · prep-fetch: 청구 준비의 증빙 찾아오기 (Help 서버 → site-fetch/)
  'lib/mail-drop.js',   // 첨부 끌어 놓기: Gmail·Outlook 메일 첨부 · Teams 파일·그림 · OneDrive 파일을 청구 준비 줄에 놓으면 원본을 받아 첨부로 (2026-10-28)
  'lib/plan.js', 'lib/plan-sync.js',   // 공유 (Plus) 의 예상 비용 몫: plan.js 는 저장소 키·월간 구독 계산용, plan-sync.js 는 병합 규칙(merge)
  'lib/research.js', 'lib/research-sync.js',   // 연구개발계획서(연구내용) 참조 · 공유 (Plus) 의 연구내용 병합 규칙(merge)
  'lib/staff.js', 'lib/staff-sync.js', 'lib/collect.js',   // 사업비(참여연구원 참여율·지급액 계획, 0.8.7) · 공유 (Plus) 의 사업비 병합 규칙(merge) · 참여연구원 자료 요청(SharePoint 응답 목록 · 팀즈 딥 링크 · 응답 취합, 0.8.9 — 배선은 아래 collect*)
  'lib/sp-store.js', 'lib/prjdoc.js', 'lib/prjdoc-sync.js',   // 공유 (Plus, 2026-10-18 부터 SharePoint 폴더의 과제별 JSON 파일): sp-store 저장소 접근(브라우저 로그인 쿠키 · 작업 탭) · prjdoc 문서 모양·병합 · prjdoc-sync 과제별 차례 — 배선은 아래 shareSync
  'lib/sites-sync.js',
  'lib/scan-core.js');   // 스캔 파일 이름 바꾸기(2026-12-22): 근무시간 판정 — 배선은 아래 scanTick   // 공유 (Plus) 의 자주 사용 가맹점(밑폴더/common/가맹점.json — 내 파일 쓰기 + 동료 파일 읽어 합치기, 2026-10-22) 차례 — 병합은 lib/fetch-sites.js mergeShared

const CACHE_KEY = 'cache';
const CAPTURE_KEY = 'captureLog';
const CAPTURE_MAX = 150;
const ALARM = 'krext-refresh';
let inflight = null, inflightFull = false;   // 진행 중인 조회, 그 조회가 참여인력 캐시까지 건너뛰는 전체 조회인지
let settingsGen = 0;   // 설정이 바뀔 때마다 증가. 조회 도중 바뀌면 그 결과(이전 설정 기준)는 버리고 새 설정으로 다시 조회

async function getCache() { return (await chrome.storage.local.get(CACHE_KEY))[CACHE_KEY] || null; }

function updateBadge(data) {
  try {
    if (!data) return;
    if (data.loginRequired) {
      chrome.action.setBadgeText({ text: '!' });
      chrome.action.setBadgeBackgroundColor({ color: '#8a8f98' });
      chrome.action.setTitle({ title: data.eclassLogin ? 'R&D ERP 현황 - eClass 로그인 필요 (eClass에 로그인하면 R&D ERP는 자동으로 다시 로그인합니다)'
        : (data.autoLogin && !data.autoLogin.ok) ? `R&D ERP 현황 - 로그인 필요 (자동 로그인 실패: ${data.autoLogin.error || data.autoLogin.kind}) — eClass의 R&D ERP 메뉴를 클릭해서 로그인해주세요`
        : 'R&D ERP 현황 - 로그인 필요 (eClass의 R&D ERP 메뉴를 클릭해서 로그인해주세요)' });
      return;
    }
    // 미승인내역(보완요청 + 신청)은 실시간값, 없으면 메인화면 방문 시 읽은 스냅샷
    const cards = KRX_FMT.num(data.totalCount) || 0;
    let supplement = 0, apply = 0;
    if (data.unapproved) {
      supplement = KRX_FMT.num(data.unapproved.supplement) || 0;
      apply = KRX_FMT.num(data.unapproved.apply) || 0;
    } else if (data.unapprovedSnapshot && data.unapprovedSnapshot.items) {
      const it = data.unapprovedSnapshot.items;
      supplement = KRX_FMT.num(it['보완요청'] && it['보완요청'].count) || 0;
      apply = KRX_FMT.num(it['신청'] && it['신청'].count) || 0;
    }
    // 내가 결재해야 하는 건수(받은 결재요청 = 내 결재대기)가 있으면 그 수를 빨간 배지로 우선 표시, 없으면 카드미청구 건수를 회색 배지로 표시.
    // 보완요청·신청(내가 올린 결의서의 상태)은 배지에 더하지 않는다 — 내가 올린 신청 1건이 결재할 일처럼 보였다는 요청(2026-09-25). 항목별 건수는 아이콘 툴팁에
    const inbox = KRX_FMT.num(data.inbox && data.inbox.mine) || 0;   // 받은 결재요청(내 결재대기, rmain_0002_01_r001 USER_APPR_CNT)
    const pending = inbox;
    if (pending > 0) {
      chrome.action.setBadgeText({ text: String(pending) });
      chrome.action.setBadgeBackgroundColor({ color: '#d7263d' });
    } else {
      chrome.action.setBadgeText({ text: cards > 0 ? String(cards) : '' });
      chrome.action.setBadgeBackgroundColor({ color: '#8a8f98' });
    }
    chrome.action.setTitle({ title: `R&D ERP 현황 - 보완요청 ${supplement}건 · 신청 ${apply}건 · 받은 결재요청 ${inbox}건 · 카드미청구 ${cards}건` });
  } catch (e) {}
}

/* R&D ERP 세션이 풀렸을 때(조회가 "로그인 필요"로 끝남) eClass SSO 로 다시 로그인 — KRX_API.ssoLogin (lib/rnd-api.js: eClass loginCheck 로 UID·SID → sso_login_krs.jct → rderp_layoutMain.act POST).
 * 탭을 열지 않고 백그라운드 fetch 만으로 끝나며(0.5초 안팎), 새 JSESSIONID 는 브라우저 쿠키 저장소에 들어가므로 열려 있는 ERP 탭도 같이 살아난다. 비밀번호·UID·SID 는 저장하지 않는다.
 * 동시 호출은 하나로 합친다. 반환 { ok:true, ts, ms, url } | { ok:false, ts, ms, kind, error } — kind 'eclass-login' 은 eClass 세션이 없어 사용자가 eClass 에 로그인해야 하는 경우 */
const RND_SSO_RETRY_MS = 60000;   // "로그인 필요"로 끝난 캐시를 다시 조회(→ SSO 재시도)하기까지의 최소 간격
const RND_SSO_ECLASS_RETRY_MS = 10000;   // 그 원인이 eClass 세션 없음(eclassLogin)이면 — 브라우저를 막 켜 eClass 에 로그인하는 사이에 조회가 돌아 남은 경우가 대부분이라 짧게.
                                         // eClass 홈(content/eclass.js, 로그인한 뒤에만 열리는 화면)에서 온 조회는 간격 없이 바로 다시 (2026-12-04 사용자 "로그인이 되어 있는데도 왜 로그인이 필요하다 하지")
let rndSsoInflight = null;
async function rndAutoLogin() {
  if (rndSsoInflight) return rndSsoInflight;
  rndSsoInflight = (async () => {
    const ts = Date.now();
    try { const r = await KRX_API.ssoLogin(); return { ok: true, ts, ms: Date.now() - ts, url: r.url }; }
    catch (e) { return { ok: false, ts, ms: Date.now() - ts, kind: (e && e.kind) || 'error', error: String((e && e.message) || e) }; }
  })().finally(() => { rndSsoInflight = null; });
  return rndSsoInflight;
}

/* force: 캐시 TTL 과 상관없이 다시 조회. opts.full: 참여인력(계상률) 캐시(2시간)도 건너뛰고 과제마다 다시 조회 — 패널·팝업의 ↻ 처럼 사용자가 직접 누른 새로고침만.
 * 알람·설정 변경·청구서 작성 뒤의 자동 조회는 참여인력 캐시를 그대로 쓴다 (과제마다 한 번씩 부르는 조회라 무거움).
 * 보통 조회가 진행 중일 때 전체 조회를 요청하면 그 조회가 끝난 뒤 이어서 전체 조회를 한다 */
async function refresh(force, opts) {
  let full = !!(opts && opts.full);
  if (inflight) return (full && !inflightFull) ? inflight.then(() => refresh(true, opts), () => refresh(true, opts)) : inflight;
  inflightFull = full;
  const manual = full;   // ↻ 를 직접 누른 조회 — 아래에서 full 은 꺼지므로 따로 (구독 자동 청구의 멈춘 건 다시 시작)
  inflight = (async () => {
    for (;;) {
      const gen = settingsGen;
      const settings = await KRX_SETTINGS.load();
      const cache = await getCache();
      KRX_LLM.probe((settings.help || {}).url, false).then((st) => { if (!st.ok) helpAutoStart('refresh').catch(() => {}); return st.ok && st.git ? KRX_GIT.check(st.url, false) : KRX_GIT.offline(st.url, st.ok ? '이전 버전 Help 서버' : st.error); }).catch(() => {});   // 서버가 없으면 자동 실행(helpAutoStart — 네이티브 실행기, 2026-11-27)   // LLM(Help 서버) 연결 상태 → storage.local.llmStatus (패널의 찾아오기 버튼·설정 페이지가 봄). 30초 안이면 마지막 결과. 이어서 GitHub 새 커밋 확인(lib/gitsync.js → storage.local.gitStatus, 10분 안이면 마지막 결과) — 서버가 없거나 이전 버전이면 제목 줄 업데이트 단추를 숨김 (2026-10-23)
      const ttl = Math.max(1, KRX_FMT.num(settings.refreshMinutes) || 10) * 60000;
      // 오류로 끝난 결과(예: 재로드 직후 일시적 네트워크 오류)는 TTL 과 상관없이 다시 조회.
      // "로그인 필요"로 끝난 결과도 자동 로그인이 켜져 있으면 RND_SSO_RETRY_MS(eClass 세션 없음이 원인이면 RND_SSO_ECLASS_RETRY_MS, eClass 홈에서 열면 바로) 뒤부터 다시 조회 — eClass 에 로그인하고 돌아오면 다음 패널 열기/알람에서 SSO 로 이어진다 (실패해도 요청 2개라 가벼움)
      const loginGap = !(cache && cache.eclassLogin) ? RND_SSO_RETRY_MS : (opts && opts.eclassHome) ? 0 : RND_SSO_ECLASS_RETRY_MS;
      const retryLogin = !!(cache && cache.loginRequired && settings.rndAutoLogin !== false && Date.now() - (cache.ts || 0) >= loginGap);
      if (!force && cache && cache.ts && !cache.error && !retryLogin && Date.now() - cache.ts < ttl) { updateBadge(cache); return cache; }
      let data = await KRX_API.collect(settings, { freshMembership: full });
      if (data.loginRequired && settings.rndAutoLogin !== false) {   // 세션이 풀림 → eClass SSO 로 다시 로그인한 뒤 한 번 더 조회 (rndAutoLogin). eClass 도 풀려 있으면 eclassLogin 으로 안내
        let sso = await rndAutoLogin();
        for (let i = 0; !sso.ok && sso.kind === 'eclass-login' && opts && opts.eclassHome && i < 2; i++) {   // eClass 홈이 떴는데 loginCheck 가 비었음 = 로그인 직후 세션이 아직 자리 잡기 전 → 잠깐 뒤 다시
          await new Promise((r) => setTimeout(r, 3000));
          sso = await rndAutoLogin();
        }
        if (sso.ok) { data = await KRX_API.collect(settings, { freshMembership: full }); data.autoLogin = { ok: true, ts: sso.ts, ms: sso.ms }; }
        else { data.eclassLogin = sso.kind === 'eclass-login'; data.autoLogin = { ok: false, ts: sso.ts, kind: sso.kind, error: sso.error }; }
      }
      data = KRX_API.keepOnDown(data, cache);
      try { data = shareFromExec(data, (await chrome.storage.local.get(SHARE_EXEC_KEY))[SHARE_EXEC_KEY]); } catch (e) {}   // ERP 에 닿지 못함 — 공유 폴더에서 받아 둔 과제집행비율 표로(남긴 결과가 있으면 더 새 과제만, 없으면 공유 기록만으로, 2026-12-04)   // ERP 에 닿지 못해 마지막 결과를 보이는 중 — 공유 폴더에서 받아 둔 더 새 과제집행비율 표가 있으면 그것(p.budgetShared, 2026-12-04)   // R&D ERP 서버가 내려가(404·5xx) 빈 결과면 마지막 정상 결과를 남기고 오류 한 줄만 얹음 — 오류가 있으니 다음 열기·알람에 다시 조회 (2026-10-27 전 경로 404)
      full = false;   // 참여인력은 방금 다시 조회했으므로 이 뒤의 재조회(설정 변경·사번 감지)는 캐시로
      if (gen !== settingsGen) { force = true; continue; }   // 조회 중 설정이 바뀜(예: 과제 제외) → 이 결과는 캐시하지 않고 다시 조회
      if (data.memberFilter === 'no-id' && !data.loginRequired) {
        // 사번/이름을 아직 모름 → 열려 있는 ERP 탭이 있으면 브리지를 넣어 직접 읽어 온 뒤 한 번 더 판정
        await injectBridgeIntoOpenErpTabs();
        const u = (await chrome.storage.local.get('rndUser')).rndUser;
        if (u && (u.userId || u.empNo || u.userNm)) { const al = data.autoLogin; data = await KRX_API.collect(settings); if (al) data.autoLogin = al; }
      }
      const issued = data.issued || [];
      const projectList = data.projectList || [];
      delete data.issued;
      delete data.projectList;
      try { data.hrPay = (await chrome.storage.local.get('hrPay')).hrPay || null; } catch (e) {}   // 조회 도중 HR 급여명세서가 수집됐을 수 있어 저장 직전 값으로
      await chrome.storage.local.set({ [CACHE_KEY]: data });
      if (!data.loginRequired && data.memberFilter !== 'no-id' && !data.error) {
        // 설정 페이지의 과제 선택 / 발급 카드 목록: 참여 과제만 저장 (다른 과제 정보는 저장하지 않음)
        await chrome.storage.local.set({
          projectList: { ts: data.ts, projects: projectList },
          issuedCards: { ts: data.ts, projects: issued }
        });
      }
      updateBadge(data);
      // 청구 준비(패널에서 고른 청구종류·첨부 파일): 임시저장·신청 상태를 ERP 결의서 목록과 맞춘 뒤, 미청구 목록에서 사라진 거래의 항목은 7일 뒤, 신청까지 끝난 항목은 하루 뒤 정리 (lib/prep-store.js)
      if (!data.loginRequired && !data.error && data.memberFilter !== 'no-id') {
        try { await syncSlipStatus(settings); } catch (e) {}
        try { await dropGoneSlips(settings, prepKeysOf(data)); } catch (e) {}
        try { await KRX_PREP_STORE.cleanup(prepKeysOf(data)); } catch (e) {}
        KRX_SUB_AUTO.scan(data, { manual }).catch(() => {});   // 구독 자동 청구 (lib/sub-auto.js): 지난번과 같은 구독 거래면 찾아오기 → 작성+신청 — 몇 분 걸리므로 기다리지 않음
      }
      return data;
    }
  })().finally(() => { inflight = null; inflightFull = false; });
  return inflight;
}

/* 지금 미청구 목록에 있는 거래의 청구 준비 키(승인번호|카드 뒤 4자리): 과제별 카드 + 카드별 묶음 + 미귀속 묶음 */
function prepKeysOf(data) {
  const keys = new Set();
  const add = (c) => { const k = KRX_FMT.prepKey(c && c.apprNo, c && (c.cardNo || c.tail)); if (k) keys.add(k); };
  for (const p of data.projects || []) for (const c of p.cards || []) add(c);
  for (const card of (data.cards || []).concat(data.unattributed || [])) for (const t of card.txs || []) add(t);
  return keys;
}

/* 청구 준비 항목의 결의서 상태를 R&D ERP 와 맞춘다 — 내역 추가(임시저장)만 된 것으로 기록된 항목이 ERP 에서 이미 신청·승인됐으면(화면에서 직접 신청했거나 확장이 신청 보고를 놓친 경우) "신청됨"(applied)으로,
 * 신청됨으로 기록된 항목이 ERP 에서 보완요청(30)·임시저장(40)으로 돌아왔으면 "임시저장됨"(saved)으로. 그래야 패널이 이미 신청된 결의서에 "신청"·"임시저장 삭제" 버튼을 보이지 않는다
 * (2026-09-25: 화면에서 신청한 결의서를 패널이 임시저장으로 알고 "임시저장 삭제"를 실행해 "[삭제] 링크가 없습니다" 로 실패 — 화면은 승인구분 10/20 이면 [삭제] 링크를 그리지 않음).
 * 과제정보 › 청구결의서 탭의 목록 rtask_0008_t04_01_r001 {USEFAC_SEQ_NO, PRJ_NO, SEARCH_GB1 '1'(신청일자), START_DATE, END_DATE, APPR_DIV_CD ''} → REC[{REQ_CNT, APPR_DIV_CD, APPR_DIV_NM, APPL_DT, DOC_NO, DRAFT_USER_NM, …}].
 * 신청일자 검색이라 신청된 결의서만 나오고 임시저장(신청일 없음)은 나오지 않으므로, 목록에 없는 항목은 그대로 둔다(삭제된 것으로 보지 않음). 과제마다 한 번, 항목이 있는 과제만 조회한다.
 * 승인구분(RD0039): 10 신청 · 20 승인 · 30 보완요청 · 40 임시저장(작성중) · 50/60 (화면이 신청·승인처럼 잠그는 상태) */
const SLIP_LOCKED = ['10', '20', '50', '60'];
async function syncSlipStatus(settings) {
  const m = await KRX_PREP_STORE.loadMeta();
  const byPrj = new Map();   // prjNo → [{ key, run }]
  for (const e of Object.values(m)) {
    const r = e && e.run;
    if (!r || r.state === 'running' || !wasSaved(r) || !String(r.reqCnt || '').trim() || !e.prjNo) continue;
    if (!byPrj.has(e.prjNo)) byPrj.set(e.prjNo, []);
    byPrj.get(e.prjNo).push({ key: e.key, run: r });
  }
  if (!byPrj.size) return;
  const adv = (settings && settings.adv) || {};
  const day = 86400000;
  const fmtYmd = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : String(v || ''); };
  for (const [prjNo, items] of byPrj) {
    const oldest = Math.min(...items.map((x) => Number(x.run.ts) || Date.now()));
    let recs = [];
    try {
      const d = await KRX_API.call('rtask_0008_t04_01_r001', { USEFAC_SEQ_NO: adv.usefacSeqNo || '10', PRJ_NO: prjNo, SEARCH_GB1: '1',
        START_DATE: KRX_FMT.ymd(new Date(oldest - 7 * day)), END_DATE: KRX_FMT.ymd(new Date(Date.now() + day)), APPR_DIV_CD: '', PARAM_LST1: '', RES_CD: '', EXP_CD: '', DETAIL_CONT: '', DOC_NO: '' });
      recs = Array.isArray(d && d.REC) ? d.REC : [];
    } catch (e) { continue; }   // 로그인·네트워크 오류면 이번엔 건너뜀
    for (const { key, run } of items) {
      const rec = recs.find((r) => String(r.REQ_CNT || '').trim() === String(run.reqCnt).trim());
      if (!rec) continue;
      const cd = String(rec.APPR_DIV_CD || '').trim(), nm = String(rec.APPR_DIV_NM || '').trim() || cd;
      const where = `승인구분 ${nm}${rec.APPL_DT ? ' · 신청일 ' + fmtYmd(rec.APPL_DT) : ''}${rec.DOC_NO ? ' · ' + rec.DOC_NO : ''}`;
      if (SLIP_LOCKED.includes(cd) && run.state !== 'applied') {
        await KRX_PREP_STORE.setRun(key, Object.assign({}, run, { state: 'applied', stage: '', ts: Date.now(), msg: `R&D ERP 에서 신청됨 (${where})`, saved: true, unsure: false }));
      } else if ((cd === '30' || cd === '40') && run.state === 'applied') {
        await KRX_PREP_STORE.setRun(key, Object.assign({}, run, { state: 'saved', stage: '', ts: Date.now(), msg: `R&D ERP 에서 신청이 취소되어 다시 작성중 (${where})`, saved: true }));
      }
    }
  }
}

/* 임시저장·신청됨으로 기록된 항목인데 그 거래가 미청구 목록에 다시 나와 있으면(R&D ERP 에서 신청 취소 뒤 결의서를 지웠거나 청구내역 행을 직접 삭제) 결의서의 청구내역(rexpe_0001_01_r018
 * {USEFAC_SEQ_NO, PRJ_NO, REQ_CNT} → REC[{REQ_SEQ_NO …}])을 읽어, 그 청구번호 행이 없으면 run 을 지워 작성 전으로 돌린다 — 안 그러면 패널이 없는 결의서에 "신청"만 보여
 * "신청할 청구내역이 없습니다 (결의서가 비어 있음)" 로 계속 실패한다(2026-11-19 실측: 결의서 49차가 ERP 에서 지워진 뒤). 내역 추가 직후의 목록 지연과 겹치지 않게 1분 지난 기록만, 조회가 실패하면 그대로 둔다.
 * 그 거래로 남긴 구독 "지난 청구"(subClaimHist)도 무른다 — 없어진 청구를 근거로 같은 거래를 자동 청구하지 않게 */
async function dropGoneSlips(settings, liveKeys) {
  const adv = (settings && settings.adv) || {};
  for (const e of Object.values(await KRX_PREP_STORE.loadMeta())) {
    const r = e && e.run;
    if (!r || r.state === 'running' || !wasSaved(r) || !e.prjNo || !liveKeys.has(e.key)) continue;
    const reqCnt = String(r.reqCnt || '').trim(), reqNo = String(r.reqNo || '').trim();
    if (!reqCnt || Date.now() - (Number(r.ts) || 0) < 60000) continue;
    let recs = null;
    try { const d = await KRX_API.call('rexpe_0001_01_r018', { USEFAC_SEQ_NO: adv.usefacSeqNo || '10', PRJ_NO: e.prjNo, REQ_CNT: reqCnt }); recs = Array.isArray(d && d.REC) ? d.REC : null; } catch (x) { continue; }
    if (!recs) continue;
    if (reqNo ? recs.some((x) => String(x.REQ_SEQ_NO || '').trim() === reqNo) : recs.length) continue;   // 아직 결의서에 있음
    const cur = (await KRX_PREP_STORE.loadMeta())[e.key];
    if (!cur || !cur.run || cur.run.ts !== r.ts) continue;   // 그 사이 다시 실행됨
    if (r.tabId != null) { try { await chrome.tabs.remove(r.tabId); } catch (x) {} }
    await KRX_PREP_STORE.setRun(e.key, null);
    try { await KRX_SUB_AUTO.forget(e.appr); } catch (x) {}
  }
}

/* 청구 준비 "청구서 작성" / "작성+신청" / "신청": R&D ERP 청구서(카드) 화면을 비활성 탭으로 열어(레이아웃 딥링크 #krext, rnd-hook.js) 그 거래 행을 자동 선택하고,
 * content/rnd-claim.js 가 세목·청구종류를 고르고 청구내역(적요)을 적고 파일을 올린 뒤 "내역 추가"를 누른다 (mode 'add' — 결의서에 임시저장 상태로 들어감. 여기서 끝나면 신청은 아직 안 된 것).
 * mode 'add,apply' 면 이어서 결의서 "신청"(결재요청)까지, mode 'apply' 면(이미 내역 추가된 항목 — 미청구 목록에서 빠져 패널의 신청 대기 목록에 있음) 저장된 결의서의 신청만,
 * mode 'delete' 면 내역 추가된 청구내역 행의 [삭제]를 눌러 임시저장을 지운다(거래가 미청구 목록으로 돌아오고 준비 항목은 작성 전 상태로).
 * 결과는 prepRunResult 로 보고: 내역 추가 성공은 진행 보고(final=false, saved) → 신청 결과가 끝 보고. 끝까지 성공하면 탭을 닫고 미청구 목록을 다시 조회(거래가 사라짐),
 * 실패하면 탭을 남겨 두어 패널의 "탭 보기"로 이어서 할 수 있게 한다. 제한 시간(5분) 안에 보고가 없으면 실패로 표시 */
const RND_MAIN = 'https://rnd.krs.co.kr/rderp_layoutMain.act';
const PREP_RUN_TIMEOUT = 5 * 60000;
const PREP_RUN_TIMEOUT_MEETING = 30 * 60000;   // 회의비(회의록 종류): 사용자가 회의록 팝업을 채우는 동안 기다림
/* 세목 빠른 선택 항목("표시이름=항목명=청구종류=종류") 중 준비 항목의 청구종류(표시이름)에 해당하는 것 (lib/prep.js parsePicks 와 같은 규칙) */
async function pickInfo(label) {
  const s = await KRX_SETTINGS.load();
  for (const line of (s.claimHelper && s.claimHelper.quickPicks) || []) {
    const parts = String(line || '').split('=').map((x) => x.trim());
    if (parts[0] && parts[0] === label) return { label: parts[0], kw: parts[1] || parts[0], type: parts[2] || '', kind: parts[3] || '' };
  }
  return null;
}
/* 회의록(부가증빙)이 필요한 청구종류: 코드 17 회의비, 또는 종류가 식비·다과. "청구서 작성"은 탭을 앞에 열어 사용자가 회의록 팝업을 채우게 하고(content/rnd-claim.js waitMinutes) 저장되면 내역 추가로 이어 간다 */
const isMeetingPick = (p) => !!p && (String(p.type) === '17' || p.kind === '식비' || p.kind === '다과');
/* 참석자 카드(패널)용 과제 참여인력·회의록 규칙 — 과제별 1시간 캐시 (서비스워커가 잠들면 비워짐) */
const meetingInfoCache = new Map();
async function meetingInfo(prjNo, date, force) {
  if (!prjNo) return { ok: false, error: '과제번호가 없습니다' };
  const ck = prjNo + '|' + String(date || '').replace(/\D/g, '').slice(0, 8);
  const c = meetingInfoCache.get(ck);
  if (c && !force && Date.now() - c.ts < 3600000) return { ok: true, info: c.info, cached: true };
  try {
    const info = await KRX_API.fetchMeetingInfo(prjNo, date, await KRX_SETTINGS.load());
    meetingInfoCache.set(ck, { ts: Date.now(), info });
    return { ok: true, info };
  } catch (e) { const d = KRX_API.describe(e); return { ok: false, error: d.kind === 'login' ? 'R&D ERP 로그인이 필요합니다 (eClass 의 R&D ERP 메뉴로 로그인)' : d.message }; }
}
const wasSaved = (run) => !!(run && (run.saved || run.state === 'done' || run.state === 'saved' || run.state === 'applied'));   // 'done' 은 이전 버전(0.6.9)의 "내역 추가됨" 상태 이름
async function prepRun(key, mode) {
  const m = await KRX_PREP_STORE.loadMeta();
  const e = m[key];
  if (!e) return { ok: false, error: '준비 항목이 없습니다' };
  const steps = new Set(String(mode || 'add').split(/[,+\s]+/).filter(Boolean));
  if (steps.has('delete')) { steps.clear(); steps.add('delete'); }
  if (!steps.has('add') && !steps.has('apply') && !steps.has('delete')) steps.add('add');
  const auto = ['add', 'apply', 'delete', 'dry'].filter((s) => steps.has(s)).join(',');   // dry: 회의록 등록 직전까지만(payload 검증, 서버에 보내지 않음 — 진단용)
  if (steps.has('add') && !e.type) return { ok: false, error: '청구종류를 먼저 고르세요' };
  if (steps.has('add')) KRX_PREP_AI.remember(e);   // 이 가맹점·적요에 쓴 청구종류를 Claude 자동 분류의 예로 (Claude 가 고른 것을 그대로 쓴 경우도)
  if (!steps.has('add') && !wasSaved(e.run)) return { ok: false, error: steps.has('delete') ? '내역 추가된 항목이 아닙니다' : '먼저 청구서를 작성(내역 추가)하세요' };
  if (steps.has('delete') && e.run && e.run.state === 'applied') return { ok: false, error: '이미 신청된 결의서는 삭제할 수 없습니다 (R&D ERP 에서 신청 취소 후)' };
  const pk = steps.has('add') ? await pickInfo(e.type) : null;
  // 회의록이 필요한 청구종류: 패널 회의록 카드에 회의내용이 있으면 청구서 도우미가 팝업 없이 회의록을 등록하므로 백그라운드 탭으로,
  // 없으면 탭을 앞에 열어 사용자가 회의록 팝업을 채우게 하고 제한 시간을 늘린다
  const meeting = isMeetingPick(pk) && !(pk && pk.kind && e.minutes && e.minutes.content);
  const timeout = meeting ? PREP_RUN_TIMEOUT_MEETING : PREP_RUN_TIMEOUT;
  if (e.run && e.run.state === 'running' && Date.now() - e.run.ts < (e.run.meeting ? PREP_RUN_TIMEOUT_MEETING : PREP_RUN_TIMEOUT)) return { ok: false, error: '이미 진행 중입니다' };
  if (e.run && e.run.tabId != null) { try { await chrome.tabs.remove(e.run.tabId); } catch (x) {} }   // 지난 실행이 남겨 둔 탭
  const req = { open: 'rexpe_0083_01.act', title: '청구서(카드)', menuId: 'menu_id_362', q: 'PRJ_NO=' + encodeURIComponent(e.prjNo || ''), card: e.card4, auto };
  if (steps.has('add')) {
    req.appr = e.appr;
    // 카드 사용일: 화면의 기본 조회 기간(이번 달 1일 ~ 오늘) 밖의 건이면 훅이 조회 시작일을 이 날로 당겨 다시 조회한다 (rnd-hook.js autoSelectRow)
    const used = String(e.usedDate || '').replace(/\D/g, '').slice(0, 8);
    if (used.length === 8) req.date = used;
  } else {
    /* 신청만·삭제: 미청구 행 자동 선택 없이(이미 청구된 거래) 준비 항목만 찾게 krext_prep. 저장된 결의서는 과제정보 › 청구결의서 탭(rtask_0008_t04_01.js)처럼 주소에
     * REQ_CNT(결의서 차수)·APPR_DIV_CD(40 임시저장)를 붙여야 열린다 — 화면(rexpe_0083_01)은 서버가 주소 파라미터로 렌더한 reqParam/hidden REQ_CNT 로 청구내역 목록(rexpe_0001_01_r018)을 읽고,
     * PRJ_NO 만 주면 새 결의서 폼(REQ_CNT 빈값, 목록 0건)이 열려 청구번호 행을 못 찾는다 (2026-09-25 CDP 확인). 회의비 관련 CFRC_* 파라미터는 없어도 같은 목록이 뜬다 */
    req.prep = e.appr;
    const reqCnt = String((e.run && e.run.reqCnt) || '').trim();
    if (!reqCnt) return { ok: false, error: '결의서 차수(REQ_CNT)가 기록돼 있지 않아 저장된 결의서를 열 수 없습니다 — R&D ERP 과제정보 › 청구결의서 탭에서 직접 처리하세요' };
    req.q += '&REQ_CNT=' + encodeURIComponent(reqCnt) + '&APPR_DIV_CD=40';
  }
  let tab = null;
  try { tab = await chrome.tabs.create({ url: RND_MAIN + '#krext=' + encodeURIComponent(JSON.stringify(req)), active: meeting }); }
  catch (x) { return { ok: false, error: '탭을 열지 못했습니다: ' + String((x && x.message) || x) }; }
  const prev = e.run || {};
  await KRX_PREP_STORE.setRun(key, { state: 'running', stage: steps.has('add') ? 'add' : steps.has('delete') ? 'delete' : 'apply', mode: auto, ts: Date.now(), tabId: tab.id, msg: meeting ? '회의록 팝업을 채우고 저장하면 이어서 내역 추가합니다' : '', saved: wasSaved(prev), reqNo: String(prev.reqNo || ''), reqCnt: String(prev.reqCnt || ''), meeting });
  setTimeout(async () => {
    try {
      const cur = (await KRX_PREP_STORE.loadMeta())[key];
      if (cur && cur.run && cur.run.state === 'running' && cur.run.tabId === tab.id) await KRX_PREP_STORE.setRun(key, Object.assign({}, cur.run, { state: 'failed', ts: Date.now(), msg: '제한 시간 안에 끝나지 않았습니다 — 탭에서 확인하세요' }));
    } catch (x) {}
  }, timeout);
  return { ok: true, tabId: tab.id, meeting };
}
/* rnd-claim.js 의 보고 { key, appr, state: saved|applied|deleted|failed, final, msg, alerts, saved, reqNo, reqCnt }. 이전 버전(0.6.9)의 { ok } 만 있는 보고도 받는다.
 * deleted(임시저장 삭제됨): run 을 지워 준비 항목을 작성 전 상태로 돌리고 미청구 목록을 다시 조회한다(거래가 돌아옴).
 * applied 는 신청 성공뿐 아니라 신청만·삭제 모드에서 결의서가 이미 신청·승인된 상태로 확인된 경우에도 온다(msg 에 승인구분·신청정보) — 패널은 "신청됨"으로 바꾸고 버튼을 감춘다.
 * run = { state: running|saved|applied|failed, stage(running 일 때 add|apply), mode, ts, tabId, msg, saved(내역 추가는 됨), reqNo(청구번호), reqCnt(결의서 차수), unsure(응답 판정 불가 — ERP 상태 재조회로 확인할 실패) } */
async function prepRunResult(msg, sender) {
  const tabId = sender && sender.tab && /rnd\.krs\.co\.kr/.test(String(sender.tab.url || '')) ? sender.tab.id : null;   // 닫을 탭은 R&D ERP 탭일 때만 (다른 곳에서 온 보고로 그 탭을 닫지 않게)
  const key = String(msg.key || '') || await KRX_PREP_STORE.keyFor(msg.appr, '');
  const alerts = Array.isArray(msg.alerts) ? msg.alerts.filter(Boolean) : [];
  const state = ['saved', 'applied', 'deleted', 'failed'].includes(msg.state) ? msg.state : (msg.ok ? 'saved' : 'failed');
  const final = msg.final !== false;
  if (state === 'deleted') {
    if (key) await KRX_PREP_STORE.setRun(key, null);
    try { await KRX_SUB_AUTO.forget(String(msg.appr || (key || '').split('|')[0] || '')); } catch (x) {}   // 지워진 청구는 구독 "지난 청구" 에서도 무름
    if (tabId != null) setTimeout(() => { try { chrome.tabs.remove(tabId).catch(() => {}); } catch (x) {} }, 2500);
    chrome.storage.local.remove(CACHE_KEY).then(() => refresh(true)).catch(() => {});
    setTimeout(() => gitReloadIfPending().catch(() => {}), 4000);   // 받기 뒤 이 작업을 기다리던 확장 다시 불러오기 (보고·탭 닫기가 끝난 뒤)
    return { ok: true, key };
  }
  const text = String(msg.msg || '') + (state === 'failed' && alerts.length && !String(msg.msg || '').includes(alerts[alerts.length - 1]) ? ` (${alerts[alerts.length - 1]})` : '');
  const cur = key ? (await KRX_PREP_STORE.loadMeta())[key] : null;
  const prev = (cur && cur.run) || {};
  const saved = !!msg.saved || state === 'saved' || state === 'applied' || wasSaved(prev);
  if (cur) {
    await KRX_PREP_STORE.setRun(key, Object.assign({ state: final ? state : 'running', stage: final ? '' : 'apply', mode: String(prev.mode || ''), ts: Date.now(), tabId, msg: text, saved,
      reqNo: String(msg.reqNo || prev.reqNo || ''), reqCnt: String(msg.reqCnt || prev.reqCnt || ''), meeting: !!prev.meeting }, msg.unsure ? { unsure: true } : {}));
  }
  if (final && state !== 'failed' && tabId != null) setTimeout(() => { try { chrome.tabs.remove(tabId).catch(() => {}); } catch (x) {} }, 2500);
  // 내역 추가된 거래는 미청구 목록에서 빠지므로 다시 조회 (신청 실패라도 임시저장은 됐음). 이미 저장된 상태에서 신청만 실패한 경우는 목록이 그대로라 건너뜀
  // unsure(응답을 해석하지 못해 반영 여부를 모름 — lib/jct-result.js unknown): 성공으로 기록하지 않고 탭도 남긴 채, 다시 조회해 ERP 쪽 상태로 맞춘다
  //   (syncSlipStatus 가 결의서 승인구분을 읽어 신청됐으면 applied 로, dropGoneSlips 가 지워졌으면 작성 전으로). 바로 다시 신청하지는 않는다
  if (msg.unsure) setTimeout(() => { chrome.storage.local.remove(CACHE_KEY).then(() => refresh(true)).catch(() => {}); }, 3000);
  else if (saved && (state !== 'failed' || !wasSaved(prev))) chrome.storage.local.remove(CACHE_KEY).then(() => refresh(true)).catch(() => {});
  if (final) setTimeout(() => gitReloadIfPending().catch(() => {}), 4000);   // 받기 뒤 이 작업을 기다리던 확장 다시 불러오기 (보고·탭 닫기가 끝난 뒤)
  return { ok: true, key };
}
async function prepFocusTab(key) {
  const e = (await KRX_PREP_STORE.loadMeta())[key];
  const tabId = e && e.run && e.run.tabId;
  if (tabId == null) return { ok: false, error: '열린 탭이 없습니다' };
  try {
    const t = await chrome.tabs.get(tabId);
    await chrome.tabs.update(tabId, { active: true });
    try { await chrome.windows.update(t.windowId, { focused: true }); } catch (x) {}
    return { ok: true };
  } catch (x) { return { ok: false, error: '그 탭은 이미 닫혔습니다' }; }
}

/* R&D ERP 화면에서 쓰기 서비스(결의서 신청·내역 추가·삭제·결재 등 — 서비스 ID 끝이 _c/_d/_u + 숫자)가 끝나면 패널 캐시(갱신 주기 기본 10분)가 그 순간 낡으므로, 잠깐 모았다가 바로 다시 조회한다.
 * 화면에서 임시저장 결의서를 신청했는데 패널에는 다음 갱신까지 임시저장으로 남아 있던 문제(2026-10-01). 캡처는 응답을 받은 뒤(loadend)에 오므로 서버 반영은 끝난 상태다.
 * 첨부 업로드·회의록 저장(rcomm_…)은 건수·목록을 바꾸지 않아 뺀다. 확장의 백그라운드 작성·신청 탭이 부른 것도 여기로 오지만 refresh 가 한 번에 하나만 돌아 겹치지 않는다 */
const WRITE_SVC = /^(rexpe|rappr|rtask)_\w+_[cdu]\d+$/;
let writeRefreshTimer = 0;
function refreshAfterWrite(entry) {
  if (!entry || !WRITE_SVC.test(String(entry.service || ''))) return;
  if (entry.status != null && Number(entry.status) !== 200) return;
  clearTimeout(writeRefreshTimer);
  writeRefreshTimer = setTimeout(() => {
    const run = () => { refresh(true).catch(() => {}); };
    if (inflight) inflight.then(run, run); else run();   // 쓰기 전에 시작한 조회가 돌고 있으면 그 결과는 낡았으므로 끝난 뒤 한 번 더
  }, 1500);
}

async function appendCapture(entry, sender) {
  if (!entry || !entry.service) return;
  const cur = (await chrome.storage.local.get(CAPTURE_KEY))[CAPTURE_KEY] || [];
  entry.tabUrl = (sender && sender.tab && sender.tab.url) || '';
  cur.push(entry);
  while (cur.length > CAPTURE_MAX) cur.shift();
  await chrome.storage.local.set({ [CAPTURE_KEY]: cur });
}

async function scheduleAlarm() {
  const settings = await KRX_SETTINGS.load();
  await chrome.alarms.clear(ALARM);
  if (settings.autoRefresh) {
    chrome.alarms.create(ALARM, { periodInMinutes: Math.max(1, KRX_FMT.num(settings.refreshMinutes) || 10) });   // 설정의 갱신 주기(분), 최소 1분
  }
}

/* 이미 열려 있는 R&D ERP 탭에 브리지를 다시 넣는다 (모든 프레임).
 * 확장을 설치/재로드해도 열린 탭의 콘텐츠 스크립트는 다시 실행되지 않으므로, 사용자 식별(rndUser)이 안 잡힌 채로 남는 것을 막는다.
 * 완료되면 refresh 가 새 rndUser 로 참여 과제를 판정한다 */
async function injectBridgeIntoOpenErpTabs() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: ['https://rnd.krs.co.kr/*'] }); } catch (e) { return; }
  await Promise.all((tabs || []).map((t) =>
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content/rnd-bridge.js'] }).catch(() => {})));
  if (tabs.length) await new Promise((r) => setTimeout(r, 1500));   // 브리지의 rndUser 메시지가 저장될 시간
}

/* 이미 열려 있는 R&D ERP 탭에 청구서(카드) 입력 도우미와 과제 드롭다운(rnd-prjpick — 화면 사이 연계 포함)을 넣는다 (모든 프레임). 설치/재로드 뒤 ERP 화면을 다시 열지 않아도 되게 함.
 * 스크립트는 다시 주입되면 이전 것을 스스로 멈추고 요소를 걷어낸 뒤 새로 붙인다 */
async function injectClaimHelperIntoOpenErpTabs() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: ['https://rnd.krs.co.kr/*'] }); } catch (e) { return; }
  await Promise.all((tabs || []).map((t) =>
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['lib/settings.js', 'lib/appr-line.js', 'lib/jct-result.js', 'content/rnd-claim.js', 'content/rnd-prjpick.js'] }).catch(() => {})));
}

/* 이미 열려 있는 HR System 탭(최상위 프레임)에 급여명세서 수집 스크립트를 넣는다. 다시 주입된 스크립트는 이전 것을 멈추고 새로 시작한다 */
async function injectHrIntoOpenTabs() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: ['https://hr.krs.co.kr/*'] }); } catch (e) { return; }
  await Promise.all((tabs || []).map((t) =>
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['lib/format.js', 'lib/settings.js', 'lib/hr-api.js', 'content/hr-pay.js'] }).catch(() => {})));
}
/* 이미 열려 있는 Gmail·Outlook·Teams·OneDrive 웹 탭(최상위 프레임)에 첨부 끌기 표시(content/mail-drag.js)를 넣는다 — 설치/재로드 뒤 그 탭을 새로고침하지 않아도 첨부를 끌어 놓을 수 있게. 다시 넣으면 이전 리스너는 스스로 뗀다 */
async function injectMailDragIntoOpenTabs() {
  let tabs = [];
  const M = KRX_MAIL_DROP;
  try { tabs = await chrome.tabs.query({ url: [].concat(M.GMAIL_URLS, M.OUTLOOK_URLS, M.TEAMS_URLS, M.ONEDRIVE_URLS) }); } catch (e) { return; }
  await Promise.all((tabs || []).map((t) =>
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content/mail-drag.js'] }).catch(() => {})));
}
/* 열려 있는 HR System 탭에 급여명세서 수집(hrCollect)을 요청한다 (백그라운드 직접 호출이 안 될 때의 대체 경로).
 * 수집 결과는 탭이 hrPay 메시지로 따로 보내온다. 첫 탭이 성공하면 나머지는 건너뜀. 반환: { ok, via:'tab', tabs, … 탭의 응답 } */
async function requestHrCollect(force, all) {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: ['https://hr.krs.co.kr/*'] }); } catch (e) { tabs = []; }
  let last = null;
  for (const t of tabs || []) {
    try {
      const r = await chrome.tabs.sendMessage(t.id, { type: 'hrCollect', force: !!force, all: !!all }, { frameId: 0 });
      last = r || { error: '응답 없음' };
      if (r && r.ok) break;
    } catch (e) { last = { error: String((e && e.message) || e) }; }
  }
  return Object.assign({ ok: false, via: 'tab', tabs: (tabs || []).length }, last || { error: (tabs || []).length ? '응답 없음' : 'HR System 탭 없음' });
}

/* HR API 를 백그라운드에서 직접 부르기 위한 DNR 규칙: 이 확장이 hr.krs.co.kr 에 보내는 XHR/fetch 의 Referer 를 HR 로 바꾼다.
 * HR 서버는 Referer 가 자기 사이트가 아니면(확장 출처·다른 사이트) 본문 없는 200 을 돌려준다 — Origin 은 보지 않음 (2026-09-23 확인).
 * initiatorDomains 로 이 확장이 보낸 요청에만 적용해 다른 사이트의 HR 요청에는 영향이 없게 한다. 동적 규칙이라 브라우저를 다시 켜도 남는다 */
const HR_RULE_ID = 9101;
let hrRulesReady = false;
async function ensureHrRules() {
  if (hrRulesReady) return true;
  try {
    const rule = { id: HR_RULE_ID, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: KRX_HR_API.HOME + '/' }] },
      condition: { urlFilter: '||hr.krs.co.kr/', resourceTypes: ['xmlhttprequest'], initiatorDomains: [chrome.runtime.id] } };
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [HR_RULE_ID], addRules: [rule] });
    hrRulesReady = true;
  } catch (e) { hrRulesReady = false; }
  return hrRulesReady;
}

/* HR 급여명세서 수집 (백그라운드 직접 호출). HR 탭이 없어도 HR 로그인 세션(쿠키)이 살아 있으면 된다.
 * 주기적으로 돌지 않고, 패널의 급여·연구수당 보기/↻ 나 설정 페이지의 지금 수집(hrCollectNow)을 눌렀을 때만 읽는다 (급여는 한 달에 한 번 바뀌므로).
 * force 가 아니면 저장값이 갱신 주기 안일 때 건너뜀, all 이면 모든 달을 다시 읽음 (아니면 목록만 다시 받고 새로 생기거나 소득합계가 바뀐 달만 지급내역 조회).
 * 사번: 저장된 hrPay.empNo → R&D ERP 사용자(rndUser) → 설정 myEmpNo. 사번을 모르거나 직접 호출이 실패하면(빈 응답 등) 열려 있는 HR 탭에 맡긴다.
 * 로그인이 풀려 있으면(로그인 페이지로 리다이렉트) 탭도 같은 쿠키라 소용없으므로, 설정 hr.autoLogin 이 켜져 있으면 hrAutoLogin 으로 eClass SSO 를 거쳐 다시 로그인한 뒤 한 번 더 읽고,
 * 그래도 안 되면 status.loginRequired(+eclassLogin: eClass 세션이 없어 SSO 를 못 함, +tabOpened) 로 기록한다 */
/* HR 로그인이 풀렸을 때 자동 재로그인 (SSO).
 * hr.krs.co.kr/ 을 직접 열면 로그아웃 상태에서는 SSO 로 넘어가지 않고 본문 없는 403(Chrome 오류 페이지)만 오므로 (2026-09-25 확인) 그 주소로는 로그인이 안 된다.
 * 실제 SSO 진입은 eClass 홈 메뉴 HR › Main Page 가 여는 중계 페이지(hr.url 기본값 KRX_HR_API.SSO_URL, 제목 "SSO Redirect")로, 이 페이지의 인라인 JS 가
 * https://hr.krs.co.kr/sso-proc?UID=…&SID=… 로 이동하면 HR 세션이 만들어진다. eClass 세션(쿠키)이 필요하고 GET 이라 백그라운드에서도 받을 수 있다.
 *  1) hrUrl 이 eClass 중계 주소면 백그라운드에서 받아 sso-proc 주소를 뽑는다. 못 뽑으면(eClass 로그인 페이지 등) kind:'eclass-login' 으로 끝낸다 (탭을 열지 않음).
 *  2) sso-proc 를 백그라운드에서 fetch(쿠키 포함, 리다이렉트 따라감) 해 HR 세션을 만든 뒤 tryCollect 로 바로 읽어 본다 — 되면 탭 없이 끝 (autoLogin:'fetch').
 *  3) 안 되면 hrUrl 을 비활성 탭으로 열고(이미 HR 탭이 있으면 그 탭을 그 주소로 이동. 중계 페이지가 새 sso-proc 로 이동한다) hr.krs.co.kr 로 돌아와 다 뜰 때까지 기다린 뒤
 *     tryCollect 로 다시 읽는다. HR 은 SPA 라 주소만으로는 로그인 여부를 알 수 없어 API 응답으로 판단하고, 아직 로그인 리다이렉트면 2초 간격으로 제한 시간까지 재시도한다.
 *     성공하면 이 함수가 연 탭은 닫고, 안 되면 탭을 그대로 두어 사용자가 확인할 수 있게 한다(tabOpened).
 * 반환: 성공 시 tryCollect 의 결과(+autoLogin:'fetch'|'tab'), 실패 시 { ok:false, error, kind, tabOpened } */
const HR_AUTO_LOGIN_MS = 30000;
/* eClass SSO 중계 페이지를 받아 HR sso-proc 주소를 돌려준다. 없으면 kind:'eclass-login'(eClass 세션 없음), 못 받으면 'network' */
async function fetchHrSsoUrl(bridgeUrl) {
  let res, text = '';
  try { res = await fetch(bridgeUrl, { credentials: 'include', cache: 'no-store', redirect: 'follow' }); text = await res.text(); }
  catch (e) { const err = new Error('eClass SSO 중계 페이지를 받지 못했습니다: ' + String((e && e.message) || e)); err.kind = 'network'; throw err; }
  const m = text.match(KRX_HR_API.SSO_PROC_RE);
  if (m) return m[0].replace(/&amp;/g, '&');
  const err = new Error(`eClass 로그인이 풀려 HR 자동 로그인(SSO)을 못 했습니다 (중계 페이지 HTTP ${res.status}${res.redirected ? ' → ' + res.url : ''})`);
  err.kind = 'eclass-login'; throw err;
}
async function hrAutoLogin(hrUrl, tryCollect) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const fail = (kind, error, extra) => Object.assign({ ok: false, kind, error }, extra || {});
  if (KRX_HR_API.isSsoBridge(hrUrl)) {   // 1) 2) 탭 없이 백그라운드에서
    let proc = null;
    try { proc = await fetchHrSsoUrl(hrUrl); }
    catch (e) { if (e && e.kind === 'eclass-login') return fail(e.kind, e.message); }   // 네트워크 오류 등은 탭으로 다시 시도
    if (proc) {
      try { await fetch(proc, { credentials: 'include', cache: 'no-store', redirect: 'follow' }); } catch (e) {}
      try { return Object.assign(await tryCollect(), { autoLogin: 'fetch' }); }
      catch (e) { if (!(e && e.kind === 'login')) return fail(e.kind || 'error', String((e && e.message) || e)); }
    }
  }
  let tab = null, created = false;   // 3) 탭으로
  try {
    const open = await chrome.tabs.query({ url: ['https://hr.krs.co.kr/*'] });
    if (open && open.length) { tab = open[0]; await chrome.tabs.update(tab.id, { url: hrUrl }); }
    else { tab = await chrome.tabs.create({ url: hrUrl, active: false }); created = true; }
  } catch (e) { return fail('login', 'HR System 탭을 열지 못했습니다: ' + String((e && e.message) || e)); }
  const deadline = Date.now() + HR_AUTO_LOGIN_MS;
  let landed = false, lastErr = null;
  while (Date.now() < deadline) {
    await sleep(landed ? 2000 : 500);
    let t = null;
    try { t = await chrome.tabs.get(tab.id); } catch (e) { return fail('login', 'HR System 탭이 닫혀 자동 로그인을 끝내지 못했습니다'); }
    if (!landed) {   // SSO 가 eClass 를 거치는 동안은 기다리고, HR 로 돌아와 로딩이 끝나면 잠시 뒤 읽기 시작
      if (t.status !== 'complete' || !/^https:\/\/hr\.krs\.co\.kr\//i.test(String(t.url || ''))) continue;
      landed = true; await sleep(1500);
    }
    try {
      const r = await tryCollect();
      if (created) { try { await chrome.tabs.remove(tab.id); } catch (e) {} }
      return Object.assign(r, { autoLogin: 'tab' });
    } catch (e) { lastErr = e; if (!(e && e.kind === 'login')) break; }
  }
  const kind = (lastErr && lastErr.kind) || 'login';
  return fail(kind, kind === 'login' ? `HR System 자동 로그인이 되지 않았습니다${landed ? '' : ' (SSO 중계 페이지에서 HR 로 넘어가지 못함)'}` : String((lastErr && lastErr.message) || lastErr), { tabOpened: true });
}

let hrInflight = null;
async function collectHr(force, all) {
  if (hrInflight) return hrInflight;
  hrInflight = (async () => {
    const settings = await KRX_SETTINGS.load();
    const hr = Object.assign({}, KRX_SETTINGS.DEFAULTS.hr || {}, settings.hr || {});
    if (hr.enabled === false) return { ok: false, skipped: 'disabled' };
    const store = await chrome.storage.local.get(['hrPay', 'rndUser']);
    const cur = store.hrPay || {};
    const ttl = Math.max(1, KRX_FMT.num(settings.refreshMinutes) || 10) * 60000;
    if (!force && cur.ts && cur.source === 'api' && !(cur.status && (cur.status.loginRequired || cur.status.error)) && Date.now() - cur.ts < ttl) return { ok: false, skipped: 'fresh' };
    const u = store.rndUser || {};
    const empNo = [cur.empNo, u.empNo, u.userId, settings.myEmpNo].map((v) => String(v || '').trim()).find((v) => KRX_HR_API.EMP_RE.test(v)) || '';
    if (!empNo) return await requestHrCollect(force, all);   // 사번을 모름 → HR 탭(프로필에서 읽음)에 맡김
    await ensureHrRules();
    const tryCollect = async () => {
      KRX_HR_API.setBase(KRX_HR_API.HOME);
      const patch = await KRX_HR_API.collect({ empNo, known: cur.years || {}, years: [new Date().getFullYear()], force: !!all, page: 'background' });
      patch.status = { ts: Date.now(), ok: true, via: 'background' };
      const merged = await mergeHrPay(patch); await patchCacheHrPay(merged);
      return { ok: true, via: 'background', scan: patch.scan, grade: patch.grade || '', empNo, months: patch.lists.reduce((s, l) => s + l.total, 0) };
    };
    try { return await tryCollect(); }
    catch (e) {
      let kind = e && e.kind, msg = String((e && e.message) || e), tabOpened = false;
      if (kind === 'login' && hr.autoLogin !== false) {   // 로그인이 풀림 → eClass SSO 중계 주소(hr.url)로 자동 로그인 뒤 다시 읽기 (hrAutoLogin)
        const re = await hrAutoLogin(hr.url || KRX_HR_API.SSO_URL, tryCollect);
        if (re.ok) return re;
        kind = re.kind || kind; msg = re.error || msg; tabOpened = !!re.tabOpened;
      }
      const loginKind = kind === 'login' || kind === 'eclass-login';
      if (!loginKind) {   // 빈 응답(규칙 미적용)·네트워크·HTTP 오류 → HR 탭이 있으면 그쪽에서 (탭은 프로필의 사번으로 다시 시도)
        const viaTab = await requestHrCollect(force, all);
        if (viaTab.ok) return viaTab;
      }
      const status = { ts: Date.now(), error: msg, loginRequired: loginKind, eclassLogin: kind === 'eclass-login', tabOpened, via: 'background' };
      const merged = await mergeHrPay({ status }); await patchCacheHrPay(merged);
      return { ok: false, via: 'background', error: msg, loginRequired: status.loginRequired, eclassLogin: status.eclassLogin, tabOpened };
    }
  })().finally(() => { hrInflight = null; });
  return hrInflight;
}

/* HR 급여명세서 수집(content/hr-pay.js → lib/hr-api.js) 병합 → storage.local.hrPay
 * { ts(마지막 성공 수집), source:'api', page, empNo, name, dept, grade(P1~P4, HR 직원 정보의 gradeCode), gradeTs,
 *   years: { [연도]: { months: { [지급일자|내용]: { date, title, seq, total, detailTotal, mismatch, items:{소득명: 금액}, order, codes, ts } }, list: { ts, total, rows } } },
 *   scan: { ts, years, tried, done, failed, note }, status: { ts, ok | error, loginRequired, eclassLogin, tabOpened } }
 * API 는 한 해의 목록 전체를 주므로 목록은 통째로 교체하고 목록에 없는 달(예전 화면 읽기 잔재)은 지운다. 달은 key 로 덮어쓴다. 3년 넘은 연도는 정리 */
async function mergeHrPay(patch) {
  const cur = (await chrome.storage.local.get('hrPay')).hrPay || { years: {} };
  cur.years = cur.years || {};
  if (patch.lists || patch.months || patch.grade || patch.empNo) { cur.ts = Date.now(); if (patch.source) cur.source = patch.source; }
  if (patch.page) cur.page = patch.page;
  for (const k of ['empNo', 'name', 'dept', 'payGroupCode']) if (patch[k]) cur[k] = patch[k];
  if (patch.grade) { cur.grade = String(patch.grade).toUpperCase(); cur.gradeTs = Date.now(); }
  for (const l of patch.lists || []) {
    if (!l || !l.year) continue;
    const y = cur.years[l.year] = cur.years[l.year] || { months: {} };
    y.months = y.months || {};
    const rows = (l.rows || []).filter((r) => r && r.key).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const keys = new Set(rows.map((r) => r.key));
    for (const k of Object.keys(y.months)) if (!keys.has(k)) delete y.months[k];
    y.list = { ts: Date.now(), total: rows.length, rows };
  }
  for (const m of patch.months || []) {
    if (!m || !m.key || !m.year) continue;
    const y = cur.years[m.year] = cur.years[m.year] || { months: {} };
    y.months = y.months || {};
    y.months[m.key] = m;
  }
  if (patch.scan) cur.scan = patch.scan;
  if (patch.status) cur.status = patch.status;
  const thisYear = new Date().getFullYear();
  for (const k of Object.keys(cur.years)) if (Number(k) < thisYear - 2) delete cur.years[k];
  await chrome.storage.local.set({ hrPay: cur });
  return cur;
}
/* 패널 캐시의 hrPay 만 바꿔 넣어 eClass 패널·팝업이 바로 다시 그리게 한다 (R&D ERP 는 다시 조회하지 않음) */
async function patchCacheHrPay(hrPay) {
  const cache = await getCache();
  if (!cache) return;
  cache.hrPay = hrPay;
  await chrome.storage.local.set({ [CACHE_KEY]: cache });
}

chrome.runtime.onInstalled.addListener(() => {   // 설치/업데이트/재로드 시 이전 캐시를 버리고 새로 조회
  chrome.storage.local.remove('gitReloadPending').catch(() => {}); chrome.alarms.clear(GIT_RELOAD_ALARM).catch(() => {});   // 받기 뒤 기다리던 다시 불러오기는 이제 끝남
  KRX_GIT.reset().catch(() => {});   // 제목 줄 업데이트 단추의 받은 뒤 ✓(받기 완료 — 다시 불러오기 대기, storage.local.gitStatus.reload)를 지움 — 다시 올라왔으니 다음 조회에서 새로 확인 (lib/gitsync.js, 2026-10-23)
  chrome.storage.local.remove([CACHE_KEY, 'hrDiag'])
    .then(ensureHrRules)
    .then(injectBridgeIntoOpenErpTabs)
    .then(injectClaimHelperIntoOpenErpTabs)
    .then(injectHrIntoOpenTabs)
    .then(injectMailDragIntoOpenTabs)
    .then(() => { scheduleAlarm(); scanSchedule().catch(() => {}); refresh(true).catch(() => {}); });
  sitesGitMerge(false).catch(() => {});   // 깃 공유 가맹점(shared/fetch-sites.json) — 깃 받기 뒤 다시 불러오면 여기서 합쳐짐
  // 열려 있는 eClass 홈 탭은 옛 콘텐츠 스크립트가 남아 통신이 끊기므로 새로고침
  try {
    chrome.tabs.query({ url: ['https://eclass.krs.co.kr/eClassVer4/Home/Index*', 'https://eclass.krs.co.kr/eClassVer4/Home', 'https://eclass.krs.co.kr/eClassVer4/'] }, (tabs) => {
      if (chrome.runtime.lastError) return;
      for (const t of tabs || []) { try { chrome.tabs.reload(t.id); } catch (e) {} }
    });
  } catch (e) {}
});
chrome.runtime.onStartup.addListener(() => { ensureHrRules(); scheduleAlarm(); scanSchedule().catch(() => {}); getCache().then(updateBadge); helpAutoStart('startup').catch(() => {}); sitesGitMerge(false).catch(() => {}); });   // 브라우저를 켜면 Help 서버도 (없으면 · 실행기가 등록돼 있으면)

/* 툴바 아이콘 클릭 → 사이드 패널(기본, 0.8.5) 또는 팝업 창(설정 actionPopup). 둘 다 같은 popup/popup.html 이고 어디에 떴는지는 popup/mode.js 가 가린다.
 * manifest 에는 default_popup 을 두지 않는다(아이콘 클릭이 기본으로 팝업을 열지 않게). 워커가 뜰 때마다·설정이 바뀔 때마다 맞춘다:
 *   사이드 패널: action.setPopup('') + sidePanel.setPanelBehavior({ openPanelOnActionClick: true }) → 아이콘을 누르면 Chrome 이 사이드 패널을 열고 닫는다(토글)
 *   팝업 창: action.setPopup('popup/popup.html') + openPanelOnActionClick false. 팝업 제목 줄의 버튼(popup.js openSidePanel)·아이콘 우클릭 메뉴 "사이드 패널 열기"로는 여전히 사이드 패널을 연다
 * action.onClicked 는 팝업도 사이드 패널 동작도 걸려 있지 않을 때만 온다(이 설정을 맞추기 전 등) — 그때는 클릭(사용자 제스처) 안에서 바로 사이드 패널을 연다 */
async function applySidePanel() {
  let popup = false;
  try { popup = !!(await KRX_SETTINGS.load()).actionPopup; } catch (e) {}
  try { await chrome.action.setPopup({ popup: popup ? 'popup/popup.html' : '' }); } catch (e) {}
  try { if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: !popup }); } catch (e) {}
}
applySidePanel();
/* 확장 자신의 페이지를 브라우저 탭으로 연다 (메시지 openExtTab — 사업비 관리 [참여인력 변경] 단추, lib/staff-ui.js openTab: popup/popup.html#tab&page=staff&only=staff&prj=…&year=…).
 * 같은 경로(해시 앞)의 탭이 이미 있으면 새로 만들지 않고 그 탭의 주소를 바꿔(해시만 다르면 다시 읽지 않고 hashchange — popup.js applyHash) 앞으로 가져온다. 부른 쪽의 창에 있는 탭을 먼저, 없으면 아무 창의 것 */
async function openExtTab(url, sender) {
  const root = chrome.runtime.getURL('');
  if (!url || !url.startsWith(root)) return { ok: false, error: '확장 페이지만 열 수 있습니다' };
  // 같은 경로라도 only(staff 참여연구원 변경 · allow 연구수당 계산)가 다르면 다른 탭 — 둘을 나란히 열어 둘 수 있게(2026-10-21)
  const keyOf = (u) => { const [p, h] = String(u || '').split('#'); return `${p}|${new URLSearchParams(h || '').get('only') || ''}`; };
  const path = keyOf(url);
  let tabs = [];
  try { tabs = (await chrome.tabs.query({})).filter((t) => t.url && keyOf(t.url) === path); } catch (e) {}
  const win = sender && sender.tab && sender.tab.windowId != null ? sender.tab.windowId : null;
  const t = (win != null && tabs.find((x) => x.windowId === win)) || tabs[0] || null;
  if (t) {
    await chrome.tabs.update(t.id, { url, active: true });
    try { await chrome.windows.update(t.windowId, { focused: true }); } catch (e) {}
    return { ok: true, tabId: t.id, reused: true };
  }
  const opts = { url, active: true };
  if (win != null) opts.windowId = win;
  const made = await chrome.tabs.create(opts);
  return { ok: true, tabId: made.id, reused: false };
}
chrome.action.onClicked.addListener((tab) => {
  try { if (chrome.sidePanel && chrome.sidePanel.open && tab && tab.windowId != null) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {}); } catch (e) {}   // await 없이 먼저 — 제스처가 살아 있을 때
  applySidePanel();
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) { refresh(true).catch(() => {}); shareSync('alarm').catch(() => {}); collectPoll().catch(() => {}); } else if (a.name === GIT_RELOAD_ALARM) gitReloadIfPending().catch(() => {}); else if (a.name === SCAN_ALARM) scanTick('alarm').catch(() => {}); else if (a.name === LLM_ALARM) llmWatch().catch(() => {}); });   // gitReload: 받기 뒤 청구서 작성이 끝나기를 기다리는 확장 다시 불러오기   // 자동 갱신 때 공유 (Plus) 도 (켜져 있을 때만 실제 동작)

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KRX_SITES.KEY] && Date.now() - sitesSelfAt > 3000) {   // 자주 사용 가맹점을 고침(설정 페이지·패널 등록·찾아오기가 남긴 찾는 방법) → 공유 (Plus) 가맹점 파일도 4초 뒤 (마지막 결과만 바뀐 것·동기화가 받은 것은 빼고)
    const fp = (v) => JSON.stringify((Array.isArray(v) ? v : []).map((s) => [s && s.id, KRX_SITES.sharedOf(s || {})]));
    if (fp(changes[KRX_SITES.KEY].oldValue) !== fp(changes[KRX_SITES.KEY].newValue)) queueShareSync('edit');
  }
  if ((area === 'sync' || area === 'local') && changes.settings) {
    settingsGen++;   // 진행 중인 조회가 있으면 끝난 뒤 새 설정으로 한 번 더 돌게 함
    applySidePanel();   // 공유 (Plus) 의 폴더 캐시(shareFolder)는 설정 folder 와 견주어 쓰므로 여기서 지울 것이 없다 (shareCfg)
    chrome.storage.local.remove(CACHE_KEY).then(() => { scheduleAlarm(); refresh(true).catch(() => {}); });
    scanSchedule().catch(() => {});   // 스캔 확인을 켜고 끄거나 간격을 바꿈
  }
});

/* ----- 스캔 파일 이름 바꾸기 (2026-12-22 사용자 "근무시간중 한시간 간격으로 확인해서 새로운 스캔파일을 읽고 앞에 3페이지정도만 읽고 파일이름을 변경") -----
 * 파일을 읽고 이름을 바꾸는 일은 Help 서버(help-server/scan.js)가 하고, 여기는 언제 부를지만: 알람 scanTick(설정 scan.intervalMin, 기본 60분)마다 켜져 있고 근무시간(KRX_SCAN.inWorkHours)이면
 * POST /scan/run { folder, pattern, guide, max } — 서버는 바로 답하고 뒤에서 돈다. 결과 요약은 storage.local.scanStatus(설정 › 스캔이 보임). 서버가 없으면 자동 실행(helpAutoStart)을 한 번 시도하고 다음 차례에.
 * 설정 › 스캔의 [지금 확인](메시지 scanRun — 저장 전 칸 값 msg.scan)은 꺼져 있어도·근무시간 밖이어도 돈다. scanStatus · scanCancel 은 GET /scan · POST /scan/cancel 을 그대로 넘김 */
const SCAN_ALARM = 'scanTick';
async function scanSchedule() {
  const c = KRX_SCAN.cfgOf((await KRX_SETTINGS.load()).scan);
  const cur = await chrome.alarms.get(SCAN_ALARM);
  if (!c.enabled) { if (cur) await chrome.alarms.clear(SCAN_ALARM); return; }
  if (cur && cur.periodInMinutes === c.intervalMin) return;   // 그대로면 다시 만들지 않음(설정을 저장할 때마다 차례가 밀리지 않게)
  await chrome.alarms.create(SCAN_ALARM, { delayInMinutes: 1, periodInMinutes: c.intervalMin });
}
async function scanHelp(pathq, body) {
  const url = KRX_LLM.baseUrl(((await KRX_SETTINGS.load()).help || {}).url);
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15000);
  try {
    const res = await fetch(url + pathq, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal } : { cache: 'no-store', signal: ac.signal });
    let j = null; try { j = await res.json(); } catch (e) {}
    if (res.status === 404 && !(j && j.kind)) return { ok: false, kind: 'old', error: 'Help 서버가 이전 버전이라 스캔 이름 바꾸기가 없습니다 — 서버를 다시 띄우세요(제목 줄 서버 아이콘 · 설정 › LLM 설정 › 서버 다시 띄우기)' };
    return j && typeof j === 'object' ? j : { ok: false, error: `Help 서버 응답 ${res.status}` };
  } catch (e) { return { ok: false, kind: 'offline', error: `Help 서버에 연결할 수 없습니다 (${url}) — 서버를 띄우면 다음 확인 때 합니다` }; }
  finally { clearTimeout(t); }
}
async function scanTick(why, over) {
  const s = await KRX_SETTINGS.load();
  const raw = Object.assign({}, s.scan || {}, over || {});
  const c = KRX_SCAN.cfgOf(raw);
  if (why === 'alarm' && (!c.enabled || !KRX_SCAN.inWorkHours(raw))) return { ok: true, skipped: !c.enabled ? 'off' : 'hours' };
  const st = await KRX_LLM.probe((s.help || {}).url, false).catch(() => null);
  let r;
  if (!st || !st.ok) {
    if (why === 'alarm') helpAutoStart('scan').catch(() => {});
    r = { ok: false, kind: 'offline', error: (st && st.error) || 'Help 서버에 연결할 수 없습니다' };
  } else r = await scanHelp('/scan/run', { folder: c.folder, pattern: c.pattern, guide: c.guide, max: c.max, why });
  const out = { at: Date.now(), why, ok: !!r.ok, started: !!r.started, running: !!r.running, total: Number(r.total) || 0, left: Number(r.left) || 0, folder: String(r.folder || ''), error: r.ok ? '' : String(r.error || '') };
  try { await chrome.storage.local.set({ scanStatus: out }); } catch (e) {}
  return Object.assign({}, r, { status: out });
}

/* ----- 공유 (Plus) v2: 예상 비용(lib/plan.js) · 연구내용(lib/research.js) · 사업비(lib/staff.js — 예산 줄·참여인력) · 변경이력(lib/staff-ui.js shareChanges) · 과제 별칭(projectAliases) ↔ SharePoint(OneDrive) 공유 폴더의 **과제별 폴더**. 여기는 배선만 -----
 * 2026-10-18 사용자 결정으로 저장소가 원노트 페이지(KR_MS365_mcp MCP 서버 → Graph 직접 로그인)에서 폴더의 파일로 바뀌고("원노트 공유는 mcp 없어도 되긴하지? … mcp 없이 grph api 하지 않고 브라우저 토큰으로 하라고"), 같은 날 저녁 과제별 폴더·연차 파일로 다시 정해졌다:
 *   "onedrive 에 업무/shared 안에 과제별로 .. 약칭으로 없으면 jobid 없으면 임시번호. 이렇게 하고 여기에 넣자. 년차별로 1개 파일이고 1개 파일에서 변경사항이랑 다 관리했으면 좋겠어. 과제 정보랑 등등." → "참여연구원들에게 공유할 수 있게 설정까지 같이해줘 .. workspace 에도 경로주면 알아서 동기화"
 *   → "예상지출도 다 들어 가겠지? 이건 별도 파일에서 해도 되긴하는데 알아서 해줘"(연차에 걸치는 항목이 두 파일에 걸치지 않게 과제 폴더의 예상비용.json 하나).
 *   MCP 클라이언트(lib/mcp-client.js) · 원노트 페이지(lib/plus-onenote.js) · Microsoft 로그인(lib/ms-auth.js · lib/graph-onenote.js · lib/plus-connect.js) · KRS WORKSPACE 잇기(lib/ws-info.js)는 모두 걷어 냈다.
 * 폴더 트리: base(설정 plus.folder — 비면 내 OneDrive 문서/업무/shared: KRX_SP.resolveMyFolder(name) · 두 단 모두 없으면 만듦) / <과제 폴더 — 별칭 → Job Id(파일의 project.jobId, WORKSPACE 몫) → rERP 과제번호, KRX_PRJDOC.folderNameFor> / <n>차년도.json · 예상비용.json.
 *   폴더 이름은 표시용 — 과제는 파일 안의 project.prjNo 로 알아보고 storage.local.shareIndex = { [prjNo]: { base, folder, site, owner?, at } } 에 캐시한다(prjdoc-sync 가 돌려주는 state.index). 폴더 이름은 만들 때만 정하고 저절로 바꾸지 않는다(shareRename 으로 사용자가).
 *   받는 쪽(참여자)은 설정 없이도 "나와 공유"(discover) 의 폴더에서 내 참여 과제의 연차 파일을 찾아 대상에 넣는다 — 동료의 personal 사이트라 writer 는 사이트마다 따로(prjdoc-sync).
 * 역할 나눔: 저장소 접근 lib/sp-store.js(KRX_SP — 브라우저의 SharePoint 로그인 쿠키만. 읽기는 확장 출처 GET(credentials include), 쓰기·공유·링크는 작업 탭(최소화 창)에서 SharePoint REST — kr_ext_aip 방식. 2026-10-18 실측: 확장 출처 쓰기는 403) ·
 *   문서 모양·병합 lib/prjdoc.js(KRX_PRJDOC v2 — 연차 파일 { v:2, kind:'year', project, year, budget, staff, research, changes, updatedAt, updatedBy } · 예상 비용 파일 { v:2, kind:'plan', project, plan, … }, 칸마다 lib/plan-sync.js · research-sync.js · staff-sync.js 의 merge) ·
 *   과제별 차례 lib/prjdoc-sync.js(KRX_PRJDOC_SYNC.run — 대상 과제 = 내 참여 과제 ∪ 로컬 자료 ∪ base 폴더 ∪ 나와 공유 → 과제마다 폴더(없으면 책임자이거나 로컬 자료가 있을 때 만듦) → 연차마다 readFile → mergeYear → saveLocal 칸마다 → writer.modify, 예상비용.json 도 같은 식).
 * shareSync(reason, { prjNo? }): 한 번에 하나만. 진행 중이면 load/alarm 은 그 결과를 같이 받고, edit/manual(편집 큐·버튼·구름 아이콘)은 **끝난 뒤 한 번 더** 돈다(shareNext — 진행 중인 것은 loadLocal 을 이미 지나 그 편집을 모르므로; 기다리는 요청이 여럿이면 한 번으로 모으고 과제가 다르면 전체).
 *   load/alarm 은 마지막 성공 뒤 SHARE_SYNC_MIN_MS 안이면 건너뜀. prjNo 를 주면 그 과제만(구름/저장 아이콘 — prjdoc-sync 의 only).
 *   트리거: 패널·팝업을 열 때(load — lib/plan.js bind) · 편집 4초 뒤(planSyncQueue — plan.js · staff-ui.js · 설정의 연구개발계획서 칸) · 자동 갱신 알람(alarm) · 설정/팝업 버튼(manual) · 구름 아이콘(manual + prjNo). 메시지 이름은 옛 'planSync' · 'planSyncQueue' 그대로(패널·설정이 보냄).
 *   폴더를 **새로 만든** 과제가 있고 설정 shareWith 가 'participants' 면 그 과제의 참여인력(rtask_0008_t03_01_r001 의 EMP_NM — lib/staff.js rowsOfErp·byName, 내 이름 제외)에게 폴더를 편집 권한으로 공유하고 결과를 pages[prj].share 에 남긴다(shareFolderPeople 과 같은 길 —
 *   이름 겹침(ambiguous)·못 찾음(notFound)은 설정 페이지·사업비 관리의 [참여연구원에게 공유] 로 다시, 또는 OneDrive 에서 직접).
 *   결과 storage.local.shareState = { at, ok, reason, ms, base:{ path, viewUrl }, folder(= base, 호환), count(과제), files, written, pulled, errors, error?, kind?,
 *     pages:{ [prjNo]: { prjNo, title, folder(이름), folderUrl(보기 주소), planUrl(예상비용.json — 항목이 있을 때), webUrl(현재 연차 파일), owner?(남의 폴더면 주인), years, at, created, pulled, pushed, count, counts{ plan, research, staff, budget, changes }, remoteAt, remoteBy, share?{ shared, ambiguous, notFound, error? }, noFolder?, error?, kind? } } } —
 *   호환을 위해 planSyncState · researchSyncState · staffSyncState 에도 같은 것을 쓴다(lib/plan.js 아이콘 툴팁 · lib/staff-ui.js 공유 줄·변경이력 · lib/render.js · 설정 페이지가 읽는 키). 옛 캐시 plusPlanPages · plusResearchPages · plusStaffPages · plusSection 은 더 쓰지 않는다.
 *   kind 'auth'(이 브라우저에서 SharePoint 로그인 필요) · 'badurl'(폴더 주소 모양) · 'offline' · 'nofolder' · 'locked'(남이 체크아웃) · 'parse'(다른 판·깨진 파일 — 그 파일만 건너뜀) · 'http' · 'tab'(작업 탭) 은 KRX_SP.describe · prjdoc-sync 가 메시지와 함께 준다 — 팝업·설정이 그대로 보여 준다
 * shareProbe(msg): 설정 [연결 확인] — base 를 다시 풀고(msg.folder 가 있으면 저장 전 칸 값) 과제 폴더 목록(listFolders)과 "나와 공유" 의 폴더 수를 받아 본다. shareFolderCopy(msg): base(또는 prjNo 의 과제 폴더 · file 이면 예상비용.json)를 여는 주소를 클립보드에(오프스크린 문서).
 * shareFolderPeople(msg): 과제 폴더를 사람들(names — 없으면 참여인력 전부)에게 공유 → { share:{ shared, ambiguous, notFound } }. shareOrgLink(msg): 조직 내 편집 링크를 만들어 복사 → { ok, url, copied }. shareRename(msg): 과제 폴더 이름 바꾸기(선택 — shareIndex 도 고침).
 * 워커가 뜰 때 KRX_SP.sweepWorkers 로 지난 워커가 쓰기 도중 끝나 남긴 작업 창(최소화된 …/_api/web/currentuser?$select=Id)을 거둔다 — 아래 KRX_PREP_FETCH.resume 옆. 쿠키·다이제스트·피커 Key 값은 로그·상태에 찍지 않는다(이메일은 상태 표시에 쓴다) */
const SHARE_SYNC_MIN_MS = 60 * 1000;
const SHARE_BASE_NAME = '업무/shared';       // 설정 folder 가 비었을 때 내 OneDrive 문서 아래 밑폴더(두 단) — KRX_SP.resolveMyFolder 의 name (2026-10-18 저녁 사용자 "onedrive 에 업무/shared 안에 과제별로")
const SHARE_INDEX_KEY = 'shareIndex';         // { [prjNo]: { base, folder, site, owner?, at } } — 과제 → 폴더 캐시 (prjdoc-sync 가 돌려주는 state.index. 맞지 않으면 다시 훑는다)
const SHARE_CHANGES_KEY = 'shareChanges';     // { ['과제번호@연차']: [{ id, date, kind, item, before, after, reason, by, at, auto }] } — lib/staff-ui.js 가 적고 동기화가 연차 파일의 changes 칸과 합집합(id, at 차례, 최대 500)
const SHARE_PROJECTS_KEY = 'shareProjects';   // { [prjNo]: { jobId, io, start, end, note, … } } — 연차 파일 project 칸 가운데 rERP 가 모르는 것(KRS WORKSPACE 몫 — start·end 는 과제 **전체** 연구기간)을 보존·표시용으로 (rERP 가 아는 prjNm·rspr 는 R&D ERP 값이 늘 이김;
                                              //   rERP 과제 목록의 stDt/endDt 는 현재 **연차** 기간이라 project.start/end 로 보내지 않고 loadLocal 의 projects[].stDt/endDt 로만 — lib/prjdoc.js yearSpan 용)
const SHARE_EXEC_KEY = 'shareExec';           // { [prjNo]: { n(현재 연차), at(R&D ERP 를 조회한 때), by(조회한 사람), …집행 현황(lib/prjdoc.js normalizeExec) } } — 연차 파일 exec 칸에서 받은 과제집행비율 표(2026-12-04). R&D ERP 에 닿지 못해 마지막 결과를 보일 때 더 새로우면 그것으로(KRX_PRJDOC.overlayExec)
const SHARE_SUPPORT_KEY = 'projectSupport';   // { [prjNo]: { people:[{ name, role, ref }], at } } — 행정지원(과제마다, 연차 아님). 사업비 관리 참여인력 카드에서 고치고 연차 파일 project.support · supportAt 로 KRS WORKSPACE 와 **양쪽이** 맞춤(supportAt 큰 쪽 — 2026-10-19 사용자 "행정지원은 서로 변경 가능하고")
const SHARE_CHANGES_MAX = 500;
const SHARE_PART_SVC = 'rtask_0008_t03_01_r001';   // 과제정보 › 참여인력 — 자동 공유할 사람 이름 (lib/staff.js rowsOfErp · byName, lib/staff-ui.js 와 같은 조회)
const SHARE_SITES_PEOPLE_KEY = 'shareSitesPeople';   // { tried:[이름], at, scope(지난 대상 과제 지문), byPrj:{ [prjNo]: [이름] }(과제마다 찾은 참여인력), res:{ [이름]: 'shared'|'ambiguous'|'notFound'|'failed' }, last:{ shared, names, ambiguous, notFound, error?, at, manual?, prjNos } }
                                                      //   — 가맹점 파일 폴더(common)를 읽기로 공유해 준 사람(공유할 과제 plus.sitesScope 의 참여인력 — 하루에 한 번, 또는 공유할 과제가 바뀌면 새 사람만)
const SHARE_SITES_PEOPLE_MS = 24 * 3600000;
let shareInflight = null, shareNext = null, shareNextOpts = null, shareTimer = 0, sitesSelfAt = 0;
const spFetch = (u, o) => fetch(u, o);   // 서비스워커의 fetch 그대로 — credentials:'include' 는 저장소가 붙인다. 쿠키·다이제스트 값은 로그·결과 어디에도 찍지 않는다
const spIo = () => ({ fetch: spFetch, chrome });
/* 저장소 손잡이 — lib/prjdoc-sync.js 가 받는 store { listFiles, readFile, listFolders, sharedWithMe, openWriter, childCfg, … }. KRX_SP 함수에 fetch · chrome 을 여기서 넣어 prjdoc-sync 는 순수하게 둔다.
 *   그 밖의 KRX_SP 함수(childCfg · parseFolder · revive · fileUrl · folderUrl · describe …)는 그대로 넘긴다(순수 함수) */
const shareStore = Object.assign(Object.create(null), KRX_SP, {
  listFiles: (cfg, o) => KRX_SP.listFiles(cfg, Object.assign(spIo(), o || {})),
  readFile: (cfg, name, o) => KRX_SP.readFile(cfg, name, Object.assign(spIo(), o || {})),
  listFolders: (cfg, o) => KRX_SP.listFolders(cfg, Object.assign(spIo(), o || {})),
  sharedWithMe: (io, o) => KRX_SP.sharedWithMe(Object.assign(spIo(), io || {}), o || {}),
  openWriter: (cfg, o) => KRX_SP.openWriter(cfg, Object.assign(spIo(), o || {}))
});
const SHARE_MISSING = { off: '"공유 (Plus)" 체크(팝업 아래 줄 또는 설정 › 공유 (Plus))', items: '설정 › 공유 (Plus) 의 전체 공유(자주 사용 가맹점) 또는 과제별 공유(예상 비용 · 연구내용 · 사업비 · 변경이력) 가운데 하나 이상 체크', project: '설정 › 공유 (Plus) › 과제별 공유 › 공유할 과제에서 이 과제 체크' };
/* 무엇을 맞출지 — 설정 공유 (Plus) 탭의 체크. budget(예산 줄)은 사업비 체크와 함께, alias 는 늘 (prjdoc-sync 의 want) */
const shareWant = (p) => ({ plan: p.planSync !== false, exec: p.planSync !== false, research: p.researchSync !== false, staff: p.staffSync !== false, budget: p.staffSync !== false, changes: p.changesSync !== false, alias: true, support: true });   // exec: 과제집행비율 표(R&D ERP 자금현황)는 "예상 비용" 항목과 같이 — 같은 표의 두 몫   // 행정지원도 별칭처럼 늘
const shareDriveHost = (p) => String((p && p.driveHost) || '').trim() || KRX_SETTINGS.DEFAULTS.plus.driveHost;
const shareObj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
/* 예상 비용 파일 이름 — KRX_PRJDOC.planName(함수 또는 문자열), 없으면 기본 */
const sharePlanName = () => { try { const v = KRX_PRJDOC.planName; return String((typeof v === 'function' ? v() : v) || '예상비용.json'); } catch (e) { return '예상비용.json'; } };
/* cfg 의 파일 주소 — 캐시에서 온 cfg 는 함수가 없을 수 있어 KRX_SP.fileUrl 로 */
const shareFileUrl = (cfg, name) => (typeof cfg.fileUrl === 'function' ? cfg.fileUrl(name) : KRX_SP.fileUrl(cfg, name));
/* 오류 → { kind, message } — KRX_SP.describe 가 못 받는 것(일반 Error)도 kind 'error' 로 */
function describeShare(e) {
  try { const d = KRX_SP.describe(e); if (d && d.message) return { kind: String(d.kind || 'error'), message: String(d.message) }; } catch (x) {}
  return { kind: String((e && e.kind) || 'error'), message: String((e && e.message) || e) };
}
const shareFail = (kind, message) => ({ ok: false, kind, message, error: message });
const SHARE_NOFOLDER_MSG = '이 과제의 공유 폴더가 아직 없습니다 — 공유 (Plus) 를 켜고 지금 동기화하면 만듭니다(과제책임자 또는 이 과제의 자료가 있을 때)';
/* 설정 plus → base cfg(KRX_SP.parseFolder 결과 — origin · sitePath · folderPath · viewUrl · mine 과 함수 fileApi · fileUrl). storage.local.shareFolder 에 cfg 를 JSON 으로 캐시(함수는 빠짐)하고 거기에 input(설정 folder) · driveHost · baseName · at 를 붙여 둔다 —
 *   설정 folder·driveHost 가 같고 기본 밑폴더 이름도 같으면(v1 의 문서/RERP 캐시는 baseName 이 없어 다시 푼다) 네트워크 없이 KRX_SP.revive 로 함수를 되살려 쓴다. force(연결 확인)이거나 캐시가 맞지 않으면 다시 푼다:
 *   KRX_SP.resolveFolder — folder 가 비면 내 OneDrive 의 문서/업무/shared(resolveMyFolder(name), mine:true), 공유 링크면 redirect 를 따라가, 아니면 parseFolder. 실패(auth · badurl · offline …)는 kind 가 붙은 Error 그대로 던진다 */
async function shareCfg(p, force) {
  const input = String((p && p.folder) || '').trim();
  const driveHost = shareDriveHost(p);
  if (!force) {
    const c = (await chrome.storage.local.get('shareFolder')).shareFolder || null;
    if (c && c.origin && c.folderPath && c.input === input && c.driveHost === driveHost && c.baseName === SHARE_BASE_NAME) { try { return typeof KRX_SP.revive === 'function' ? KRX_SP.revive(c) : KRX_SP.parseFolder(c.url || shareFolderUrl(c)); } catch (e) {} }   // 캐시가 안 풀리면(모양이 바뀜) 다시 푼다
  }
  const cfg = await KRX_SP.resolveFolder(input, { fetch: spFetch, driveHost, name: SHARE_BASE_NAME });
  const cached = JSON.parse(JSON.stringify(Object.assign({}, cfg)));   // 함수를 뺀 cfg
  await chrome.storage.local.set({ shareFolder: Object.assign(cached, { input, driveHost, baseName: SHARE_BASE_NAME, url: cached.url || shareFolderUrl(cfg), path: cfg.folderPath, at: Date.now() }) });
  return cfg;
}
/* 폴더 주소(브라우저·parseFolder 가 받는 모양 — 설정 [주소 복사] · 캐시 url). KRX_SP.folderUrl: 칸마다 encodeURIComponent — encodeURI 는 폴더 이름의 '#' 을 두어 동료가 붙여 넣으면 fragment 로 잘려 상위 폴더로 풀렸다 */
const shareFolderUrl = (cfg) => (typeof KRX_SP.folderUrl === 'function' ? KRX_SP.folderUrl(cfg) : cfg.origin + String(cfg.folderPath || '').split('/').map(encodeURIComponent).join('/'));
/* 과제 폴더 cfg — shareIndex 항목({ base, folder, site })으로. base 가 cfg 꼴(JSON)이면 revive, 폴더 주소면 parseFolder, 서버 상대 경로면 site 의 origin 과 합쳐 parseFolder, 그 밖엔 설정 base. 항목이 없으면 null(폴더를 아직 모름) */
async function shareProjectCfg(prjNo, p, index) {
  const idx = shareObj(index || (await chrome.storage.local.get(SHARE_INDEX_KEY))[SHARE_INDEX_KEY]);
  const e = idx[String(prjNo || '')];
  if (!e || !e.folder) return null;
  let base = null;
  try {
    if (e.base && typeof e.base === 'object' && e.base.origin && e.base.folderPath) base = KRX_SP.revive(e.base);
    else if (typeof e.base === 'string' && /^https:\/\//i.test(e.base)) base = KRX_SP.parseFolder(e.base);
    else if (typeof e.base === 'string' && e.base.startsWith('/') && e.site) base = KRX_SP.parseFolder(new URL(e.site).origin + e.base.split('/').map(encodeURIComponent).join('/'));
  } catch (x) { base = null; }
  if (!base) base = await shareCfg(p, false);
  return typeof KRX_SP.childCfg === 'function' ? KRX_SP.childCfg(base, String(e.folder)) : KRX_SP.parseFolder(`${shareFolderUrl(base)}/${encodeURIComponent(String(e.folder))}`);
}
/* 변경이력 합집합 — id 로(같은 id 는 뒤 것이 칸을 덧씀), at 차례(같으면 date), 최대 SHARE_CHANGES_MAX(오래된 것부터 버림). lib/staff-ui.js appendChanges 와 같은 규칙 */
function shareMergeChanges(a, b) {
  const map = new Map();
  for (const c of (Array.isArray(a) ? a : []).concat(Array.isArray(b) ? b : [])) {
    if (!c || typeof c !== 'object' || !c.id) continue;
    const id = String(c.id);
    map.set(id, map.has(id) ? Object.assign({}, map.get(id), c) : c);
  }
  const out = Array.from(map.values()).sort((x, y) => ((Number(x.at) || 0) - (Number(y.at) || 0)) || String(x.date || '').localeCompare(String(y.date || '')));
  return out.length > SHARE_CHANGES_MAX ? out.slice(out.length - SHARE_CHANGES_MAX) : out;
}
/* prjdoc-sync 의 loadLocal — 로컬 자료를 한 번에. plan 은 lib/plan.js 저장소 모양 그대로({ plans, del }), staff 는 lib/staff.js normalizePlans · gcTomb 를 거친 것, research 는 researchPlans 맵, aliases · aliasesAt 는 projectAliases · projectAliasesAt,
 *   changes 는 shareChanges 맵('과제번호@연차' → []), projects 는 { [prjNo]: { prjNm, rspr, anl, stDt, endDt, start?, end?, jobId?, io?, note?, at? } } — 참여 과제 목록 + 패널 캐시(R&D ERP 값이 이김) + shareProjects(WORKSPACE 몫).
 *   stDt/endDt(RCH_ST_DT/RCH_END_DT, YYYYMMDD)는 R&D ERP 가 주는 **현재 연차** 기간이라(lib/rnd-api.js 가 ANL 이 가장 큰 행을 고름) 과제 전체 연구기간인 project.start/end 에 넣지 않는다 — 넣으면 연차가 바뀔 때마다 모든 연차 파일의 연구기간이 바뀌고
 *   두 rerp 사용자의 캐시 연차가 다르면 서로 번갈아 고친다(2026-10-18 검토). prjdoc 의 yearSpan(연차 기본 기간)에만 쓴다 */
async function shareLoadLocal() {
  const l = await chrome.storage.local.get([KRX_PLAN.KEY, KRX_PLAN.DKEY, KRX_STAFF.KEY, KRX_STAFF.DKEY, 'projectAliases', 'projectAliasesAt', SHARE_CHANGES_KEY, SHARE_PROJECTS_KEY, SHARE_SUPPORT_KEY, SHARE_EXEC_KEY, 'projectList', 'rndUser', CACHE_KEY]);
  const projects = {};
  for (const pr of ((l.projectList && l.projectList.projects) || []).concat(((l[CACHE_KEY] || {}).projects) || [])) {
    if (!pr || !pr.prjNo || projects[pr.prjNo]) continue;
    projects[pr.prjNo] = { prjNm: String(pr.prjNm || ''), rspr: String(pr.rspr || ''), anl: Number(pr.anl) || 0, stDt: String(pr.stDt || ''), endDt: String(pr.endDt || '') };
  }
  for (const [prj, x] of Object.entries(shareObj(l[SHARE_PROJECTS_KEY]))) {   // WORKSPACE 몫(jobId · io · note …)은 받은 그대로, rERP 가 아는 칸은 값이 있을 때만 rERP 것으로
    if (!x || typeof x !== 'object') continue;
    const merged = Object.assign({}, x);
    for (const [k, v] of Object.entries(projects[prj] || {})) if (v || merged[k] === undefined) merged[k] = v;
    projects[prj] = merged;
  }
  return {
    plan: { plans: shareObj(l[KRX_PLAN.KEY]), del: shareObj(l[KRX_PLAN.DKEY]) },
    research: await KRX_RESEARCH.load(),
    staff: { plans: KRX_STAFF.normalizePlans(l[KRX_STAFF.KEY]), del: KRX_STAFF.gcTomb(l[KRX_STAFF.DKEY]) },
    aliases: shareObj(l.projectAliases),
    aliasesAt: shareObj(l.projectAliasesAt),
    support: shareObj(l[SHARE_SUPPORT_KEY]),
    changes: shareObj(l[SHARE_CHANGES_KEY]),
    exec: shareLocalExec(l[CACHE_KEY], shareObj(l[SHARE_EXEC_KEY]), projects, String((l.rndUser || {}).userNm || '')),
    projects
  };
}
/* 과제집행비율 표(패널 캐시의 p.budget — R&D ERP 자금현황 + 미청구)를 과제마다 { n(현재 연차 — 그 연차 파일에만 실림), at(조회한 때), by, …표 } 로. 받아 둔 공유 값(shareExec)이 더 새로우면 그것.
 *   캐시가 남긴 결과(staleSince — ERP 에 닿지 못함)면 그 조회 시각, 공유 값으로 덮은 과제(budgetShared)는 그 값의 시각·사람 그대로(내가 조회한 것처럼 다시 올리지 않게). 연차를 모르면 싣지 않는다 */
function shareLocalExec(cache, stored, projects, who) {
  const out = {};
  for (const [prj, e] of Object.entries(stored)) if (e && typeof e === 'object' && Number(e.n) >= 1) out[prj] = e;
  const c = cache && typeof cache === 'object' && !cache.loginRequired ? cache : null;
  const asOf = c ? Number(c.staleSince || c.ts) || 0 : 0;
  for (const p of (c && Array.isArray(c.projects) ? c.projects : [])) {
    const b = p && p.budget;
    const n = Number((projects[p && p.prjNo] || {}).anl) || 0;
    if (!b || !Array.isArray(b.items) || !b.items.length || !(n >= 1) || !asOf) continue;
    const at = p.budgetShared ? Number(p.budgetShared.at) || 0 : asOf, by = p.budgetShared ? String(p.budgetShared.by || '') : who;
    if (out[p.prjNo] && Number(out[p.prjNo].at) >= at) continue;
    out[p.prjNo] = Object.assign({}, b, { n, at, by });
  }
  return out;
}
/* R&D ERP 에 닿지 못한 조회 결과(data)에 공유 폴더에서 받은 과제집행비율 표(execMap = shareExec)를 입힌다 — 그 밖의 결과는 그대로(같은 객체).
 *   마지막 결과를 남긴 중(error + staleSince)이면 그보다 새 공유 값의 과제만 바꾸고(overlayExec), 남길 결과도 없으면(처음 쓰는 PC · 로그인 필요 · 네트워크 오류로 과제가 비었음)
 *   공유 기록만으로 과제 목록을 만든다(execData — sharedOnly, staleSince = 가장 늦은 조회 시각). 로그인 필요는 그대로 두어 패널이 로그인 안내와 함께 보인다 */
function shareFromExec(data, execMap) {
  if (!data || !execMap) return data;
  if (data.error && data.staleSince && (data.projects || []).length) return KRX_PRJDOC.overlayExec(data, execMap);
  const down = data.loginRequired || ['network', 'down'].includes(data.errorKind);
  if (!down || (data.projects || []).length) return data;
  const x = KRX_PRJDOC.execData(execMap);
  if (!x) return data;
  return Object.assign({}, data, { projects: x.projects, projectCount: x.projects.length, sharedOnly: true, staleSince: x.at, downAt: data.downAt || data.ts });
}
/* 받아 둔 공유 집행 현황으로 패널 캐시를 덮는다 — R&D ERP 에 닿지 못한 결과를 보이는 중일 때만(shareFromExec). 패널은 storage 의 cache 변경을 듣고 다시 그린다 */
async function shareOverlayCache() {
  const l = await chrome.storage.local.get([CACHE_KEY, SHARE_EXEC_KEY]);
  const c = l[CACHE_KEY];
  if (!c) return;
  const o = shareFromExec(c.sharedOnly ? Object.assign({}, c, { projects: [] }) : c, shareObj(l[SHARE_EXEC_KEY]));
  if (o !== c && (o.projects || []).length) await chrome.storage.local.set({ [CACHE_KEY]: o });
}
/* prjdoc-sync 의 saveLocal(part, prj, data) — 그 과제 몫만 저장한다(다른 창이 같은 키의 다른 과제를 고치는 중일 수 있고, 백그라운드의 오래된 메모리로 덮지 않게 — lib/plan.js save 와 같은 까닭). data 의 모양은 느슨하게 받는다:
 *   'plan'     { plans, del } — plans 는 전체 맵({ prj: { key: [항목] } }) · 이 과제 몫({ key: [항목] }) · 또는 평면 목록 items. del 은 전체 묘비 맵({ id: { ts, prj } }) 또는 이 과제 몫 숫자 맵({ id: ts } — lib/plan-sync.js merge 가 주는 것; 빈 것도 이 과제 몫으로 봄)
 *   'research' 기록 목록(이 과제의 기록 — prjNo 가 없으면 prj 와 과제명으로 채움 · linkBy 는 'auto') · { recs, others? } · 또는 researchPlans 전체 맵(그 가운데 이 과제 것만).
 *              others({ id: rec } — KRX_PRJDOC.toLocalYear 가 주는, 로컬에서 **다른 과제**에 이어 둔 기록인데 이 파일에서 새 글을 받은 것)는 지금 저장소의 연결 칸(prjNo·prjNm·linkBy·src)을 지키며 글만 갈아 넣는다 — 안 넣으면 매 동기화마다 다시 "받은 것" 이 돼 받음 표시가 반복된다
 *   'staff'    { plans, del } — plans 는 전체 맵({ "과제@연차": 계획 }) 또는 계획 목록(이 과제 것만 반영), del 은 전체 또는 이 과제 몫({ "과제@연차": ts }). 예산 줄이 있는 계획은 budgetPay 를 그 줄에서 다시 셈한다(병합이 비춘 줄과 어긋난 옛 값 방어 — lib/staff-ui.js syncPay 와 같은 식)
 *   'budget'   { year, budget|rows:[{ name, plan, at?, by? }] } · { [연차 또는 '과제@연차']: 줄들 } · 연차 계획 통째({ plans }) — 그 연차 staffPlans 항목의 budget(·budgetPay)만 갈아 넣음(없으면 빈 계획을 만듦)
 *   'changes'  { year, changes|list } · { [연차 또는 '과제@연차']: [...] } — shareChanges 의 그 연차와 **합집합**(id, at 차례, 최대 500 — 덧붙이기만)
 *   'project'  { jobId?, io?, start?, end?, note?, … } — shareProjects[prj] 에 겹쳐 둠(표시·보존용 WORKSPACE 몫 — start·end 는 과제 전체 연구기간. rERP 가 아는 칸(prjNm·rspr)은 loadLocal 이 R&D ERP 값으로 되돌림)
 *   'alias'    별칭 문자열 또는 { alias, aliasAt } — projectAliases[prj](비면 지움) · projectAliasesAt[prj] */
async function shareSaveLocal(part, prj, data, names) {
  prj = String(prj || '');
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (part === 'plan') {
    const d = isObj(data) ? data : {};
    let plans = isObj(d.plans) ? d.plans : (Array.isArray(d.items) ? KRX_PLAN_SYNC.unflatten(d.items.map((it) => Object.assign({ prj }, it))) : {});
    if (Object.values(plans).some(Array.isArray)) plans = { [prj]: plans };   // 이 과제 몫({ key: [항목] })이 왔다
    let del = isObj(d.del) ? d.del : {};
    if (!Object.values(del).some(isObj)) {   // 이 과제 몫 숫자 맵(빈 것 포함) → 전체 묘비 맵에 되돌려 넣기 (다른 과제의 묘비는 그대로)
      const cur = (await chrome.storage.local.get(KRX_PLAN.DKEY))[KRX_PLAN.DKEY] || {};
      del = KRX_PLAN_SYNC.putBack({ plans: {}, del: isObj(cur) ? cur : {} }, prj, [], del).del;
    }
    await KRX_PLAN.save(plans, del, prj);
    return;
  }
  if (part === 'research') {
    const map = await KRX_RESEARCH.load();
    let recs = Array.isArray(data) ? data : (isObj(data) && Array.isArray(data.recs)) ? data.recs : null;
    if (!recs && isObj(data)) recs = Object.values(data).filter((r) => r && r.prjNo === prj);   // 전체 맵 — 이 과제 것만
    for (const [id, rec] of Object.entries(map)) if (rec && rec.prjNo === prj) delete map[id];   // 이 과제 몫을 통째로 바꿈
    for (const rec of recs || []) if (rec && rec.id) map[rec.id] = Object.assign({}, rec, rec.prjNo ? {} : { prjNo: prj, prjNm: rec.prjNm || (names && names[prj]) || '', linkBy: rec.linkBy || 'auto' });
    // 다른 과제에 이어 둔 기록의 새 글 — 연결 칸은 지금 저장소 것을 지킨다(그 사이 사용자가 다른 과제로 옮겼을 수 있음)
    const others = isObj(data) && isObj(data.others) ? data.others : {};
    for (const [id, rec] of Object.entries(others)) {
      const cur = map[id];
      if (!rec || !rec.id || !cur || !cur.prjNo || cur.prjNo === prj) continue;
      const keep = {};
      for (const k of ['prjNo', 'prjNm', 'linkBy', 'src']) if (cur[k] !== undefined) keep[k] = cur[k];
      map[id] = Object.assign({}, rec, keep);
    }
    await KRX_RESEARCH.save(map);
    return;
  }
  if (part === 'staff') {
    const d = isObj(data) ? data : {};
    const slice = (k) => String(k).split('@')[0] === prj;
    const s = await chrome.storage.local.get([KRX_STAFF.KEY, KRX_STAFF.DKEY]);
    const cur = KRX_STAFF.normalizePlans(s[KRX_STAFF.KEY]), curDel = KRX_STAFF.gcTomb(s[KRX_STAFF.DKEY]);
    for (const k of Object.keys(cur)) if (slice(k)) delete cur[k];
    const list = Array.isArray(d.plans) ? d.plans : Object.values(isObj(d.plans) ? d.plans : {});
    for (const p of list) {
      const e = KRX_STAFF.normalizePlanEntry(p);
      if (!e || e.prjNo !== prj || !(e.year >= 1)) continue;
      if (Array.isArray(e.budget) && e.budget.length) e.budgetPay = KRX_STAFF.budgetPayOf(e.budget);   // 예산 줄이 있으면 인건비 예산은 늘 그 줄에서 — 병합이 비춘 줄과 어긋난 옛 budgetPay 가 'budget' 저장 뒤의 'staff' 저장으로 되살아나지 않게
      cur[KRX_STAFF.planKey(e.prjNo, e.year)] = e;
    }
    for (const k of Object.keys(curDel)) if (slice(k)) delete curDel[k];
    for (const [k, v] of Object.entries(isObj(d.del) ? d.del : {})) if (slice(k)) curDel[k] = Number(v) || 0;
    await chrome.storage.local.set({ [KRX_STAFF.KEY]: cur, [KRX_STAFF.DKEY]: curDel });
    return;
  }
  if (part === 'budget') {
    const d = isObj(data) ? data : {};
    if (Array.isArray(d.plans) || isObj(d.plans)) return shareSaveLocal('staff', prj, d, names);   // 연차 계획 통째로 왔으면 사업비와 같이
    const byYear = {};
    const put = (y, rows) => { const yy = Number(String(y).split('@').pop()); if (yy >= 1 && Array.isArray(rows)) byYear[yy] = rows; };
    if (d.year >= 1 && Array.isArray(d.budget || d.rows)) put(d.year, d.budget || d.rows);
    else for (const [k, rows] of Object.entries(d)) put(k, rows);
    if (!Object.keys(byYear).length) return;
    const s = await chrome.storage.local.get(KRX_STAFF.KEY);
    const cur = KRX_STAFF.normalizePlans(s[KRX_STAFF.KEY]);
    for (const [y, rows] of Object.entries(byYear)) {
      const key = KRX_STAFF.planKey(prj, Number(y));
      const plan = cur[key] || KRX_STAFF.normalizePlanEntry({ prjNo: prj, year: Number(y), prjNm: (names && names[prj]) || '' }, key);
      plan.budget = KRX_STAFF.normalizeBudget(rows.map((r) => ({ name: r && r.name, plan: r && r.plan })));
      plan.budgetPay = KRX_STAFF.budgetPayOf(plan.budget);
      cur[key] = plan;
    }
    await chrome.storage.local.set({ [KRX_STAFF.KEY]: cur });
    return;
  }
  if (part === 'changes') {
    const byKey = {};
    const put = (y, list) => { const yy = Number(String(y).split('@').pop()); if (yy >= 1 && Array.isArray(list)) byKey[`${prj}@${yy}`] = list; };
    if (isObj(data) && data.year >= 1 && Array.isArray(data.changes || data.list)) put(data.year, data.changes || data.list);
    else if (isObj(data)) for (const [k, list] of Object.entries(data)) put(k, list);
    if (!Object.keys(byKey).length) return;   // 연차를 모르는 목록은 넣을 자리가 없다
    const cur = (await chrome.storage.local.get(SHARE_CHANGES_KEY))[SHARE_CHANGES_KEY];
    const all = Object.assign({}, shareObj(cur));
    for (const [k, list] of Object.entries(byKey)) all[k] = shareMergeChanges(all[k], list);
    await chrome.storage.local.set({ [SHARE_CHANGES_KEY]: all });
    return;
  }
  if (part === 'project') {
    if (!isObj(data)) return;
    const cur = (await chrome.storage.local.get(SHARE_PROJECTS_KEY))[SHARE_PROJECTS_KEY];
    const all = Object.assign({}, shareObj(cur));
    const keep = {};
    for (const [k, v] of Object.entries(data)) if (v !== undefined && v !== null && typeof v !== 'function') keep[k] = v;
    all[prj] = Object.assign({}, shareObj(all[prj]), keep);
    await chrome.storage.local.set({ [SHARE_PROJECTS_KEY]: all });
    return;
  }
  if (part === 'exec') {   // 과제집행비율 표 — { n, at, by, …집행 현황 } (prjdoc toLocalYear 의 exec 칸). 받으면 ERP 에 닿지 못하는 중인 패널 캐시도 덮는다
    const e = isObj(data) ? KRX_PRJDOC.normalizeExec(data) : null;
    if (!e || !(Number(data.n) >= 1)) return;
    const cur = (await chrome.storage.local.get(SHARE_EXEC_KEY))[SHARE_EXEC_KEY];
    const meta = { n: Number(data.n), prjNm: String(data.prjNm || (names && names[prj]) || ''), rspr: String(data.rspr || '') };   // 과제명·책임자 — 공유 기록만으로 과제를 그릴 때(execData)
    await chrome.storage.local.set({ [SHARE_EXEC_KEY]: Object.assign({}, shareObj(cur), { [prj]: Object.assign(meta, e) }) });
    try { await shareOverlayCache(); } catch (e2) {}
    return;
  }
  if (part === 'support') {   // 행정지원 — { people, at } (prjdoc toLocalYear 의 support 칸) 또는 사람 목록만(그러면 지금 시각). 빈 목록은 그 과제 칸을 지움
    const d = isObj(data) ? data : { people: data };
    const people = KRX_STAFF.normalizeSupport(d.people || d.support);
    const at = Number(d.at || d.supportAt) || (Array.isArray(data) ? Date.now() : 0);
    const cur = (await chrome.storage.local.get(SHARE_SUPPORT_KEY))[SHARE_SUPPORT_KEY];
    const all = Object.assign({}, shareObj(cur));
    if (people.length || at) all[prj] = { people, at }; else delete all[prj];
    await chrome.storage.local.set({ [SHARE_SUPPORT_KEY]: all });
    return;
  }
  if (part === 'alias') {
    const alias = String(isObj(data) ? (data.alias || '') : (data || '')).trim();
    const at = isObj(data) ? (Number(data.aliasAt) || 0) : Date.now();   // prjdoc 의 aliasAt 그대로(0 이면 시각 없음 — 지움), 문자열만 왔으면 지금
    const l = await chrome.storage.local.get(['projectAliases', 'projectAliasesAt']);
    const aliases = Object.assign({}, isObj(l.projectAliases) ? l.projectAliases : {}), ats = Object.assign({}, isObj(l.projectAliasesAt) ? l.projectAliasesAt : {});
    if (alias) aliases[prj] = alias; else delete aliases[prj];
    if (at) ats[prj] = at; else delete ats[prj];
    await chrome.storage.local.set({ projectAliases: aliases, projectAliasesAt: ats });
    return;
  }
  throw new Error(`모르는 저장 칸: ${part}`);
}
/* 내 이름들 — 패널 캐시 myNames + R&D ERP 로그인 이름 + 설정 myName (책임자 판정 · 자동 공유에서 나를 빼는 데) */
const shareMyNames = (cache, settings, who) => new Set(((cache && cache.myNames) || []).concat([who, settings && settings.myName]).map((x) => String(x || '').trim()).filter(Boolean));
/* 내가 책임자인 과제 — v1 planSync 와 같은 규칙(render.js isLead): 참여인력 역할에 "책임" 이 있거나 과제책임자 이름이 본인(참여인력 행 이름 · 설정/자동 감지 이름 · R&D ERP 로그인 이름)인 과제. 폴더를 새로 만들 수 있는 사람(prjdoc-sync 의 leadPrjNos) */
function shareLeadPrjNos(projects, cache, settings, who) {
  const myNames = shareMyNames(cache, settings, who);
  const lead = new Set();
  for (const x of (cache && cache.participation && cache.participation.items) || []) {
    if (/책임/.test(String(x.role || '')) || (x.rspr && (String(x.rspr).trim() === String(x.empNm || '').trim() || myNames.has(String(x.rspr).trim())))) lead.add(x.prjNo);
  }
  for (const pr of projects || []) if (pr && pr.prjNo && pr.rspr && myNames.has(String(pr.rspr).trim())) lead.add(pr.prjNo);
  return Array.from(lead).filter(Boolean);
}
/* 과제의 참여인력 이름(내 이름 제외) — R&D ERP 참여인력 조회(로그인이 풀려 있으면 kind 'login' Error) */
async function shareParticipantNames(prjNo, myNames) {
  const data = await KRX_API.call(SHARE_PART_SVC, { SEARCH_NM: '', SEARCH_GB: '1', PRJ_NO: String(prjNo) });
  const by = KRX_STAFF.byName(KRX_STAFF.rowsOfErp(data && data.INFO_REC));
  return Array.from(new Set(Object.values(by).map((h) => String(h.name || '').trim()).filter((n) => n && !myNames.has(n))));
}
/* writer.sharePeople 결과 → 상태에 남길 모양(피커 Key 같은 로그인 값은 싣지 않는다 — 이름·이메일·후보 표시 이름만) */
function shareResultOf(r, role) {
  const o = r && typeof r === 'object' ? r : {};
  const share = {
    shared: (Array.isArray(o.shared) ? o.shared : []).map((x) => ({ name: String((x && x.name) || ''), email: String((x && x.email) || '') })),
    ambiguous: (Array.isArray(o.ambiguous) ? o.ambiguous : []).map((x) => ({ name: String((x && x.name) || ''), candidates: (Array.isArray(x && x.candidates) ? x.candidates : []).slice(0, 10).map(String) })),
    notFound: (Array.isArray(o.notFound) ? o.notFound : []).map(String),
    role: role || 'edit', at: Date.now()
  };
  if (o.error) share.error = String(o.error);
  return share;
}
const shareResultText = (s) => `공유 ${s.shared.length}명${s.ambiguous.length ? ` · 이름 겹침 ${s.ambiguous.length}` : ''}${s.notFound.length ? ` · 못 찾음 ${s.notFound.length}` : ''}${s.error ? ` · 오류: ${s.error}` : ''}`;
/* 여러 과제 폴더를 사람들에게 공유 — jobs = [{ prjNo, cfg, names, pg(결과를 받을 pages 항목) }]. writer 는 **사이트마다** 하나(동료 폴더는 그 사람의 personal 사이트) */
async function sharePeopleJobs(jobs, role) {
  const bySite = new Map();
  for (const j of jobs) { const k = String((j.cfg && j.cfg.siteUrl) || ''); if (!bySite.has(k)) bySite.set(k, []); bySite.get(k).push(j); }
  for (const list of bySite.values()) {
    let w = null;
    try { w = await shareStore.openWriter(list[0].cfg); }
    catch (e) { const d = describeShare(e); for (const j of list) j.pg.share = Object.assign(shareResultOf(null, role), { error: d.message, kind: d.kind }); continue; }
    try {
      for (const j of list) {
        try { j.pg.share = shareResultOf(await w.sharePeople(j.cfg.folderPath, j.names, { role: role || 'edit' }), role); }
        catch (e) { const d = describeShare(e); j.pg.share = Object.assign(shareResultOf(null, role), { error: d.message, kind: d.kind }); }
      }
    } finally { try { await w.close(); } catch (e) {} }
  }
}
/* 동기화 결과의 pages 에 과제 폴더 주소(folderUrl) · 예상비용.json 주소(planUrl — 항목이 있을 때) · 주인(owner)을 shareIndex 로 채운다(prjdoc-sync 가 이미 넣었으면 그대로). 네트워크 없음 */
async function shareDecoratePages(state, p, index) {
  for (const [prj, pg] of Object.entries(state.pages || {})) {
    const e = index[prj];
    if (!pg || !e || !e.folder) continue;
    try {
      const cfg = await shareProjectCfg(prj, p, index);
      if (!cfg) continue;
      if (!pg.folder) pg.folder = String(e.folder);
      if (!pg.folderUrl) pg.folderUrl = cfg.viewUrl || shareFolderUrl(cfg);
      if (!pg.planUrl && (pg.planFile || (pg.counts && pg.counts.plan > 0))) pg.planUrl = shareFileUrl(cfg, sharePlanName());
      if (!pg.owner && e.owner) pg.owner = String(e.owner);
    } catch (x) {}
  }
}
/* 번호 이름 폴더를 약칭으로 (2026-10-22 사용자 "약어가 아니라 무슨 번호로 저장되어 있던데 … 여기 역할이 아닌가"): 폴더 이름은 만들 때 정해(약칭 → Job Id → 과제번호) 사용자가 지은 이름은 저절로 바꾸지 않지만,
 *   약칭이 없어 **과제번호나 Job Id 로 만든** 내 폴더(owner 없음)는 약칭이 생기면 다음 동기화 때 약칭으로 바꾼다(shareRename 과 같은 길 — 색인·pages 도 고침). 같은 이름의 다른 과제 폴더가 색인에 있으면 건너뛰고,
 *   SharePoint 가 거절하면(같은 이름의 폴더가 이미 있음 등) 결과를 pages[prj].renameError 에만 남긴다. 동료·KRS WORKSPACE 는 옛 경로가 nofolder 가 되면 나와 공유·폴더 목록을 다시 훑어 찾는다(prjdoc-sync ①②) */
async function shareAutoRename(state, aliases, index, pick) {
  const projects = shareObj((await chrome.storage.local.get(SHARE_PROJECTS_KEY))[SHARE_PROJECTS_KEY]);
  for (const [prj, e] of Object.entries(index)) {
    if (!e || e.owner || !e.folder || (pick && !pick.includes(prj))) continue;
    const pg = (state.pages || {})[prj];
    if (!pg || pg.error || pg.noFolder) continue;   // 이번에 맞춘 과제만
    const jobId = String((projects[prj] || {}).jobId || '').trim(), folder = String(e.folder);
    if (!(folder === prj || (jobId && folder === KRX_PRJDOC.folderNameFor({ jobId })))) continue;   // 번호로 만든 이름일 때만
    const want = String(KRX_PRJDOC.folderNameFor({ alias: aliases[prj] }) || '');
    if (!String(aliases[prj] || '').trim() || !want || want === folder) continue;
    if (Object.entries(index).some(([q, x]) => q !== prj && x && !x.owner && String(x.folder || '').toLowerCase() === want.toLowerCase())) continue;   // 그 이름은 다른 과제 폴더
    const r = await shareRename({ prjNo: prj, name: want }, index);
    if (r && r.ok && !r.unchanged) Object.assign(pg, { folder: r.name, folderUrl: r.folderUrl || '', planUrl: '', webUrl: '', renamedFrom: folder });
    else if (r && !r.ok) pg.renameError = String(r.message || '');
  }
}
/* 폴더를 **새로 만든** 과제(prjdoc-sync 의 state.created 목록 또는 pages[prj].folderCreated — pages[prj].created 는 "파일을 새로 만듦" 이라 쓰지 않는다: 있던 폴더에 다음 연차 파일이 생길 때마다 다시 공유하지 않게)의
 *   참여인력에게 자동 공유(편집) — 설정 shareWith 'participants'. 남의 폴더(owner)·오류 과제는 건너뛴다. 결과는 pages[prj].share */
async function shareAutoPeople(state, p, index, settings, who, cache) {
  const pages = Object.values(state.pages || {}).filter((pg) => pg && !pg.error && !pg.owner && index[pg.prjNo] && index[pg.prjNo].folder);
  const createdSet = new Set((Array.isArray(state.created) ? state.created : []).map(String));
  const made = pages.filter((pg) => pg.folderCreated === true || createdSet.has(String(pg.prjNo)));
  if (!made.length) return;
  const myNames = shareMyNames(cache, settings, who);
  const jobs = [];
  for (const pg of made) {
    try {
      const names = await shareParticipantNames(pg.prjNo, myNames);
      if (!names.length) { pg.share = Object.assign(shareResultOf(null, 'edit'), { note: '참여인력에 나 말고는 없음' }); continue; }
      const cfg = await shareProjectCfg(pg.prjNo, p, index);
      if (cfg) jobs.push({ prjNo: pg.prjNo, cfg, names, pg });
    } catch (e) { const d = describeShare(e); pg.share = Object.assign(shareResultOf(null, 'edit'), { error: d.message, kind: d.kind }); }
  }
  if (jobs.length) await sharePeopleJobs(jobs, 'edit');
}
/* shareState.pages[prjNo] 에 칸을 덧씀(공유 결과 · 폴더 이름) — 네 호환 키에 같이 */
async function sharePatchPage(prjNo, patch) {
  const st = (await chrome.storage.local.get('shareState')).shareState || { at: 0, ok: true, count: 0, written: 0, pulled: 0, errors: 0, pages: {} };
  st.pages = Object.assign({}, st.pages);
  st.pages[prjNo] = Object.assign({ prjNo, title: prjNo }, st.pages[prjNo] || {}, patch);
  await chrome.storage.local.set({ shareState: st, planSyncState: st, researchSyncState: st, staffSyncState: st });
  return st;
}
/* ----- 자주 사용 가맹점 공유 (2026-10-22 사용자 "shared/common 아래 두면 어떨까" → 가맹점.json · "동료와도 합침"): 밑폴더/common/가맹점.json — 차례 lib/sites-sync.js, 병합 lib/fetch-sites.js mergeShared -----
 * 로컬은 fetchSites(목록) + fetchSitesSync(지난 동기화의 지문·묘비). 받은 것을 저장할 때는 sitesSelfAt 을 찍어 위 storage.onChanged 가 다시 동기화를 걸지 않게 하고, 지워진 가맹점의 아이디·비밀번호(fetchCred)도 지운다.
 * 폴더를 새로 만들었거나 하루가 지났거나 공유할 과제(plus.sitesScope — 전체 / 고른 과제만)가 바뀌었으면 그 과제들의 참여인력(내 이름 제외 — 과제 폴더 자동 공유와 같은 조회)에게 common 폴더를 **읽기**로 공유한다(이미 해 본 이름은 건너뜀, 설정 shareWith 'none' 이면 안 함) —
 * 동료는 "나와 공유" 에서 그 폴더를 찾아 읽기만 하고 자기 파일은 자기 OneDrive 에 쓴다 */
async function sitesLoadLocal() {
  const l = await chrome.storage.local.get(KRX_SITES.SHARE_META);
  return { sites: await KRX_SITES.load(), meta: shareObj(l[KRX_SITES.SHARE_META]) };
}
async function sitesSaveLocal(d) {
  const out = { [KRX_SITES.SHARE_META]: shareObj(d && d.meta) };
  if (d && Array.isArray(d.sites)) {
    out[KRX_SITES.KEY] = d.sites;
    const ids = new Set(d.sites.map((s) => s && s.id));
    const cred = shareObj((await chrome.storage.local.get(KRX_SITES.CRED))[KRX_SITES.CRED]);
    if (Object.keys(cred).some((id) => !ids.has(id))) { const c = {}; for (const [id, v] of Object.entries(cred)) if (ids.has(id)) c[id] = v; out[KRX_SITES.CRED] = c; }
  }
  sitesSelfAt = Date.now();
  await chrome.storage.local.set(out);
}
/* 깃 공유 가맹점(저장소의 shared/fetch-sites.json — lib/fetch-sites.js gitDoc, 2026-12-02)을 로컬 목록에 합친다: 설치·업데이트(깃 받기 뒤 다시 불러오기 포함)·브라우저 시작·설정 페이지(sitesGitMerge 메시지).
 * 파일 글이 지난번에 합친 것과 같으면(storage.local.fetchSitesGitSeen) 건너뛴다 — 같은 파일로 내가 지운 가맹점을 묘비가 지난 뒤 되살리지 않게. force 면 다시 */
async function sitesGitMerge(force) {
  let text = '';
  try { const r = await fetch(chrome.runtime.getURL(KRX_SITES.GIT_FILE), { cache: 'no-store' }); if (!r.ok) return { ok: true, none: true }; text = await r.text(); }
  catch (e) { return { ok: true, none: true }; }
  const doc = KRX_SITES.parseShared(text);
  if (!doc) return { ok: false, error: `${KRX_SITES.GIT_FILE} 을 읽지 못했습니다(가맹점 파일 모양이 아님)` };
  const seen = `${text.length}:${Array.from(text).reduce((h, c) => ((h * 31 + c.codePointAt(0)) >>> 0), 7).toString(36)}`;   // 파일 글의 지문
  if (!force && (await chrome.storage.local.get(KRX_SITES.GIT_SEEN))[KRX_SITES.GIT_SEEN] === seen) return { ok: true, same: true, count: doc.sites.length };
  const who = String(((await chrome.storage.local.get('rndUser')).rndUser || {}).userNm || '');
  const l0 = await sitesLoadLocal();
  let r = KRX_SITES.mergeGit({ local: l0.sites, meta: l0.meta, doc, now: Date.now(), who });
  if (r.localChanged || r.metaChanged) {
    const l = await sitesLoadLocal();   // 저장 직전의 지금 목록으로 다시
    r = KRX_SITES.mergeGit({ local: l.sites, meta: l.meta, doc, now: Date.now(), who });
    if (r.localChanged || r.metaChanged) await sitesSaveLocal(r.localChanged ? { sites: r.sites, meta: r.meta } : { meta: r.meta });
  }
  await chrome.storage.local.set({ [KRX_SITES.GIT_SEEN]: seen });
  if (r.added || r.updated) console.log(`깃 공유 가맹점 합침: 새로 ${r.added} · 고침 ${r.updated}`);
  return { ok: true, count: doc.sites.length, added: r.added, updated: r.updated };
}
/* 깃 공유 구독 청구 틀(저장소의 shared/sub-claims.json — lib/sub-share.js, 2026-12-22): 그 가맹점의 틀 { type, use } | null. 구독 자동 청구(lib/sub-auto.js prefill)가
 * 이 카드로 청구한 적이 없는 구독 거래의 청구 준비 칸을 채울 때 읽는다 — 확장 폴더의 파일이라 깃 받기 뒤 바로 새 내용 */
async function subShared(site) {
  try {
    const r = await fetch(chrome.runtime.getURL(KRX_SUB_SHARE.FILE), { cache: 'no-store' });
    if (!r.ok) return null;
    const doc = KRX_SUB_SHARE.parse(await r.text());
    return doc ? KRX_SUB_SHARE.pick(doc.items, site) : null;
  } catch (e) { return null; }
}
/* 가맹점을 공유할 과제 (2026-10-22 사용자 "이거 과제별로 공유할 수 있게 해줘야지") — 설정 sitesScope 'pick' 이면 고른 과제(참여가 끝난 과제도 고른 대로), 'all' 이면 참여 과제(projectList) 모두 */
const sitesTargetPrjNos = (p, all) => KRX_SETTINGS.sitesPick(p) || Array.from(new Set((all || []).map(String).filter(Boolean)));
/* 과제들의 참여인력 이름(내 이름 제외) → { names(합친 것), byPrj:{ [prjNo]: [이름] } }. R&D ERP 로그인이 풀렸으면 shareParticipantNames 의 오류 그대로 */
async function sitesPeopleOf(prjNos, myNames) {
  const byPrj = {}, set = new Set();
  for (const prj of prjNos) { byPrj[prj] = await shareParticipantNames(prj, myNames); for (const n of byPrj[prj]) set.add(n); }
  return { names: Array.from(set), byPrj };
}
/* 공유 결과(shareResultOf 모양)를 기록에 — 해 본 이름(tried — 오류가 없을 때만, 이름 겹침·못 찾음도 다시 묻지 않음: 설정 › 공유 (Plus) 나 OneDrive 에서 직접) · 이름마다 결과(res — 설정 페이지가 과제마다 "공유 n/m명") · 마지막 결과(last) */
function sitesPeopleRecord(rec, names, share, extra) {
  const tried = new Set(Array.isArray(rec.tried) ? rec.tried : []), res = Object.assign({}, shareObj(rec.res));
  if (!share.error) {
    const norm = (x) => String(x || '').replace(/\s+/g, '');
    const amb = new Set(share.ambiguous.map((x) => norm(x.name))), nf = new Set(share.notFound.map(norm)), ok = new Set(share.shared.map((x) => norm(x.name)));
    for (const n of names) { tried.add(n); res[n] = amb.has(norm(n)) ? 'ambiguous' : nf.has(norm(n)) ? 'notFound' : ok.has(norm(n)) ? 'shared' : 'failed'; }
  }
  const last = Object.assign({ shared: share.shared.length, names: share.shared.map((x) => x.name), ambiguous: share.ambiguous.map((x) => x.name), notFound: share.notFound, error: share.error || '', at: Date.now() }, extra || {});
  return Object.assign({}, rec, { tried: Array.from(tried), res, last });
}
async function shareSitesPeople(st, cfg, p, settings, ctx) {
  if (p.shareWith === 'none' || !st || !st.ok || !st.exists || !ctx) return null;
  const rec = shareObj((await chrome.storage.local.get(SHARE_SITES_PEOPLE_KEY))[SHARE_SITES_PEOPLE_KEY]);
  const prjNos = sitesTargetPrjNos(p, ctx.myPrjNos), scope = prjNos.slice().sort().join('|');
  if (!st.created && rec.at && rec.scope === scope && Date.now() - rec.at < SHARE_SITES_PEOPLE_MS) return rec.last || null;   // 하루 안이고 공유할 과제도 그대로
  let found = { names: [], byPrj: {} };
  try { found = await sitesPeopleOf(prjNos, shareMyNames(ctx.cache, settings, ctx.who)); }
  catch (e) { await chrome.storage.local.set({ [SHARE_SITES_PEOPLE_KEY]: Object.assign({}, rec, { scope, at: Date.now() - SHARE_SITES_PEOPLE_MS + 3600000 }) }); return rec.last || null; }   // R&D ERP 로그인이 풀렸으면 한 시간 뒤 다시
  const tried = new Set(Array.isArray(rec.tried) ? rec.tried : []);
  const todo = found.names.filter((n) => !tried.has(n));
  let next = Object.assign({}, rec, { byPrj: Object.assign({}, shareObj(rec.byPrj), found.byPrj) });
  if (todo.length) {
    const holder = {};
    await sharePeopleJobs([{ prjNo: '', cfg, names: todo, pg: holder }], 'read');
    next = sitesPeopleRecord(next, todo, holder.share || shareResultOf(null, 'read'), { prjNos });
  }
  next.at = Date.now(); next.scope = scope;
  await chrome.storage.local.set({ [SHARE_SITES_PEOPLE_KEY]: next });
  return next.last || null;
}
/* 설정 › 자주 사용 가맹점 [동료에게 공유](2026-10-22 사용자 "폴더를 공유하는 기능도 추가되어 있겠지?" — 자동 공유는 shareWith 가 'none' 이면 돌지 않으므로 직접 누르는 길; 같은 날 "이거 과제별로 공유할 수 있게"):
 *   common 폴더를 **읽기**로 공유 — msg = { scope?('all' | 'pick' — 설정 페이지의 지금 라디오, 없으면 설정 sitesScope), prjNos?(scope 'pick' 일 때 지금 체크한 과제; 'all' 이면 참여 과제(projectList) 모두), names?(없으면 그 과제들의 참여인력, 내 이름 제외), byPrj?(dry 가 준 과제별 이름 — 기록용),
 *   dry?(사람 이름만 돌려줌 — 페이지가 확인을 받고 names 로 다시 보냄) } → { ok, names, byPrj, prjNos, share?, message } | { ok:false, kind, message }. 폴더가 아직 없으면 만든다. 결과는 shareSitesPeople 에(목록 아래 줄 · 과제별 줄이 보임), 해 본 이름은 자동 공유가 다시 묻지 않음 */
async function shareSitesFolder(msg) {
  msg = msg || {};
  const settings = await KRX_SETTINGS.load(), p = settings.plus || {};
  try {
    const l = await chrome.storage.local.get(['rndUser', 'projectList']);
    const all = ((l.projectList && l.projectList.projects) || []).map((pr) => pr && pr.prjNo);
    const scope = ['all', 'pick'].includes(msg.scope) ? msg.scope : (KRX_SETTINGS.sitesPick(p) ? 'pick' : 'all');
    const prjNos = scope === 'all' ? sitesTargetPrjNos({}, all) : Array.isArray(msg.prjNos) ? Array.from(new Set(msg.prjNos.map(String).filter(Boolean))) : sitesTargetPrjNos(p, all);
    if (!prjNos.length) return { ok: false, names: [], prjNos, message: scope === 'all' ? '참여 과제 목록이 아직 없습니다 — 일반 설정 › 과제 선택의 과제 목록 새로고침을 누르세요' : '공유할 과제를 고르지 않았습니다 — 공유 (Plus) › 전체 공유 › 공유할 과제에서 과제를 체크하세요' };
    let names = Array.isArray(msg.names) ? Array.from(new Set(msg.names.map((x) => String(x || '').trim()).filter(Boolean))) : null;
    let byPrj = shareObj(msg.byPrj);
    if (!names) {
      const found = await sitesPeopleOf(prjNos, shareMyNames(await getCache(), settings, String((l.rndUser || {}).userNm || settings.myName || '')));
      names = found.names; byPrj = found.byPrj;
    }
    if (!names.length) return { ok: false, names, byPrj, prjNos, message: '공유할 사람이 없습니다 — 고른 과제의 참여인력에 나 말고는 없음' };
    if (msg.dry) return { ok: true, dry: true, names, byPrj, prjNos };
    const cfg = KRX_SP.childCfg(await shareCfg(p, false), KRX_SITES.SHARE_DIR);
    let w = null, share;
    try {
      w = await shareStore.openWriter(cfg);
      if (typeof w.ensurePath === 'function') await w.ensurePath(cfg.folderPath);
      share = shareResultOf(await w.sharePeople(cfg.folderPath, names, { role: 'read' }), 'read');
    } finally { if (w) { try { await w.close(); } catch (e) {} } }
    const rec = shareObj((await chrome.storage.local.get(SHARE_SITES_PEOPLE_KEY))[SHARE_SITES_PEOPLE_KEY]);
    const next = sitesPeopleRecord(Object.assign({}, rec, { byPrj: Object.assign({}, shareObj(rec.byPrj), byPrj) }), names, share, { manual: true, prjNos });
    next.at = rec.at || Date.now();
    await chrome.storage.local.set({ [SHARE_SITES_PEOPLE_KEY]: next });
    return { ok: !share.error, names, byPrj, prjNos, share, message: shareResultText(share), error: share.error, kind: share.kind };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* 가맹점 파일 동기화 한 번 — 실패는 이 결과의 error · kind 로만(과제 동기화 결과와 따로). cfg 는 밑폴더(없으면 다시 품), store 는 과제 동기화와 나와 공유 목록을 나눠 쓰는 것 */
async function shareSitesSync(p, cfg, store, ctx, settings) {
  try {
    if (!cfg) cfg = await shareCfg(p, false);
    const who = String((ctx && ctx.who) || settings.myName || '');
    const st = await KRX_SITES_SYNC.run({ store, io: spIo(), base: cfg, driveHost: shareDriveHost(p), discover: p.discover !== false, who, now: Date.now(), loadLocal: sitesLoadLocal, saveLocal: sitesSaveLocal });
    if (st.ok) { try { st.people = await shareSitesPeople(st, KRX_SP.childCfg(cfg, KRX_SITES.SHARE_DIR), p, settings, ctx); } catch (e) {} }
    return st;
  } catch (e) { const d = describeShare(e); return { at: Date.now(), ok: false, error: d.message, kind: d.kind }; }
}
async function shareSync(reason, opts) {
  opts = opts || {};
  if (shareInflight) {
    if (reason === 'load' || reason === 'alarm') return shareInflight;   // 곧 끝날 결과로 충분
    // 편집 큐·버튼·구름 아이콘: 진행 중인 동기화는 loadLocal 을 이미 지나 이 편집을 모른다 → 끝난 뒤 한 번 더(기다리는 요청은 하나로 모음 — 과제가 다르면 전체, manual 이 하나라도 있으면 manual)
    if (shareNext) {
      if (shareNextOpts.prjNo && shareNextOpts.prjNo !== String(opts.prjNo || '')) shareNextOpts.prjNo = '';
      if (reason === 'manual') shareNextOpts.reason = 'manual';
      return shareNext;
    }
    shareNextOpts = { reason, prjNo: String(opts.prjNo || '') };
    const go = () => { const o = shareNextOpts; shareNext = null; shareNextOpts = null; return shareSync(o.reason, { prjNo: o.prjNo }); };
    shareNext = shareInflight.then(go, go);
    return shareNext;
  }
  shareInflight = (async () => {
    const settings = await KRX_SETTINGS.load();
    const p = settings.plus || {};
    const want = shareWant(p);
    const pick = KRX_SETTINGS.sharePick(p);   // 공유할 과제 — 고른 과제만이면 그 목록, 전체면 null (2026-10-22 사용자 "공유설정에 전체/과제별")
    const projOn = p.projectSync !== false && !(pick && !pick.length) && (want.plan || want.research || want.staff || want.changes), sitesOn = p.sitesSync !== false;   // 과제별 공유(과제 파일) · 전체 공유(common/가맹점.json — 과제와 따로)
    if (p.enabled && opts.prjNo && (p.projectSync === false || (pick && !pick.includes(String(opts.prjNo))))) return { ok: false, skipped: 'project', prjNo: String(opts.prjNo), missing: [SHARE_MISSING.project] };   // 구름 아이콘·편집 — 공유하지 않는 과제
    if (!p.enabled || !(projOn || sitesOn)) return { ok: false, skipped: 'off', missing: [!p.enabled && SHARE_MISSING.off, p.enabled && SHARE_MISSING.items].filter(Boolean) };
    const prev = (await chrome.storage.local.get('shareState')).shareState || null;
    if ((reason === 'load' || reason === 'alarm') && prev && prev.ok && Date.now() - prev.at < SHARE_SYNC_MIN_MS) return Object.assign({ skipped: 'recent' }, prev);
    const t0 = Date.now();
    let state, baseCfg = null, ctx = null, sharedMemo = null;
    const runStore = Object.assign(Object.create(shareStore), { sharedWithMe: (io, o) => (sharedMemo = sharedMemo || shareStore.sharedWithMe(io, o)) });   // 나와 공유 목록은 한 번 받아 과제·가맹점이 같이
    try {
      const l = await chrome.storage.local.get(['projectList', 'rndUser', 'projectAliases', SHARE_INDEX_KEY, 'shareSkip']);
      const cache = await getCache();
      const mine = (l.projectList && l.projectList.projects) || [];
      const projects = mine.concat((cache && cache.projects) || []);
      const names = {}, rsprs = {};   // 과제명 · 책임자: 참여 과제 목록 + 패널 캐시
      for (const pr of projects) if (pr && pr.prjNo) { if (pr.prjNm && !names[pr.prjNo]) names[pr.prjNo] = pr.prjNm; if (pr.rspr && !rsprs[pr.prjNo]) rsprs[pr.prjNo] = pr.rspr; }
      const myPrjNos = Array.from(new Set(mine.map((pr) => pr && pr.prjNo).filter(Boolean)));
      const who = String((l.rndUser || {}).userNm || settings.myName || '');
      const leadPrjNos = shareLeadPrjNos(projects, cache, settings, who);
      const index = shareObj(l[SHARE_INDEX_KEY]);
      const cfg = await shareCfg(p, false);   // 못 풀면(auth · badurl · offline) 아래 catch 가 kind 그대로 상태에 남겨 팝업·설정이 안내한다
      baseCfg = cfg; ctx = { cache, who, myPrjNos };
      const r = !projOn ? { state: {} } : await KRX_PRJDOC_SYNC.run({
        store: runStore, io: spIo(), base: cfg, cfg, driveHost: shareDriveHost(p), names, rsprs, myPrjNos, leadPrjNos, aliases: shareObj(l.projectAliases), index, skip: shareObj(l.shareSkip), discover: p.discover !== false,
        only: opts.prjNo || '', allow: pick, want, who, loadLocal: shareLoadLocal, saveLocal: (part, prj, data) => shareSaveLocal(part, prj, data, names), now: t0
      });
      const rs = (r && r.state) || {};
      state = Object.assign({ at: t0, ok: true, base: { path: cfg.folderPath, viewUrl: cfg.viewUrl || '' }, count: 0, files: 0, written: 0, pulled: 0, errors: 0, pages: {} }, rs, { reason, ms: Date.now() - t0 });
      if (!state.base || !state.base.path) state.base = { path: cfg.folderPath, viewUrl: cfg.viewUrl || '' };
      state.folder = state.folder && state.folder.path ? state.folder : state.base;   // 호환(팝업·옛 설정 페이지가 folder 를 읽음)
      const newIndex = rs.index && typeof rs.index === 'object' && !Array.isArray(rs.index) ? rs.index : index;   // run 이 돌려준 새 캐시(비어 있어도 그것) — 없으면 지난 것
      if (newIndex !== index) await chrome.storage.local.set({ [SHARE_INDEX_KEY]: newIndex });
      if (rs.skip) await chrome.storage.local.set({ shareSkip: rs.skip });   // 나와 공유에서 훑어 내 과제 폴더가 아니었던 폴더(이레 동안 다시 훑지 않음)
      delete state.index; delete state.skip;   // 캐시는 shareIndex · shareSkip 에 — 상태에는 두지 않는다
      await shareDecoratePages(state, p, newIndex);
      if (p.shareWith !== 'none') await shareAutoPeople(state, p, newIndex, settings, who, cache);
      if (projOn) await shareAutoRename(state, shareObj(l.projectAliases), newIndex, pick);   // 번호로 만든 내 과제 폴더 → 약칭이 생겼으면 약칭으로
      state.ms = Date.now() - t0;
    } catch (e) {
      const d = describeShare(e);
      state = { at: t0, ok: false, reason, error: d.message, kind: d.kind, ms: Date.now() - t0, base: (prev && prev.base) || null, folder: (prev && (prev.folder || prev.base)) || null, count: 0, written: 0, pulled: 0, errors: 1, pages: (prev && prev.pages) || {} };
      if (d.kind === 'badurl') { try { await chrome.storage.local.remove('shareFolder'); } catch (e2) {} }   // 캐시한 폴더 주소가 틀렸을 수 있다 — 다음에 다시 푼다
    }
    if ((opts.prjNo || !state.ok) && prev && prev.pages) state.pages = Object.assign({}, prev.pages, state.pages || {});   // 과제 하나만 돌렸거나 실패했으면(로그인 풀림 등 — run 이 ok:false 로 돌려줄 때도) 다른 과제·지난 결과는 남긴다 (툴팁이 과제별로 읽음, 오류는 error · kind 에)
    if (sitesOn && !opts.prjNo) state.sites = await shareSitesSync(p, baseCfg, runStore, ctx, settings);   // 가맹점 파일 — 결과는 따로(state.ok 에 섞지 않음). 과제 하나만 돌릴 때(구름 아이콘)는 지난 결과
    else if (prev && prev.sites) state.sites = prev.sites;
    await chrome.storage.local.set({ shareState: state, planSyncState: state, researchSyncState: state, staffSyncState: state });
    return state;
  })().finally(() => { shareInflight = null; });
  return shareInflight;
}
function queueShareSync(reason) { clearTimeout(shareTimer); shareTimer = setTimeout(() => { shareSync(reason || 'edit').catch(() => {}); }, 4000); }   // 그때 동기화가 진행 중이면 shareSync 가 끝난 뒤 한 번 더 돌게 잡아 둔다
/* 설정 페이지 [연결 확인] — base 를 다시 풀고(msg.folder 가 있으면 저장 전 칸 값으로) 과제 폴더 목록과 "나와 공유" 의 폴더를 받아 본다
 *   → { ok, folder:{ path, viewUrl, url }, folders:[{ name, path, itemCount, modified }], count(과제 폴더 수), exists(밑폴더 있음), mine(내 OneDrive 인지), shared(나와 공유의 폴더 수 — 경로와 상관없이. 과제 폴더인지는 동기화가 연차 파일로 알아봄), sharedFolders:[{ name, webUrl, ownerName }], sharedKnown(shareIndex 에 주인이 적힌 과제 수 — 지난 동기화가 찾은 것), message }
 *   실패 → { ok:false, kind, message, error } — 'auth' 면 이 브라우저에서 SharePoint(OneDrive) 로그인 필요(설정 페이지가 OneDrive 열기 링크로 안내), 'badurl' 이면 주소 모양(공유 링크 대신 폴더를 연 뒤 주소창의 주소) */
async function shareProbe(msg) {
  const p = Object.assign({}, (await KRX_SETTINGS.load()).plus || {});
  if (msg && msg.folder !== undefined && msg.folder !== null) p.folder = String(msg.folder);
  try {
    const cfg = await shareCfg(p, true);
    let folders = null;
    try { folders = await shareStore.listFolders(cfg); } catch (e) { if (!(e && e.kind === 'nofolder')) throw e; }
    let mine = !!cfg.mine || !String(p.folder || '').trim();   // 비워 두었으면 내 OneDrive(resolveMyFolder 가 mine:true). 붙여 넣은 주소면 내 OneDrive 와 사이트가 같은지 본다
    if (!mine) { try { const my = await KRX_SP.resolveMyFolder({ fetch: spFetch, driveHost: shareDriveHost(p), name: SHARE_BASE_NAME }); mine = my.origin === cfg.origin && String(my.sitePath || '').toLowerCase() === String(cfg.sitePath || '').toLowerCase(); } catch (e) {} }
    let shared = null;
    if (p.discover !== false) {
      try {
        shared = ((await shareStore.sharedWithMe({}, { driveHost: shareDriveHost(p) })) || []).filter((f) => f && f.folder).map((f) => ({ name: String(f.name || ''), webUrl: String(f.webUrl || ''), ownerName: String(f.ownerName || '') }));
      } catch (e) { shared = null; }
    }
    const index = shareObj((await chrome.storage.local.get(SHARE_INDEX_KEY))[SHARE_INDEX_KEY]);
    const sharedKnown = Object.values(index).filter((e) => e && e.owner).length;
    const list = (folders || []).map((f) => ({ name: String(f.name || ''), path: String(f.path || ''), itemCount: Number(f.itemCount) || 0, modified: String(f.modified || '') }));
    return { ok: true, folder: { path: cfg.folderPath, viewUrl: cfg.viewUrl || '', url: shareFolderUrl(cfg) }, folders: list, count: list.length, exists: folders !== null, mine, shared: shared ? shared.length : 0, sharedFolders: shared || [], sharedKnown,
      message: folders === null ? '밑폴더가 아직 없습니다 — 지금 동기화하면 만듭니다' : `연결됨 · 과제 폴더 ${list.length}개${shared !== null ? ` · 나와 공유 ${shared.length}개` : ''}${sharedKnown ? ` (그중 동기화 대상 ${sharedKnown}개)` : ''}` };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* 설정 › 공유 폴더 [폴더 선택] (2026-12-04 사용자 "이 링크 가지고.. 현재폴더가 없으면 선택할 수 있도록 해줘"): 폴더 하나를 열어 하위 폴더 목록을 준다 — 쓰지 않고 읽기만(확장 출처 GET, 브라우저 SharePoint 로그인).
 *   msg.url 이 있으면 그 폴더(parseFolder), 없으면 칸의 주소(msg.folder — 비면 설정 plus.folder; 공유 링크면 redirect 를 따라 풂)를 풀고, 그 폴더가 **없으면 있는 데까지 위로** 올라가 missing 에 없던 경로를 적는다.
 *   주소를 못 풀면(badurl — 지워진 링크 등) 내 OneDrive 문서함에서 시작하고 note 에 까닭. msg.roots 면 시작점 목록(내 OneDrive · 나와 공유의 폴더)도.
 *   → { ok, folder:{ path, url, viewUrl, name, root(문서함 뿌리) }, up(위 폴더 주소 | ''), crumbs:[{ name, path, url }], folders:[{ name, url, itemCount }], missing, note, roots?:[{ name, url, owner }] } | { ok:false, kind, message } */
async function shareBrowse(msg) {
  msg = msg || {};
  const p = (await KRX_SETTINGS.load()).plus || {};
  const driveHost = shareDriveHost(p), io = { fetch: spFetch };
  const myRoot = async () => { const my = await KRX_SP.resolveMyFolder({ fetch: spFetch, driveHost, name: SHARE_BASE_NAME }); const c = KRX_SP.parseFolder(my.origin + my.libPath.split('/').map(encodeURIComponent).join('/')); c.mine = true; return c; };
  try {
    let cfg = null, note = '', missing = '';
    if (msg.url) cfg = KRX_SP.parseFolder(String(msg.url));
    else {
      const input = String(msg.folder != null ? msg.folder : (p.folder || '')).trim();
      try { cfg = await KRX_SP.resolveFolder(input, { fetch: spFetch, driveHost, name: SHARE_BASE_NAME }); }
      catch (e) { if (e && (e.kind === 'auth' || e.kind === 'offline')) throw e; note = `${(e && e.message) || e} — 내 OneDrive 에서 고르세요`; }
      if (!cfg) cfg = await myRoot();
    }
    let folders = null, denied = null;
    for (let i = 0; i < 20 && folders === null; i++) {
      try { folders = await shareStore.listFolders(cfg, io); }
      catch (e) {
        // 없는 폴더는 보통 nofolder(Exists:false)지만 두 단 넘게 없는 경로는 SharePoint 가 403 을 준다(2026-12-04 실측) — 위로 올라가 보고, 위도 다 403 이면 그때 로그인 문제로
        if (!(e && (e.kind === 'nofolder' || e.kind === 'auth'))) throw e;
        if (e.kind === 'auth' && !denied) denied = e;
        if (!missing) missing = cfg.folderPath;
        const up = KRX_SP.parentCfg(cfg);
        if (!up) { if (denied) throw denied; folders = []; break; }
        cfg = up;
      }
    }
    if (missing && denied) note = [note, '현재 폴더가 없거나 볼 권한이 없습니다'].filter(Boolean).join(' · ');
    const up = KRX_SP.parentCfg(cfg);
    const out = { ok: true, folder: { path: cfg.folderPath, url: shareFolderUrl(cfg), viewUrl: cfg.viewUrl || '', name: cfg.name || '', root: cfg.folderPath === cfg.libPath }, up: up ? up.url : '',
      crumbs: KRX_SP.crumbs(cfg), folders: (folders || []).map((f) => ({ name: String(f.name || ''), url: cfg.origin + String(f.path || '').split('/').map(encodeURIComponent).join('/'), itemCount: Number(f.itemCount) || 0 })).sort((a, b) => a.name.localeCompare(b.name, 'ko')),
      missing, note };
    if (msg.roots) {
      const roots = [];
      try { const r = await myRoot(); roots.push({ name: '내 OneDrive', url: shareFolderUrl(r), owner: '' }); } catch (e) {}
      const lib = KRX_SP.crumbs(cfg)[0];   // 내 OneDrive 를 못 찾았거나(me/drive 403 — 테넌트 정책) 다른 문서함이면 지금 연 폴더의 문서함 뿌리도
      if (lib && !roots.some((x) => x.url === lib.url)) roots.push({ name: cfg.personal ? `OneDrive 문서 (${cfg.sitePath.split('/').pop()})` : `문서함 ${lib.name} (${cfg.sitePath.split('/').pop()})`, url: lib.url, owner: '' });
      try {
        for (const f of (await shareStore.sharedWithMe({}, { driveHost })) || []) if (f && f.folder && f.cfg && roots.length < 60) roots.push({ name: String(f.name || ''), url: shareFolderUrl(f.cfg), owner: String(f.ownerName || '') });
      } catch (e) {}
      out.roots = roots;
    }
    return out;
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* 클립보드 쓰기: 서비스워커는 클립보드에 못 쓰므로 오프스크린 문서(offscreen/offscreen.html, reason CLIPBOARD)를 띄워 execCommand('copy') 로 쓴다.
 * 패널의 주소 복사가 폴더를 푸느라 몇 초 걸리면 콘텐츠스크립트의 클릭 권한(transient activation)이 끝나 직접 못 쓰기 때문 */
async function clipboardWrite(text) {
  try {
    const url = chrome.runtime.getURL('offscreen/offscreen.html');
    const has = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
    if (!has.length) await chrome.offscreen.createDocument({ url: 'offscreen/offscreen.html', reasons: ['CLIPBOARD'], justification: '공유 (Plus): 공유 폴더 주소·링크를 클립보드에 복사' });
    const r = await chrome.runtime.sendMessage({ type: 'offscreenCopy', text });
    try { await chrome.offscreen.closeDocument(); } catch (e) {}
    return !!(r && r.ok);
  } catch (e) { return false; }
}
/* 패널 ⬆(plan-export) · 사업비 관리 · 설정 [주소 복사]: 주소를 클립보드에 복사한다 — prjNo 가 있고 그 과제 폴더를 알면 과제 폴더 보기 주소(msg.file 이면 예상비용.json 주소), 아니면 base 를 여는 주소(viewUrl — 없으면 폴더 주소). 공유 (Plus) 가 꺼져 있어도 복사해 준다
 *   → { ok, copied, url, what('project' | 'base'), prjNo, folder:{ path, viewUrl } } | { ok:false, kind, message, error }. 옛 메시지 이름 'planExport' 도 여기로 */
async function shareFolderCopy(msg) {
  const p = (await KRX_SETTINGS.load()).plus || {};
  try {
    const prj = msg && msg.prjNo ? String(msg.prjNo) : '';
    let cfg = prj ? await shareProjectCfg(prj, p) : null, what = cfg ? 'project' : 'base';
    if (!cfg) cfg = await shareCfg(p, false);
    const url = (what === 'project' && msg.file) ? shareFileUrl(cfg, sharePlanName()) : (cfg.viewUrl || shareFolderUrl(cfg));
    const copied = await clipboardWrite(url);
    return { ok: true, copied, url, what, prjNo: prj, folder: { path: cfg.folderPath, viewUrl: cfg.viewUrl || '' } };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* 사업비 관리 [참여연구원에게 공유] · 설정 페이지: 과제 폴더를 사람들에게 공유 — msg = { prjNo, names?(없으면 참여인력 전부, 내 이름 제외), role?('edit' 기본 | 'read') }
 *   → { ok, prjNo, folder(이름), share:{ shared:[{ name, email }], ambiguous:[{ name, candidates }], notFound:[name], error? }, message } | { ok:false, kind, message, error }. 결과는 shareState.pages[prjNo].share 에도 남긴다 */
async function shareFolderPeople(msg) {
  const settings = await KRX_SETTINGS.load(), p = settings.plus || {};
  const prjNo = String((msg && msg.prjNo) || '').trim();
  if (!prjNo) return shareFail('error', '과제번호가 없습니다');
  try {
    const index = shareObj((await chrome.storage.local.get(SHARE_INDEX_KEY))[SHARE_INDEX_KEY]);
    const cfg = await shareProjectCfg(prjNo, p, index);
    if (!cfg) return shareFail('nofolder', SHARE_NOFOLDER_MSG);
    const role = msg && msg.role === 'read' ? 'read' : 'edit';
    const l = await chrome.storage.local.get('rndUser');
    const cache = await getCache();
    const myNames = shareMyNames(cache, settings, String((l.rndUser || {}).userNm || settings.myName || ''));
    const names = Array.isArray(msg.names) && msg.names.length
      ? Array.from(new Set(msg.names.map((s) => String(s || '').trim()).filter(Boolean)))
      : await shareParticipantNames(prjNo, myNames);
    const folder = String(index[prjNo].folder || '');
    if (!names.length) {
      const share = Object.assign(shareResultOf(null, role), { note: '참여인력에 나 말고는 없음' });
      await sharePatchPage(prjNo, { share });
      return { ok: true, prjNo, folder, share, message: '공유할 사람이 없습니다 — 참여인력에 나 말고는 없음' };
    }
    const pg = {};
    await sharePeopleJobs([{ prjNo, cfg, names, pg }], role);
    const share = pg.share || shareResultOf(null, role);
    await sharePatchPage(prjNo, { share, folder });
    return { ok: !share.error, prjNo, folder, share, message: shareResultText(share), error: share.error, kind: share.kind };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* 사업비 관리 [링크 복사] · 설정 [조직 내 링크 만들기·복사]: 조직 내 편집 링크(linkKind OrganizationEdit)를 만들어 클립보드에 — msg = { prjNo?(없으면 base), edit?(false 면 읽기) } → { ok, url, copied, prjNo, folder:{ path, viewUrl } } | { ok:false, kind, message, error } */
async function shareOrgLink(msg) {
  const p = (await KRX_SETTINGS.load()).plus || {};
  try {
    const prjNo = String((msg && msg.prjNo) || '').trim();
    const cfg = prjNo ? await shareProjectCfg(prjNo, p) : await shareCfg(p, false);
    if (!cfg) return shareFail('nofolder', SHARE_NOFOLDER_MSG);
    const w = await shareStore.openWriter(cfg);
    let r;
    try { r = await w.orgLink(cfg.folderPath, { edit: !(msg && msg.edit === false) }); } finally { try { await w.close(); } catch (e) {} }
    const url = String((r && r.url) || '');
    if (!url) throw Object.assign(new Error(`공유 링크를 받지 못했습니다${r && r.error ? ` — ${r.error}` : ''}`), { kind: 'http' });
    const copied = await clipboardWrite(url);
    return { ok: true, url, copied, prjNo, folder: { path: cfg.folderPath, viewUrl: cfg.viewUrl || '' } };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* 과제 폴더 이름 바꾸기(선택) — msg = { prjNo, name } → { ok, prjNo, name, unchanged? }. 이름은 KRX_PRJDOC.folderNameFor 규칙(파일 이름에 못 쓰는 글자 제거 · 60자)으로 다듬고, shareIndex 의 folder·path·url 을 rename 결과로 고친다
 *   (path·url 을 옛 경로로 두면 다음 동기화가 그 색인을 믿고 옛 경로를 nofolder 로 보아 — 동료 폴더면 색인을 버리고 다시 훑고, 내 base 면 매번 다시 훑는다; 2026-10-18 검토) */
async function shareRename(msg, index0) {   // index0: 동기화 중 자동 이름 바꾸기(shareAutoRename)가 넘기는 새 색인 — 고친 것을 그 객체에도
  const p = (await KRX_SETTINGS.load()).plus || {};
  const prjNo = String((msg && msg.prjNo) || '').trim(), name = String((msg && msg.name) || '').trim();
  if (!prjNo || !name) return shareFail('error', '과제번호와 새 폴더 이름이 필요합니다');
  try {
    const index = index0 || shareObj((await chrome.storage.local.get(SHARE_INDEX_KEY))[SHARE_INDEX_KEY]);
    const cfg = await shareProjectCfg(prjNo, p, index);
    if (!cfg) return shareFail('nofolder', SHARE_NOFOLDER_MSG);
    const clean = typeof KRX_PRJDOC.folderNameFor === 'function' ? String(KRX_PRJDOC.folderNameFor({ alias: name, prjNo }) || '') : name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 60);
    if (!clean) return shareFail('badurl', '폴더 이름에 쓸 수 있는 글자가 없습니다');
    if (clean === String(index[prjNo].folder || '')) return { ok: true, prjNo, name: clean, unchanged: true };
    const w = await shareStore.openWriter(cfg);
    let r;
    try { r = await w.rename(cfg.folderPath, clean); } finally { try { await w.close(); } catch (e) {} }
    const newPath = String((r && r.path) || `${String(cfg.folderPath).replace(/\/[^/]*$/, '')}/${clean}`);
    const newCfg = (() => { try { return KRX_SP.parseFolder(String((r && r.url) || `${cfg.origin}${newPath.split('/').map(encodeURIComponent).join('/')}`)); } catch (e) { return null; } })();
    index[prjNo] = Object.assign({}, index[prjNo], { folder: clean, path: newPath, url: String((r && r.url) || (newCfg ? shareFolderUrl(newCfg) : '')), at: Date.now() });
    await chrome.storage.local.set({ [SHARE_INDEX_KEY]: index });
    await sharePatchPage(prjNo, { folder: clean, folderUrl: newCfg ? (newCfg.viewUrl || shareFolderUrl(newCfg)) : '', planUrl: '', webUrl: '' });
    return { ok: true, prjNo, name: clean, path: newPath, folderUrl: newCfg ? (newCfg.viewUrl || shareFolderUrl(newCfg)) : '' };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}

/* ----- 참여연구원 자료 요청(0.8.9, 2026-10-20 사용자 "참여연구원 변경에서 참여연구자들에게 sharepoint 로 자료 수집을 위한 웹링크를 팀즈로 보내고 거기에 응답하면 데이터를 취합하는 시스템 … 문창재, 김거화 이런게.. 팀즈랑 연동이 잘되어야" — lib/collect.js KRX_COLLECT) -----
 * 내 OneDrive(personal 사이트 — 밑폴더 설정과 상관없이 늘 내 사이트: 응답자에게 개별 공유하므로)에 응답 **목록**(SharePoint List, KRX_SP writer.createList — 칸은 KRX_COLLECT.FIELDS, 응답자는 자기 항목만)을 만들고 참여연구원에게 **편집** 공유한다(writer.sharePeople — 폴더 공유와 같은 길, 피커에 이메일을 넘김).
 * 이름 → 이메일은 탭에서 적은 것 → eClass 직원검색(collectEclass — KRX_COLLECT.membersOf · pickMember, <아이디>@krs.co.kr; 동명이인은 ambiguous + 후보 → 탭의 선택 상자; 2026-10-20 사용자 "eclass 에서 조회 해서 메일 갖어오면 되는데" · "@krs.co.kr 이것만 해주고 동명 2인이면 선택할 수 있게") → 캐시(storage.local.peopleEmails — 찾은 것 · 탭에서 적은 것)로 푼다. 둘 다 없으면 notFound(외부 참여자는 이메일 칸에 직접). SharePoint 사람 찾기(KRX_SP.findPeople)는 같은 한글 이름의 gmail 게스트 계정을 고른 일로 더는 쓰지 않는다. 팀즈 딥 링크(users=이메일 · message=글)는 탭(lib/staff-ui.js collectSection)이 만들어 여니 여기는 네트워크 없는 일이 없다.
 * collectCreate(msg = { prjNo, year, no?(같은 과제·연차의 몇 번째 요청 — 저장 키 "과제번호@연차#no", 기본 1; 모든 collect* 가 받음), names[], ask?['Rate'|'Monthly'|'Allowance'], alias?, prjNm?, from?, to?, title? }) → { ok, req, existed, warnings } | { ok:false, kind, message, error } — 이미 요청이 있으면 같은 제목의 목록을 다시 쓰고(createList 가 existed) 새 이름만 더해 공유. ask 는 탭에서 고른 칸(KRX_COLLECT.askOf — 없으면 이전 요청의 것, 기본 참여율·월급여).
 * collectShare(msg = { prjNo, year, people?:[{ name, email }] }) → 이메일을 다시 풀거나 탭에서 적은 이메일로 공유(공유된 사람은 건너뜀) → { ok, req }. collectFetch(msg = { prjNo, year }) → 목록 항목(KRX_SP.listItems) → req.responses(KRX_COLLECT.responsesOfItems) → { ok, req, count }. collectPoll() — 자동 갱신(onAlarm)마다 KRX_COLLECT.needsPoll 인 요청(보낸 지 14일 안 · 회신 없는 사람이 있음 · 못 읽은 지 1시간이 지남)을 차례로 collectFetch — 탭은 storage.onChanged 로 다시 그린다(2026-10-20 사용자 "이거 보내면 결과를 이 웹으로 갖어오게 해줘").
 * collectRemove(msg = { prjNo, year, recycle }) → 요청을 지우고(recycle 이면 목록도 재활용통) → { ok, removed, recycled, warning? }. 저장은 storage.local.staffCollect["과제번호@연차"](KRX_COLLECT.put — 그 키만). 응답(월급여 등)은 이 브라우저에만 남는다. 쿠키·다이제스트는 어디에도 남기지 않는다 */
const collectFieldNames = (req) => KRX_COLLECT.fieldsOf(req && req.ask).map((f) => f.name);   // 그 요청이 만든 칸만 — 없는 칸을 $select 하면 400
const collectYear = (msg) => (Number(msg && msg.year) >= 1 ? Math.floor(Number(msg.year)) : 1);
const collectNo = (msg) => (Number(msg && msg.no) >= 1 ? Math.floor(Number(msg.no)) : 1);   // 같은 과제·연차의 몇 번째 요청(저장 키 "과제번호@연차#no", 첫 요청 1)
/* 내 OneDrive(personal 사이트)의 cfg — resolveMyFolder 가 주는 밑폴더 cfg(siteUrl · api · origin 이 내 사이트) */
async function collectSiteCfg(p) { return KRX_SP.resolveMyFolder({ fetch: spFetch, driveHost: shareDriveHost(p), name: SHARE_BASE_NAME }); }
/* 이름들 → 사람 [{ name, email, title, status, candidates }] — hint({ 이름: 이메일 } — 탭에서 적은 것) → 캐시(peopleEmails) → 없는 이름은 findPeople. 찾은 이메일은 캐시에 남긴다. 찾기 자체가 실패하면(auth·offline) 그 까닭을 error 에 */
async function collectResolve(cfg, names, hint) {
  const cache = await KRX_COLLECT.loadEmails();
  const h = KRX_COLLECT.normalizeEmails(hint || {});
  const out = [], learned = {};
  let ask = [];
  for (const raw of Array.isArray(names) ? names : []) {
    const name = String(raw || '').trim();
    if (!name || out.some((x) => KRX_STAFF.sameName(x.name, name))) continue;
    const em = h[KRX_COLLECT.nameKeyOf(name)] || '';
    out.push({ name, email: em, title: '', status: '', candidates: [] });
    if (!em) ask.push(name);
  }
  const of = (name) => out.find((x) => KRX_STAFF.sameName(x.name, name));
  let on = true;   // eClass 직원검색이 되는가 — 직원검색 페이지가 아니면(eClass 로그인 안 됨) 더 묻지 않는다
  if (ask.length) {   // ① eClass 직원검색(2026-10-20 사용자 "eclass 에서 조회 해서 메일 갖어오면 되는데") — KRS 직원은 <아이디>@krs.co.kr(KRX_COLLECT.membersOf · pickMember), 동명이인은 ambiguous + 후보(탭의 선택 상자)
    const left = [];
    for (const name of ask) {
      const members = on ? await collectEclass(name) : null;
      if (members === null) on = false;
      const pick = members ? KRX_COLLECT.pickMember(members, name) : null, p = of(name);
      if (pick && pick.email) { p.email = pick.email; p.title = pick.title || ''; learned[p.name] = p.email; }
      else if (pick && pick.candidates) { p.status = 'ambiguous'; p.candidates = pick.candidates; }
      else left.push(name);
    }
    ask = left;
  }
  ask = ask.filter((name) => { const em = cache[KRX_COLLECT.nameKeyOf(name)] || ''; if (em) of(name).email = em; return !em; });   // ② 캐시(전에 찾은 것 · 탭에서 적은 것) — eClass 뒤에 두어 전에 잘못 찾은 것(게스트 계정)을 덮는다
  // 둘 다 없으면 못 찾음 — SharePoint 사람 찾기(KRX_SP.findPeople)는 쓰지 않는다(2026-10-20 사용자 "@krs.co.kr 이것만" — 같은 한글 이름의 gmail 게스트 계정을 고른 일). 외부 참여자는 탭의 이메일 칸에 직접
  for (const name of ask) { const p = of(name); p.status = 'notFound'; p.error = on ? 'eClass 직원검색에 없는 이름 — 이메일 칸에 직접 적으세요' : 'eClass 직원검색을 못 했습니다(eClass 로그인?) — 이메일 칸에 직접 적으세요'; }
  if (Object.keys(learned).length) { try { await KRX_COLLECT.rememberEmails(learned); } catch (e) {} }
  return out;
}
/* eClass 직원검색 한 번(GET — 브라우저의 eClass 로그인 쿠키, 확장 출처) → 직원 카드들(KRX_COLLECT.membersOf) | null(직원검색 페이지가 아님 — 로그인 안 됨 · 응답 실패) */
async function collectEclass(name) {
  try {
    const r = await fetch(KRX_COLLECT.ECLASS_MEMBERS + encodeURIComponent(name), { credentials: 'include', cache: 'no-store' });
    return r.ok ? KRX_COLLECT.membersOf(await r.text()) : null;
  } catch (e) { return null; }
}
/* 이메일이 있고 아직 공유하지 않은 사람들에게 목록(req.path)을 편집 공유 — writer.sharePeople 에 이메일을 넘기면 피커가 이메일로 찾는다(표시 이름이 영문이라 이름으로는 못 맞추는 사람도). 결과를 people[].status 에 */
async function collectShareWith(w, req, people) {
  const targets = people.filter((p) => p.email && p.status !== 'shared');
  if (!targets.length) return;
  let r;
  try { r = await w.sharePeople(req.path, targets.map((p) => p.email), { role: 'edit' }); }
  catch (e) { const d = describeShare(e); for (const p of targets) { p.status = 'failed'; p.error = d.message; } return; }
  const low = (x) => String((x && typeof x === 'object' ? (x.email || x.name) : x) || '').toLowerCase();
  const shared = new Set((r.shared || []).map(low)), amb = new Set((r.ambiguous || []).map(low)), nf = new Set((r.notFound || []).map(low));
  const failed = new Map((r.failed || []).map((x) => [low(x), String((x && x.error) || '')]));
  for (const p of targets) {
    const k = p.email.toLowerCase();
    if (shared.has(k)) { p.status = 'shared'; p.sharedAt = Date.now(); p.error = ''; }
    else if (failed.has(k)) { p.status = 'failed'; p.error = failed.get(k) || '공유 실패'; }
    else if (amb.has(k)) { p.status = 'ambiguous'; p.error = '이메일로도 한 사람을 고르지 못함'; }
    else if (nf.has(k)) { p.status = 'notFound'; p.error = '그 이메일의 사용자를 찾지 못함'; }
    else { p.status = 'failed'; p.error = String(r.error || '공유 결과에 없음'); }
  }
}
/* 참여연구원 변경 탭 [자료 요청 만들기] */
async function collectCreate(msg) {
  const settings = await KRX_SETTINGS.load(), p = settings.plus || {};
  const prjNo = String((msg && msg.prjNo) || '').trim(), year = collectYear(msg), no = collectNo(msg);
  if (!prjNo) return shareFail('error', '과제번호가 없습니다');
  try {
    const cfg = await collectSiteCfg(p);
    const key = KRX_COLLECT.planKey(prjNo, year, no);
    const prev = (await KRX_COLLECT.load())[key] || null;
    const l = await chrome.storage.local.get('rndUser');
    const who = String((l.rndUser || {}).userNm || settings.myName || '');
    const label = String((msg && msg.alias) || '').trim() || String((msg && msg.prjNm) || '').trim().slice(0, 20) || prjNo;
    const title = (prev && prev.title) || String((msg && msg.title) || '').trim() || KRX_COLLECT.listTitleFor({ alias: msg && msg.alias, prjNm: msg && msg.prjNm, prjNo, year, no });
    const known = prev ? prev.people : [];
    const ask = KRX_COLLECT.askOf(Array.isArray(msg && msg.ask) ? msg.ask : prev && prev.ask);   // 탭에서 고른 칸(없으면 이전 요청의 것 → 기본) — 같은 목록을 다시 쓰면 빠진 칸만 더해지고 있던 칸은 남는다
    const names = (Array.isArray(msg && msg.names) ? msg.names : []).map((s) => String(s || '').trim()).filter((n) => n && !(who && KRX_STAFF.sameName(n, who))).concat(known.map((x) => x.name));
    const hint = {};
    for (const x of known) if (x.email) hint[x.name] = x.email;
    const w = await shareStore.openWriter(cfg);
    let list, people;
    try {
      list = await w.createList({ title, description: KRX_COLLECT.listDescription({ label, year }), fields: KRX_COLLECT.fieldsOf(ask, { from: msg && msg.from, to: msg && msg.to }), titleField: KRX_COLLECT.titleFieldFor({ prjNm: msg && msg.prjNm, alias: msg && msg.alias, prjNo }), ownOnly: true });   // 시작·끝 달은 연차 기간의 달 고르기, 항목 기본값은 과제 제목(2026-10-20)
      people = await collectResolve(cfg, names, hint);
      if (prev && prev.listId === list.id) for (const q of people) { const k = known.find((x) => KRX_STAFF.sameName(x.name, q.name)); if (k && k.status === 'shared' && k.email === q.email) Object.assign(q, { status: 'shared', sharedAt: k.sharedAt, sentAt: k.sentAt, title: q.title || k.title }); }   // 같은 목록이면 이미 공유한 사람은 그대로
      await collectShareWith(w, { path: list.path }, people);
    } finally { try { await w.close(); } catch (e) {} }
    const same = !!(prev && prev.listId === list.id);
    const req = KRX_COLLECT.normalizeRequest(Object.assign({}, prev || {}, { prjNo, year, no, title: list.title, listId: list.id, site: cfg.siteUrl, path: list.path, listUrl: list.viewUrl || list.url, formUrl: list.newFormUrl || list.url, ask,
      createdAt: (same && prev.createdAt) || Date.now(), by: who, people, responses: same ? prev.responses : [], applied: same ? prev.applied : {}, fetchedAt: same ? prev.fetchedAt : 0, fetchError: '' }), key);
    await KRX_COLLECT.put(prjNo, year, req, no);
    return { ok: true, req, existed: !!list.existed, warnings: list.warnings || [] };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* [공유] — 탭에서 적은 이메일(people[].email)로, 이름 겹침·못 찾음을 다시 풀어서 */
async function collectShare(msg) {
  const settings = await KRX_SETTINGS.load(), p = settings.plus || {};
  const prjNo = String((msg && msg.prjNo) || '').trim(), year = collectYear(msg), no = collectNo(msg);
  try {
    const req = (await KRX_COLLECT.load())[KRX_COLLECT.planKey(prjNo, year, no)];
    if (!req || !req.listId) return shareFail('notfound', '이 연차의 자료 요청이 아직 없습니다 — 먼저 [자료 요청 만들기]');
    const given = (Array.isArray(msg && msg.people) ? msg.people : []).filter((x) => x && x.name);
    const hint = {};
    for (const x of req.people) if (x.email) hint[x.name] = x.email;
    for (const x of given) if (x.email) hint[String(x.name)] = String(x.email);   // 탭에서 적은 것이 앞선다
    const skip = new Set((Array.isArray(msg && msg.skip) ? msg.skip : []).map((n) => KRX_STAFF.nameKeyOf(n)));   // 탭에서 꺼 둔 사람(2026-10-21) — 찾지도 공유하지도 않고 기록은 그대로
    const names = req.people.map((x) => x.name).concat(given.map((x) => String(x.name).trim())).filter((n) => !skip.has(KRX_STAFF.nameKeyOf(n)));
    const cfg = await collectSiteCfg(p);
    const people = await collectResolve(cfg, names, hint);
    for (const q of people) { const k = req.people.find((x) => KRX_STAFF.sameName(x.name, q.name)); if (!k) continue; if (k.status === 'shared' && k.email === q.email) { q.status = 'shared'; q.sharedAt = k.sharedAt; } q.sentAt = k.sentAt; if (!q.title) q.title = k.title; }
    const learn = {};
    for (const x of given) if (x.email && KRX_COLLECT.email(x.email)) learn[String(x.name)] = String(x.email);
    if (Object.keys(learn).length) { try { await KRX_COLLECT.rememberEmails(learn); } catch (e) {} }
    if (people.some((q) => q.email && q.status !== 'shared')) {
      // 공유할 목록 경로는 저장본 대신 Id 로 다시 읽는다 — 2026-10-20 실측: 저장할 때 빈칸이 합쳐진 경로("KR TPRJ 2" ≠ "KR  TPRJ 2")로 ShareObject 가 0x80070002(파일 없음); 목록 이름이 바뀌어도 같은 일. 못 읽으면 저장본으로
      try { const info = await KRX_SP.listInfo(req.site, req.listId, spIo()); if (info.path) { req.path = info.path; if (info.newFormUrl) req.formUrl = info.newFormUrl; if (info.viewUrl) req.listUrl = info.viewUrl; if (info.title) req.title = info.title; } } catch (e) {}
      const w = await shareStore.openWriter(cfg);
      try { await collectShareWith(w, req, people); } finally { try { await w.close(); } catch (e) {} }
    }
    for (const q of people) { const k = req.people.find((x) => KRX_STAFF.sameName(x.name, q.name)); if (k && k.off != null) q.off = k.off; }   // 사람이 정한 켜짐/꺼짐은 지킨다
    req.people = people.concat(req.people.filter((x) => skip.has(KRX_STAFF.nameKeyOf(x.name)) && !people.some((q) => KRX_STAFF.sameName(q.name, x.name))));
    await KRX_COLLECT.put(prjNo, year, req, no);
    return { ok: true, req };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* [보내기]·[채팅방에 보내기](0.8.9 — 2026-10-20 사용자 "각기 보내는 건 mcp teams 로 … 기존 단체 채팅방 … 채팅방 링크") — 팀즈 글을 이 PC 의 팀즈 MCP(lib/teams-mcp.js, settings.teams.mcpUrl)로 창 없이 보낸다.
 * msg = { prjNo, year, chat:true(req.chat 의 기존 채팅방에 한 번) | names[](사람마다 1:1 채팅 — 비면 이메일 있는 모두), message?(탭의 팀즈 글 — 없으면 req.message · 기본 글) } → { ok, req, sent[이름 · '*'], failed[{ name, error, kind }], message }.
 * 보낸 시각은 people[].sentAt(채팅방이면 이메일 있는 모두 + req.sentChatAt), 실패는 people[].sendError. 서버가 없으면(offline·notool) 첫 실패에서 멈춘다 */
async function collectSend(msg) {
  const settings = await KRX_SETTINGS.load();
  const prjNo = String((msg && msg.prjNo) || '').trim(), year = collectYear(msg), no = collectNo(msg);
  const url = (settings.teams || {}).mcpUrl;
  try {
    const req = (await KRX_COLLECT.load())[KRX_COLLECT.planKey(prjNo, year, no)];
    if (!req || !req.listId) return shareFail('notfound', '이 연차의 자료 요청이 아직 없습니다 — 먼저 [자료 요청 만들기]');
    const text = String((msg && msg.message) || '').trim() || KRX_COLLECT.messageOf(req, { prjNo, who: '', template: (settings.teams || {}).template });
    const sent = [], failed = [];
    if (msg && msg.chat) {
      const chatId = KRX_COLLECT.chatIdOf(req.chat);
      if (!chatId) return shareFail('badurl', '기존 채팅방 링크(또는 19:…@thread.v2 ID)를 먼저 적으세요');
      try { await KRX_TEAMS.send(url, { chatId, text }); const now = Date.now(); req.sentChatAt = now; for (const p of req.people) if (p.email) { p.sentAt = now; p.sendError = ''; } sent.push('*'); }
      catch (e) { const d = KRX_MCP.describe(e); return Object.assign(shareFail(d.kind, d.message), { req }); }
    } else {
      const want = (Array.isArray(msg && msg.names) ? msg.names : []).map((s) => String(s || '').trim()).filter(Boolean);
      const targets = req.people.filter((p) => p.email && (!want.length || want.some((n) => KRX_STAFF.sameName(n, p.name))));
      if (!targets.length) return shareFail('notfound', want.length ? `${want.join(', ')} — 이메일이 없습니다` : '이메일이 있는 사람이 없습니다');
      for (const p of targets) {
        try { await KRX_TEAMS.send(url, { email: p.email, text }); p.sentAt = Date.now(); p.sendError = ''; sent.push(p.name); }
        catch (e) { const d = KRX_MCP.describe(e); p.sendError = d.message; failed.push({ name: p.name, error: d.message, kind: d.kind }); if (d.kind === 'offline' || d.kind === 'notool') break; }
      }
    }
    await KRX_COLLECT.put(prjNo, year, req, no);
    return { ok: !failed.length, req, sent, failed, message: failed.map((f) => `${f.name}: ${f.error}`).join(' · ') };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* [응답 받기] — 목록 항목을 읽어 응답 줄로. 읽기 실패는 req.fetchError 에도 남긴다(탭이 보임) */
async function collectFetch(msg) {
  const prjNo = String((msg && msg.prjNo) || '').trim(), year = collectYear(msg), no = collectNo(msg);
  try {
    const req = (await KRX_COLLECT.load())[KRX_COLLECT.planKey(prjNo, year, no)];
    if (!req || !req.listId) return shareFail('notfound', '이 연차의 자료 요청이 아직 없습니다 — 먼저 [자료 요청 만들기]');
    let items;
    try { items = await KRX_SP.listItems(req.site, req.listId, spIo(), { fields: collectFieldNames(req) }); }
    catch (e) { const d = describeShare(e); req.fetchError = d.message; req.fetchedAt = Date.now(); await KRX_COLLECT.put(prjNo, year, req, no); return Object.assign(shareFail(d.kind, d.message), { req }); }
    req.responses = KRX_COLLECT.responsesOfItems(items, req, req.people.map((x) => x.name));
    req.fetchedAt = Date.now(); req.fetchError = '';
    await KRX_COLLECT.put(prjNo, year, req, no);
    return { ok: true, req, count: req.responses.length };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}
/* 자동 갱신(onAlarm — 설정의 갱신 주기, 기본 10분)마다: 팀즈로 보낸 뒤 회신이 없는 요청(KRX_COLLECT.needsPoll)의 응답을 차례로 읽어 저장한다 — 탭은 storage.onChanged 로 다시 그린다. 실패는 req.fetchError 에만 */
async function collectPoll() {
  for (const req of Object.values(await KRX_COLLECT.load())) if (KRX_COLLECT.needsPoll(req)) await collectFetch({ prjNo: req.prjNo, year: req.year, no: req.no }).catch(() => {});
}
/* [요청 지우기] — 요청을 지우고 recycle 이면 목록도 재활용통으로(응답은 거기 남는다). 목록을 못 지워도 요청은 지운다(warning) */
async function collectRemove(msg) {
  const p = (await KRX_SETTINGS.load()).plus || {};
  const prjNo = String((msg && msg.prjNo) || '').trim(), year = collectYear(msg), no = collectNo(msg);
  try {
    const req = (await KRX_COLLECT.load())[KRX_COLLECT.planKey(prjNo, year, no)];
    if (!req) return { ok: true, removed: false, recycled: false };
    let recycled = false, warning = '';
    if (msg && msg.recycle && req.listId) {
      try {
        const w = await shareStore.openWriter(await collectSiteCfg(p));
        try { recycled = !!(await w.recycleList(req.listId)).removed; } finally { try { await w.close(); } catch (e) {} }
      } catch (e) { warning = describeShare(e).message; }
    }
    await KRX_COLLECT.put(prjNo, year, null, no);
    return { ok: true, removed: true, recycled, warning };
  } catch (e) { const d = describeShare(e); return shareFail(d.kind, d.message); }
}

/* 확장 페이지(사이드 패널·팝업·설정)에서 온 메시지인가 — eClass 패널(콘텐츠 스크립트)은 eClass 페이지 DOM 안이라 비밀번호를 받지 않는다 */
const fromExtPage = (sender) => !!sender && sender.id === chrome.runtime.id && String(sender.url || '').startsWith(chrome.runtime.getURL(''));
/* LLM 연결 지켜보기 (2026-12-30 사용자 "LLM 활성화 여부 표시 해주고, 모니터링 하고 이게 연결되면 실행되게"): 1분마다 Help 서버 /health(서버 + Claude 로그인)를 물어 llmStatus 를 갱신하고(제목 줄 표시),
 * 연결을 기다리는 구독 자동 청구(subAuto state 'wait')가 있는데 막힌 것이 풀렸으면 바로 조회한다 → scan 이 다시 시작. 계속 풀려 있는데도 남아 있으면 10분에 한 번만 */
const LLM_ALARM = 'llmWatch', LLM_KICK_MS = 10 * 60000;
async function llmWatch() {
  const h = (await KRX_SETTINGS.load()).help || {};
  const st = await KRX_LLM.probe(h.url, true);
  const ready = !KRX_SUB_AUTO.blocked(st, 'login');
  const prev = (await chrome.storage.local.get('llmWatch')).llmWatch || {};
  const now = Date.now();
  const kick = h.subAuto !== false && h.fetch !== false && await KRX_SUB_AUTO.waiting(st) && ((ready && !prev.ready) || now - (prev.kick || 0) >= LLM_KICK_MS);
  if (kick || ready !== !!prev.ready) await chrome.storage.local.set({ llmWatch: { ready, kick: kick ? now : prev.kick || 0 } });
  if (kick) await refresh(true);
}
chrome.alarms.get(LLM_ALARM).then((a) => { if (!a) chrome.alarms.create(LLM_ALARM, { periodInMinutes: 1 }); }).catch(() => {});
KRX_SUB_AUTO.init({ llm: async () => KRX_LLM.probe(((await KRX_SETTINGS.load()).help || {}).url, true), prepRun, shared: subShared, fetchCards: async (prjNo) => KRX_API.fetchCards(prjNo, await KRX_SETTINGS.load()) });   // fetchCards: 신청 직전 승인번호 확인 — 그 과제의 미청구 목록을 다시 읽음 (2026-11-27)   // 구독 자동 청구: 신청됨이 된 구독 거래를 "지난 청구" 로 기록 + 작성·신청은 패널 버튼과 같은 prepRun
KRX_PREP_FETCH.resume().catch(() => {});   // 워커가 다시 떴을 때 진행 중이던 찾아오기를 이어서 지켜봄
try { KRX_SP.sweepWorkers({ chrome }).catch(() => {}); } catch (e) {}   // 지난 워커가 공유 (Plus) 쓰기 도중 끝나 남긴 SharePoint 작업 창(최소화된 XML 페이지)을 거둔다 — writer 가 살아 있을 수 없는 자리(워커 시작)라 안전

/* 다른 확장(KRS WORKSPACE)이 공유 (Plus) 의 밑폴더 **설정**을 물을 때 — 2026-10-19 사용자 "SharePoint workspace 경로 연결 … 상의해서 통일" 로 두 확장 세션이 합의: 공유 폴더 설정(plus.folder · driveHost)은 이 확장이 정본이고
 *   WORKSPACE 는 자기 공유 폴더 칸이 비어 있으면 이것을 따른다(한 방향 · 읽기만 — 쓰기는 받지 않는다). 요청 { type:'shareFolder' } → { ok:true, enabled(plus.enabled), folder(설정 칸 원문 — 비면 ''), driveHost,
 *   url · path · mine · at(풀어 둔 캐시 storage.local.shareFolder — 설정 input·driveHost·baseName 과 맞을 때만 붙임), version(manifest) }. 네트워크 없음. 다른 type 이나 확장이 아닌 보낸 이(sender.id 없음 · sender.url 이 chrome-extension:// 아님)는
 *   응답하지 않는다(false — 채널 닫힘). manifest 에 externally_connectable 을 적지 않으므로 다른 확장의 sendMessage 는 기본으로 받고, WORKSPACE 는 chrome.management 로 이 확장을 이름("KR eClass + R&D ERP 현황")으로 찾는다
 *   (압축해제 확장이라 id 가 PC 마다 다름 — manifest key 로 고정하면 양쪽 id 가 바뀌어 저장소·리로드 훅·Help 서버 출처가 끊기므로 쓰지 않음). 내용이 폴더 주소뿐이라 보낸 확장을 더 가리지 않는다. README "공유 (Plus)" › KRS WORKSPACE 와의 관계 · SPEC PLS-11 */
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'shareFolder') return false;
  if (!sender || !sender.id || (sender.url && !String(sender.url).startsWith('chrome-extension://'))) return false;
  (async () => {
    const p = (await KRX_SETTINGS.load()).plus || {};
    const out = { ok: true, enabled: !!p.enabled, folder: String(p.folder || '').trim(), driveHost: shareDriveHost(p), version: String((chrome.runtime.getManifest() || {}).version || '') };
    try {
      const c = (await chrome.storage.local.get('shareFolder')).shareFolder;
      if (c && c.origin && (c.path || c.folderPath) && c.input === out.folder && c.driveHost === out.driveHost && c.baseName === SHARE_BASE_NAME) Object.assign(out, { url: String(c.url || shareFolderUrl(c)), path: String(c.path || c.folderPath), mine: !!c.mine, at: Number(c.at) || 0 });
    } catch (e) {}   // 캐시가 없거나 모양이 다르면 설정만 — WORKSPACE 가 같은 sp-store 로 푼다
    return out;
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});

/* GitHub 새 커밋 확인·받기 (lib/gitsync.js — Help 서버 GET /git · POST /git/pull, 2026-10-23): 조회(refresh)마다 LLM 연결 확인에 이어 확인하고, 제목 줄 업데이트 단추가 gitCheck · gitPull · gitReload 로 부른다.
 * 서버가 없거나 이 기능이 없는(이전 버전) 서버면 상태를 비워 단추를 숨긴다. 받은 것에 서버 파일이 있으면 서버가 스스로 다시 뜨므로(restart) 몇 초 뒤 연결과 새 커밋을 다시 확인해 B 아이콘이 남지 않게 한다 */
async function gitCheck(force) {
  const st = await KRX_LLM.probe(((await KRX_SETTINGS.load()).help || {}).url, !!force);
  if (!st.ok || !st.git) return await KRX_GIT.offline(st.url, st.ok ? '이전 버전 Help 서버 — 다시 띄우면 GitHub 확인이 됩니다' : st.error);
  return await KRX_GIT.check(st.url, !!force);
}
async function gitPull() {
  const s = await KRX_SETTINGS.load();
  const url = KRX_LLM.baseUrl((s.help || {}).url);
  const auto = s.gitAutoReload !== false;   // 설정 › 일반 설정 › 툴바 아이콘 (기본 켜짐)
  const r = await KRX_GIT.pull(url, { auto });
  if (r.restart) setTimeout(() => { KRX_LLM.probe(url, true).then((st) => { if (st.ok && st.git) KRX_GIT.check(st.url, true, { quiet: true }).catch(() => {}); }).catch(() => {}); }, 6000);   // quiet: 받기 완료(✓) 뒤라 깜박이지 않고 ✓ 도 그대로 (2026-11-26)
  if (auto && r.ok && r.reload) gitReloadSoon().catch(() => {});   // 받은 것에 확장 파일이 있으면 저절로 다시 불러온다 (2026-11-27)
  return r;
}
/* 받기 뒤 확장 저절로 다시 불러오기 (2026-11-27 사용자 "깃 업데이트 하고 자동으로 refresh 하는 기능" — 2026-10-22 의 "누를 때만" 을 바꿈).
 * 청구서 작성·신청·삭제가 ERP 탭에서 도는 중이면(run.state running, 제한 시간 안) 다시 불러오면 그 탭의 콘텐츠 스크립트가 결과를 못 알리므로 기다린다:
 * storage.local.gitReloadPending 을 남기고 1분 알람(GIT_RELOAD_ALARM)·끝 보고(prepRunResult)마다 다시 본다. 증빙 찾아오기는 워커가 다시 떠도 이어 지켜보므로(lib/prep-fetch.js resume) 기다리지 않는다.
 * 다시 올라오면 onInstalled 가 gitStatus(✓) 와 이 표시를 지운다. 패널의 알림 줄·✓ 단추는 그대로 — 기다리는 동안 눌러도 바로 다시 불러온다 */
const GIT_RELOAD_ALARM = 'gitReload';
async function prepRunsBusy() {
  return Object.values(await KRX_PREP_STORE.loadMeta()).some((e) => e && e.run && e.run.state === 'running' && Date.now() - (Number(e.run.ts) || 0) < (e.run.meeting ? PREP_RUN_TIMEOUT_MEETING : PREP_RUN_TIMEOUT));
}
async function gitReloadSoon() {
  if (await prepRunsBusy()) {
    await chrome.storage.local.set({ gitReloadPending: Date.now() });
    chrome.alarms.create(GIT_RELOAD_ALARM, { periodInMinutes: 1 });
    return false;
  }
  try { await chrome.storage.local.remove('gitReloadPending'); await chrome.alarms.clear(GIT_RELOAD_ALARM); } catch (x) {}
  setTimeout(() => chrome.runtime.reload(), 1500);   // 패널이 받기 완료 알림을 잠깐 보인 뒤
  return true;
}
async function gitReloadIfPending() {
  const pending = (await chrome.storage.local.get('gitReloadPending')).gitReloadPending;
  if (pending && (await KRX_SETTINGS.load()).gitAutoReload !== false) { await gitReloadSoon(); return; }
  if (pending) chrome.storage.local.remove('gitReloadPending').catch(() => {});   // 기다리는 사이 설정에서 끔 — ✓ 를 눌러 반영
  chrome.alarms.clear(GIT_RELOAD_ALARM).catch(() => {});
}

/* 제목 줄 [서버 실행] 아이콘(Help 서버가 없을 때만, lib/render.js helpStartBtn) — 2026-11-27 사용자 "브릿지가 백그라운드에 실행하게 두고, 서버실행 아이콘을 하나 넣어줘".
 * 확장은 프로그램을 띄울 수 없으므로 한 번 등록해 둔 네이티브 메시징 호스트(native/host.js, native/install.ps1 — HKCU)에 { cmd: 'start' } 를 보내 서버를 창 없이 떼어 띄우게 하고
 * (출력은 help-server/logs/server.log), 끝나면 LLM 연결을 다시 확인해 storage.local.llmStatus 를 바꾼다(패널은 onChanged 로 다시 그림).
 * 호스트가 등록돼 있지 않으면 code 'NOHOST' 와 등록 명령(install — 이 확장의 ID 와 마지막으로 본 저장소 경로 helpRepo 를 넣음)을 돌려준다 → 패널이 클립보드에 복사 */
const HELP_NATIVE_HOST = 'com.krs.krx_help';
/* cmd 'restart'(설정 페이지 [서버 다시 띄우기], 2026-11-27 사용자 "다시 띄우는 기능도 넣어"): 실행기가 한가한 Help 서버를 끄고 다시 띄운다 — 서버 코드(help-server·site-fetch)를 고친 뒤 반영. 작업 중이면 BUSY */
async function helpStart(cmd, force) {
  const url = KRX_LLM.baseUrl(((await KRX_SETTINGS.load()).help || {}).url);
  let r;
  try {
    if (!chrome.runtime.sendNativeMessage) throw new Error('nativeMessaging 권한 없음 — 확장을 다시 불러오세요');
    r = await chrome.runtime.sendNativeMessage(HELP_NATIVE_HOST, { cmd: cmd === 'restart' ? 'restart' : 'start', url, force: !!force });
  } catch (e) {
    const m = String((e && e.message) || e);
    if (/not found|forbidden|권한 없음/i.test(m)) {
      const repo = String((await chrome.storage.local.get('helpRepo')).helpRepo || '');
      const ps1 = repo ? `"${repo.replace(/[\\/]+$/, '')}\\native\\install.ps1"` : '"<확장 폴더>\\native\\install.ps1"';
      return { ok: false, code: 'NOHOST', error: /forbidden/i.test(m) ? '브릿지 실행기가 다른 확장 ID 로 등록돼 있습니다' : '브릿지 실행기가 이 PC 에 등록돼 있지 않습니다', detail: m, install: `powershell -NoProfile -ExecutionPolicy Bypass -File ${ps1} -ExtensionId ${chrome.runtime.id}`, repo };
    }
    return { ok: false, code: 'HOST', error: `브릿지 실행기 오류: ${m}` };
  }
  const st = await KRX_LLM.probe(url, true).catch(() => null);
  if (st && st.ok && st.git) KRX_GIT.check(st.url, false).catch(() => {});
  return Object.assign({}, r || { ok: false, error: '브릿지 실행기가 답하지 않았습니다' }, { llm: st });
}

/* Help 서버 자동 실행 (2026-11-27 사용자 "누르지 말고 자동으로 눌러주게해줘야지") — 연결 확인에서 서버가 없으면 [서버 실행] 을 대신 누른다(helpStart).
 * 언제: 조회(refresh — 패널 열기·알람·설치/재로드)의 연결 확인이 ok 가 아닐 때, 브라우저 시작(onStartup). 설정 help.autoStart(기본 켜짐)를 끄면 안 함.
 * 너무 자주 띄우지 않게 지난 시도(storage.local.helpAuto)를 보고 KRX_LLM.autoDue 간격 안이면 건너뜀 — 실행기 미등록(NOHOST)은 조용히 넘어가고 제목 줄 아이콘(수동, 등록 명령 복사)이 그대로 남는다 */
let helpAutoP = null;
async function helpAutoStart(why) {
  if (helpAutoP) return helpAutoP;
  helpAutoP = (async () => {
    const hp = (await KRX_SETTINGS.load()).help || {};
    if (hp.autoStart === false) return null;
    const st = await KRX_LLM.probe(hp.url, false).catch(() => null);
    if (!st || st.ok || /^거절됨/.test(st.error || '')) return null;   // 연결됨 · 다른 확장에 묶인 서버(403 — 띄워도 소용없음)
    const prev = (await chrome.storage.local.get('helpAuto')).helpAuto;
    if (!KRX_LLM.autoDue(prev)) return null;
    await chrome.storage.local.set({ helpAuto: { at: Date.now(), why, busy: true } });
    const r = await helpStart().catch((e) => ({ ok: false, code: 'HOST', error: String((e && e.message) || e) }));
    await chrome.storage.local.set({ helpAuto: { at: Date.now(), why, ok: !!r.ok, code: String(r.code || ''), error: r.ok ? '' : String(r.error || '') } });
    return r;
  })();
  try { return await helpAutoP; } finally { helpAutoP = null; }
}

/* 과제별 위임전결(설정 › 과제 선택, 2026-12-02): 내 R&D ERP 결재선관리의 저장 결재선 목록 — 결재정보 팝업과 같은 appr0043_05 {USEFAC_SEQ_NO, USER_ID} → REC[{KEY, DAT}],
 * 결재선마다 appr0043_04 의 결재자 이름(합의·공람은 꼬리표). 최근결재선(KEY 0)은 신청 때마다 덮어써지므로 뺀다. 과제 목록의 과제마다 과제책임자 이름·직책(leads — r004 + rappr_0005_01_r0002 DUTY_NM).
 * → { ok, ts, lines:[{ key, name, who }], leads:{ [과제번호]: { id, name, duty } } } — storage.local.apprLineList 에도 */
async function apprLineList() {
  const s = await KRX_SETTINGS.load();
  const ru = (await chrome.storage.local.get('rndUser')).rndUser || {};
  const userId = String(ru.userId || s.myEmpNo || '').trim();
  if (!userId) return { ok: false, error: 'R&D ERP 사용자 ID 를 아직 모릅니다 — R&D ERP 를 한 번 연 뒤 다시 누르세요' };
  const usefac = String((s.adv && s.adv.usefacSeqNo) || '10');
  const ROLE = { 3: '합의', 4: '공람', 5: '접수', 6: '감사' };
  try {
    const d = await KRX_API.call('appr0043_05', { USEFAC_SEQ_NO: usefac, USER_ID: userId });
    const opts = (Array.isArray(d && d.REC) ? d.REC : []).map((r) => ({ key: String(r.KEY == null ? '' : r.KEY).trim(), name: String(r.DAT || '').trim() })).filter((o) => o.key && o.key !== '0' && o.name);
    const lines = [];
    for (const o of opts) {
      let who = '';
      try {
        const r = await KRX_API.call('appr0043_04', { USEFAC_SEQ_NO: usefac, USER_ID: userId, APPRLINE_SEQ_NO: o.key });
        who = (Array.isArray(r && r.REC) ? r.REC : []).map((x) => {
          const nm = String(String(x.DEPT_USER_GB || '') === '1' ? x.DEPT_NM || '' : x.USER_NM || '').trim();
          const role = ROLE[String(x.APPRLINE_USER_GB || '').trim()];
          return nm ? nm + (role ? `(${role})` : '') : '';
        }).filter(Boolean).join(' → ');
      } catch (e) { /* 결재자 이름은 못 받아도 결재선 이름은 고를 수 있게 */ }
      lines.push({ key: o.key, name: o.name, who });
    }
    // 과제별 과제책임자 이름·직책 — 설정 페이지 위임전결 칸의 기본 차례(소장·원장이면 팀장 → 과제책임자)와 미리 보기
    const leads = {};
    const pl = (await chrome.storage.local.get('projectList')).projectList;
    for (const p of ((pl && pl.projects) || [])) {
      try {
        const lead = KRX_APPR_LINE.leadOf(await KRX_API.call('rcomm_0043_01_r004', { USEFAC_SEQ_NO: usefac, PRJ_NO: p.prjNo }), []);
        if (!lead) continue;
        const u = await KRX_API.call('rappr_0005_01_r0002', { USER_NM: lead.name, USER_ID: '', DEPT_NM: '' });
        const w = KRX_APPR_LINE.leadWith(lead, Array.isArray(u && u.REC) ? u.REC : []);
        leads[p.prjNo] = { id: w.id, name: w.name, duty: w.duty || '' };
      } catch (e) { /* 그 과제만 기본 차례로 */ }
    }
    const out = { ts: Date.now(), lines, leads };
    await chrome.storage.local.set({ apprLineList: out });
    return Object.assign({ ok: true }, out);
  } catch (e) {
    const x = KRX_API.describe(e);
    return { ok: false, error: x.kind === 'login' ? 'R&D ERP 로그인이 필요합니다 — eClass 의 R&D ERP 메뉴로 로그인한 뒤 다시 누르세요' : x.message };
  }
}

/* 약칭 결재선 자동 생성 (2026-12-02 사용자 "결재선 자동 생성하도록 해줘" · "결재선 이름과 약칭이 동일하면 그 결재선으로 결재하면 될듯 ..기존에 저장된게 있을 수 있으니깐" · "앞뒤로 결재선 추가하도록 해줘"):
 * 과제(msg.prjNos, 없으면 과제 목록 전부)마다 결재선 이름 = 약칭으로 짝짓고, 바탕 결재선을 과제의 결재 차례(apprRules[과제].order — 과제책임자 · 팀장 · 더한 사람, lib/appr-line.js compose)로 짠 줄을 약칭 이름으로 R&D ERP 결재선관리에 등록한다 —
 * 새로는 결재선 편집 팝업(appr0043_14.act)의 "결재선 신규 등록" 과 같은 appr0043_08 {USEFAC_SEQ_NO, USER_ID, APPRLINE_NM, APPRLINE_SEQ_NO, GW_PAYSAVE_REC[행]},
 * 확장이 만든 약칭 결재선(storage.local.apprLinesMade { [이름 키]: { at, prjNo } })은 내용이 달라졌으면 "결재선 수정" 과 같은 appr0043_32 {…, APPRLINE_SEQ_NO: 그 결재선, REC[행]} 로 고친다.
 * 사용자가 직접 만든 같은 이름의 결재선은 건드리지 않는다(exists). 과제책임자 부서·직위는 그 팝업의 사용자 검색 rappr_0005_01_r0002 {USER_NM}. msg.dry 면 할 일만 돌려준다(설정 페이지 확인 창).
 * → { ok, made, results:[{ prjNo, alias, state: 'made' | 'updated' | 'plan' | 'planUpdate' | 'same' | 'exists' | 'noAlias' | 'error', base, who, error }] } */
let apprMakeP = null;
async function apprLineMake(msg) {
  if (apprMakeP) await apprMakeP.catch(() => {});   // 신청 두 건이 같은 결재선을 두 번 만들지 않게 차례로
  const run = (async () => {
    const AL = self.KRX_APPR_LINE;
    const s = await KRX_SETTINGS.load();
    const l = await chrome.storage.local.get(['rndUser', 'projectAliases', 'projectList', 'apprLinesMade']);
    const ru = l.rndUser || {};
    const userId = String(ru.userId || s.myEmpNo || '').trim();
    if (!userId) return { ok: false, error: 'R&D ERP 사용자 ID 를 아직 모릅니다 — R&D ERP 를 한 번 연 뒤 다시 하세요' };
    const me = { id: userId, name: String(ru.userNm || s.myName || '').trim() };
    const usefac = String((s.adv && s.adv.usefacSeqNo) || '10');
    const aliases = (l.projectAliases && typeof l.projectAliases === 'object') ? l.projectAliases : {};
    const mine = Object.assign({}, (l.apprLinesMade && typeof l.apprLinesMade === 'object') ? l.apprLinesMade : {});
    const only = Array.isArray(msg && msg.prjNos) && msg.prjNos.length ? new Set(msg.prjNos.map(String)) : null;
    const prjNos = only ? Array.from(only) : ((l.projectList && l.projectList.projects) || []).map((p) => String(p.prjNo));
    const recOf = (d) => (Array.isArray(d && d.REC) ? d.REC : []);
    const rowsOf = async (key) => recOf(await KRX_API.call('appr0043_04', { USEFAC_SEQ_NO: usefac, USER_ID: userId, APPRLINE_SEQ_NO: key }));
    const ROLE = { 3: '합의', 4: '공람', 5: '접수', 6: '감사' };
    try {
      const opts = recOf(await KRX_API.call('appr0043_05', { USEFAC_SEQ_NO: usefac, USER_ID: userId })).map((r) => ({ key: String(r.KEY == null ? '' : r.KEY).trim(), name: String(r.DAT || '').trim() }));
      const aliasNames = Object.values(aliases).map(String);
      const results = [];
      let made = 0;
      for (const prjNo of prjNos) {
        const alias = String(aliases[prjNo] || '').trim();
        const rule = (s.apprRules || {})[prjNo] || {};
        const plan = AL.genPlan(opts, alias, rule, s.apprLineDefault, aliasNames, mine);
        if (!plan.make) { results.push({ prjNo, alias, state: plan.error ? 'error' : plan.why, error: plan.error || '' }); continue; }
        try {
          const chk = AL.check(AL.toRec(await rowsOf(plan.base.key)));
          if (!chk.ok) { results.push({ prjNo, alias, state: 'error', error: chk.error }); continue; }
          if (!chk.rec.length) { results.push({ prjNo, alias, state: 'error', error: `바탕 결재선 "${plan.base.name}" 에 결재자가 없습니다` }); continue; }
          let lead = AL.leadOf(await KRX_API.call('rcomm_0043_01_r004', { USEFAC_SEQ_NO: usefac, PRJ_NO: prjNo }), []);
          if (lead) lead = AL.leadWith(lead, recOf(await KRX_API.call('rappr_0005_01_r0002', { USER_NM: lead.name, USER_ID: '', DEPT_NM: '' })));   // 부서·직위 코드 + 직책(소장·원장이면 기본 차례가 팀장 → 과제책임자)
          const fin = AL.compose(chk.rec, me, lead, AL.orderOf(rule, lead && lead.duty, s.apprOrderDefault));
          if (!fin.ok) { results.push({ prjNo, alias, state: 'error', error: fin.error }); continue; }
          const chk2 = AL.check(fin.rec);
          if (!chk2.ok) { results.push({ prjNo, alias, state: 'error', error: chk2.error }); continue; }
          const rec = chk2.rec.map((r) => Object.assign({}, r, { REQD_YN: 'N' }));
          const who = rec.map((r) => r.USER_NM + (r.APPRLINE_USER_GB === '2' ? '' : `(${ROLE[r.APPRLINE_USER_GB] || r.APPRLINE_USER_GB})`)).join(' → ');
          const upd = plan.update;
          if (upd && AL.sig(AL.toRec(await rowsOf(upd.key))) === AL.sig(rec)) { results.push({ prjNo, alias, state: 'same', base: plan.base.name, who }); continue; }
          if (msg && msg.dry) { results.push({ prjNo, alias, state: upd ? 'planUpdate' : 'plan', base: plan.base.name, who }); continue; }
          if (upd) await KRX_API.call('appr0043_32', { USEFAC_SEQ_NO: usefac, USER_ID: userId, APPRLINE_NM: upd.name, APPRLINE_SEQ_NO: upd.key, REC: rec });
          else {
            await KRX_API.call('appr0043_08', { USEFAC_SEQ_NO: usefac, USER_ID: userId, APPRLINE_NM: alias, APPRLINE_SEQ_NO: plan.base.key, GW_PAYSAVE_REC: rec });
            opts.push({ key: '', name: alias });   // 같은 약칭의 다른 과제가 두 번 만들지 않게
          }
          mine[AL.nameKey(alias)] = { at: Date.now(), prjNo };
          await chrome.storage.local.set({ apprLinesMade: mine });
          made++;
          results.push({ prjNo, alias, state: upd ? 'updated' : 'made', base: plan.base.name, who });
        } catch (e) { const x = KRX_API.describe(e); results.push({ prjNo, alias, state: 'error', error: x.kind === 'login' ? 'R&D ERP 로그인이 필요합니다' : x.message }); }
      }
      if (made) await apprLineList().catch(() => {});   // 설정 페이지 목록(storage.local.apprLineList)도 새로
      return { ok: true, made, results };
    } catch (e) {
      const x = KRX_API.describe(e);
      return { ok: false, error: x.kind === 'login' ? 'R&D ERP 로그인이 필요합니다 — eClass 의 R&D ERP 메뉴로 로그인한 뒤 다시 하세요' : x.message };
    }
  })();
  apprMakeP = run;
  try { return await run; } finally { if (apprMakeP === run) apprMakeP = null; }
}

/* 패널에서 받은 결재요청 한 건을 바로 결재 (2026-12-30 사용자 "페이지 넘어가지 않고 바로 결재할 수 있도록") — 개인결재함 화면의 일괄결재와 같은 점검·같은 서비스(lib/appr-inbox.js approve → rappr_0000_01_c001).
 * 패널(확장 페이지 · eClass 홈의 패널)에서 온 요청만 받고, 같은 건을 두 번 보내지 않는다. 결재 요청을 보냈거나 그 건이 결재대기함에서 사라졌으면 패널·배지를 바로 다시 조회한다 */
const inboxBusy = new Set();
async function inboxApprove(msg, sender) {
  if (!(fromExtPage(sender) || /^https:\/\/eclass\.krs\.co\.kr\//.test(String((sender && sender.url) || '')))) return { ok: false, error: '패널에서만 결재할 수 있습니다' };
  const seq = String((msg && msg.apprSeqNo) || '').trim();
  if (inboxBusy.has(seq)) return { ok: false, error: '이 건은 이미 결재 중입니다' };
  inboxBusy.add(seq);
  try {
    const r = await KRX_APPR_INBOX.approve(seq, { call: KRX_API.call, page: KRX_API.page, listInput: KRX_API.inboxInput });
    if (r.ok || r.sent || r.gone) {
      const run = () => { refresh(true).catch(() => {}); };
      if (inflight) inflight.then(run, run); else run();   // 결재 전에 시작한 조회는 낡았으므로 끝난 뒤 한 번 더 (refreshAfterWrite 와 같음)
    }
    return r;
  } finally { inboxBusy.delete(seq); }
}

/* 설정 › 과제 선택의 앞·뒤 결재자 찾기 — 결재선 편집 팝업의 사용자 검색 rappr_0005_01_r0002 {USER_NM} → [{ id, name, dept, deptCd, pos, posCd }] */
async function apprUserSearch(name) {
  const q = String(name || '').replace(/\s/g, '');
  if (!q) return { ok: true, list: [] };
  try {
    const d = await KRX_API.call('rappr_0005_01_r0002', { USER_NM: q, USER_ID: '', DEPT_NM: '' });
    return { ok: true, list: (Array.isArray(d && d.REC) ? d.REC : []).map(KRX_APPR_LINE.personOf).filter((p) => p.id && p.name) };
  } catch (e) { const x = KRX_API.describe(e); return { ok: false, error: x.kind === 'login' ? 'R&D ERP 로그인이 필요합니다' : x.message }; }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case 'apprLines': return await apprLineList();   // 설정 › 과제 선택의 위임전결(결재선) 칸: 내 R&D ERP 저장 결재선 목록 (2026-12-02)
      case 'apprUserSearch': return await apprUserSearch(msg.name);   // 설정 › 과제 선택의 앞·뒤 결재자 찾기 (2026-12-02)
      case 'inboxApprove': return await inboxApprove(msg, sender);   // 패널 미승인내역 › 결재 목록의 [결재] — 받은 결재요청 한 건을 바로 결재 (lib/appr-inbox.js, 2026-12-30)
      case 'apprLineMake': return await apprLineMake(msg);   // 약칭 결재선 자동 생성: 설정 [약칭 결재선 만들기](dry 로 먼저 보이고) · 결의서 신청에서 약칭 결재선이 없을 때(content/rnd-claim.js) (2026-12-02)
      case 'getData': return await refresh(!!msg.force, { full: !!msg.full, eclassHome: !!(msg.eclassHome && sender && sender.tab && /^https:\/\/eclass\.krs\.co\.kr\//.test(sender.url || '')) });   // full: 참여인력 캐시도 건너뜀 (↻) · eclassHome: eClass 홈 화면(로그인된 뒤에만 열림)에서 온 조회 — "eClass 로그인 필요" 캐시면 바로 SSO 재시도
      case 'planSync': return await shareSync(String(msg.reason || 'manual'), { prjNo: msg.prjNo ? String(msg.prjNo) : '' });   // 공유 (Plus): 과제별 공유 파일과 맞춤 (구름/저장 아이콘 manual+prjNo · 패널 열 때 load · 설정/팝업 지금 동기화 manual). 이름은 옛 planSync 그대로 — 패널·설정이 보냄
      case 'planSyncQueue': queueShareSync(String(msg.reason || 'edit')); return { ok: true };   // 항목 편집 뒤 4초 모아서
      case 'shareProbe': return await shareProbe(msg);                                      // 설정 페이지 "연결 확인" — base 풀기(msg.folder 가 있으면 저장 전 칸 값) + 과제 폴더 목록 + 나와 공유 → { ok, folder, folders, count, shared, mine } / 로그인 필요(auth)
      case 'shareBrowse': return await shareBrowse(msg);                                    // 설정 › 공유 폴더 [폴더 선택]: 폴더의 하위 폴더 목록(없는 폴더면 있는 데까지 위로) — 읽기만
      case 'shareFolderCopy': case 'planExport': return await shareFolderCopy(msg);        // 패널 ⬆ · 사업비 관리 · 설정 [주소 복사]: base(또는 prjNo 의 과제 폴더 · file 이면 예상비용.json) 주소를 클립보드에 (planExport 는 옛 이름)
      case 'sitesShare': return await shareSitesFolder(msg);                              // 설정 › 자주 사용 가맹점 [동료에게 공유]: common 폴더를 공유할 과제(prjNos)의 참여연구원에게 읽기로 (dry 면 이름만)
      case 'shareFolderPeople': return await shareFolderPeople(msg);                       // 사업비 관리·설정 [참여연구원에게 공유]: 과제 폴더를 사람들(names 또는 참여인력 전부)에게 편집 공유 → { ok, share:{ shared, ambiguous, notFound } }
      case 'shareOrgLink': return await shareOrgLink(msg);                                 // 사업비 관리·설정 [링크 복사]: 조직 내 편집 링크를 만들어 클립보드에 → { ok, url, copied }
      case 'shareRename': return await shareRename(msg);                                   // 과제 폴더 이름 바꾸기(선택) → { ok, name }
      case 'collectCreate': return await collectCreate(msg);                               // 참여연구원 변경 탭 [자료 요청 만들기]: 내 OneDrive 에 응답 목록을 만들고 참여연구원에게 편집 공유 → { ok, req } (lib/collect.js, 0.8.9)
      case 'collectShare': return await collectShare(msg);                                 // [공유]: 탭에서 적은 이메일·다시 찾기로 공유 → { ok, req }
      case 'collectSend': return await collectSend(msg);                                   // [보내기]·[채팅방에 보내기]: 팀즈 MCP 로 창 없이 → { ok, req, sent, failed }
      case 'collectFetch': return await collectFetch(msg);                                 // [응답 받기]: 목록 항목 → req.responses → { ok, req, count }
      case 'collectRemove': return await collectRemove(msg);                               // [요청 지우기]: 요청을 지우고 목록은 재활용통 → { ok, removed, recycled }
      case 'jctCaptured': refreshAfterWrite(msg.entry); await appendCapture(msg.entry, sender); return { ok: true };
      case 'unapprovedSnapshot': await chrome.storage.local.set({ unapprovedSnapshot: msg.snapshot }); return { ok: true };
      case 'hrPay': { const merged = await mergeHrPay(msg.patch || {}); await patchCacheHrPay(merged); return { ok: true }; }
      case 'rndSsoLogin': return await rndAutoLogin();   // 설정 페이지 "지금 시도": R&D ERP eClass SSO 자동 로그인만 (조회는 따로 getData force)
      case 'hrCollectNow': return await collectHr(true, !!msg.all);   // 패널 급여·연구수당 보기/↻, 설정 페이지 지금 수집 (백그라운드 직접, 안 되면 HR 탭)
      case 'clearHrPay': await chrome.storage.local.remove('hrPay'); await patchCacheHrPay(null); return { ok: true };
      case 'rndUser': {
        const u = msg.user || {};
        if (!u.userId && !u.empNo && !u.userNm) return { ok: false };
        const prev = (await chrome.storage.local.get('rndUser')).rndUser || {};
        const userId = u.userId || prev.userId || '';
        let empNo = u.empNo || prev.empNo || '';
        if (empNo && userId && empNo !== userId) empNo = '';   // 이 ERP 의 사번은 USER_ID 와 같다. 다른 값은 이전 버전 bridge 가 화면의 대상자 EMP_NO 를 잘못 읽은 것이라 버린다
        const next = { userId, empNo, userNm: u.userNm || prev.userNm || '', deptCd: u.deptCd || prev.deptCd || '', ts: Date.now() };   // deptCd: 대시보드 인라인 스크립트의 부서코드 (결재대기 수 조회 DEPT_CD)
        if (next.userId !== prev.userId || next.empNo !== prev.empNo || next.userNm !== prev.userNm) {
          await chrome.storage.local.set({ rndUser: next, membership: {} });   // 사용자가 바뀌면 참여 판정 캐시 초기화
        } else {
          await chrome.storage.local.set({ rndUser: next });
        }
        return { ok: true };
      }
      case 'openOptions':   // hash: 설정 페이지의 그 자리로 (예: fetch-new=가맹점 — 증빙 찾아오기 자주 사용 등록, fetch=<id> — 그 사이트 고치기)
        if (msg.hash) await chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html') + '#' + String(msg.hash).replace(/^#/, '') }); else await chrome.runtime.openOptionsPage();
        return { ok: true };
      case 'openRcms': return await KRX_RCMS.open(sender);          // 패널·팝업 하단 "RCMS 열기": 탭을 열고 자동 로그인을 걸어 둠 (lib/rcms.js)
      case 'openExtTab': return await openExtTab(String(msg.url || ''), sender);   // 사업비 관리 [참여인력 변경]: 확장 페이지(popup/popup.html#tab…)를 브라우저 탭으로 — 같은 경로의 탭이 있으면 그 탭의 주소만 바꿔 앞으로 (lib/staff-ui.js openTab)
      case 'rcmsLogin': return await KRX_RCMS.login(msg, sender);   // RCMS 화면(content/rcms.js): 로그인 폼에 넣을 값, 버튼을 누를지
      case 'clearCapture': await chrome.storage.local.set({ [CAPTURE_KEY]: [] }); return { ok: true };
      case 'invalidate': await chrome.storage.local.remove(CACHE_KEY); return { ok: true };
      // 청구 준비 (lib/prep.js 패널 ↔ lib/prep-store.js ↔ content/rnd-claim.js 청구서)
      case 'prepSetType': { const entry = await KRX_PREP_STORE.setType(String(msg.key || ''), msg.meta || {}, msg.value); KRX_PREP_AI.remember(entry); return { ok: true, entry }; }   // 사용자가 고른 청구종류는 Claude 자동 분류의 예로도 남김
      case 'prepSetUse': { const entry = await KRX_PREP_STORE.setUse(String(msg.key || ''), msg.meta || {}, msg.value, msg.typeValue); if (msg.typeValue) KRX_PREP_AI.remember(entry); return { ok: true, entry }; }   // 지출 내용 → 그 청구종류(패널이 설정 expenseUses 로 정해 보냄, 2026-11-04)
      case 'prepSetPtcl': return { ok: true, entry: await KRX_PREP_STORE.setPtcl(String(msg.key || ''), msg.meta || {}, msg.value) };   // 청구내역(적요) 글
      case 'prepSetAttendees': return { ok: true, entry: await KRX_PREP_STORE.setAttendees(String(msg.key || ''), msg.meta || {}, msg.attendees || {}) };   // 회의록 참석자 카드 (식사비)
      case 'prepSetMinutes': return { ok: true, entry: await KRX_PREP_STORE.setMinutes(String(msg.key || ''), msg.meta || {}, msg.minutes || {}) };   // 회의록 카드의 회의 내용
      case 'prepMeetingInfo': return await meetingInfo(String(msg.prjNo || '').trim(), String(msg.date || ''), !!msg.force);   // 회의록 카드: 과제 참여인력 목록 + 회의록 규칙 + 회의사전신청 목록 + 휴일 여부 (1시간 캐시)
      case 'prepPersonSearch': try { return { ok: true, list: await KRX_API.searchPerson(msg.name) }; } catch (e) { const d = KRX_API.describe(e); return { ok: false, error: d.kind === 'login' ? 'R&D ERP 로그인이 필요합니다' : d.message }; }   // 내부참석자 검색
      case 'prepAddFiles': return { ok: true, entry: await KRX_PREP_STORE.addFiles(String(msg.key || ''), msg.meta || {}, msg.files || []) };
      case 'prepMailDrop': return await KRX_MAIL_DROP.take(msg, sender);   // 청구 준비 줄에 끌어 놓은 Gmail·Outlook 메일 첨부 · Teams 파일·그림 · OneDrive 파일 → 원본을 받아 첨부로 (lib/mail-drop.js) → { ok, entry, added, failed, site }
      case 'prepMinutesAI': return await KRX_PREP_AI.minutes(msg);   // 회의록 카드 내용 칸 [AI]: 회의목적 + 그 과제 해당 차년도 연구개발계획서 → 회의내용 50자 안팎 (lib/minutes-core.js)
      case 'prepAuto': return await KRX_PREP_AI.run(String(msg.key || ''), msg.meta || {}, msg.force ? { force: true } : null);   // Claude 자동 분류 (Help 서버 연결 시): 청구종류 · 첨부 파일 종류 (lib/prep-ai.js). force = 청구내역 옆 [AI] 단추(꼭 다시 씀)
      case 'prepFile': { const f = await KRX_PREP_STORE.fileB64(String(msg.id || '')); return f ? Object.assign({ ok: true }, f) : { ok: false, error: '파일이 없습니다 (지워졌거나 다른 브라우저에 저장됨)' }; }   // popup/file.html 이 보여 줄 파일 하나
      case 'prepFileOpen': await chrome.tabs.create({ url: chrome.runtime.getURL(`popup/file.html#${encodeURIComponent(String(msg.id || ''))}`) }); return { ok: true };   // 파일 칩 이름 클릭 → 새 탭에서 보기 (eClass 패널·사이드 패널·팝업 모두 여기로)
      case 'teamsProbe': return await KRX_TEAMS.probe(msg.url || ((await KRX_SETTINGS.load()).teams || {}).mcpUrl, !!msg.force);   // 팀즈 MCP 연결 확인 — 설정 페이지 · 참여연구원 변경 탭. 결과는 storage.local.teamsStatus
      case 'sitesGitMerge': return await sitesGitMerge(!!msg.force);   // 설정 › 자주 사용 가맹점: 저장소의 shared/fetch-sites.json(깃 공유 가맹점)을 로컬 목록에 합침 (2026-12-02)
      case 'gitCheck': return await gitCheck(!!msg.force);    // 패널 제목 줄 업데이트 단추(lib/gitsync.js): GitHub 새 커밋 다시 확인 (force 면 서버가 받아 오기부터) → storage.local.gitStatus (2026-10-23)
      case 'gitPull': return await gitPull();                   // 받기(Help 서버 POST /git/pull, git pull --ff-only) → gitStatus(받기 완료 ✓ — 확장 파일이 바뀌었으면 reload 표시와 함께) · 서버 파일이 바뀌어 서버가 스스로 다시 뜨면 몇 초 뒤 LLM 연결을 다시 확인
      case 'helpStart': return await helpStart(msg.cmd, msg.force);   // cmd 'restart' = 설정 페이지 [서버 다시 띄우기]               // 제목 줄 [서버 실행] — 네이티브 호스트(native/host.js)로 Help 서버를 창 없이 띄우고 연결 다시 확인 (2026-11-27)
      case 'gitReload': setTimeout(() => chrome.runtime.reload(), 150); return { ok: true };   // 받은 것을 바로 반영 — 받기 완료(✓) 단추·확장 새로고침을 눌렀을 때 (받기 뒤에는 저절로도 다시 불러옴 — gitReloadSoon, 2026-11-27; 그 전 2026-10-22 엔 누를 때만)
      case 'scanRun': return await scanTick('manual', msg.scan && typeof msg.scan === 'object' ? msg.scan : null);   // 설정 › 스캔 [지금 확인] — 저장 전 칸 값으로, 꺼져 있어도·근무시간 밖이어도 (2026-12-22)
      case 'scanStatus': { const c = KRX_SCAN.cfgOf(msg.scan || (await KRX_SETTINGS.load()).scan); return await scanHelp(`/scan?folder=${encodeURIComponent(c.folder)}&pattern=${encodeURIComponent(c.pattern)}`); }   // 설정 › 스캔: 폴더 · 남은 새 스캔 · 진행 · 이력 (GET /scan)
      case 'scanCancel': return await scanHelp('/scan/cancel', {});
      case 'llmProbe': return await KRX_LLM.probe(msg.url, !!msg.force);   // LLM(Help 서버) 연결 확인 — 설정 페이지 LLM 설정 탭(연결 확인 · 주기 확인). 결과는 storage.local.llmStatus 에도 (lib/llm.js)
      case 'prepSetFileKind': return { ok: true, entry: await KRX_PREP_STORE.setFileKind(String(msg.key || ''), String(msg.id || ''), String(msg.kind || '')) };   // 첨부 파일 종류 → 이름 바꾸기
      case 'prepRemoveFile': return { ok: true, entry: await KRX_PREP_STORE.removeFile(String(msg.key || ''), String(msg.id || '')) };
      case 'prepClear': await KRX_PREP_STORE.clear(String(msg.key || '')); await KRX_PREP_FETCH.clear(String(msg.key || '')); return { ok: true };
      case 'prepClearAll': await KRX_PREP_STORE.clearAll(); return { ok: true };
      case 'prepGet': return await KRX_PREP_STORE.getEntry(msg.appr, msg.card4, !!msg.withFiles);
      case 'prepAttached': return { ok: true, entry: await KRX_PREP_STORE.markAttached(String(msg.key || ''), msg.n) };
      case 'prepStats': return await KRX_PREP_STORE.stats();
      case 'prepRun': return await prepRun(String(msg.key || ''), String(msg.mode || 'add'));   // 패널 "청구서 작성"(add) · "작성+신청"(add,apply) · "신청"(apply) · "임시저장 삭제"(delete) → 백그라운드 탭
      case 'prepRunResult': return await prepRunResult(msg, sender);           // ERP 청구서(rnd-claim.js)의 결과 보고
      case 'prepFocusTab': return await prepFocusTab(String(msg.key || ''));   // 패널 "탭 보기"
      // 증빙 찾아오기 (lib/prep-fetch.js → Help 서버 /fetch → site-fetch/): 자주 사용 가맹점 사이트에서 거래명세서 등을 받아 첨부 파일로
      case 'subAutoRetry': { const r = await KRX_SUB_AUTO.retry(String(msg.key || '')); if (r.ok) refresh(true).catch(() => {}); return r; }   // 자동 청구 목록 [다시 시도]
      case 'prepFetch': return await KRX_PREP_FETCH.start(String(msg.key || ''), msg.meta || {});
      case 'prepFetchCancel': return await KRX_PREP_FETCH.cancel(String(msg.key || ''));
      case 'fetchSiteSave': try { return { ok: true, site: await KRX_PREP_FETCH.saveSite(msg.site || {}, msg.cred || null, fromExtPage(sender)) }; } catch (e) { return { ok: false, error: String(e.message || e) }; }   // 비밀번호는 확장 페이지에서 온 것만
      case 'fetchSiteRemove': return { ok: await KRX_PREP_FETCH.removeSite(String(msg.id || '')) };
      case 'allowMembers': return await allowMembers(String(msg.prjNo || '').trim(), Array.isArray(msg.names) ? msg.names : []);   // 연구수당 계산 탭: 이 과제 rERP 참여인력의 소속 부서·직급 — 부서명·직급 칸 기본값(lib/allowance.js ensureErp, 2026-10-21)
      case 'staffPersonRates': return await staffPersonRates(String(msg.name || '').trim(), String(msg.prjNo || '').trim(), Array.isArray(msg.prjNos) ? msg.prjNos : [], !!msg.force);   // 참여연구원 변경 ✎ 폼: 이 과제 rERP 에 안 이어진 사람의 다른 과제 월별 참여율(lib/rnd-api.js personRates)
      case 'callService': return await KRX_API.call(msg.service, msg.input || {});
      case 'fetchBudget': return await KRX_API.fetchBudget(String(msg.prjNo || '').trim(), await KRX_SETTINGS.load());   // 자금현황 비목별 잔액(과제집행비율과 같은 조회) — 사업비 관리 참여인력 카드가 인건비 비목 승인액으로 몇 월까지 지급됐는지 셈한다(lib/staff-ui.js fetchRows → KRX_STAFF.paidThroughOf)
      case 'diagnose': {   // 진단은 그 과제의 참여인력 캐시를 지금 값으로 바꾸므로, 끝나면 패널도 다시 조회해 반영 (캐시 TTL 무시, 다른 과제의 참여인력은 캐시)
        const r = await KRX_API.diagnose(String(msg.prjNo || '').trim(), await KRX_SETTINGS.load());
        if (r && r.member) refresh(true).catch(() => {});
        return r;
      }
      default: return { error: 'unknown message' };
    }
  })().then(sendResponse, (e) => sendResponse({ error: String((e && e.message) || e), kind: e && e.kind }));
  return true;
});

/* 참여연구원 변경 ✎ 폼 — 이 과제 rERP 에 안 이어진 사람의 다른 과제 월별 참여율(lib/rnd-api.js personRates, 2026-10-20 사용자 "rerp 에서 해당 기간동안의 참여율 불러와서 남아 있는 최소 참여율을 알려줄 수 있도록").
 * 사람 결과는 storage.local.staffRates[이름키] = { at, target(보던 과제), found, empNo, name, dept, src, rows, reason }(하루), 과제별 최신 차수 참여인력은 erpPartIdx[과제번호] = { req, people, at }(7일)에 캐시해 다음 사람은 빠르다.
 * 훑는 과제는 탭이 준 목록(state.data.projects) + 내 과제 목록 캐시(projectList · cache) + 참여 과제 판정 캐시 membership 의 키(진행 과제 전체). 탭(lib/staff-ui.js ensureRates)은 결과를 state.staffRates 에 두고 증감 줄의 "남은 참여율" 줄을 다시 그린다 */
const RATES_KEY = 'staffRates', PART_IDX_KEY = 'erpPartIdx', RATES_TTL = 864e5;
/* 연구수당 계산 탭의 부서명·직급 기본값(2026-10-21 사용자 "연구수당 계산에서 부서명, 직급 이런거 갖어 올 수 있지 않냐?") — 이 과제의 rERP 참여인력(lib/rnd-api.js fetchMembers: 소속 부서 BLNG_DEPT_NM · 직급 POS_NM)에
 * 계획에는 있는데 참여인력에 아직 없는 이름(names — 이은주처럼 rERP 에 안 이어진 사람)은 인적정보 검색(searchPerson — 같은 이름이면 본교 ATT_GB_CD 10 우선)으로 보탠다(src 'hr'). 읽기만. → { ok, members[{ name, dept, pos, … }] } */
async function allowMembers(prjNo, names) {
  if (!prjNo) return { ok: false, error: '과제번호가 없습니다.' };
  try {
    const members = await KRX_API.fetchMembers(prjNo);
    const key = (s) => String(s || '').replace(/\s/g, '');
    const have = new Set(members.map((m) => key(m.name)));
    for (const nm of [...new Set(names.map(key).filter(Boolean))]) {
      if (have.has(nm)) continue;
      try { const f = (await KRX_API.searchPerson(nm)).filter((x) => key(x.name) === nm); const c = f.find((x) => x.att === '10') || f[0]; if (c) members.push({ empNo: c.empNo, name: c.name, dept: c.dept, pos: c.pos, role: '', from: '', to: '', src: 'hr' }); } catch (e) { /* 그 사람만 빈칸 */ }
    }
    return { ok: true, members };
  } catch (e) { const d = KRX_API.describe(e); return { ok: false, error: d.kind === 'login' ? 'R&D ERP 로그인이 필요합니다' : d.message }; }
}
async function staffPersonRates(name, prjNo, prjNos, force) {
  const key = name.replace(/\s/g, '');
  if (!key) return { ok: false, error: '이름이 없습니다.' };
  const l = await chrome.storage.local.get([RATES_KEY, PART_IDX_KEY, 'projectList', CACHE_KEY, 'membership']);
  const all = (l[RATES_KEY] && typeof l[RATES_KEY] === 'object') ? l[RATES_KEY] : {};
  const cur = all[key];
  if (!force && cur && cur.at && Date.now() - cur.at < (cur.found ? RATES_TTL : 36e5) && cur.target === prjNo) return { ok: true, rates: cur, cached: true };   // 못 찾은 결과는 한 시간만(그 사이 어느 과제에 등록될 수 있음)
  // 훑을 과제 — 내 과제(projectList · cache) + 참여 과제 판정 캐시(membership: 진행 과제 전체의 키, 2026-10-20 실측 69개)
  const known = ((l.projectList && l.projectList.projects) || []).concat(((l[CACHE_KEY] || {}).projects) || []).map((p) => p && p.prjNo).filter(Boolean).concat(Object.keys((l.membership && typeof l.membership === 'object') ? l.membership : {}));
  const idx = (l[PART_IDX_KEY] && typeof l[PART_IDX_KEY] === 'object') ? l[PART_IDX_KEY] : {};
  try {
    const r = await KRX_API.personRates(name, [...new Set(prjNos.concat(known))], { target: prjNo, idx });
    const rates = { at: Date.now(), target: prjNo, found: !!r.found, empNo: r.empNo || '', name: r.name || name, dept: r.dept || '', src: r.src || null, rows: r.rows || [], reason: r.reason || '' };
    all[key] = rates;
    await chrome.storage.local.set({ [RATES_KEY]: all, [PART_IDX_KEY]: r.idx || idx });
    return { ok: true, rates };
  } catch (e) { const d = KRX_API.describe(e); return { ok: false, error: d.kind === 'login' ? 'R&D ERP 로그인이 필요합니다' : d.message, kind: d.kind }; }
}
