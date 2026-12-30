/* 자동 청구 목록 — 저장된 구독 기준과 거래별 처리 기록을 따로 보여 준다.
 * subClaimHist 의 줄 하나가 구독 하나다. 같은 가맹점·카드·결제일도 합치지 않는다.
 * 멈춘 건의 [다시 시도](lib/prep.js prep-sub-retry → background subAutoRetry) 말고는 조회 화면 전용. */
(function (g) {
  'use strict';
  const F = g.KRX_FMT;
  const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const entries = (v) => object(v) ? Object.entries(v) : [];
  const str = (v) => v == null ? '' : String(v);
  const number = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;
  const esc = (v) => F.esc(v);
  const histories = (state) => entries(state && state.subClaimHist)
    .filter(([, h]) => object(h) && h.site && h.prjNo && (h.appr || h.usedDate))
    .sort((a, b) => number(b[1].ts) - number(a[1].ts) || a[0].localeCompare(b[0]));
  const count = (state) => histories(state).length;
  const date = (v) => F.fmtDate(v) || '기록 없음';
  const clock = (v) => number(v) > 0 && Number.isFinite(new Date(number(v)).getTime()) ? F.fmtClock(number(v)) : '시각 없음';
  const meta = (v) => v ? `<span class="krext-sublist-meta krext-dim">${esc(v)}</span>` : '';
  function project(state, no) {
    const ps = (state.data && state.data.projects) || [];
    const p = Array.isArray(ps) ? ps.find((x) => x && str(x.prjNo) === str(no)) : null;
    const name = p && (p.alias || p.prjNm);
    return `<span title="${esc(no)}">${esc(name || no || '과제 정보 없음')}</span>${name ? meta(no) : ''}`;
  }
  function summary(state) {
    const s = state.subAutoSettings;
    if (!object(s)) return '<div class="krext-sublist-summary krext-msg krext-dim">자동 청구 설정 확인 중…</div>';
    const notes = [], off = s.on === false || s.fetch === false;
    notes.push(s.on === false ? '구독 자동 청구 꺼짐' : '구독 자동 청구 켜짐');
    if (s.fetch === false) notes.push('증빙 찾아오기 꺼짐 — 자동 청구도 실행되지 않습니다');
    if (s.autoRefresh === false) notes.push('자동 갱신 꺼짐 — 새로 조회할 때 조건을 확인합니다');
    else notes.push(`자동 갱신 ${Math.max(1, number(s.refreshMinutes) || 10)}분`);
    if (!off) {
      if (!state.llm) notes.push('증빙 서버 연결 확인 중');
      else if (!state.llm.ok) notes.push('Help 서버 꺼짐 — 연결되면 대기 중인 건을 자동으로 시작합니다');
      else if (!state.llm.fetch) notes.push('증빙 서버 연결 확인 필요 — 증빙을 확보하지 못하면 멈춥니다');
      else if (state.llm.auth === 'login') notes.push('Claude 로그인 필요 — 로그인하면 대기 중인 건을 자동으로 시작합니다');
    }
    return `<div class="krext-sublist-summary krext-msg${off ? ' krext-dim' : ''}">${notes.map(esc).join(' · ')}</div>`;
  }
  function historyRow(state, h) {
    const sites = Array.isArray(state.fetchSites) ? state.fetchSites : [];
    const site = sites.find((s) => s && str(s.id) === str(h.site));
    const card = F.digits(h.card4).slice(-4), missing = [];
    if (!site) missing.push('가맹점 등록 없음');
    else if (site.kind !== 'subscription') missing.push('가맹점 종류가 구독이 아님');
    if (card.length !== 4) missing.push('카드 정보 없음');
    const rawDay = number(h.day) || number(F.digits(h.usedDate).slice(6, 8));
    const day = Number.isInteger(rawDay) && rawDay >= 1 && rawDay <= 31 ? rawDay : 0;
    const amount = number(h.amount);
    if (!day) missing.push('결제일 정보 없음');
    if (amount <= 0) missing.push('기준 금액 없음');
    const period = day ? `매월 ${day}일 ±2일` : '결제일 기록 없음';
    const amountText = amount > 0 ? `${F.money(amount)}원 ±20%` : '금액 기록 없음';
    const detail = [h.type, h.ptcl || h.use].filter(Boolean).join(' · ');
    return `<tr><td><strong>${esc((site && site.label) || h.label || h.site)}</strong>${detail ? meta(detail) : ''}</td>`
      + `<td>${project(state, h.prjNo)}${meta(card.length === 4 ? `카드 **** ${card}` : '카드 정보 없음')}</td>`
      + `<td>${esc(period)}${meta(amountText)}</td>`
      + `<td>${esc(date(h.usedDate))}${h.ref ? meta(`청구서 ${h.ref}`) : ''}</td>`
      + `<td><span class="krext-sublist-status">기준 저장됨</span>${missing.length ? `<span class="krext-sublist-meta krext-err">자동 청구 제외: ${esc(missing.join(' · '))}</span>` : ''}</td></tr>`;
  }
  function recent(state) {
    const all = entries(state.subAuto).filter(([, r]) => object(r) && r.state)
      .sort((a, b) => number(b[1].ts) - number(a[1].ts) || a[0].localeCompare(b[0]));
    if (!all.length) return '<div class="krext-sublist-empty krext-msg krext-dim">아직 자동 청구 처리 기록이 없습니다.</div>';
    const labels = { running: '자동 청구 중', done: '자동 청구 완료', failed: '자동 청구 멈춤', wait: '연결 대기', skip: '자동 안 함' };
    const rows = all.slice(0, 20).map(([key, r]) => {
      const e = object(state.prep) && object(state.prep[key]) ? state.prep[key] : {};
      const parts = key.split('|'), card = F.digits(parts[1]).slice(-4);
      const site = (Array.isArray(state.fetchSites) ? state.fetchSites : []).find((s) => s && str(s.id) === str(r.site));
      const message = r.msg || r.why || '';
      // 같은 거래를 사용자가 신청한 뒤에도 지난 자동 판단(skip/failed)은 남는다.
      // 현재 신청 상태를 먼저 보여 주되 당시 자동 처리 이유는 별도로 보존한다.
      const applied = r.state !== 'done' && e.run && e.run.state === 'applied';
      const label = labels[r.state] || '상태 확인 필요';
      const current = applied ? '신청 완료' : label;
      const detail = applied ? `당시 ${label}${message ? `: ${message}` : ''}` : message;
      const again = !(e.run) && (r.state === 'wait' || (r.state === 'failed' && (r.retry === true || (r.retry === undefined && r.stage === 'fetch'))));   // lib/sub-auto.js canRetry 와 같은 조건
      const reqNo = (applied && e.run.reqNo) || r.reqNo || '';
      return `<tr><td>${esc((site && site.label) || r.label || e.shop || r.site || '가맹점 정보 없음')}${meta(`승인번호 ${parts[0] || '없음'}${card.length === 4 ? ` · 카드 **** ${card}` : ''}`)}</td>`
        + `<td>${project(state, r.prjNo || e.prjNo)}</td>`
        + `<td><span class="krext-sublist-status${r.state === 'failed' && !applied ? ' krext-err' : ''}">${esc(current)}</span>${meta(detail)}${reqNo ? meta(`청구번호 ${reqNo}`) : ''}${again ? `<button type="button" class="krext-plan-btn krext-sublist-retry" data-act="prep-sub-retry" data-key="${esc(key)}" title="증빙 찾기부터 다시 — 확인을 통과하면 신청(결재요청)까지 진행합니다">다시 시도</button>` : ''}</td>`
        + `<td>${esc(clock(r.ts))}</td></tr>`;
    }).join('');
    return `<p class="krext-sublist-hint krext-sub krext-dim">${all.length > 20 ? `전체 ${F.money(all.length)}건 중 최근 20건` : `최근 ${F.money(all.length)}건`} · 거래별 기록이며 위 구독 기준과 별개입니다. 연결 대기는 연결되면 자동으로 다시 시작하고, 로그인·연결 문제로 멈춘 건은 새로고침(↻)하면 다시 시작합니다. 그 밖에 멈춘 건은 [다시 시도]로만 시작합니다.</p>`
      + `<div class="krext-sublist-scroll" role="region" aria-label="자동 청구 최근 처리 기록" tabindex="0"><table class="krext-cards krext-sublist-runs"><thead><tr><th>가맹점 · 거래</th><th>과제</th><th>처리 상태 · 이유</th><th>처리 시각</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  function html(state) {
    state = state || {};
    const list = histories(state);
    let out = `<div class="krext-sublist">${summary(state)}<div class="krext-sublist-heading"><strong>저장된 구독 기준 ${F.money(list.length)}건</strong></div>`;
    out += '<p class="krext-sublist-hint krext-sub krext-dim">같은 가맹점·과제·카드의 새 미청구 거래를 조회하면 기준과 비교합니다. 결제일은 월별 기준이며, 짧은 달은 말일에 맞춥니다. 증빙 확인 후 작성＋신청까지 진행합니다.</p>';
    if (list.length) out += `<div class="krext-sublist-scroll" role="region" aria-label="자동 청구 구독 기준" tabindex="0"><table class="krext-cards krext-sublist-history"><thead><tr><th>구독 · 청구 내용</th><th>과제 · 카드</th><th>자동 청구 기준</th><th>마지막 결제</th><th>등록 상태</th></tr></thead><tbody>${list.map(([, h]) => historyRow(state, h)).join('')}</tbody></table></div>`;
    else out += '<div class="krext-sublist-empty krext-msg krext-dim">저장된 구독 기준이 없습니다. 가맹점을 구독으로 등록하고 이 확장의 청구 준비에서 처음 한 번 작성＋신청을 완료하면 여기에 표시됩니다.</div>';
    out += `<div class="krext-sublist-heading"><strong>최근 처리 기록</strong></div>${recent(state)}</div>`;
    return out;
  }
  g.KRX_SUB_LIST = { count, html };
})(typeof self !== 'undefined' ? self : this);
