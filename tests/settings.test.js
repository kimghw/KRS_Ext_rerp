/* lib/settings.js 테스트 — 저장분 → 쓰는 설정(KRX_SETTINGS.fromStored = merge(DEFAULTS, stored) 뒤 migrate). 0.8.7 의 공유 (Plus): 원노트 페이지(MCP 서버 · Microsoft 로그인)에서
 * SharePoint(OneDrive) 폴더의 과제별 JSON 파일로 바뀜 (2026-10-18 사용자 결정 "mcp 없이 … 브라우저 토큰으로"), 같은 날 저녁 v2 — 과제마다 폴더(별칭 → Job Id → 과제번호) · 연차 파일 · 예상비용.json, 참여연구원 자동 공유(shareWith),
 * 나와 공유 자동 찾기(discover), 변경이력(changesSync). plus 는 { enabled, folder, driveHost, researchSync, staffSync, planSync, changesSync, discover, shareWith } —
 * 옛 저장분의 connect · graph · onenoteMcpUrl · sectionName · notebookId · notebookLabel(과 0.8.0 개발 중의 sectionId · sectionLabel · planPageUrl)은 migrate 가 조용히 버리고 enabled·동기화 항목 체크는 이어받는다.
 * chrome 없이 돈다(load/save 는 부르지 않음). 실행: node tests/settings.test.js */
