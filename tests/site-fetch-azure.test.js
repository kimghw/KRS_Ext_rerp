/* 증빙 찾아오기 — Azure 인보이스 청구 API 경로(site-fetch/azure-api.js, 2026-11-19) 테스트.
 * 가맹점 이름 → G 번호(전각 포함) · 쓸지 말지(applies) · az 를 못 찾거나 로그인이 만료됐을 때 건너뛰고 이유를 줌 · 청구 계정/인보이스 조회 실패 이유.
 * az 는 가짜 배치 파일(KRX_FETCH_AZ), Azure API 는 가짜 fetch. 실행: node tests/site-fetch-azure.test.js */
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const AZ = require('../site-fetch/azure-api');
const P = require('../site-fetch/prompt');

let n = 0, failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'krx-az-test-'));
const req = (shop, extra) => P.clean(Object.assign({ site: { label: 'Microsoft Azure', url: 'https://portal.azure.com/#view/Microsoft_Azure_GTM/ModernBillingMenuBlade/~/Invoices', kind: 'subscription', docs: ['거래명세서'] }, tx: { shop, amount: 606159, usedDate: '2026-11-09 00:00:00' } }, extra || {}));
const fakeAz = (name, body) => {
  const p = path.join(tmp, process.platform === 'win32' ? `${name}.cmd` : name);
  fs.writeFileSync(p, process.platform === 'win32' ? `@echo off\r\n${body}\r\n` : `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return p;
};

test('가맹점 이름 → 인보이스 ID (전각·반각, 마이크로소프트가 아니면 없음)', () => {
  assert.strictEqual(AZ.invoiceId('Ｍｉｃｒｏｓｏｆｔ－Ｇ１９８０８４２５６'), 'G198084256');
  assert.strictEqual(AZ.invoiceId('Microsoft-G190457040'), 'G190457040');
  assert.strictEqual(AZ.invoiceId('MSFT*G176740268 Azure'), 'G176740268');
  assert.strictEqual(AZ.invoiceId('Microsoft 365'), '');
  assert.strictEqual(AZ.invoiceId('NC백화점 부산대점 G1234567'), '', '마이크로소프트가 아니면 G 번호가 있어도 안 씀');
  assert.strictEqual(AZ.invoiceId('Microsoft-G123'), '', '너무 짧은 G 번호는 아님');
});

test('applies: Azure 주소 · 거래명세서 · G 번호 · 끄기', () => {
  assert.strictEqual(AZ.applies(req('Microsoft-G198084256')), 'G198084256');
  assert.strictEqual(AZ.applies(req('Microsoft-G198084256', { site: { label: 'x', url: 'https://chatgpt.com/settings/billing', docs: ['거래명세서'] } })), '', 'Azure 가 아닌 사이트');
  assert.strictEqual(AZ.applies(req('Microsoft-G198084256', { site: { label: 'x', url: 'https://portal.azure.com/', docs: ['견적서'] } })), '', '거래명세서를 원하지 않으면');
  process.env.KRX_FETCH_AZURE_API = '0';
  try { assert.strictEqual(AZ.applies(req('Microsoft-G198084256')), ''); } finally { delete process.env.KRX_FETCH_AZURE_API; }
});

test('G 번호가 없으면 건너뜀 (이유 없이 — 조용히 포털 경로)', async () => {
  const r = await AZ.fetchInvoice({ dir: tmp }, req('Microsoft Azure'), () => {});
  assert.deepStrictEqual(r, { skip: '' });
});

test('az 를 못 찾으면 이유를 주고 건너뜀', async () => {
  process.env.KRX_FETCH_AZ = path.join(tmp, 'no-such-az.cmd');
  try {
    const lines = [];
    const r = await AZ.fetchInvoice({ dir: tmp }, req('Microsoft-G198084256'), (k, s) => lines.push(s));
    assert(!r.patch && /찾지 못했|토큰을 받지 못했/.test(r.skip), r.skip);
    assert(lines.some((s) => s.includes('G198084256')), '진행 줄에 인보이스 ID');
  } finally { delete process.env.KRX_FETCH_AZ; }
});

test('az 로그인 만료면 login 표시와 az login 안내', async () => {
  process.env.KRX_FETCH_AZ = fakeAz('az-expired', 'echo ERROR: AADSTS700082: The refresh token has expired due to inactivity. 1>&2\r\nexit /b 1'.replace(/\r\n/g, process.platform === 'win32' ? '\r\n' : '\n'));
  try {
    const r = await AZ.fetchInvoice({ dir: tmp }, req('Microsoft-G198084256'), () => {});
    assert.strictEqual(r.login, true);
    assert(/az login/.test(r.skip), r.skip);
  } finally { delete process.env.KRX_FETCH_AZ; }
});

test('토큰은 받았지만 인보이스가 없으면 이유 (가짜 Azure API) · 토큰을 이유에 넣지 않음', async () => {
  process.env.KRX_FETCH_AZ = fakeAz('az-ok', 'echo SECRET-TOKEN-123');
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), auth: init && init.headers && init.headers.Authorization });
    const j = (status, body) => ({ status, json: async () => body, headers: { get: () => '' } });
    if (/billingAccounts\?/.test(url)) return j(200, { value: [{ id: '/providers/Microsoft.Billing/billingAccounts/a1' }, { id: '/providers/Microsoft.Billing/billingAccounts/a2' }] });
    return j(404, { error: { code: 'NotFound', message: 'Invoice not found' } });
  };
  try {
    const r = await AZ.fetchInvoice({ dir: tmp }, req('Microsoft-G198084256'), () => {});
    assert(/청구 계정 2개에서 인보이스 G198084256 를 찾지 못했습니다/.test(r.skip), r.skip);
    assert(!r.skip.includes('SECRET'), '토큰이 이유 글에 없음');
    assert(seen.every((x) => x.auth === 'Bearer SECRET-TOKEN-123'), 'Azure API 에 az 토큰을 보냄');
    assert(seen.some((x) => x.url.includes('/billingAccounts/a2/invoices/G198084256?')), '계정마다 그 인보이스를 찾음');
  } finally { globalThis.fetch = realFetch; delete process.env.KRX_FETCH_AZ; }
});

(async () => {
  for (const [name, fn] of queue) {
    n++;
    try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e && e.message}`); }
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  console.log(`\n${n - failed}/${n} 통과`);
  process.exit(failed ? 1 : 0);
})();
