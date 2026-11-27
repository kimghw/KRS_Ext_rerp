/* 회의록 회의내용 작성의 공용 부분 (2026-11-27 사용자 "목적을 넣으면 차년도 해당 과제의 연구내용을 기반으로 50자 내외로 작성해주도록 … 버튼 누르면")
 * — 입력 정리 · 프롬프트 · JSON 스키마 · 결과 검사. 두 곳이 같은 글로 묻는다:
 *   Help 서버(help-server/server.js POST /minutes — help-server/staff-chat.js run 을 opts.core = 이 모듈로, claude -p 한 번·도구 없음)와
 *   확장 백그라운드(background.js 가 importScripts → self.KRX_MINUTES_CORE — lib/prep-ai.js minutes 가 서버가 없을 때 lib/claude-api.js staff(core) 로 직접).
 *   고치면 서버를 다시 띄우고 확장도 다시 올려야 둘 다 반영된다.
 * 부르는 곳: 패널 회의록 카드(lib/render.js attRow)의 내용 칸 옆 [AI] 단추 → lib/prep.js 'prepMinutesAI' → lib/prep-ai.js minutes.
 * 입력(clean): { purpose(회의목적 — 필수), project(과제명), date(회의일 YYYYMMDD), place, shop(집행 가맹점), people(참석자 수), min(회의내용 최소 글자수 — ERP 규칙, 기본 20), len(목표 글자수, 기본 50),
 *               research: { year('2차년도'), goals[], contents[{ item, details[] }] } | null (그 과제의 해당 차년도 연구개발계획서 — lib/research.js forProject) }
 * 결과(parse): { content(한 줄, 공백 포함 LIMIT.out 자까지), reason } */
(function (g) {
  'use strict';
  const LIMIT = { purpose: 200, text: 200, goals: 6, contents: 10, details: 5, item: 160, out: 200 };
  const SYSTEM = [
    '너는 한국 국가 R&D 과제 연구비로 집행한 회의비(식비·다과)의 회의록에 들어갈 "회의내용"을 쓰는 도우미다. 사용자는 연구원이다.',
    '- 회의목적과 그 과제의 해당 차년도 연구개발계획서(개발목표·개발내용)를 바탕으로, 이 회의에서 실제로 다룬 내용을 한국어 한 문장으로 쓴다.',
    '- 길이는 공백 포함 목표 글자수 안팎(±10자)으로, 최소 글자수보다 짧으면 안 된다.',
    '- 회의목적을 그대로 되풀이하지 말고, 목적과 가장 관련 있는 개발내용 항목(세부 내용)과 이어 무엇을 검토·논의했는지 구체적으로 쓴다.',
    '- 계획서에 없는 수치·성과·회사·사람 이름은 지어내지 않는다. 계획서가 없으면 회의목적과 과제명만으로 쓴다.',
    '- 문장은 "~ 논의", "~ 검토" 같은 명사형으로 끝맺는다. 마크다운·따옴표·머리표·줄바꿈 없이.',
    '- reason 은 어느 개발내용 항목을 근거로 했는지 한국어 30자 이내.',
  ].join('\n');
  const SCHEMA = {
    type: 'object',
    properties: { content: { type: 'string' }, reason: { type: 'string' } },
    required: ['content', 'reason'],
    additionalProperties: false,
  };

  const str = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n || LIMIT.text);
  const list = (v, n) => (Array.isArray(v) ? v : []).slice(0, n);
  const num = (v, d, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };

  /* 요청 본문 → 검사·정리한 입력 (회의목적이 없으면 throw) */
  function clean(body) {
    const b = body && typeof body === 'object' ? body : {};
    const purpose = str(b.purpose, LIMIT.purpose);
    if (!purpose) throw new Error('회의목적을 먼저 적으세요');
    const r = b.research && typeof b.research === 'object' ? b.research : null;
    const research = r ? {
      year: str(r.year, 20),
      goals: list(r.goals, LIMIT.goals).map((x) => str(x, LIMIT.item)).filter(Boolean),
      contents: list(r.contents, LIMIT.contents).map((c) => (typeof c === 'string' ? { item: str(c, LIMIT.item), details: [] }
        : { item: str(c && c.item, LIMIT.item), details: list(c && c.details, LIMIT.details).map((d) => str(d, LIMIT.item)).filter(Boolean) })).filter((c) => c.item || c.details.length),
    } : null;
    const min = num(b.min, 20, 1, 500);
    return {
      purpose, project: str(b.project, 120), date: str(b.date, 10).replace(/\D/g, '').slice(0, 8), place: str(b.place, 80), shop: str(b.shop, 80),
      people: num(b.people, 0, 0, 999), min, len: Math.max(num(b.len, 50, 10, 300), min + 5),
      research: research && (research.goals.length || research.contents.length) ? research : null,
    };
  }

  /* 입력 → { text(요청 글), schema, system } */
  function build(input) {
    const L = [];
    if (input.project) L.push(`과제명: ${input.project}`);
    const d = input.date;
    if (d.length === 8) L.push(`회의일: ${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`);
    if (input.place) L.push(`회의장소: ${input.place}`);
    if (input.people) L.push(`참석자: ${input.people}명`);
    L.push(`회의목적: ${input.purpose}`);
    L.push(`목표 글자수: 공백 포함 약 ${input.len}자 (최소 ${input.min}자)`);
    const r = input.research;
    if (r) {
      L.push('', `■ 연구개발계획서${r.year ? ` (${r.year})` : ''}`);
      if (r.goals.length) L.push('개발목표:', ...r.goals.map((x, i) => `${i + 1}. ${x}`));
      if (r.contents.length) L.push('개발내용:', ...[].concat(...r.contents.map((c) => (c.item ? [`- ${c.item}`] : []).concat(c.details.map((x) => `  · ${x}`)))));
    } else L.push('', '(이 과제의 연구개발계획서가 없음 — 회의목적과 과제명만으로 쓸 것)');
    L.push('', '위 회의의 회의내용 한 문장을 content 에 쓴다.');
    return { text: L.join('\n'), schema: SCHEMA, system: SYSTEM };
  }

  /* Claude 의 답 → { content, reason } (한 줄로, 따옴표 벗김) */
  function parse(input, out) {
    const o = out && typeof out === 'object' ? out : {};
    const content = str(o.content, LIMIT.out).replace(/^["'“”‘’「『]+|["'“”‘’」』]+$/g, '').trim();
    if (!content) throw new Error('Claude 가 회의내용을 쓰지 못했습니다');
    return { content, reason: str(o.reason, 80) };
  }

  const api = { LIMIT, SYSTEM, SCHEMA, clean, build, parse };
  if (typeof module === 'object' && module.exports) module.exports = api;   // Help 서버 (Node)
  else g.KRX_MINUTES_CORE = api;                                           // 확장 백그라운드 (importScripts · 테스트)
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
