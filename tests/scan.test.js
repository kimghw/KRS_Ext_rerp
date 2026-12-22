/* 스캔 파일 이름 바꾸기(2026-12-22) 테스트 — lib/scan-core.js(근무시간 · 스캐너 이름 · 이름 다듬기 · 답 검사)와 help-server/scan.js(폴더 풀기 · 훑기 · 이름 바꾸기 흐름).
 * Claude 는 가짜(ask 바꿔 끼우기), 폴더는 임시 폴더. 실행: node tests/scan.test.js */
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const root = path.join(__dirname, '..');
const C = require(path.join(root, 'lib/scan-core.js'));
const S = require(path.join(root, 'help-server/scan.js'));

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'krx-scan-'));
const old = (p, ms) => { const t = new Date(Date.now() - (ms || 5 * 60000)); fs.utimesSync(p, t, t); };
const put = (dir, name, body, fresh) => { const p = path.join(dir, name); fs.writeFileSync(p, body || '%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Pages >> endobj\n'); if (!fresh) old(p); return p; };
const wait = async (sc) => { for (let i = 0; i < 200 && sc.busy(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(!sc.busy(), '끝나지 않음'); };

/* ---------- lib/scan-core.js ---------- */
test('근무시간: 평일 9~18시 기본, 요일·시각 밖이면 아님', () => {
  const wed = (h, m) => new Date(2026, 11, 23, h, m);   // 2026-12-23 수
  assert.ok(C.inWorkHours({}, wed(9, 0)));
  assert.ok(C.inWorkHours({}, wed(17, 59)));
  assert.ok(!C.inWorkHours({}, wed(18, 0)));
  assert.ok(!C.inWorkHours({}, wed(8, 59)));
  assert.ok(!C.inWorkHours({}, new Date(2026, 11, 26, 10, 0)));   // 토
  assert.ok(C.inWorkHours({ days: [6], start: '10:00', end: '12:30' }, new Date(2026, 11, 26, 12, 29)));
  assert.ok(!C.inWorkHours({ start: '18:00', end: '09:00' }, wed(20, 0)), '끝이 시작보다 이르면 돌지 않음');
});
test('설정 정리: 간격 15~480분, 최대 1~30개, 깨진 시각은 기본', () => {
  const c = C.cfgOf({ intervalMin: 5, max: 99, start: '25:99', days: [1, 1, 9, 3] });
  assert.strictEqual(c.intervalMin, 15);
  assert.strictEqual(c.max, 30);
  assert.strictEqual(c.start, 9 * 60);
  assert.deepStrictEqual(c.days, [1, 3]);
  assert.strictEqual(C.cfgOf({}).intervalMin, 60);
});
test('스캐너 이름: 14자리(·뒤 번호)만 새 스캔, 바꾼 이름·TIFF 는 아님, 깨진 패턴은 기본', () => {
  for (const x of ['20261221161938.pdf', '20261221161938_1.PDF', '202612211619 (2).pdf', '20261221161938.jpg']) assert.ok(C.isRaw(x), x);
  for (const x of ['20261221_검사증명서_한국선급.pdf', 'Statement(서명본)_AIP-0067-26_20261221-1537.pdf', '20261221161938.tif', 'SB.pdf']) assert.ok(!C.isRaw(x), x);
  assert.ok(C.isRaw('scan_0001.pdf', '^scan_\\d+\\.pdf$'));
  assert.ok(C.isRaw('20261221161938.pdf', '(['), '깨진 패턴 → 기본');
});
test('스캔한 때: 스캐너 이름에서', () => {
  const d = C.scanTime('20261221161938.pdf');
  assert.deepStrictEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()], [2026, 11, 21, 16, 19]);
  assert.strictEqual(C.scanTime('20261341161938.pdf'), null);
  assert.strictEqual(C.scanTime('abc.pdf'), null);
});
test('이름 다듬기: 금지 글자 · 확장자 · 길이 · 예약 이름', () => {
  assert.strictEqual(C.safeName(' 20261221_계약서: A/B "최종"?.pdf '), '20261221_계약서- A-B -최종');
  assert.strictEqual(C.safeName('...'), '');
  assert.strictEqual(C.safeName('CON'), '_CON');
  assert.strictEqual(Array.from(C.safeName('가'.repeat(200))).length, C.NAME_MAX);
});
test('답 검사: 읽을 수 없음 · 빈 이름 · 스캐너 이름 꼴은 바꾸지 않음', () => {
  assert.deepStrictEqual(C.parse({ readable: true, name: '20261221_공문_한국선급_AIP 승인', kind: '공문', date: '20261221' }), { ok: true, name: '20261221_공문_한국선급_AIP 승인', kind: '공문', date: '20261221', why: '' });
  assert.ok(!C.parse({ readable: false, name: 'x', kind: '' }).ok);
  assert.ok(!C.parse({ readable: true, name: ' / ', kind: '' }).ok);
  assert.ok(!C.parse({ readable: true, name: '20261221161938', kind: '' }).ok);
});
test('읽을 쪽: PDF 는 앞 3쪽(쪽 수가 적으면 그만큼, 모르면 1-3), 그림은 없음', () => {
  assert.strictEqual(C.pagesFor('pdf', 10), '1-3');
  assert.strictEqual(C.pagesFor('pdf', 2), '1-2');
  assert.strictEqual(C.pagesFor('pdf', 1), '1');
  assert.strictEqual(C.pagesFor('pdf', 0), '1-3');
  assert.strictEqual(C.pagesFor('jpg', 5), '');
  const t = C.prompt({ file: 'C:\\w\\scan.pdf', pages: '1-3', original: '20261221161938.pdf', guide: '' });
  assert.ok(/pages: "1-3"/.test(t) && /2026-12-21 16:19/.test(t) && t.includes(C.GUIDE));
});

