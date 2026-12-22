/* 스캔 파일 이름 바꾸기 — Help 서버의 GET /scan · POST /scan/run · POST /scan/cancel (2026-12-22).
 * 확장은 이 PC 의 파일을 읽거나 이름을 바꿀 수 없으므로 서버가 한다: 확장 백그라운드(background.js scanTick — 근무시간 중 설정한 간격, 기본 1시간)나 설정 › 스캔 [지금 확인]이 부르면
 *   스캔 폴더(기본 %OneDriveCommercial%\FBKR_SCAN — 이 PC 의 회사 OneDrive 동기화 폴더)에서 스캐너 이름 그대로인 파일(lib/scan-core.js isRaw — 20261221161938.pdf)을 찾아
 *   하나씩 작업 폴더(임시 폴더)에 사본을 두고 claude -p 를 --tools Read(--permission-mode dontAsk) 로 돌려 앞 3쪽만 읽게 하고(Read 의 pages "1-3" — 쪽을 그림으로 받아 OCR 구실),
 *   이름 규칙대로 지은 이름(--json-schema)으로 원본의 이름을 바꾼다. 같은 이름이 있으면 " (2)" 를 붙이고, 내용·위치는 건드리지 않는다.
 * classify.js·staff-chat.js 처럼 이 저장소가 아닌 임시 폴더에서 --safe-mode 로 돈다(CLAUDE.md·훅·MCP·세션 기록 없이). 한 번에 하나만 돌고, 파일마다 자동 분류와 같은 자리(CLASSIFY_SLOTS)를 나눠 쓴다.
 * 기록은 help-server/.scan.json(git 제외): 바꾼 이력(최근 100) · 못 바꾼 파일(skip — 읽을 수 없는 스캔은 바로, 실패는 3번 뒤 더 보지 않음) · 마지막 실행. 콘솔에는 원래 이름 → 새 이름만 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const SCAN = require('../lib/scan-core.js');

const WORK_DIR = path.join(os.tmpdir(), 'krx-help-scan');
const STABLE_MS = 60000;       // 이 안에 바뀐 파일은 아직 쓰는 중(스캔·동기화)으로 보고 다음에
const TRIES = 3;               // Claude·이름 바꾸기 실패가 이만큼 쌓이면 그 파일은 더 보지 않음
const HISTORY = 100;
const RETRY_MS = 8000;         // claude.exe 가 시작하다 결과 없이 죽으면(staff-chat.js 와 같음) 한 번 더
const str = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n || 300);

/** 폴더 칸 → 실제 경로. 비면 회사 OneDrive(OneDriveCommercial → OneDrive) 아래 FBKR_SCAN, %VAR% 는 환경 변수로 */
function resolveFolder(folder, env) {
  const e = env || process.env;
  let f = String(folder || '').trim().replace(/^"(.*)"$/, '$1');
  if (!f) {
    const base = e.OneDriveCommercial || e.OneDrive || '';
    if (!base) return { folder: '', exists: false, error: '스캔 폴더를 정하지 않았고 OneDrive 폴더도 찾지 못했습니다 — 설정 › 스캔에 폴더를 적으세요' };
    f = path.join(base, 'FBKR_SCAN');
  }
  f = f.replace(/%([^%]+)%/g, (m, k) => (e[k] != null ? e[k] : m));
  if (!path.isAbsolute(f)) return { folder: f, exists: false, error: `전체 경로로 적으세요 (예: D:\\OneDrive - 한국선급\\FBKR_SCAN): ${f}` };
  f = path.resolve(f);
  let st = null;
  try { st = fs.statSync(f); } catch (x) {}
  if (!st || !st.isDirectory()) return { folder: f, exists: false, error: `폴더가 없습니다: ${f}` };
  return { folder: f, exists: true, error: '' };
}

