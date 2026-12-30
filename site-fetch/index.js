/* site-fetch — 증빙 찾아오기 (0.8.5). 다른 웹 사이트에 가서 카드 거래의 증빙 서류를 가져오는 부분만 따로 모은 모듈(이 폴더). 확장 코드·Help Chat 과 섞지 않는다.
 * 확장 백그라운드(lib/prep-fetch.js)가 "자주 사용" 으로 등록한 가맹점 사이트(주소·종류·가져올 서류·로그인 정보)와 거래를 Help 서버의 POST /fetch 로 보내면(server.js 는 route() 만 이어 붙임),
 * 작업용 Chrome(chrome.js)을 CDP 로 열어 두고 Claude Code CLI 를 헤드리스로 돌려(claude -p) 그 사이트에 로그인해 이 거래의 거래명세서(강의면 수강증·강의내용도)를 찾아 PDF·이미지로 저장하게 한다.
 * 단독 실행(확장·서버 없이 시험): node site-fetch/run.js <요청.json>
 *  - Claude: 임시 작업 폴더(%TEMP%\krx-help-fetch\<id>)에서 --safe-mode --restricted(파일 도구는 그 폴더 안만) · 도구는 Bash/PowerShell(node cdp.mjs … 만 허용)·Read(화면 사진 view.jpg) ·
 *    --permission-mode dontAsk(허용 목록 밖은 묻지 않고 거절) · 세션 기록 없음. 브라우저 손잡이는 cdp.mjs 를 그 폴더에 복사한 것. 규칙·사이트 안내는 prompt.js · sites/*.md
 *  - 비밀번호: 작업 폴더 밖의 파일(KRX_FETCH_SECRET)로만 손잡이에 넘기고 작업이 끝나면 지운다. 손잡이가 출력에서 가리고 인자로도 받지 않아 Claude 에는 보이지 않는다.
 *  - 결과: 손잡이가 out/ 에 저장하고 out/files.json 에 적은 서류 중 Claude 의 구조화 출력(files)이 고른 것 → 확장이 GET /fetch/file 로 받아 청구 준비 첨부 파일로 넣는다.
 * 한 번에 하나만 돈다(작업용 Chrome 창 하나). 가맹점이 브라우저를 골랐으면(요청의 site.browser — 바탕화면 Chrome 바로가기 이름·디버그 포트·주소) 작업용 창 대신 그 Chrome 에 붙는다(chrome.js ensureBrowser(spec)).
 * 환경 변수: KRX_FETCH_MODEL(Help 서버의 KRX_HELP_MODEL) · KRX_FETCH_TIMEOUT_MIN(15) · KRX_FETCH_BUDGET_USD(0 = 제한 없음) · KRX_FETCH_CHROME · KRX_FETCH_PROFILE · KRX_FETCH_CDP · KRX_FETCH_HEADLESS (chrome.js) */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const chrome = require('./chrome');
const P = require('./prompt');
const AZ = require('./azure-api');

const JOB_ROOT = path.join(os.tmpdir(), 'krx-help-fetch');
const HELPER = path.join(__dirname, 'cdp.mjs');
const SKILL_REL = '.claude/skills/fetch-site/SKILL.md';   // 사이트 붙이기 절차(fetch-site 스킬) — 설정 페이지의 [스킬 복사]가 GET /fetch/skill 로 받아 감
const SKILL = path.join(__dirname, '..', ...SKILL_REL.split('/'));
const TIMEOUT_MS = (Number(process.env.KRX_FETCH_TIMEOUT_MIN) || 15) * 60000;
const BUDGET = Number(process.env.KRX_FETCH_BUDGET_USD) || 0;   // 한 번에 쓸 최대 금액(달러, 0 이면 제한 없음) — claude --max-budget-usd
const KEEP_MS = 6 * 3600000;   // 끝난 작업 폴더(받은 서류)를 지우기까지
const MAX_LINES = 600, KEEP_JOBS = 20;
const oneLine = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/* 손잡이는 Node 22+ 의 내장 WebSocket 을 쓴다 → 못 쓰면 이유 글, 쓸 수 있으면 '' */
function available() { return typeof WebSocket === 'function' ? '' : `Node ${process.versions.node} — 증빙 찾아오기에는 Node 22 이상이 필요합니다`; }