/* ---------- help-server/scan.js ---------- */
test('폴더 풀기: 비면 OneDriveCommercial\\FBKR_SCAN, %VAR%, 없는 폴더·상대 경로는 오류', () => {
  const base = path.join(tmp, 'od');
  fs.mkdirSync(path.join(base, 'FBKR_SCAN'), { recursive: true });
  assert.deepStrictEqual(S.resolveFolder('', { OneDriveCommercial: base }), { folder: path.join(base, 'FBKR_SCAN'), exists: true, error: '' });
  assert.strictEqual(S.resolveFolder('%X%\\FBKR_SCAN', { X: base }).exists, true);
  assert.ok(S.resolveFolder('', {}).error);
  assert.ok(/전체 경로/.test(S.resolveFolder('scan', {}).error));
  assert.ok(/폴더가 없습니다/.test(S.resolveFolder(path.join(tmp, 'none'), {}).error));
});
test('PDF 쪽 수 어림 · 같은 이름 피하기', () => {
  assert.strictEqual(S.pdfPages(Buffer.from('/Type /Page /Type/Page /Type /Pages')), 2);
  const dir = path.join(tmp, 'free'); fs.mkdirSync(dir);
  put(dir, 'a.pdf');
  assert.strictEqual(S.freeName(dir, 'a', 'pdf'), 'a (2).pdf');
  assert.strictEqual(S.freeName(dir, 'b', 'pdf'), 'b.pdf');
});
test('훑기: 스캐너 이름만, 방금 쓴 파일은 stable 아님, 오래된 것부터', () => {
  const dir = path.join(tmp, 'list'); fs.mkdirSync(dir);
  put(dir, '20261221161938.pdf');
  put(dir, '20261220100000.pdf'); old(path.join(dir, '20261220100000.pdf'), 10 * 60000);
  put(dir, '20261222090000.pdf', null, true);
  put(dir, '이미_바꾼_이름.pdf');
  const l = S.listRaw(dir);
  assert.deepStrictEqual(l.map((f) => f.name), ['20261220100000.pdf', '20261221161938.pdf', '20261222090000.pdf']);
  assert.deepStrictEqual(l.map((f) => f.stable), [true, true, false]);
});