/** 폴더의 새 스캔 파일(스캐너 이름) — 오래된 것부터. stable: STABLE_MS 전에 다 쓴 것 */
function listRaw(folder, pattern, now) {
  const t = now || Date.now();
  const out = [];
  for (const d of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!d.isFile() || !SCAN.isRaw(d.name, pattern)) continue;
    let st; try { st = fs.statSync(path.join(folder, d.name)); } catch (e) { continue; }
    out.push({ name: d.name, size: st.size, mtime: st.mtimeMs, stable: st.size > 0 && t - st.mtimeMs >= STABLE_MS });
  }
  return out.sort((a, b) => a.mtime - b.mtime || a.name.localeCompare(b.name));
}

/** PDF 쪽 수 어림: /Type /Page(s 아님) 의 수. 객체 스트림 안에 있으면 0(모름) */
function pdfPages(buf) {
  const m = buf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g);
  return m ? m.length : 0;
}

/** 같은 이름이 있으면 " (2)" … — 자기 자신(대소문자만 다른 이름)은 괜찮음 */
function freeName(folder, base, ext, self) {
  for (let i = 1; i < 100; i++) {
    const name = `${base}${i > 1 ? ` (${i})` : ''}.${ext}`;
    const p = path.join(folder, name);
    if (!fs.existsSync(p) || (self && p.toLowerCase() === self.toLowerCase())) return name;
  }
  return `${base} (${Date.now().toString(36)}).${ext}`;
}