globalThis.self = globalThis;
const path = require('path');
const assert = require('assert');
require(path.join(__dirname, '..', 'lib/settings.js'));
const S = KRX_SETTINGS;
let n = 0, failed = 0;
const test = (name, fn) => { try { fn(); n++; console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n   ', e.stack || e.message); process.exitCode = 1; } };

const OLD_KEYS = ['connect', 'graph', 'onenoteMcpUrl', 'sectionName', 'notebookId', 'notebookLabel', 'sectionId', 'sectionLabel', 'planPageUrl'];
const PLUS = { enabled: false, folder: '', driveHost: 'https://krclass-my.sharepoint.com', researchSync: true, staffSync: true, planSync: true, changesSync: true, sitesSync: true, discover: true, shareWith: 'participants', projectSync: true, scope: 'all', projects: [], sitesScope: 'all', sitesProjects: [] };

test('DEFAULTS.plus — 공유 폴더 기본(비움 = 내 OneDrive 의 문서/업무/shared) · driveHost · 네 동기화 체크 · 자동 찾기 · 참여연구원 자동 공유, 원노트·MCP·Entra 칸은 없음', () => {
  assert.deepStrictEqual(S.DEFAULTS.plus, PLUS);
  for (const k of OLD_KEYS) assert.ok(!(k in S.DEFAULTS.plus), `DEFAULTS.plus 에 ${k} 없음`);
});
test('새 설치(plus 없음) · 빈 저장분 → 기본값, plus 는 DEFAULTS 를 공유하지 않음', () => {
  for (const stored of [{}, null, undefined, { plus: {} }, { plus: null }, { plus: 'x' }]) {
    const s = S.fromStored(stored);
    assert.deepStrictEqual(s.plus, S.DEFAULTS.plus, `stored ${JSON.stringify(stored)}`);
    assert.notStrictEqual(s.plus, S.DEFAULTS.plus, 'plus 는 DEFAULTS 를 공유하지 않음');
  }
  assert.deepStrictEqual(S.DEFAULTS.plus, PLUS, 'migrate 가 DEFAULTS 를 바꾸지 않음');
});
test('0.8.6 이하(원노트 MCP) 저장분 — 켜 둔 것·동기화 항목 체크는 이어받고 MCP 주소·섹션·노트북은 버림', () => {
  const s = S.fromStored({ plus: { enabled: true, onenoteMcpUrl: 'http://127.0.0.1:5005/mcp', sectionName: 'RERP', notebookId: 'nb1', notebookLabel: 'AIPWork', planSync: false, sectionId: 'old', sectionLabel: 'x', planPageUrl: 'u' } });
  assert.deepStrictEqual(s.plus, Object.assign({}, PLUS, { enabled: true, planSync: false }));
});
test('0.8.7 개발 중(Microsoft 로그인 connect · graph) 저장분 — connect · graph 를 버림', () => {
  const s = S.fromStored({ plus: { enabled: true, connect: 'direct', graph: { clientId: 'app-1', tenantId: 't-1' }, onenoteMcpUrl: 'http://localhost:5005/mcp', researchSync: false } });
  assert.deepStrictEqual(s.plus, Object.assign({}, PLUS, { enabled: true, researchSync: false }));
  for (const k of OLD_KEYS) assert.ok(!(k in s.plus), `${k} 없음`);
});
test('0.8.7 v1(문서/RERP 의 <과제번호>.json) 저장분 — 새 칸(changesSync · discover · shareWith)은 기본값으로 채워짐', () => {
  const s = S.fromStored({ plus: { enabled: true, folder: '', driveHost: 'https://krclass-my.sharepoint.com', researchSync: true, staffSync: false, planSync: true } });
  assert.deepStrictEqual(s.plus, Object.assign({}, PLUS, { enabled: true, staffSync: false }));
});
test('folder 는 그대로(다듬기는 쓰는 쪽) · 문자열이 아니면 빈 값 · driveHost 는 비면 기본값', () => {
  const url = 'https://krclass.sharepoint.com/sites/AIP/Shared Documents/RERP';
  assert.strictEqual(S.fromStored({ plus: { folder: ` ${url} ` } }).plus.folder, ` ${url} `);
  for (const folder of [null, 3, {}, ['a'], true]) assert.strictEqual(S.fromStored({ plus: { folder } }).plus.folder, '', `folder ${JSON.stringify(folder)}`);
  for (const driveHost of ['', '  ', null, 7]) assert.strictEqual(S.fromStored({ plus: { driveHost } }).plus.driveHost, S.DEFAULTS.plus.driveHost, `driveHost ${JSON.stringify(driveHost)}`);
  assert.strictEqual(S.fromStored({ plus: { driveHost: 'https://other-my.sharepoint.com' } }).plus.driveHost, 'https://other-my.sharepoint.com');
});
test('v1(2026-10-18 낮) 기본 밑폴더 — 내 OneDrive 의 문서/RERP 주소가 공유 폴더 칸에 남아 있으면 비운다(= 문서/업무/shared); 팀 사이트·다른 이름·업무/shared 는 그대로', () => {
  const my = 'https://krclass-my.sharepoint.com/personal/kimghw_krs_co_kr';
  for (const folder of [`${my}/Documents/RERP`, `${my}/Documents/RERP/`, ` ${my}/Documents/RERP `, `${my}/Documents/rerp`, `${my}/_layouts/15/onedrive.aspx?id=%2Fpersonal%2Fkimghw%5Fkrs%5Fco%5Fkr%2FDocuments%2FRERP&view=0`, `${my}/Documents/RERP%2F`]) {
    assert.strictEqual(S.isV1Base(folder), true, `isV1Base ${folder}`);
    assert.strictEqual(S.fromStored({ plus: { enabled: true, folder } }).plus.folder, '', `folder ${folder}`);
  }
  for (const folder of ['', 'https://krclass.sharepoint.com/sites/AIP/Shared Documents/RERP', `${my}/Documents/RERP2`, `${my}/Documents/RERP/과제A`, `${my}/Documents/업무/shared`, `${my}/Documents`, 'https://krclass-my.sharepoint.com/personal/other_krs_co_kr/Documents/업무/shared', '안녕', 'https://onedrive.live.com/RERP']) {
    assert.strictEqual(S.isV1Base(folder), false, `isV1Base ${folder}`);
    assert.strictEqual(S.fromStored({ plus: { folder } }).plus.folder, folder, `folder ${folder}`);
  }
  const stored = { plus: { enabled: true, folder: `${my}/Documents/RERP` } };
  S.fromStored(stored);
  assert.strictEqual(stored.plus.folder, `${my}/Documents/RERP`, '입력을 바꾸지 않는다');
});
test('enabled · 동기화 항목은 저장분 그대로', () => {
  assert.deepStrictEqual([S.fromStored({ plus: { enabled: false } }).plus.enabled, S.fromStored({ plus: { enabled: true } }).plus.enabled], [false, true]);
  const s = S.fromStored({ plus: { planSync: false, researchSync: false, staffSync: false, changesSync: false } });
  assert.deepStrictEqual([s.plus.planSync, s.plus.researchSync, s.plus.staffSync, s.plus.changesSync], [false, false, false, false]);
});
test('shareWith 는 participants | none 만, discover · changesSync 는 참/거짓만 — 그 밖의 값은 기본값', () => {
  assert.strictEqual(S.fromStored({ plus: { shareWith: 'none' } }).plus.shareWith, 'none');
  assert.strictEqual(S.fromStored({ plus: { shareWith: 'participants' } }).plus.shareWith, 'participants');
  for (const v of ['', 'all', 1, true, null, {}]) assert.strictEqual(S.fromStored({ plus: { shareWith: v } }).plus.shareWith, 'participants', `shareWith ${JSON.stringify(v)}`);
  assert.deepStrictEqual([S.fromStored({ plus: { discover: false } }).plus.discover, S.fromStored({ plus: { changesSync: false } }).plus.changesSync], [false, false]);
  for (const v of ['', 'yes', 1, 0, null, {}]) {
    assert.strictEqual(S.fromStored({ plus: { discover: v } }).plus.discover, true, `discover ${JSON.stringify(v)}`);
    assert.strictEqual(S.fromStored({ plus: { changesSync: v } }).plus.changesSync, true, `changesSync ${JSON.stringify(v)}`);
  }
});
test('공유할 과제 — scope 는 all | pick 만(그 밖은 all), projects 는 다듬은 과제번호(중복·빈 값 뺌), projectSync 는 참/거짓만', () => {
  assert.strictEqual(S.fromStored({ plus: { scope: 'pick' } }).plus.scope, 'pick');
  for (const v of ['', 'some', 1, true, null, {}]) assert.strictEqual(S.fromStored({ plus: { scope: v } }).plus.scope, 'all', `scope ${JSON.stringify(v)}`);
  assert.deepStrictEqual(S.fromStored({ plus: { projects: [' 2026-0063-01 ', '', null, '2026-0063-01', 7] } }).plus.projects, ['2026-0063-01', '7']);
  assert.deepStrictEqual(S.fromStored({ plus: { projects: 'x' } }).plus.projects, []);
  assert.strictEqual(S.fromStored({ plus: { projectSync: false } }).plus.projectSync, false);
  assert.strictEqual(S.fromStored({ plus: { projectSync: 0 } }).plus.projectSync, true);
  const a = S.fromStored({}), b = S.fromStored({});
  a.plus.projects.push('X');
  assert.deepStrictEqual([b.plus.projects, S.DEFAULTS.plus.projects], [[], []], 'DEFAULTS 의 배열을 같이 쓰지 않는다');
});
test('가맹점을 공유할 과제 — sitesScope 는 all | pick 만, sitesProjects 는 다듬은 과제번호, sitesPick 은 고른 과제만이면 그 목록 · 아니면 null, 과제별 공유의 scope 와 따로', () => {
  const s = S.fromStored({ plus: { sitesScope: 'pick', sitesProjects: [' A ', 'A', '', 'B'], scope: 'all' } }).plus;
  assert.deepStrictEqual([s.sitesScope, s.sitesProjects, s.scope], ['pick', ['A', 'B'], 'all']);
  for (const v of ['', 'x', null, 1]) assert.strictEqual(S.fromStored({ plus: { sitesScope: v } }).plus.sitesScope, 'all', `sitesScope ${JSON.stringify(v)}`);
  assert.deepStrictEqual(S.fromStored({ plus: { sitesProjects: 'A' } }).plus.sitesProjects, []);
  assert.deepStrictEqual([S.sitesPick({ sitesScope: 'pick', sitesProjects: ['A'] }), S.sitesPick({ sitesScope: 'pick' }), S.sitesPick({ sitesScope: 'all', sitesProjects: ['A'] }), S.sitesPick(null)], [['A'], [], null, null]);
  assert.strictEqual(S.sitesPick({ scope: 'pick', projects: ['A'] }), null, '과제별 공유의 고른 과제와 섞지 않는다');
  const a = S.fromStored({}), b = S.fromStored({});
  a.plus.sitesProjects.push('X');
  assert.deepStrictEqual([b.plus.sitesProjects, S.DEFAULTS.plus.sitesProjects], [[], []]);
});
test('sharePick · sharesProject — 전체면 null · 모든 과제, 고른 과제면 그 목록만, 공유 꺼짐·과제별 꺼짐이면 아무 과제도', () => {
  assert.strictEqual(S.sharePick({ scope: 'all', projects: ['A'] }), null);
  assert.deepStrictEqual(S.sharePick({ scope: 'pick', projects: ['A'] }), ['A']);
  assert.deepStrictEqual(S.sharePick({ scope: 'pick' }), []);
  assert.strictEqual(S.sharePick(null), null);
  assert.deepStrictEqual(['A', 'B'].map((p) => S.sharesProject({ enabled: true, scope: 'all' }, p)), [true, true]);
  assert.deepStrictEqual(['A', 'B'].map((p) => S.sharesProject({ enabled: true, scope: 'pick', projects: ['A'] }, p)), [true, false]);
  assert.deepStrictEqual([S.sharesProject({ enabled: false, scope: 'all' }, 'A'), S.sharesProject({ enabled: true, projectSync: false }, 'A'), S.sharesProject(null, 'A')], [false, false, false]);
});
test('입력을 바꾸지 않는다 · 다른 migrate 는 그대로(actionSidePanel 버림)', () => {
  const stored = { plus: { enabled: true, sectionId: 'old', sectionLabel: 'x', connect: 'mcp' }, actionSidePanel: true };
  const s = S.fromStored(stored);
  assert.deepStrictEqual(stored, { plus: { enabled: true, sectionId: 'old', sectionLabel: 'x', connect: 'mcp' }, actionSidePanel: true });
  assert.deepStrictEqual(['sectionId' in s.plus, 'connect' in s.plus, 'actionSidePanel' in s, s.plus.enabled], [false, false, false, true]);
});
test('MIG-09 rndUrl — 이전 기본값(레이아웃 GET, ERP 자체 비밀번호 변경 창이 뜰 수 있음)은 SSO 진입 페이지로, 사용자가 바꾼 주소는 그대로', () => {
  const SSO = 'https://rnd.krs.co.kr/jsp/rderp/main/sso_login_krs_view.jsp?SSO_PAGE_GB=A';
  assert.strictEqual(S.DEFAULTS.rndUrl, SSO);
  assert.strictEqual(S.fromStored({}).rndUrl, SSO);
  for (const old of ['https://rnd.krs.co.kr/rderp_layoutMain.act', ' http://rnd.krs.co.kr/rderp_layoutMain.act/ ']) assert.strictEqual(S.fromStored({ rndUrl: old }).rndUrl, SSO, old);
  for (const mine of ['https://rnd.krs.co.kr/rderp_layoutMain.act#krext=x', 'https://rnd.krs.co.kr/rmain_0002_01.act']) assert.strictEqual(S.fromStored({ rndUrl: mine }).rndUrl, mine, mine);
});
test('MIG-10 quickPicks — picksRev 없는 옛 목록에 연구인력 지원비를 기타비용 앞(없으면 끝)에 넣고 번호를 적음, 이미 있거나 picksRev 1 이면 그대로, DEFAULTS 는 안 바뀜', () => {
  const LINE = '연구인력 지원비=연구인력 지원비';
  const DEF = S.DEFAULTS.claimHelper.quickPicks.slice();
  assert.ok(DEF.includes(LINE) && DEF.indexOf(LINE) === DEF.length - 2, '기본 목록: 기타비용 바로 앞');
  assert.ok(!('picksRev' in S.DEFAULTS.claimHelper), 'DEFAULTS 에는 picksRev 없음');
  const OLD = DEF.filter((l) => l !== LINE);   // 0.7.2 ~ 2026-11-03 의 기본 8줄
  let s = S.fromStored({ claimHelper: { quickPicks: OLD.slice() } });
  assert.deepStrictEqual(s.claimHelper.quickPicks, DEF); assert.strictEqual(s.claimHelper.picksRev, S.PICKS_REV);
  s = S.fromStored({ claimHelper: { quickPicks: ['회의비=회의비=17', '내 항목'] } });   // 기타비용 없음 → 끝에 (식사비·다과비는 MIG-06)
  assert.deepStrictEqual(s.claimHelper.quickPicks, ['회의비=회의비=17', '식사비=회의비=17=식비', '다과비=회의비=17=다과', '내 항목', LINE]);
  s = S.fromStored({ claimHelper: { quickPicks: ['교육=연구인력지원비', '기타=기타비용'] } });   // 이미 연구인력 항목(띄어쓰기 무시)
  assert.deepStrictEqual(s.claimHelper.quickPicks, ['교육=연구인력지원비', '기타=기타비용']);
  s = S.fromStored({ claimHelper: { quickPicks: OLD.slice(), picksRev: 1 } });   // 설정 페이지에서 지운 뒤 저장한 것
  assert.deepStrictEqual(s.claimHelper.quickPicks, OLD);
  s = S.fromStored({});
  assert.deepStrictEqual(s.claimHelper.quickPicks, DEF); assert.strictEqual(s.claimHelper.picksRev, S.PICKS_REV);
  assert.notStrictEqual(s.claimHelper, S.DEFAULTS.claimHelper);
  assert.deepStrictEqual(S.DEFAULTS.claimHelper.quickPicks, DEF); assert.ok(!('picksRev' in S.DEFAULTS.claimHelper), 'migrate 가 DEFAULTS 를 바꾸지 않음');
  const stored = { claimHelper: { quickPicks: OLD.slice() } }; S.fromStored(stored);
  assert.deepStrictEqual(stored.claimHelper.quickPicks, OLD, '저장분 배열을 바꾸지 않음');
});
test('MIG-11 첨부 파일 종류 — 늘 보이는 인보이스·거래명세서·공문·기타 + 지출 내용의 서류(expenseUses 셋째 값), 옛 기본값은 picksRev 3 에서 한 번만 바꿈 (2026-11-04)', () => {
  const D = S.DEFAULTS.claimHelper;
  const B = ['인보이스', '거래명세서', '공문'];
  assert.deepStrictEqual(D.attachKinds, B.concat('기타'));
  assert.deepStrictEqual(S.attachKindsFor(D.attachKinds, D.expenseUses, '표준·규격 문서 구매'), B.concat('구매품', '견적서', '기타'), '기타는 맨 끝');
  assert.deepStrictEqual(S.attachKindsFor(D.attachKinds, D.expenseUses, '교육·온라인 강의 수강료'), B.concat('견적서', '수강증', '강의내용', '수료증', '기타'));
  assert.deepStrictEqual(S.attachKindsFor(D.attachKinds, D.expenseUses, '회의 식사'), B.concat('기타'), '서류 없는 지출 내용');
  const all = S.attachKindsFor(D.attachKinds, D.expenseUses, '');
  for (const k of ['인보이스', '공문', '거래명세서', '기타', '견적서', '수강증', '강의내용', '수료증', '구매품']) assert.ok(all.includes(k), '지출 내용을 안 고르면 모든 서류: ' + k);
  assert.deepStrictEqual(S.attachKindsFor(undefined, ['# a=b=x', 'a=b=x· y,,'], 'a'), B.concat('x', 'y', '기타'), '설정 없음 → 기본, 주석 줄·빈 값 뺌, · 도 구분');
  assert.deepStrictEqual(S.attachKindsFor([], [], ''), [], '다 비우면 칸 숨김');

  const OLD_USES = D.expenseUses.map((l) => l.split('=').slice(0, 2).join('='));
  let s = S.fromStored({ claimHelper: { attachKinds: ['거래명세서', '견적서', '수강증', '강의내용', '수료증'], expenseUses: OLD_USES.concat('내 지출=기타비용'), quickPicks: D.quickPicks.slice(), picksRev: 1 } });
  assert.deepStrictEqual(s.claimHelper.attachKinds, B.concat('기타'));
  assert.deepStrictEqual(S.fromStored({ claimHelper: { attachKinds: ['인보이스', '공문'], picksRev: 2 } }).claimHelper.attachKinds, B.concat('기타'), '그날 잠깐의 rev 2 기본값도');
  assert.deepStrictEqual(s.claimHelper.expenseUses, D.expenseUses.concat('내 지출=기타비용'), '기본 줄만 서류를 붙임');
  assert.strictEqual(s.claimHelper.picksRev, 3);
  s = S.fromStored({ claimHelper: { attachKinds: ['영수증'], expenseUses: ['표준·규격 문서 구매=연구활동비 기타비용'], quickPicks: ['기타=기타비용'], picksRev: 1 } });
  assert.deepStrictEqual([s.claimHelper.attachKinds, s.claimHelper.quickPicks], [['영수증'], ['기타=기타비용']], '바꾼 종류는 그대로 · picksRev 1 이면 연구인력 지원비를 다시 넣지 않음');
  assert.deepStrictEqual(s.claimHelper.expenseUses, ['표준·규격 문서 구매=연구활동비 기타비용=구매품, 견적서']);
  s = S.fromStored({ claimHelper: { attachKinds: ['거래명세서', '견적서', '수강증', '강의내용', '수료증'], expenseUses: OLD_USES.slice(), picksRev: 3 } });
  assert.deepStrictEqual([s.claimHelper.attachKinds.length, s.claimHelper.expenseUses], [5, OLD_USES], 'picksRev 3 저장분(설정 페이지에서 고친 것)은 그대로');
});
test('expenseUseItems — 지출 내용 → 빠른 선택 항목(표시이름 → 띄어쓰기 무시 → 세목 항목명), 못 찾은 줄·겹친 이름·주석은 뺌 (ERP 청구서 화면의 지출 내용 칸)', () => {
  const picks = [{ label: '연구인력 지원비', kw: '연구인력 지원비' }, { label: '연구활동비 기타비용', kw: '기타비용' }, { label: '식사비', kw: '회의비' }];
  const r = S.expenseUseItems(['학회=연구인력지원비', '표준=기타비용=구매품, 견적서', '회의 식사=식사비', '학회=식사비', '# 주석=식사비', '모름=없는 종류', '빈 종류', ''], picks);
  assert.deepStrictEqual(r.map((u) => [u.name, u.item.label]), [['학회', '연구인력 지원비'], ['표준', '연구활동비 기타비용'], ['회의 식사', '식사비']]);
  const D = S.DEFAULTS.claimHelper, dp = D.quickPicks.map((l) => { const [label, kw] = l.split('='); return { label, kw: kw || label }; });
  assert.strictEqual(S.expenseUseItems(D.expenseUses, dp).length, D.expenseUses.length, '기본 지출 내용은 모두 기본 빠른 선택에 이어짐');
});
test('MIG-12 monthsBack — 기본 3개월, monthsRev 없는 저장분의 옛 기본값 6 은 3 으로 한 번만, 사용자가 바꾼 값·monthsRev 1 저장분은 그대로 (2026-11-26)', () => {
  assert.strictEqual(S.DEFAULTS.monthsBack, 3);
  assert.ok(!('monthsRev' in S.DEFAULTS), 'DEFAULTS 에는 monthsRev 없음');
  let s = S.fromStored({});
  assert.deepStrictEqual([s.monthsBack, s.monthsRev], [3, S.MONTHS_REV]);
  s = S.fromStored({ monthsBack: 6, monthsForward: 1 });   // 옛 기본값을 통째로 저장한 것
  assert.deepStrictEqual([s.monthsBack, s.monthsRev], [3, S.MONTHS_REV]);
  s = S.fromStored({ monthsBack: 12 });
  assert.deepStrictEqual([s.monthsBack, s.monthsRev], [12, S.MONTHS_REV], '6 이 아닌 값은 사용자가 고른 것');
  s = S.fromStored({ monthsBack: 6, monthsRev: 1 });
  assert.strictEqual(s.monthsBack, 6, '설정 페이지에서 6 을 골라 저장한 것은 그대로');
  const stored = { monthsBack: 6 }; S.fromStored(stored);
  assert.deepStrictEqual(stored, { monthsBack: 6 }, '저장분을 바꾸지 않음');
});
console.log(`\n${n} passed${failed ? `, ${failed} failed` : ''}`);
