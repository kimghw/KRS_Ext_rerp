/* lib/jct-result.js (R&D ERP 쓰기 서비스 응답 판정 — 청구서 도우미의 내역 추가·신청·삭제) 테스트.
 * 2026-12-03 리뷰: HTTP 0 · HTTP 200 로그인 HTML 이 saved/applied/deleted 로 처리되던 문제 → unknown. 실행: node tests/jct-result.test.js */
globalThis.self = globalThis;
const assert = require('assert');
require('../lib/jct-result.js');
const J = self.KRX_JCT_RESULT;

let n = 0, failed = 0;
const test = (name, fn) => { n++; try { fn(); console.log('ok  -', name); } catch (e) { failed++; console.log('FAIL-', name, '\n     ', e && e.message); } };

const ADD = 'rexpe_0083_01_c001', APPLY = 'rexpe_0001_01_c003', DEL = 'rexpe_0001_01_d001', DEL_ALL = 'rtask_0008_t04_01_d001';
const LOGIN = '<!DOCTYPE html><html><head><title>R&D ERP</title></head><body><form action="/login.act"><input name="USER_ID"><input type="password" name="PASSWORD"></form></body></html>';
const OK = (extra) => JSON.stringify(Object.assign({ COMMON_HEAD: { ERROR: false, MESSAGE: '', CODE: '' } }, extra || {}));
const c = (service, status, response) => J.classify({ service, status, response });

// 리뷰 표의 네 경우 — 모두 성공이 아니어야 함
test('신청 · HTTP 0 · 빈 본문 → unknown', () => { const r = c(APPLY, 0, ''); assert.strictEqual(r.kind, 'unknown'); assert.match(r.msg, /응답을 받지 못/); });
test('삭제 · HTTP 0 · 빈 본문 → unknown', () => assert.strictEqual(c(DEL, 0, '').kind, 'unknown'));
test('저장 · HTTP 200 로그인 HTML → unknown (로그인 화면 표시)', () => { const r = c(ADD, 200, LOGIN); assert.strictEqual(r.kind, 'unknown'); assert.match(r.msg, /로그인/); });
test('신청 · HTTP 200 로그인 HTML → unknown', () => assert.strictEqual(c(APPLY, 200, LOGIN).kind, 'unknown'));

// 그 밖의 판정 불가
test('status 없음 → unknown', () => assert.strictEqual(J.classify({ service: APPLY, response: OK() }).kind, 'unknown'));
test('HTTP 200 빈 본문 → unknown', () => assert.strictEqual(c(APPLY, 200, '  ').kind, 'unknown'));
test('HTTP 500 → unknown (반영 여부 모름)', () => assert.strictEqual(c(APPLY, 500, '').kind, 'unknown'));
test('HTTP 302 → unknown', () => assert.strictEqual(c(DEL, 302, '').kind, 'unknown'));
test('JSON 이지만 COMMON_HEAD 없음 → unknown', () => assert.strictEqual(c(APPLY, 200, '{"foo":1}').kind, 'unknown'));
test('JSON 배열 → unknown', () => assert.strictEqual(c(APPLY, 200, '[]').kind, 'unknown'));
test('HTML 아닌 글 → unknown', () => assert.strictEqual(c(DEL, 200, 'OK').kind, 'unknown'));
test('저장 · COMMON_HEAD 정상인데 청구번호 없음 → unknown', () => { const r = c(ADD, 200, OK()); assert.strictEqual(r.kind, 'unknown'); assert.match(r.msg, /REQ_SEQ_NO/); });

// 확실한 실패
test('HTTP 403 → error', () => { const r = c(APPLY, 403, ''); assert.strictEqual(r.kind, 'error'); assert.match(r.msg, /신청 요청 HTTP 403/); });
test('COMMON_HEAD.ERROR true → error + MESSAGE', () => { const r = c(APPLY, 200, JSON.stringify({ COMMON_HEAD: { ERROR: true, MESSAGE: '한도 초과' } })); assert.strictEqual(r.kind, 'error'); assert.strictEqual(r.msg, '신청 오류: 한도 초과'); });
test('COMMON_HEAD.ERROR "true" → error (CODE)', () => { const r = c(DEL, 200, JSON.stringify({ COMMON_HEAD: { ERROR: 'true', CODE: 'E01' } })); assert.strictEqual(r.kind, 'error'); assert.match(r.msg, /E01/); });

// 성공
test('저장 성공 → ok + 청구번호·차수', () => { const r = c(ADD, 200, OK({ REQ_SEQ_NO: 'R123', REQ_CNT: 7 })); assert.strictEqual(r.kind, 'ok'); assert.strictEqual(r.reqNo, 'R123'); assert.strictEqual(r.reqCnt, '7'); });
test('저장 성공 · 청구번호가 안쪽에 있음 → ok (정규식)', () => { const r = c(ADD, 200, OK({ OUT: { REQ_SEQ_NO: 'R9', REQ_CNT: '3' } })); assert.strictEqual(r.kind, 'ok'); assert.strictEqual(r.reqNo, 'R9'); assert.strictEqual(r.reqCnt, '3'); });
test('신청 성공 (ERROR "false") → ok', () => assert.strictEqual(c(APPLY, 200, JSON.stringify({ COMMON_HEAD: { ERROR: 'false' } })).kind, 'ok'));
test('삭제 성공 → ok, whole false', () => { const r = c(DEL, 200, OK()); assert.strictEqual(r.kind, 'ok'); assert.strictEqual(r.whole, false); });
test('결의서 전체 삭제 성공 → ok, whole true', () => { const r = c(DEL_ALL, 200, OK()); assert.strictEqual(r.kind, 'ok'); assert.strictEqual(r.whole, true); });

// 훅이 8000자에서 자른 JSON
const long = (head) => (head + '"REC":[' + '{"A":"' + 'x'.repeat(50) + '"},'.repeat(1)).padEnd(8000, 'y');
test('잘린 JSON · COMMON_HEAD 정상 → ok (정규식)', () => { const r = c(ADD, 200, long('{"COMMON_HEAD":{"ERROR":false,"MESSAGE":""},"REQ_SEQ_NO":"R5",')); assert.strictEqual(r.kind, 'ok'); assert.strictEqual(r.reqNo, 'R5'); });
test('잘린 JSON · ERROR true → error', () => assert.strictEqual(c(APPLY, 200, long('{"COMMON_HEAD":{"ERROR":true,"MESSAGE":"안됨"},')).kind, 'error'));
test('짧은데 깨진 JSON → unknown', () => assert.strictEqual(c(APPLY, 200, '{"COMMON_HEAD":{"ERROR":false').kind, 'unknown'));

// 목록 재조회(r018) 판정
test('readOk: 200 JSON → true', () => assert.strictEqual(J.readOk({ status: 200, response: OK({ REC: [] }) }), true));
test('readOk: 200 로그인 HTML → false', () => assert.strictEqual(J.readOk({ status: 200, response: LOGIN }), false));
test('readOk: 0 → false', () => assert.strictEqual(J.readOk({ status: 0, response: '' }), false));
test('readOk: ERROR true → false', () => assert.strictEqual(J.readOk({ status: 200, response: JSON.stringify({ COMMON_HEAD: { ERROR: true } }) }), false));

console.log(`\n${n - failed}/${n} 통과`);
if (failed) process.exit(1);