/* ---------- 작업 ---------- */
const jobs = new Map();
let running = null;   // { job, child, timer, opts }
function log(job, k, s) { if (job.lines.length < MAX_LINES) job.lines.push({ t: Date.now(), k, s: oneLine(s, 240) }); if (job.onLine) job.onLine(k, s); }
function cleanupOld() {
  try {
    for (const f of fs.readdirSync(JOB_ROOT)) {
      const p = path.join(JOB_ROOT, f);
      if (running && running.job.dir === p) continue;
      let st; try { st = fs.statSync(p); } catch (e) { continue; }
      const age = Date.now() - st.mtimeMs;
      if (f.endsWith('.secret.json') ? age > 3600000 : age > KEEP_MS) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) {} }
    }
  } catch (e) {}
}
cleanupOld();
function runHelper(job, args, env, ms) {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(job.dir, 'cdp.mjs')].concat(args), { cwd: job.dir, env, timeout: ms || 60000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve({ ok: !err, out: String(out || '').trim() }));
  });
}
const busy = () => (running ? running.job.id : '');

/* 도구 사용 → 한 줄 로그 ("브라우저 click 12"). Read 는 화면 보기 */
function toolLine(name, input) {
  const i = input || {};
  if (/^(Bash|PowerShell)$/.test(name)) { const m = /node\s+(?:\.[\\/])?cdp\.mjs\s*([\s\S]*)$/.exec(String(i.command || '')); return m ? `브라우저 ${oneLine(m[1], 140)}` : `${name} ${oneLine(i.command, 120)}`; }
  if (name === 'Read') return '화면 사진 보기';
  if (name === 'StructuredOutput') return '결과 정리';
  return name;
}
function onEvent(job, ev, tools) {
  if (!ev || typeof ev !== 'object') return;
  if (ev.type === 'system' && ev.subtype === 'init') log(job, 'info', `Claude 시작 (${ev.model || job.model})`);
  else if (ev.type === 'assistant') {
    for (const b of (ev.message && ev.message.content) || []) {
      if (b.type === 'text' && String(b.text || '').trim()) { job.say = oneLine(String(b.text).trim().split(/\r?\n/)[0], 160); log(job, 'say', job.say); }
      else if (b.type === 'tool_use') { tools.set(b.id, b.name); log(job, 'tool', toolLine(b.name, b.input)); }
    }
  } else if (ev.type === 'user') {
    const c = ev.message && ev.message.content;
    for (const b of Array.isArray(c) ? c : []) {
      if (b.type !== 'tool_result') continue;
      const text = typeof b.content === 'string' ? b.content : (Array.isArray(b.content) ? b.content.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : '');
      const first = String(text || '').split(/\r?\n/).find((l) => l.trim()) || '';
      if (b.is_error) log(job, 'warn', first || '도구 오류');
      else if (/^(Bash|PowerShell)$/.test(tools.get(b.tool_use_id) || '') && /^(저장|→|열림|\(새 탭|\(다른|나옴|오류|뺐습니다|창|"|아이디|비밀번호)/.test(first)) log(job, 'info', first);
    }
  } else if (ev.type === 'result') job.result = ev;
}

function view(job, since) {
  const { lines, result, dir, input, env, secret, onLine, relay, ...rest } = job;
  const from = Math.max(0, Number(since) || 0);
  return { ok: true, job: Object.assign(rest, { elapsedMs: (job.endedAt || Date.now()) - job.startedAt }), lines: lines.slice(from), next: lines.length };
}
function find(id) { return jobs.get(String(id || '')) || null; }
/* 받은 서류 하나: 작업의 files 에 있는 이름만 */
function file(id, name) {
  const job = find(id);
  if (!job || !Array.isArray(job.files)) return null;
  const f = job.files.find((x) => x.name === String(name || ''));
  if (!f) return null;
  try { return { buf: fs.readFileSync(path.join(job.dir, 'out', f.name)), mime: f.mime, path: path.join(job.dir, 'out', f.name) }; } catch (e) { return null; }
}

/* input = prompt.clean(요청), opts: { bins: [claude 실행 파일 후보], model, fallback, env, kill(child), onLine?(k, s), onDone?(job) } → job (곧바로 돌려주고 뒤에서 진행) */
function start(input, opts) {
  if (running) { const e = new Error('다른 찾아오기가 진행 중입니다'); e.kind = 'busy'; e.id = running.job.id; throw e; }
  cleanupOld();
  const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + crypto.randomBytes(3).toString('hex');
  const dir = path.join(JOB_ROOT, id);
  const job = { id, state: 'running', label: input.site.label, docs: input.site.docs, startedAt: Date.now(), endedAt: 0, lines: [], say: '', summary: '', error: '', item: '', matched: '', ref: '', howto: '', files: null, missing: [], cost: 0, model: opts.model, dir, input, onLine: opts.onLine };
  if (opts.relay) job.relay = newRelay(opts.relay);
  jobs.set(id, job);
  for (const k of Array.from(jobs.keys()).slice(0, -KEEP_JOBS)) jobs.delete(k);
  running = { job, child: null, opts, timer: setTimeout(() => cancel(id, `시간 초과 (${Math.round(TIMEOUT_MS / 60000)}분)`), TIMEOUT_MS) };
  log(job, 'info', `${input.site.label}: ${input.site.docs.join(' · ')} 찾기`);
  run(job, input, opts).catch((e) => finish(job, { state: 'error', error: oneLine((e && e.message) || e, 300) }));
  return job;
}
async function run(job, input, opts) {
  if (AZ.applies(input)) {   // Azure 인보이스(가맹점 이름의 G 번호): 포털 화면 대신 청구 API 로 — 사내망이 portal.azure.com 을 막아도 됨 (azure-api.js). 못 하면 아래 브라우저 경로
    const az = await AZ.fetchInvoice(job, input, (k, s) => log(job, k, s), opts.env);
    if (job.state !== 'running') return;
    if (az.patch) return finish(job, az.patch);
    if (az.skip) log(job, 'warn', `청구 API 로 못 받음 — ${az.skip} · 포털 화면으로 찾습니다`);
  }
  let st0;
  if (job.relay) {   // 확장 중계(디버그 포트 없이 — 확장의 chrome.debugger 로 지금 브라우저의 탭에서, 2026-12-02 사용자 "cdp 쓰지 말고"): cdp.mjs → POST /fetch/relay/call → 확장이 GET /fetch/relay/next 로 받아 실행
    log(job, 'info', '이 브라우저(확장)에서 찾음');
    st0 = { relay: { url: job.relay.base, id: job.id, token: job.relay.token }, external: true, hidden: false, reuse: true, site: input.site.url, tabs: [], cur: '' };
  } else {
    const browser = await chrome.ensureBrowser(input.site.browser);   // 가맹점이 고른 Chrome(바로가기 이름·포트·주소) → 없으면 local.json·환경 변수·기본 작업용 프로필
    if (job.state !== 'running') return;
    log(job, 'info', browser.external ? `브라우저 ${browser.label || browser.http} 에 연결${browser.launched ? ' (바로가기로 띄움)' : ''}${browser.fallback ? ` — ${browser.fallback}` : ''}` : browser.launched ? '작업용 Chrome 을 띄움' : '작업용 Chrome 에 연결');
    st0 = { cdp: browser.http, external: !!browser.external, hidden: !chrome.SHOW && !(browser.external && chrome.REUSE), reuse: !!browser.external && chrome.REUSE, site: input.site.url, tabs: [], cur: '' };
  }
  fs.mkdirSync(path.join(job.dir, 'out'), { recursive: true });
  fs.copyFileSync(HELPER, path.join(job.dir, 'cdp.mjs'));
  fs.writeFileSync(path.join(job.dir, 'state.json'), JSON.stringify(st0));   // hidden: 작업 창을 화면 밖에서 (cdp.mjs newTarget · showWindow, KRX_FETCH_SHOW=1 이면 보이게) · reuse: 평소 브라우저에 그 사이트 탭이 열려 있으면 그 탭에서 (cdp.mjs cmdOpen, KRX_FETCH_REUSE=0 이면 늘 새 창)
  const env = Object.assign({}, opts.env);
  delete env.KRX_FETCH_SECRET;
  if (input.cred.id || input.cred.pw) {
    job.secret = path.join(JOB_ROOT, `${job.id}.secret.json`);   // 작업 폴더 밖 — Claude 의 파일 도구(--restricted)가 닿지 않는 곳
    fs.writeFileSync(job.secret, JSON.stringify({ id: input.cred.id, pw: input.cred.pw, hosts: P.loginHosts(input), site: input.site.url }), { mode: 0o600 });   // hosts·site: 이 값을 넣어도 되는 로그인 출처 — 손잡이 login 이 칸의 문서 출처를 맞춰 봄(메일함·다른 사이트면 거절)
    env.KRX_FETCH_SECRET = job.secret;
  }
  job.env = env;
  const first = P.mailStart(input) || input.site.url;   // 메일에서 찾기면 메일함 검색 화면부터 (prompt.js mailStart)
  if (first !== input.site.url) log(job, 'info', `메일(${P.MAIL[input.mail].label})에서 찾음`);
  const o = await runHelper(job, ['open', first], env, 45000);   // 사이트를 먼저 열어 둠 (Claude 를 부르기 전에 브라우저 경로 확인)
  if (!o.ok) throw new Error(`사이트를 열지 못했습니다: ${oneLine(o.out.replace(/^오류:\s*/, ''), 200)}`);
  log(job, 'info', o.out.split(/\r?\n/)[0]);
  if (job.state !== 'running') return;
  let st = null; try { st = JSON.parse(fs.readFileSync(path.join(job.dir, 'state.json'), 'utf8')); } catch (e) {}   // open 이 열려 있던 탭을 빌렸는지(borrowed)
  const { prompt, schema } = P.build(Object.assign({}, input, { borrowed: !!(st && st.borrowed) }));
  const allow = ['node cdp.mjs', 'node ./cdp.mjs'].flatMap((c) => [`Bash(${c} *)`, `Bash(${c})`, `PowerShell(${c} *)`, `PowerShell(${c})`]).concat(['Read']);
  const deny = ['cat', 'type', 'more', 'less', 'head', 'tail', 'env', 'printenv', 'set', 'Get-Content', 'gc', 'Get-ChildItem', 'dir', 'ls', 'curl', 'wget', 'Invoke-WebRequest', 'iwr']   // 손잡이 말고는 못 쓰지만(dontAsk) 혹시 자동 허용되는 읽기 명령까지 막음
    .flatMap((c) => [`Bash(${c} *)`, `Bash(${c})`, `PowerShell(${c} *)`, `PowerShell(${c})`]);
  const args = ['-p', '--model', opts.model, '--safe-mode', '--restricted', '--tools', 'Bash,PowerShell,Read', '--allowedTools', ...allow, '--disallowedTools', ...deny,
    '--permission-mode', 'dontAsk', '--no-session-persistence', '--strict-mcp-config', '--system-prompt', P.SYSTEM,
    '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(schema)];
  if (opts.fallback && opts.fallback !== opts.model) args.push('--fallback-model', opts.fallback);
  if (BUDGET > 0) args.push('--max-budget-usd', String(BUDGET));
  spawnClaude(job, input, args, prompt, env, opts.bins);
}
function spawnClaude(job, input, args, prompt, env, bins) {
  const child = spawn(bins[0], args, { cwd: job.dir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  if (running && running.job === job) running.child = child;
  const tools = new Map();
  let buf = '', errTail = '', failed = false;
  child.on('error', (e) => {
    failed = true;
    if (e && e.code === 'ENOENT' && bins.length > 1) return spawnClaude(job, input, args, prompt, env, bins.slice(1));
    finish(job, { state: 'error', error: e && e.code === 'ENOENT' ? 'claude CLI 를 찾지 못했습니다 (PATH 또는 KRX_HELP_CLAUDE 확인)' : String((e && e.message) || e) });
  });
  child.stdin.on('error', () => {});
  child.stdin.end(prompt, 'utf8');
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => { buf += d; let nl; while ((nl = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (l) { try { onEvent(job, JSON.parse(l), tools); } catch (e) {} } } });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { errTail = (errTail + d).slice(-2000); });
  child.on('close', (code) => {
    if (failed || job.state !== 'running') return;
    if (buf.trim()) { try { onEvent(job, JSON.parse(buf.trim()), tools); } catch (e) {} }
    const r = job.result;
    let manifest = [];
    try { manifest = JSON.parse(fs.readFileSync(path.join(job.dir, 'out', 'files.json'), 'utf8')); } catch (e) {}
    const out = r && !r.is_error ? (r.structured_output || (() => { try { return JSON.parse(String(r.result || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch (e) { return null; } })()) : null;
    const res = P.parse(input, out, manifest);
    const cost = r ? Number(r.total_cost_usd) || 0 : 0;
    if (!r || (r.is_error && !res.files.length)) {
      const why = /budget/i.test(String(r && r.subtype)) ? `한 번에 쓸 금액(KRX_FETCH_BUDGET_USD $${BUDGET})을 넘어 멈췄습니다`
        : (r && (r.result || r.subtype)) || errTail.split(/\r?\n/).filter((l) => l && !/unrecognized_model/.test(l)).pop() || `Claude 가 결과 없이 끝났습니다 (exit ${code})`;
      return finish(job, Object.assign(res, { state: 'error', error: oneLine(why, 300), cost }));
    }
    finish(job, Object.assign(res, { state: res.files.length ? 'done' : 'empty', summary: res.summary || (res.files.length ? `${res.files.length}개 저장` : '찾지 못함'), cost }));
  });
}
async function finish(job, patch) {
  if (job.state !== 'running') return;
  const keepTabs = patch.state !== 'done';   // 실패·못 찾음이면 탭을 남겨 사용자가 이어서 보게(로그인·추가 인증을 직접 하면 다음에는 그 세션으로 감)
  Object.assign(job, patch, { endedAt: Date.now() });
  if (!Array.isArray(job.files)) job.files = [];
  const opts = running && running.job === job ? running.opts : null;
  if (running && running.job === job) { clearTimeout(running.timer); running = null; }
  if (job.secret) { try { fs.unlinkSync(job.secret); } catch (e) {} delete job.secret; }
  if (job.env && fs.existsSync(path.join(job.dir, 'cdp.mjs'))) { const env = Object.assign({}, job.env); delete env.KRX_FETCH_SECRET; await runHelper(job, keepTabs ? ['end', 'keep'] : ['end'], env, 15000); }
  delete job.env;
  if (job.relay) closeRelay(job.relay);   // 확장: 붙인 탭에서 떨어짐 (end 명령까지 중계한 뒤)
  if (job.state === 'done' || job.state === 'empty') log(job, job.state === 'done' ? 'ok' : 'warn', `${job.state === 'done' ? '완료' : '못 찾음'} — ${job.summary}${job.missing.length ? ` · 없음: ${job.missing.map((m) => `${m.kind}(${m.reason})`).join(', ')}` : ''}`);
  else log(job, 'err', `${job.state === 'canceled' ? '중지' : '실패'} — ${job.error}`);
  if (opts && opts.onDone) { try { opts.onDone(job); } catch (e) {} }
}
function cancel(id, why) {
  const job = find(id) || (running && running.job);
  if (!job || job.state !== 'running') return false;
  if (running && running.job === job && running.child) { if (running.opts && running.opts.kill) running.opts.kill(running.child); else { try { running.child.kill(); } catch (e) {} } }
  finish(job, { state: why ? 'error' : 'canceled', error: why || '사용자가 중지했습니다' });
  return true;
}

/* ---------- 확장 중계 (relay, 2026-12-02 사용자 "cdp 쓰지 말고") ----------
 * 디버그 포트 Chrome 없이: 작업의 cdp.mjs 가 CDP 명령을 POST /fetch/relay/call 로 보내면 확장 백그라운드(lib/fetch-relay.js)가 GET /fetch/relay/next 로 받아
 * chrome.debugger(탭)·chrome.tabs·chrome.downloads 로 실행하고 POST /fetch/relay/result 로 결과·이벤트를 돌려준다. cdp.mjs 는 이벤트를 GET /fetch/relay/events 로 받는다.
 * cdp.mjs 의 요청은 작업마다의 token 으로만(state.json). 작업이 끝나 end 까지 중계하면 closed → 확장이 탭에서 떨어진다 */
const RELAY_EVENTS = 400;
function newRelay(base) { return { base, token: crypto.randomBytes(16).toString('hex'), n: 0, calls: [], pending: new Map(), events: [], evBase: 0, waiters: [], evWaiters: [], closed: false, seen: 0 }; }
function wake(list) { for (const f of list.splice(0)) { try { f(); } catch (e) {} } }
function closeRelay(R) { R.closed = true; for (const [, p] of R.pending) { clearTimeout(p.timer); p.done({ ok: false, error: '찾아오기가 끝났습니다' }); } R.pending.clear(); wake(R.waiters); wake(R.evWaiters); }
const waitOn = (list, ms) => new Promise((r) => { const t = setTimeout(r, ms); list.push(() => { clearTimeout(t); r(); }); });
/* cdp.mjs → 확장: 명령 하나를 큐에 넣고 결과를 기다림 */
function relayCall(R, c) {
  if (R.closed) return Promise.resolve({ ok: false, error: '찾아오기가 끝났습니다' });
  const n = ++R.n;
  const ms = Math.min(180000, Math.max(5000, Number(c.ms) || 30000)) + 10000;
  return new Promise((done) => {
    const timer = setTimeout(() => { R.pending.delete(n); done({ ok: false, error: `확장이 ${Math.round(ms / 1000)}초 안에 답하지 않았습니다 — 브라우저·확장이 꺼졌거나 확장이 이전 버전일 수 있습니다` }); }, ms);
    R.pending.set(n, { done, timer });
    R.calls.push({ n, method: String(c.method || ''), params: c.params && typeof c.params === 'object' ? c.params : {}, sessionId: c.sessionId ? String(c.sessionId) : '' });
    wake(R.waiters);
  });
}
function relayResult(R, body) {
  R.seen = Date.now();
  for (const x of Array.isArray(body.results) ? body.results : []) {
    const p = R.pending.get(Number(x && x.n));
    if (!p) continue;
    R.pending.delete(Number(x.n)); clearTimeout(p.timer);
    p.done(x.error ? { ok: false, error: String(x.error).slice(0, 500) } : { ok: true, result: x.result === undefined ? {} : x.result });
  }
  const ev = (Array.isArray(body.events) ? body.events : []).filter((e) => e && typeof e.method === 'string').map((e) => ({ method: e.method, params: e.params || {}, sessionId: e.sessionId ? String(e.sessionId) : '' }));
  if (ev.length) {
    R.events.push(...ev);
    if (R.events.length > RELAY_EVENTS) { const cut = R.events.length - RELAY_EVENTS; R.events.splice(0, cut); R.evBase += cut; }
    wake(R.evWaiters);
  }
}
async function relayRoute(req, res, u, ctx) {
  const { send } = ctx;
  const p = u.pathname;
  if (req.method === 'POST' && p === '/fetch/relay/call') {   // cdp.mjs
    const body = await ctx.readBody(req, 4 * 1024 * 1024);
    const job = find(body.id);
    if (!job || !job.relay || body.token !== job.relay.token) return send(res, 403, { ok: false, error: '중계 작업이 아닙니다' });
    return send(res, 200, await relayCall(job.relay, body));
  }
  if (req.method === 'GET' && p === '/fetch/relay/events') {   // cdp.mjs: since 뒤의 이벤트 (없으면 1.5초까지 기다림). since<0 이면 지금 위치만
    const job = find(u.searchParams.get('id'));
    if (!job || !job.relay || u.searchParams.get('token') !== job.relay.token) return send(res, 403, { ok: false, error: '중계 작업이 아닙니다' });
    const R = job.relay, since = Number(u.searchParams.get('since'));
    const end = () => R.evBase + R.events.length;
    if (since < 0) return send(res, 200, { ok: true, events: [], next: end() });
    if (since >= end() && !R.closed) await waitOn(R.evWaiters, 1500);
    return send(res, 200, { ok: true, events: R.events.slice(Math.max(0, since - R.evBase)), next: end() });
  }
  if (req.method === 'GET' && p === '/fetch/relay/next') {   // 확장: 할 명령들 (없으면 20초까지 기다림). 끝났으면 end
    const job = find(u.searchParams.get('id'));
    if (!job || !job.relay) return send(res, 404, { ok: false, kind: 'nojob', error: '그 중계 작업이 없습니다' });
    const R = job.relay;
    R.seen = Date.now();
    if (!R.calls.length && !R.closed) await waitOn(R.waiters, 20000);
    if (R.closed && !R.calls.length) return send(res, 200, { ok: true, end: true, calls: [] });
    return send(res, 200, { ok: true, calls: R.calls.splice(0) });
  }
  if (req.method === 'POST' && p === '/fetch/relay/result') {   // 확장: 결과·이벤트
    const body = await ctx.readBody(req, 64 * 1024 * 1024);
    const job = find(body.id);
    if (!job || !job.relay) return send(res, 404, { ok: false, kind: 'nojob', error: '그 중계 작업이 없습니다' });
    relayResult(job.relay, body);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { ok: false, error: 'not found' });
}

/* ---------- HTTP (Help 서버가 /fetch, /fetch/* 를 그대로 넘김) ----------
 * POST /fetch { site, cred, tx } → { id } · GET /fetch/job?id=&since= → 상태·새 로그 줄 · GET /fetch/file?id=&name= → 받은 서류 원본 · POST /fetch/cancel { id }
 * GET /fetch/guide?url= → 그 사이트의 안내 파일 원문(설정 페이지 [안내 복사]) · GET /fetch/skill → fetch-site 스킬 원문(설정 페이지 [스킬 복사])
 * ctx: { readBody(req), send(res, status, body), claude: { bins, model, fallback, env, kill } } — 요청 검사(Host·Origin)는 서버가 먼저 한다 */
async function route(req, res, u, ctx) {
  const { send } = ctx;
  if (u.pathname.startsWith('/fetch/relay/')) return relayRoute(req, res, u, ctx);
  if (req.method === 'POST' && u.pathname === '/fetch') {
    const body = await ctx.readBody(req);
    const na = available();
    if (na) return send(res, 501, { ok: false, kind: 'node', error: na });
    let input;
    try { input = P.clean(body); } catch (e) { return send(res, 400, { ok: false, kind: 'input', error: e.message }); }
    try {
      const host = String(req.headers.host || '');
      const relay = body.relay === true && !input.site.browser ? `http://${/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host) ? host : '127.0.0.1:8106'}` : '';   // 확장이 중계하겠다고 하면(가맹점이 Chrome 을 고르지 않았을 때) 디버그 포트 대신 확장으로
      const job = start(input, Object.assign({}, ctx.claude, { relay,
        onDone: (j) => { if (ctx.claude.onResult) ctx.claude.onResult(j); console.log(`[${new Date().toLocaleTimeString()}] 찾아오기 ${j.id} ${j.state} (${Math.round((j.endedAt - j.startedAt) / 1000)}초${j.cost ? ` $${j.cost.toFixed(2)}` : ''}) ${j.label}: ${oneLine(j.summary || j.error, 120)}`); },
      }));
      console.log(`[${new Date().toLocaleTimeString()}] 찾아오기 ${job.id} 시작: ${input.site.label} (${input.site.docs.join('·')}) · ${input.tx.shop} ${input.tx.usedDate}${input.site.browser ? ` · 브라우저 ${input.site.browser}` : ''}`);
      return send(res, 200, { ok: true, id: job.id, relay: !!job.relay });
    } catch (e) { return send(res, e.kind === 'busy' ? 409 : 500, { ok: false, kind: e.kind || 'error', id: e.id, error: String(e.message || e) }); }
  }
  if (req.method === 'GET' && u.pathname === '/fetch/job') {
    const job = find(u.searchParams.get('id'));
    if (!job) return send(res, 404, { ok: false, kind: 'nojob', error: '그 찾아오기 작업이 없습니다 (서버가 다시 시작됐을 수 있음)' });
    return send(res, 200, view(job, u.searchParams.get('since')));
  }
  if (req.method === 'GET' && u.pathname === '/fetch/file') {
    const f = file(u.searchParams.get('id'), u.searchParams.get('name'));
    if (!f) return send(res, 404, { ok: false, kind: 'nofile', error: '그 파일이 없습니다' });
    res.writeHead(200, { 'Content-Type': f.mime || 'application/octet-stream', 'Content-Length': f.buf.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(f.buf);
  }
  if (req.method === 'POST' && u.pathname === '/fetch/cancel') {
    const body = await ctx.readBody(req);
    return send(res, 200, { ok: true, canceled: cancel(String(body.id || '')) });
  }
  if (req.method === 'GET' && u.pathname === '/fetch/guide') {   // 설정 페이지의 [안내 복사]: 그 주소(url 또는 host)에 맞는 사이트 안내 파일(sites/*.md) 원문
    let host = String(u.searchParams.get('host') || '');
    try { host = new URL(String(u.searchParams.get('url') || '')).hostname; } catch (e) {}
    return send(res, 200, { ok: true, host, files: P.guideFiles(host).map((g) => ({ name: `site-fetch/sites/${g.name}`, text: g.text })) });
  }
  if (req.method === 'GET' && u.pathname === '/fetch/skill') {   // 설정 페이지의 [스킬 복사]: 사이트 붙이기 스킬 원문
    try { return send(res, 200, { ok: true, name: 'fetch-site', path: SKILL_REL, text: fs.readFileSync(SKILL, 'utf8') }); }
    catch (e) { return send(res, 404, { ok: false, kind: 'noskill', error: `${SKILL_REL} 이 없습니다` }); }
  }
  return send(res, 404, { ok: false, error: 'not found' });
}

module.exports = { available, start, view, find, file, cancel, busy, route, clean: P.clean, build: P.build, parse: P.parse, ensureBrowser: chrome.ensureBrowser, JOB_ROOT, _test: { jobs, newRelay, closeRelay } };   // _test: 중계 시험 (tests/site-fetch-relay.test.js)