function scanner(dir, ask) {
  const calls = [];
  const sc = S.createScanner({ stateFile: path.join(dir, '..', path.basename(dir) + '.state.json'), env: {}, claude: { model: 'fake' }, log: () => {},
    ask: async (wd, text, opts) => { calls.push({ wd, text, files: fs.readdirSync(wd) }); return ask(text, calls.length); } });
  return { sc, calls };
}
test('실행: 새 스캔만 앞 3쪽으로 물어 이름을 바꾸고, 같은 이름은 (2), 이력에 남김 · 다시 돌려도 바뀐 파일은 안 봄', async () => {
  const dir = path.join(tmp, 'run'); fs.mkdirSync(dir);
  put(dir, '20261221161938.pdf'); put(dir, '20261221161940.pdf'); put(dir, '20261222090000.pdf', null, true);
  put(dir, '20261221_공문_한국선급.pdf');
  const { sc, calls } = scanner(dir, () => ({ out: { readable: true, name: '20261221_공문_한국선급', kind: '공문' }, cost: 0.003 }));
  const r = sc.start({ folder: dir, why: 'manual' });
  assert.deepStrictEqual([r.ok, r.started, r.total, r.left], [true, true, 2, 1]);
  assert.ok(sc.start({ folder: dir }).running, '도는 중에는 또 시작하지 않음');
  await wait(sc);
  assert.strictEqual(calls.length, 2);
  assert.deepStrictEqual(calls[0].files, ['scan.pdf'], '작업 폴더에는 사본 하나');
  assert.ok(/pages: "1-2"/.test(calls[0].text), '쪽 수가 2면 1-2');
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['20261221_공문_한국선급 (2).pdf', '20261221_공문_한국선급 (3).pdf', '20261221_공문_한국선급.pdf', '20261222090000.pdf'].sort());
  const st = sc.status({ folder: dir });
  assert.deepStrictEqual(st.pending.map((f) => f.name), ['20261222090000.pdf']);
  assert.deepStrictEqual(st.history.map((h) => h.from), ['20261221161940.pdf', '20261221161938.pdf'], '최근 것 먼저');
  assert.deepStrictEqual([st.last.renamed, st.last.failed, st.last.left], [2, 0, 1]);
  const again = sc.start({ folder: dir });
  assert.strictEqual(again.total, 0);
  await wait(sc);
  assert.strictEqual(calls.length, 2);
});
test('실패: 읽을 수 없는 스캔은 바로 건너뜀, Claude 오류는 3번까지 다시', async () => {
  const dir = path.join(tmp, 'fail'); fs.mkdirSync(dir);
  put(dir, '20261221000001.pdf'); put(dir, '20261221000002.pdf');
  const { sc, calls } = scanner(dir, (text) => {
    if (/000001/.test(text)) return { out: { readable: false, name: '', kind: '' } };
    throw new Error('시간 초과');
  });
  for (let i = 0; i < 4; i++) { sc.start({ folder: dir }); await wait(sc); }
  assert.strictEqual(calls.filter((c) => /000001/.test(c.text)).length, 1, '읽을 수 없음 → 한 번만');
  assert.strictEqual(calls.filter((c) => /000002/.test(c.text)).length, 3, '오류 → 세 번');
  const st = sc.status({ folder: dir });
  assert.ok(st.pending.every((f) => f.skipped), '둘 다 건너뜀 표시');
  assert.deepStrictEqual(fs.readdirSync(dir).filter((x) => x.endsWith('.pdf')).sort(), ['20261221000001.pdf', '20261221000002.pdf'], '원본 그대로');
});
test('실행: 폴더가 없으면 ok:false 와 이유, 마지막 실행에 남김', () => {
  const dir = path.join(tmp, 'nofolder-state'); fs.mkdirSync(dir);
  const { sc } = scanner(dir, () => ({}));
  const r = sc.start({ folder: path.join(tmp, 'none') });
  assert.ok(!r.ok && /폴더가 없습니다/.test(r.error));
  assert.ok(/폴더가 없습니다/.test(sc.status({ folder: path.join(tmp, 'none') }).last.error));
});

(async () => {
  for (const [name, fn] of queue) {
    n++;
    try { await fn(); console.log(`ok   ${name}`); }
    catch (e) { failed++; console.log(`FAIL ${name}\n     ${e && e.stack || e}`); }
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  console.log(`\n${failed ? `실패 ${failed}건 / ` : ''}통과 ${n - failed}건`);
  process.exit(failed ? 1 : 0);
})();
