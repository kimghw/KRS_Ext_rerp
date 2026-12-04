/* R&D ERP 쓰기 서비스(.jct) 응답 판정 — 청구서 도우미(content/rnd-claim.js onJctMessage)가 MAIN 훅(content/rnd-hook.js)이 캡처한 응답으로
 * 내역 추가(rexpe_0083_01_c001) · 신청(rexpe_0001_01_c003) · 임시저장 삭제(rexpe_0001_01_d001 / rtask_0008_t04_01_d001)의 결과를 정한다.
 *
 * 결과 kind:
 *   ok      — HTTP 200 이고 JSON 의 COMMON_HEAD 가 오류가 아님(내역 추가는 청구번호 REQ_SEQ_NO 까지 있어야 함)
 *   error   — ERP 가 거절했다고 확실한 경우: COMMON_HEAD.ERROR 가 true, 또는 HTTP 4xx(요청이 처리되기 전에 막힘)
 *   unknown — 반영 여부를 확정할 수 없음: HTTP 0(네트워크 오류·중단), 5xx·그 밖의 상태, 빈 본문, JSON 이 아님(로그인 화면 HTML 등),
 *             COMMON_HEAD 없음, 내역 추가인데 청구번호 없음. 성공으로도 실패로도 기록하지 말고 ERP 상태를 다시 읽어 확인해야 한다
 *             (2026-12-03 리뷰: status 0 · HTTP 200 로그인 HTML 이 saved/applied/deleted 로 처리되던 문제).
 * 캡처 본문은 훅이 maxRes(8000)자에서 자르므로, 잘린 JSON 은 정규식으로만 COMMON_HEAD·ERROR·REQ_SEQ_NO 를 읽는다. */
(function (g) {
  const SVC = {
    rexpe_0083_01_c001: 'add',
    rexpe_0001_01_c003: 'apply',
    rexpe_0001_01_d001: 'delete',
    rtask_0008_t04_01_d001: 'delete'
  };
  const LABEL = { add: '저장', apply: '신청', delete: '삭제' };
  const isTrue = (v) => v === true || v === 'true' || v === 'Y';

  function classify(entry, opts) {
    const e = entry || {};
    const kind = SVC[e.service] || '';
    const what = LABEL[kind] || '요청';
    const maxRes = (opts && opts.maxRes) || 8000;
    const st = Number(e.status);
    const text = String(e.response == null ? '' : e.response);
    const out = (k, msg, extra) => Object.assign({ kind: k, msg: msg || '', op: kind }, extra || {});

    if (!Number.isFinite(st) || st === 0) return out('unknown', `${what} 요청의 응답을 받지 못했습니다 (네트워크 오류·중단${Number.isFinite(st) ? ', HTTP 0' : ''})`);
    if (st >= 400 && st < 500) return out('error', `${what} 요청 HTTP ${st}`);
    if (st !== 200) return out('unknown', `${what} 요청 HTTP ${st} — 서버 반영 여부를 알 수 없습니다`);

    const body = text.trim();
    if (!body) return out('unknown', `${what} 응답이 비어 있습니다`);
    let data = null;
    try { data = JSON.parse(body); } catch (x) {}
    let head = null, isErr = false, hasHead = false;
    let reqNo = '', reqCnt = '';
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      head = data.COMMON_HEAD && typeof data.COMMON_HEAD === 'object' ? data.COMMON_HEAD : null;
      hasHead = !!head;
      isErr = !!head && isTrue(head.ERROR);
      reqNo = data.REQ_SEQ_NO != null ? String(data.REQ_SEQ_NO).trim() : '';
      reqCnt = data.REQ_CNT != null ? String(data.REQ_CNT).trim() : '';
    } else if (/^[{[]/.test(body) && text.length >= maxRes) {   // 훅이 자른 긴 JSON
      hasHead = /"COMMON_HEAD"\s*:\s*\{/.test(body);
      isErr = /"ERROR"\s*:\s*(true|"true"|"Y")/.test(body);
    } else {
      const login = /<html|<!doctype/i.test(body) && /login|로그인|password|비밀번호/i.test(body);
      return out('unknown', `${what} 응답이 JSON 이 아닙니다${login ? ' (로그인 화면 — 세션이 끊겼을 수 있음)' : /^</.test(body) ? ' (HTML)' : ''}`);
    }
    if (!reqNo) { const m = /"REQ_SEQ_NO"\s*:\s*"([^"]*)"/.exec(body); if (m) reqNo = m[1].trim(); }
    if (!reqCnt) { const m = /"REQ_CNT"\s*:\s*"?([^",}]*)"?/.exec(body); if (m) reqCnt = m[1].trim(); }
    const msgOf = () => {
      if (head && (head.MESSAGE || head.CODE)) return String(head.MESSAGE || head.CODE);
      const m = /"MESSAGE"\s*:\s*"([^"]*)"/.exec(body);
      return (m && m[1]) || '알 수 없음';
    };
    if (isErr) return out('error', `${what} 오류: ${msgOf()}`);
    if (!hasHead) return out('unknown', `${what} 응답에 처리 결과(COMMON_HEAD)가 없습니다`);
    if (kind === 'add' && !reqNo) return out('unknown', '저장 응답에 청구번호(REQ_SEQ_NO)가 없습니다', { reqCnt });
    return out('ok', '', { reqNo, reqCnt, whole: e.service === 'rtask_0008_t04_01_d001' });
  }

  /* 목록 조회(r018 등 읽기) 응답이 정상인지 — 화면 변화로 저장 성공을 볼 때 실패한 재조회를 성공 신호로 치지 않게 */
  function readOk(entry) {
    const e = entry || {};
    if (Number(e.status) !== 200) return false;
    const body = String(e.response == null ? '' : e.response).trim();
    if (!/^[{[]/.test(body)) return false;
    if (/"ERROR"\s*:\s*(true|"true"|"Y")/.test(body.slice(0, 600))) return false;
    return true;
  }

  g.KRX_JCT_RESULT = { classify, readOk, SVC };
})(typeof self !== 'undefined' ? self : this);
