/* 구독 청구 틀의 깃 공유 — 저장소의 shared/sub-claims.json (2026-12-22 사용자 "자동으로 영수증을 처리 하는 건은 깃에 같이 공유할 수 있으면 좋겠는데. 기본적으로 구독 서비스에 한해서" → 범위 "청구 틀만").
 * 설정 › 자주 사용 가맹점의 [깃에 공유]가 가맹점 파일(shared/fetch-sites.json)과 같이 올린다(Help 서버 POST /git/share-sub — 그 파일만 커밋·푸시).
 * 올리는 것은 **구독** 가맹점마다 마지막으로 신청한 청구의 틀뿐: 가맹점 이름·가맹점 글자 · 지출 내용(use) · 청구종류(type) · 청구내역 글(ptcl) · 그 결제의 달(ym — 청구내역의 "YYYY년 M월"을 옮기는 기준) · 기록 시각(at).
 *   과제번호 · 카드 · 금액 · 결제일 · 승인번호 · 청구서 번호 · 청구번호 · 사람 이름은 넣지 않는다 (구독 자동 청구의 기준 storage.local.subClaimHist 는 이 브라우저에만).
 * 받는 쪽(background.js subShared → lib/sub-auto.js prefill): 그 가맹점을 이 카드로 청구한 적이 없는 구독 거래의 청구 준비 칸(지출 내용·청구종류·청구내역)을 이 틀로 미리 채운다 —
 *   자동 신청은 하지 않는다(동일 판정에는 이 브라우저의 지난 청구가 있어야 함: 한 번 직접 청구하면 다음 달부터 자동).
 * 파일 { v:1, kind:'subClaims', note, items:[{ label, match, type, use, ptcl, ym, at }] }. 확장(설정 페이지·백그라운드)과 Help 서버(require)가 같이 쓴다 */
(function (g) {
  const FILE = 'shared/sub-claims.json', KIND = 'subClaims';
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const str = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/주식회사|유한회사|\(주\)|㈜|\(유\)/g, '').replace(/[^0-9a-z가-힣]/g, '');   // lib/fetch-sites.js norm 과 같게
  const keysOf = (x) => String((x && x.match) || '').split(/[,|]/).map(norm).filter((k) => k.length >= 2);
  /* 같은 가맹점인가: 가맹점 글자 하나라도 같거나 이름이 같으면 (lib/fetch-sites.js sameSite 와 같은 규칙) */
  const same = (a, b) => { const ka = keysOf(a); return keysOf(b).some((k) => ka.includes(k)) || (!!norm(a && a.label) && norm(a && a.label) === norm(b && b.label)); };
  const item = (x) => ({ label: str(x && x.label, 60), match: str(x && x.match, 120), type: str(x && x.type, 80), use: str(x && x.use, 80), ptcl: str(x && x.ptcl, 300),
    ym: (/^\d{6}/.exec(String((x && (x.ym || x.usedDate)) || '').replace(/\D/g, '')) || [''])[0], at: Number(x && (x.at || x.ts)) || 0 });
  const clean = (list) => (Array.isArray(list) ? list : []).filter(isObj).map(item).filter((x) => keysOf(x).length && x.type);
  /* 파일 글 → { items } | null(JSON 이 아니거나 kind 가 다름) */
  function parse(text) {
    let j;
    try { j = JSON.parse(String(text == null ? '' : text).replace(/^﻿/, '')); } catch (e) { return null; }
    if (!isObj(j) || j.kind !== KIND || !Array.isArray(j.items)) return null;
    return { v: Number(j.v) || 1, items: clean(j.items) };
  }
  /* 올릴 틀 목록: hist(subClaimHist) 의 줄 중 가맹점 등록(sites)이 구독인 것 — 가맹점마다 가장 최근(ts) 줄 하나. keep(지금 저장소 파일의 items)의 다른 가맹점 틀은 그대로 두고,
   * 같은 가맹점이면 나중 것(at)이 남는다 → 동료가 올린 틀을 내가 올릴 때 지우지 않음 */
  function build(hist, sites, keep) {
    const by = new Map();
    for (const h of Object.values(isObj(hist) ? hist : {})) {
      if (!isObj(h) || !h.site || !h.type) continue;
      const site = (Array.isArray(sites) ? sites : []).find((s) => s && String(s.id) === String(h.site));
      if (!site || site.kind !== 'subscription') continue;
      const cur = by.get(site.id);
      if (!cur || (Number(h.ts) || 0) > cur.at) by.set(site.id, item({ label: site.label, match: site.match, type: h.type, use: h.use, ptcl: h.ptcl, usedDate: h.usedDate, at: h.ts }));
    }
    const out = clean(Array.from(by.values()));
    for (const k of clean(keep)) {
      const i = out.findIndex((x) => same(x, k));
      if (i < 0) out.push(k); else if (k.at > out[i].at) out[i] = k;
    }
    return out.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : a.match < b.match ? -1 : 1));
  }
  const textOf = (items) => JSON.stringify({ v: 1, kind: KIND, note: 'KR eClass 확장 구독 청구 틀 — 구독 가맹점의 지출 내용·청구종류·청구내역 글만(과제번호·카드·금액·승인번호·청구서 번호 없음). 설정 › 자주 사용 가맹점 › [깃에 공유]로 갱신', items: clean(items) }, null, 2) + '\n';
  /* 그 가맹점(등록 { label, match })의 틀 — 여럿이면 나중 것. 없으면 null */
  const pick = (items, site) => clean(items).filter((x) => same(x, site)).sort((a, b) => b.at - a.at)[0] || null;

  g.KRX_SUB_SHARE = { FILE, KIND, parse, build, textOf, pick, same };
})(typeof self !== 'undefined' ? self : this);