/** claude -p 한 번: 작업 폴더(dir)에서 Read 만 — opts { bins, model, fallback, env, timeoutMs, kill, onChild } → 구조화된 답 { out, cost } */
function askClaude(dir, text, opts) {
  const args = ['-p', '--model', opts.model, '--safe-mode', '--tools', 'Read', '--permission-mode', 'dontAsk', '--no-session-persistence', '--strict-mcp-config', '--effort', 'low',
    '--system-prompt', SCAN.SYSTEM, '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(SCAN.SCHEMA)];
  if (opts.fallback && opts.fallback !== opts.model) args.push('--fallback-model', opts.fallback);
  return new Promise((resolve, reject) => {
    let settled = false;
    const end = (err, val) => { if (settled) return; settled = true; if (err) reject(err); else resolve(val); };
    const attempt = (bins, retried) => {
      const started = Date.now();
      const child = spawn(bins[0], args, { cwd: dir, env: opts.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      if (opts.onChild) opts.onChild(child);
      let buf = '', errTail = '', result = null, moved = false;
      const timer = setTimeout(() => { if (opts.kill) opts.kill(child); else child.kill(); end(new Error(`시간 초과 (${Math.round(opts.timeoutMs / 1000)}초)`)); }, opts.timeoutMs);
      const onLine = (line) => { try { const ev = JSON.parse(line); if (ev && ev.type === 'result') result = ev; } catch (e) {} };
      child.on('error', (e) => {
        clearTimeout(timer);
        if (e && e.code === 'ENOENT' && bins.length > 1) { moved = true; return attempt(bins.slice(1), retried); }
        end(new Error(e && e.code === 'ENOENT' ? 'claude CLI 를 찾지 못했습니다 (PATH 또는 KRX_HELP_CLAUDE 확인)' : String((e && e.message) || e)));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(text, 'utf8');
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => { buf += d; let nl; while ((nl = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (l) onLine(l); } });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => { errTail = (errTail + d).slice(-2000); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (moved || settled) return;
        if (buf.trim()) onLine(buf.trim());
        if (!result && code !== 0 && !retried && Date.now() - started < RETRY_MS) return attempt(bins, true);
        if (!result) return end(new Error(str(errTail.split(/\r?\n/).filter((l) => l && !/unrecognized_model/.test(l)).pop() || `Claude 가 결과 없이 끝났습니다 (exit ${code})`)));
        if (result.is_error) return end(new Error(str(result.result || result.subtype || '이름 짓기 실패')));
        let out = result.structured_output;
        if (!out) { try { out = JSON.parse(String(result.result || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch (e) { out = null; } }
        if (!out) return end(new Error('Claude 의 답을 읽지 못했습니다'));
        end(null, { out, cost: result.total_cost_usd });
      });
    };
    attempt(opts.bins, false);
  });
}

/**
 * 스캐너 하나 (서버가 하나 만든다). deps:
 *  stateFile — 기록 파일 · claude — { bins, model, fallback, env, kill } · timeoutMs · slot — { take(): Promise<bool>, done() } (자동 분류와 나눠 쓰는 자리) ·
 *  ask(dir, text, opts) — 테스트용 바꿔 끼우기(기본 askClaude) · log(text) · env(폴더 풀이용)
 */
function createScanner(deps) {
  const d = Object.assign({ timeoutMs: 120000, ask: askClaude, log: () => {}, env: process.env, slot: { take: async () => true, done() {} } }, deps);
  let job = null;           // { why, folder, startedAt, total, done, current, renamed, failed, skipped, cancel, child }
  const load = () => { try { const s = JSON.parse(fs.readFileSync(d.stateFile, 'utf8')); return s && typeof s === 'object' ? s : {}; } catch (e) { return {}; } };
  const save = (s) => { try { fs.writeFileSync(d.stateFile, JSON.stringify(s, null, 1)); } catch (e) {} };
  const keyOf = (folder, name) => `${folder}\\${name}`.toLowerCase();
  function patch(fn) { const s = load(); s.skip = s.skip || {}; s.history = Array.isArray(s.history) ? s.history : []; fn(s); s.history = s.history.slice(-HISTORY); save(s); return s; }
  function skipOf(s, folder, name) { const k = s.skip && s.skip[keyOf(folder, name)]; return k && (k.final || k.tries >= TRIES) ? k : null; }

  /** GET /scan — 폴더 · 남은 새 스캔 파일 · 진행 · 최근 이력 */
  function status(q) {
    const r = resolveFolder(q && q.folder, d.env);
    const s = load();
    let pending = [];
    if (r.exists) {
      try {
        pending = listRaw(r.folder, q && q.pattern).map((f) => {
          const k = skipOf(s, r.folder, f.name);
          return Object.assign(f, k ? { skipped: k.why || '건너뜀' } : {});
        });
      } catch (e) { r.error = `폴더를 읽지 못했습니다: ${str(e.message, 200)}`; }
    }
    return {
      ok: true, folder: r.folder, exists: r.exists, error: r.error, model: d.claude && d.claude.model,
      running: !!job, job: job ? { why: job.why, startedAt: job.startedAt, total: job.total, done: job.done, current: job.current, renamed: job.renamed } : null,
      pending, history: (s.history || []).filter((h) => !r.folder || h.folder === r.folder).slice(-30).reverse(), last: s.last || null
    };
  }

  /** 파일 하나: 사본 → Claude → 이름 바꾸기. → { to, kind } | throw (e.final 이면 다시 시도 안 함) */
  async function one(folder, f, cfg) {
    const src = path.join(folder, f.name);
    const ext = SCAN.extOf(f.name);
    const dir = path.join(WORK_DIR, `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);
    fs.mkdirSync(dir, { recursive: true });
    try {
      const copy = path.join(dir, `scan.${ext}`);
      fs.copyFileSync(src, copy);
      const pages = SCAN.pagesFor(ext, ext === 'pdf' ? pdfPages(fs.readFileSync(copy)) : 0);
      const text = SCAN.prompt({ file: copy, pages, original: f.name, mtime: f.mtime, guide: cfg.guide });
      if (!(await d.slot.take())) throw new Error('다른 Claude 요청이 밀려 있습니다 — 다음 확인 때');
      let res;
      try { res = await d.ask(dir, text, Object.assign({}, d.claude, { timeoutMs: d.timeoutMs, onChild: (c) => { if (job) job.child = c; } })); }
      finally { d.slot.done(); if (job) job.child = null; }
      const p = SCAN.parse(res && res.out);
      if (!p.ok) { const e = new Error(p.why); e.final = true; throw e; }
      let now;
      try { now = fs.statSync(src); } catch (e) { const x = new Error('읽는 동안 파일이 없어졌습니다'); x.final = true; throw x; }
      if (now.size !== f.size || Math.abs(now.mtimeMs - f.mtime) > 1) throw new Error('읽는 동안 파일이 바뀌었습니다 — 다음 확인 때');
      const to = freeName(folder, p.name, ext, src);
      fs.renameSync(src, path.join(folder, to));
      return { to, kind: p.kind, cost: res.cost };
    } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {} }
  }

  async function work(folder, files, cfg) {
    for (const f of files) {
      if (job.cancel) break;
      job.current = f.name;
      try {
        const r = await one(folder, f, cfg);
        job.renamed++;
        d.log(`스캔 이름 바꿈: ${f.name} → ${r.to}${r.cost ? ` ($${r.cost.toFixed(4)})` : ''}`);
        patch((s) => { delete s.skip[keyOf(folder, f.name)]; s.history.push({ at: Date.now(), folder, from: f.name, to: r.to, kind: r.kind }); });
      } catch (e) {
        if (job.cancel) break;
        const why = str((e && e.message) || e, 200);
        job.failed++;
        d.log(`스캔 이름 못 바꿈: ${f.name} — ${why}`);
        patch((s) => {
          const k = keyOf(folder, f.name), prev = s.skip[k] || { tries: 0 };
          s.skip[k] = { at: Date.now(), why, tries: prev.tries + 1, final: !!(e && e.final) };
          s.history.push({ at: Date.now(), folder, from: f.name, to: '', error: why, final: !!(e && e.final) || prev.tries + 1 >= TRIES });
        });
      }
      job.done++;
    }
  }

  /** POST /scan/run — body { folder, pattern, guide, max, why } → 바로 답하고 뒤에서 돈다: { ok, started, total, left, folder } | { ok:false, error } */
  function start(body) {
    if (job) return { ok: true, started: false, running: true, error: '이미 확인하는 중입니다' };
    const cfg = SCAN.cfgOf(Object.assign({}, body, { enabled: true }));
    const r = resolveFolder(body && body.folder, d.env);
    if (!r.exists) { patch((s) => { s.last = { at: Date.now(), endedAt: Date.now(), folder: r.folder, error: r.error, why: str(body && body.why, 20) }; }); return { ok: false, kind: 'nofolder', folder: r.folder, error: r.error }; }
    let all;
    try { all = listRaw(r.folder, cfg.pattern); } catch (e) { return { ok: false, kind: 'read', folder: r.folder, error: `폴더를 읽지 못했습니다: ${str(e.message, 200)}` }; }
    const s = patch((st) => {   // 없어진 파일(이름을 직접 바꿈·지움)의 skip 은 버림
      const here = new Set(all.map((f) => keyOf(r.folder, f.name)));
      for (const k of Object.keys(st.skip)) if (k.startsWith(`${r.folder}\\`.toLowerCase()) && !here.has(k)) delete st.skip[k];
    });
    const todo = all.filter((f) => f.stable && !skipOf(s, r.folder, f.name));
    const files = todo.slice(0, cfg.max);
    const left = all.length - files.length;
    job = { why: str(body && body.why, 20) || 'manual', folder: r.folder, startedAt: Date.now(), total: files.length, done: 0, current: '', renamed: 0, failed: 0, cancel: false, child: null };
    const j = job;
    (async () => {
      try { if (files.length) await work(r.folder, files, cfg); }
      catch (e) { d.log(`스캔 확인 실패: ${str(e && e.message, 200)}`); }
      finally {
        patch((st) => { st.last = { at: j.startedAt, endedAt: Date.now(), folder: r.folder, why: j.why, total: j.total, renamed: j.renamed, failed: j.failed, canceled: !!j.cancel, left: Math.max(0, all.length - j.renamed - j.failed) }; });
        job = null;
      }
    })();
    return { ok: true, started: true, folder: r.folder, total: files.length, left };
  }

  function cancel() {
    if (!job) return { ok: true, idle: true };
    job.cancel = true;
    if (job.child && d.claude && d.claude.kill) d.claude.kill(job.child);
    return { ok: true };
  }
  return { status, start, cancel, busy: () => !!job };
}

module.exports = { createScanner, resolveFolder, listRaw, pdfPages, freeName, askClaude, WORK_DIR, STABLE_MS, TRIES };
