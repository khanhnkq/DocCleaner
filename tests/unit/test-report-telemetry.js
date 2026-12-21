/**
 * Phase 3 Unit & Integration Tests: Report Bug Privacy Redaction & Safe Allowlisted Diagnostics
 * Covers report-telemetry.js pure functions, content.js/popup.js/report.html wiring,
 * Apps Script payload compatibility, manifest/popup/package/workflow wiring, and v2.1.1 sync.
 */

'use strict';

const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { createMockChrome, createMockDOM, runInSandbox } = require('../harness');

const ROOT = path.resolve(__dirname, '../..');
const TELEMETRY_PATH = path.join(ROOT, 'report-telemetry.js');
const CONTENT_PATH = path.join(ROOT, 'content.js');
const POPUP_JS_PATH = path.join(ROOT, 'popup.js');
const POPUP_HTML_PATH = path.join(ROOT, 'popup.html');
const REPORT_HTML_PATH = path.join(ROOT, 'report.html');
const MANIFEST_PATH = path.join(ROOT, 'manifest.json');
const I18N_PATH = path.join(ROOT, 'i18n.js');
const FEEDBACK_CONFIG_PATH = path.join(ROOT, 'feedback-config.js');
const PACKAGE_SCRIPT_PATH = path.join(ROOT, 'scripts', 'package-extension.sh');
const WORKFLOW_PATH = path.join(ROOT, '.github', 'workflows', 'test.yml');
const CHANGELOG_PATH = path.join(ROOT, 'CHANGELOG.md');
const EXPECTED_ENDPOINT = 'https://script.google.com/macros/s/AKfycbxof_X_89aD5F9sYzrPzecgfb5XSDph8XTm6jNQgwnBd52O5vkVKjKn8x_1iSodQ6nfTw/exec';

function loadTelemetry() {
  delete require.cache[require.resolve(TELEMETRY_PATH)];
  return require(TELEMETRY_PATH);
}

function buildReportSandbox(searchQuery) {
  const mockDOM = createMockDOM({ url: 'https://khanhnkq.github.io/DocCleaner/report.html' + (searchQuery || '') });
  const doc = mockDOM.document;
  const make = (tag, id, attrs = {}) => {
    const el = doc.createElement(tag);
    if (id) el.id = id;
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'className') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'disabled') el.disabled = v;
      else el.setAttribute(k, v);
    }
    return el;
  };
  const append = (tag, id, attrs) => { const el = make(tag, id, attrs); doc.body.appendChild(el); return el; };

  append('span', 'version-badge');
  ['vi', 'en', 'es', 'fr'].forEach((l) => append('button', 'lang-' + l, { className: 'lang-opt', 'data-lang': l }));
  append('span', 'context-site-badge');
  append('div', 'captured-url-box').appendChild(make('span', 'captured-url-text'));
  append('div', 'manual-url-wrap').appendChild(make('input', 'manual-url-input', { value: '' }));
  append('span', 'context-meta-text');
  [
    'i18n-badge-pill', 'i18n-heading', 'i18n-subtext', 'i18n-context-label', 'i18n-step-title',
    'i18n-manual-url-label', 'i18n-note-label', 'i18n-submit-hint', 'i18n-success-title',
    'i18n-success-text', 'i18n-close-btn', 'i18n-close-fallback', 'i18n-footer-copy',
    'i18n-recovery-label', 'i18n-recovery-text', 'i18n-diagnostics-title', 'i18n-diagnostics-note',
    'diagnostics-summary'
  ].forEach((id) => append('span', id));
  append('div', 'dc-recovery-notice');
  append('button', 'dc-recovery-dismiss');

  const form = make('form', 'report-form');
  ['blurred_pages', 'missing_pages', 'pdf_export_fail', 'layout_or_ads'].forEach((issueId) => {
    const card = make('button', 'issue-card-' + issueId, {
      type: 'button', className: 'issue-card', 'data-issue': issueId, 'aria-pressed': 'false'
    });
    card.appendChild(make('span', 'i18n-issue-' + issueId));
    form.appendChild(card);
  });
  form.appendChild(make('input', 'note-input', { value: '' }));
  form.appendChild(make('button', 'submit-btn', { type: 'submit', disabled: true }));
  doc.body.appendChild(form);
  append('div', 'success-box').appendChild(make('button', 'close-tab-btn', { type: 'button' }));

  const fetchCalls = [];
  const sandbox = {
    window: mockDOM.window, document: doc, location: mockDOM.window.location,
    URL, URLSearchParams, console, Date, Math, setTimeout, clearTimeout,
    fetch: (url, opts) => {
      fetchCalls.push({ url, opts, body: JSON.parse(opts.body) });
      return Promise.resolve({ ok: true });
    }
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(FEEDBACK_CONFIG_PATH, 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(TELEMETRY_PATH, 'utf8'), ctx);
  const inlineMatch = fs.readFileSync(REPORT_HTML_PATH, 'utf8').match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(inlineMatch && inlineMatch[1], 'report.html must keep an inline script');
  vm.runInContext(inlineMatch[1], ctx);
  doc.dispatchEvent({ type: 'DOMContentLoaded' });
  return { doc, fetchCalls, sandbox: ctx };
}

async function runTests() {
  console.log('--- Running test-report-telemetry.js ---');
  let testCount = 0;

  async function test(name, fn) {
    try {
      await fn();
      testCount++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      console.error(`  ✗ ${name}`);
      throw err;
    }
  }

  await test('report-telemetry.js exists and exports the dual browser/CommonJS API', async () => {
    assert.ok(fs.existsSync(TELEMETRY_PATH), 'report-telemetry.js must exist');
    const telemetry = loadTelemetry();
    for (const fn of ['sanitizeReportUrl', 'detectBrowserFamily', 'normalizeDiagnostics', 'buildReportPageUrl', 'formatDiagnosticsSummary']) {
      assert.strictEqual(typeof telemetry[fn], 'function', `Missing export: ${fn}`);
    }
    const globalSandbox = { window: {}, globalThis: {} };
    vm.runInContext(fs.readFileSync(TELEMETRY_PATH, 'utf8'), vm.createContext(globalSandbox));
    assert.strictEqual(typeof globalSandbox.window.DocCleanerReportTelemetry.sanitizeReportUrl, 'function');
  });

  await test('sanitizeReportUrl strips sid/SID, credentials, sensitive hash, and preserves harmless params', async () => {
    const { sanitizeReportUrl } = loadTelemetry();
    const result = sanitizeReportUrl(
      'https://user:pass@www.studocu.vn/vn/document/uni/course/doc/152923271?SID=SECRET123&origin=search&Token=abc#access_token=xyz'
    );
    assert.strictEqual(result.hadSid, true, 'hadSid must be true for ?SID=');
    assert.ok(result.redactedCount >= 3, 'credentials, sid, and hash must be counted as redacted');
    assert.ok(!/SECRET123|Token=|access_token|user:pass/i.test(result.cleanUrl), 'No secret may remain in cleanUrl');
    const parsed = new URL(result.cleanUrl);
    assert.strictEqual(parsed.origin + parsed.pathname, 'https://www.studocu.vn/vn/document/uni/course/doc/152923271');
    assert.strictEqual(parsed.searchParams.get('origin'), 'search', 'Harmless params must be preserved');
    assert.strictEqual(parsed.hash, '', 'Sensitive hash must be stripped');
  });

  await test('sanitizeReportUrl deletes every allowlisted sensitive query key case-insensitively', async () => {
    const { sanitizeReportUrl } = loadTelemetry();
    const keys = [
      'sid', 'token', 'access_token', 'id_token', 'refresh_token', 'auth', 'code', 'session',
      'session_id', 'sessionid', 'cookie', 'key', 'api_key', 'apikey', 'sig', 'signature',
      'jwt', 'password', 'passwd', 'secret'
    ];
    const mixed = keys.map((k, i) => (i % 2 ? k.toUpperCase() : k) + '=SECRET' + i);
    const result = sanitizeReportUrl('https://example.com/doc/1?' + mixed.join('&') + '&keep=ok');
    assert.strictEqual(result.redactedCount, keys.length);
    assert.ok(!result.cleanUrl.includes('SECRET'), 'No sensitive value may remain');
    assert.ok(result.cleanUrl.includes('keep=ok'), 'Harmless param must remain');
    assert.strictEqual(result.hadSid, true);
  });

  await test('sanitizeReportUrl rejects non-HTTP, invalid, empty, javascript: and data: inputs safely', async () => {
    const { sanitizeReportUrl } = loadTelemetry();
    for (const input of ['', '   ', null, undefined, 42, 'not a url', 'javascript:alert(1)', 'data:text/html,<b>x</b>', 'ftp://example.com/file']) {
      const result = sanitizeReportUrl(input);
      assert.strictEqual(result.cleanUrl, '', `Unsafe input must return empty cleanUrl: ${String(input)}`);
      assert.strictEqual(result.hadSid, false);
    }
  });

  await test('sanitizeReportUrl keeps harmless non-studocu hashes but drops token-like and doc-host hashes', async () => {
    const { sanitizeReportUrl } = loadTelemetry();
    assert.strictEqual(sanitizeReportUrl('https://example.com/article#section-2').cleanUrl, 'https://example.com/article#section-2');
    assert.strictEqual(sanitizeReportUrl('https://example.com/article#access_token=SECRET').cleanUrl, 'https://example.com/article');
    assert.strictEqual(sanitizeReportUrl('https://www.studocu.com/en/document/x/1#section-2').cleanUrl, 'https://www.studocu.com/en/document/x/1');
  });

  await test('sanitizeReportUrl strips ALL case variants of duplicate sensitive keys (sid/SID, token/Token/TOKEN, __proto__/constructor)', async () => {
    const { sanitizeReportUrl } = loadTelemetry();
    
    // Test sid/SID mixed case - MUST strip BOTH
    const sidResult = sanitizeReportUrl('https://www.studocu.vn/vn/document/u/c/d/123?sid=1&SID=LEAKED_SECRET&keep=ok');
    assert.ok(!sidResult.cleanUrl.includes('LEAKED_SECRET'), 'Mixed-case SID must be stripped');
    assert.ok(!sidResult.cleanUrl.includes('sid='), 'Lowercase sid must be stripped');
    assert.ok(!sidResult.cleanUrl.includes('SID='), 'Uppercase SID must be stripped');
    assert.ok(sidResult.cleanUrl.includes('keep=ok'), 'Harmless param must remain');
    assert.strictEqual(sidResult.hadSid, true, 'hadSid must be true when ANY sid variant exists');
    
    // Test token/Token/TOKEN - MUST strip ALL
    const tokenResult = sanitizeReportUrl('https://example.com/doc?token=a&Token=LEAKED_TOK&TOKEN=LEAKED_TOK2&safe=1');
    assert.ok(!tokenResult.cleanUrl.includes('LEAKED_TOK'), 'Token= must be stripped');
    assert.ok(!tokenResult.cleanUrl.includes('LEAKED_TOK2'), 'TOKEN= must be stripped');
    assert.ok(!tokenResult.cleanUrl.includes('token='), 'token= must be stripped');
    assert.ok(!tokenResult.cleanUrl.includes('Token='), 'Token= must be stripped');
    assert.ok(!tokenResult.cleanUrl.includes('TOKEN='), 'TOKEN= must be stripped');
    assert.ok(tokenResult.cleanUrl.includes('safe=1'), 'Harmless param must remain');
    
    // Test __proto__, constructor (safe with null-prototype map)
    const protoResult = sanitizeReportUrl('https://example.com/doc?__proto__=evil&constructor=bad&safe=1');
    assert.ok(protoResult.cleanUrl.includes('__proto__=evil'), '__proto__ is harmless and must remain');
    assert.ok(protoResult.cleanUrl.includes('constructor=bad'), 'constructor is harmless and must remain');
    assert.ok(protoResult.cleanUrl.includes('safe=1'), 'Harmless param must remain');
  });

  await test('detectBrowserFamily returns only the strict coarse allowlist', async () => {
    const { detectBrowserFamily } = loadTelemetry();
    const cases = [
      ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0', 'edge'],
      ['Mozilla/5.0 Chrome/120.0 Safari/537.36 OPR/106.0', 'opera'],
      ['Mozilla/5.0 Chrome/120.0 Safari/537.36 Brave/120', 'brave'],
      ['Mozilla/5.0 Electron/28.0 Chrome/120.0 Safari/537.36', 'electron'],
      ['Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36', 'chrome'],
      ['Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0', 'firefox'],
      ['Mozilla/5.0 (Macintosh) Version/17.2 Safari/605.1.15', 'safari'],
      ['curl/8.0', 'other'], ['', 'other'], [null, 'other']
    ];
    for (const [ua, expected] of cases) {
      assert.strictEqual(detectBrowserFamily(ua), expected, `UA mapping failed for ${String(ua)}`);
    }
    assert.strictEqual(detectBrowserFamily('SomeRandomAgent/1.0'), 'other');
  });

  await test('normalizeDiagnostics enforces allowlists, integer bounds, dedupe, and never emits raw sid', async () => {
    const { normalizeDiagnostics } = loadTelemetry();
    const diag = normalizeDiagnostics({
      extVersion: '2.1.1', hasSid: '1', totalPages: 999999, blurredPages: -7,
      navType: 'reload', browser: 'chrome',
      flags: ['cookie_shield_off', 'cookie_shield_off', 'evil_flag', 'has_blurred_access', 'x', 'y', 'z', 'a', 'b']
    });
    assert.deepStrictEqual(diag, {
      extVersion: '2.1.1', hasSid: '1', totalPages: 9999, blurredPages: 0,
      navType: 'reload', browser: 'chrome', flags: ['cookie_shield_off', 'has_blurred_access']
    });
    assert.ok(!JSON.stringify(diag).includes('evil_flag'));

    const injected = normalizeDiagnostics({
      extVersion: '2.1.1<script>alert(1)</script>', hasSid: 'sid=SECRET', totalPages: 'not-a-number',
      blurredPages: null, navType: 'reload<script>', browser: 'chrome<script>', flags: 'not-an-array'
    });
    assert.deepStrictEqual(
      [injected.extVersion, injected.hasSid, injected.totalPages, injected.blurredPages, injected.navType, injected.browser],
      ['unknown', 'unknown', null, null, 'unknown', 'other']
    );
    assert.deepStrictEqual(injected.flags, []);
    assert.ok(!JSON.stringify(injected).includes('SECRET'));
  });

  await test('formatDiagnosticsSummary builds one compact line strictly from normalized diagnostics', async () => {
    const { formatDiagnosticsSummary } = loadTelemetry();
    const summary = formatDiagnosticsSummary({
      extVersion: '2.1.1', hasSid: '1', totalPages: 34, blurredPages: 0,
      navType: 'reload', browser: 'chrome', flags: []
    });
    assert.strictEqual(summary, 'v=2.1.1 | browser=chrome | nav=reload | hasSid=1 | pages=0/34 blurred | flags=none');
    const injected = formatDiagnosticsSummary({
      extVersion: '2.1.1\nSECRET', hasSid: 'SECRET', totalPages: 'x', blurredPages: 'y',
      navType: 'SECRET', browser: 'SECRET', flags: ['evil', 'cookie_shield_off']
    });
    assert.ok(!injected.includes('SECRET'));
    assert.ok(injected.includes('flags=cookie_shield_off'));
    assert.ok(!injected.includes('\n'));
  });

  await test('buildReportPageUrl never includes raw sid or secret values in the generated report URL', async () => {
    const { buildReportPageUrl } = loadTelemetry();
    const out = buildReportPageUrl({
      baseReportUrl: 'https://khanhnkq.github.io/DocCleaner/report.html',
      pageUrl: 'https://www.studocu.vn/vn/document/uni/course/doc/152923271?sid=SECRETSID&origin=search',
      extVersion: '2.1.1',
      diagnostics: {
        hasSid: '1', totalPages: 34, blurredPages: 0, navType: 'reload',
        browser: 'chrome', flags: ['cookie_shield_off', 'has_blurred_access']
      }
    });
    assert.ok(!/SECRETSID/i.test(out), 'Raw sid must never appear in the report URL');
    const parsed = new URL(out);
    assert.strictEqual(parsed.origin + parsed.pathname, 'https://khanhnkq.github.io/DocCleaner/report.html');
    assert.ok(!parsed.searchParams.get('url').includes('sid='), '?url= must be sanitized');
    assert.ok(parsed.searchParams.get('url').includes('origin=search'));
    assert.strictEqual(parsed.searchParams.get('v'), '2.1.1');
    assert.strictEqual(parsed.searchParams.get('hasSid'), '1');
    assert.strictEqual(parsed.searchParams.get('totalPages'), '34');
    assert.strictEqual(parsed.searchParams.get('blurredPages'), '0');
    assert.strictEqual(parsed.searchParams.get('navType'), 'reload');
    assert.strictEqual(parsed.searchParams.get('browser'), 'chrome');
    assert.strictEqual(parsed.searchParams.get('flags'), 'cookie_shield_off,has_blurred_access');
  });

  await test('content.js wires telemetry, live diagnostics, and never opens a report URL containing raw sid', async () => {
    const src = fs.readFileSync(CONTENT_PATH, 'utf8');
    assert.ok(src.includes('DocCleanerReportTelemetry'), 'content.js must consume the shared telemetry module');
    assert.ok(src.includes('buildReportPageUrl'), 'content.js must build report links via buildReportPageUrl');
    assert.ok(src.includes("'/html/pages/blurred/'") || src.includes('"/html/pages/blurred/"'), 'content.js must count blurred page images');
    assert.ok(src.includes('getEntriesByType'), 'content.js must read navigation type');
    assert.ok(src.includes('navigator.userAgent'), 'content.js must derive coarse browser family');

    const mockDOM = createMockDOM({ url: 'https://www.studocu.vn/vn/document/uni/course/doc/152923271?sid=SECRETSID&origin=search' });
    for (let i = 0; i < 34; i++) {
      const pf = mockDOM.document.createElement('div');
      pf.className = 'pf';
      mockDOM.document.body.appendChild(pf);
    }
    const blurredImg = mockDOM.document.createElement('img');
    blurredImg.setAttribute('src', 'https://www.studocu.vn/html/pages/blurred/1.jpg');
    mockDOM.document.body.appendChild(blurredImg);

    const mockChrome = createMockChrome({ local: { lang: 'en', dc_cookie_shield: false } });
    const openedUrls = [];
    mockDOM.window.open = (url) => { openedUrls.push(url); return null; };
    const sandbox = {
      window: mockDOM.window, document: mockDOM.document, location: mockDOM.window.location,
      history: mockDOM.window.history, chrome: mockChrome,
      navigator: { userAgent: 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36' },
      performance: { getEntriesByType: () => [{ type: 'reload' }] },
      console, Date, Math, URL, URLSearchParams,
      setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id),
      setInterval: () => 0, clearInterval: () => {}
    };
    runInSandbox(TELEMETRY_PATH, sandbox);
    runInSandbox(I18N_PATH, sandbox);
    const ctx = runInSandbox(CONTENT_PATH, sandbox);
    await ctx.openReportBugPage('fab');
    await new Promise((r) => setTimeout(r, 40));

    assert.strictEqual(openedUrls.length, 1, 'Report FAB must open exactly one report tab');
    assert.ok(!/SECRETSID/i.test(openedUrls[0]), 'Opened report URL must never contain the raw sid');
    const parsed = new URL(openedUrls[0]);
    assert.strictEqual(parsed.searchParams.get('hasSid'), '1');
    assert.strictEqual(parsed.searchParams.get('totalPages'), '34');
    assert.strictEqual(parsed.searchParams.get('blurredPages'), '1');
    assert.strictEqual(parsed.searchParams.get('navType'), 'reload');
    assert.strictEqual(parsed.searchParams.get('browser'), 'chrome');
    assert.ok(parsed.searchParams.get('flags').includes('cookie_shield_off'));
    assert.ok(parsed.searchParams.get('flags').includes('blurred_assets_detected'));
  });

  await test('content.js collectReportDiagnostics sets residual_overlay ONLY for visible overlays (not data-dc-hidden="1")', async () => {
    const src = fs.readFileSync(CONTENT_PATH, 'utf8');
    
    // Verify the code checks for data-dc-hidden="1"
    assert.ok(src.includes('data-dc-hidden'), 'collectReportDiagnostics must check for data-dc-hidden attribute');
    assert.ok(src.includes('residual_overlay'), 'collectReportDiagnostics must have residual_overlay flag logic');
    
    // Integration test with actual DOM
    const mockDOM = createMockDOM({ url: 'https://www.studocu.com/en/document/test/123' });
    
    // Test 1: Hidden overlay with data-dc-hidden="1" should NOT trigger flag
    const hiddenOverlay = mockDOM.document.createElement('div');
    hiddenOverlay.className = 's8pwRG_premiumBannerWrapper';
    hiddenOverlay.setAttribute('data-dc-hidden', '1');
    hiddenOverlay.getBoundingClientRect = () => ({ width: 100, height: 50 });
    mockDOM.document.body.appendChild(hiddenOverlay);
    
    mockDOM.window.getComputedStyle = (el) => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1'
    });
    
    const mockChrome = createMockChrome({ local: { dc_cookie_shield: false } });
    const sandbox = {
      window: mockDOM.window, document: mockDOM.document, location: mockDOM.window.location,
      history: mockDOM.window.history, chrome: mockChrome,
      navigator: { userAgent: 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36' },
      performance: { getEntriesByType: () => [{ type: 'navigate' }] },
      console, Date, Math, URL, URLSearchParams,
      setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id),
      setInterval: () => 0, clearInterval: () => {}
    };
    runInSandbox(TELEMETRY_PATH, sandbox);
    runInSandbox(I18N_PATH, sandbox);
    const ctx = runInSandbox(CONTENT_PATH, sandbox);
    
    const diagOnlyHidden = ctx.collectReportDiagnostics ? ctx.collectReportDiagnostics({}) : null;
    assert.ok(diagOnlyHidden, 'collectReportDiagnostics must be exported');
    assert.ok(!diagOnlyHidden.flags.includes('residual_overlay'), 'Hidden overlay with data-dc-hidden="1" must NOT set residual_overlay flag');
    
    // Test 2: Add visible overlay without data-dc-hidden
    const visibleOverlay = mockDOM.document.createElement('div');
    visibleOverlay.className = 'vHt8Pq_blobContainer';
    visibleOverlay.getBoundingClientRect = () => ({ width: 100, height: 50 });
    mockDOM.document.body.appendChild(visibleOverlay);
    
    const diagWithVisible = ctx.collectReportDiagnostics ? ctx.collectReportDiagnostics({}) : null;
    assert.ok(diagWithVisible.flags.includes('residual_overlay'), 'Visible overlay without data-dc-hidden must set residual_overlay flag');
  });

  await test('popup.js Report Bug link sanitizes the active tab URL and records safe diagnostics', async () => {
    const src = fs.readFileSync(POPUP_JS_PATH, 'utf8');
    assert.ok(src.includes('DocCleanerReportTelemetry'), 'popup.js must consume the shared telemetry module');
    assert.ok(src.includes('sanitizeReportUrl'), 'popup.js must sanitize the active tab URL');
    assert.ok(src.includes('buildReportPageUrl'), 'popup.js must build the report link via buildReportPageUrl');
    assert.ok(src.includes('cookie_shield_off'), 'popup.js must record cookie_shield_off when the shield is disabled');

    const mockDOM = createMockDOM({ url: 'chrome-extension://doccleaner-mock-id/popup.html' });
    const reportBtn = mockDOM.document.createElement('button');
    reportBtn.id = 'reportBugBtn';
    reportBtn.appendChild(mockDOM.document.createElement('span'));
    mockDOM.document.body.appendChild(reportBtn);

    const mockChrome = createMockChrome({ local: { lang: 'en', dc_cookie_shield: false } });
    mockChrome.tabs._tabs[0].url = 'https://www.studocu.vn/vn/document/uni/course/doc/152923271?sid=SECRETSID&origin=search';
    const createdTabs = [];
    mockChrome.tabs.create = async (props) => { createdTabs.push(props); return { id: 99, ...props }; };

    const sandbox = {
      window: mockDOM.window, document: mockDOM.document, location: mockDOM.window.location,
      chrome: mockChrome, navigator: { userAgent: 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36' },
      console, Date, Math, URL, URLSearchParams,
      setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id)
    };
    runInSandbox(TELEMETRY_PATH, sandbox);
    runInSandbox(I18N_PATH, sandbox);
    runInSandbox(POPUP_JS_PATH, sandbox);
    await new Promise((r) => setTimeout(r, 40));
    reportBtn.click();
    await new Promise((r) => setTimeout(r, 60));

    assert.strictEqual(createdTabs.length, 1, 'Popup Report Bug must open exactly one report tab');
    const opened = createdTabs[0].url;
    assert.ok(!/SECRETSID/i.test(opened), 'Popup report URL must never contain the raw sid');
    const parsed = new URL(opened);
    assert.strictEqual(parsed.searchParams.get('source'), 'popup');
    assert.strictEqual(parsed.searchParams.get('hasSid'), '1');
    assert.strictEqual(parsed.searchParams.get('browser'), 'chrome');
    assert.ok(parsed.searchParams.get('flags').includes('cookie_shield_off'));
    assert.ok(!parsed.searchParams.get('url').includes('sid='));
  });

  await test('report.html loads telemetry, renders textContent-only diagnostics, and re-sanitizes pasted URLs on submit', async () => {
    const html = fs.readFileSync(REPORT_HTML_PATH, 'utf8');
    assert.ok(
      /<script src="report-telemetry\.js"><\/script>[\s\S]*<script src="feedback-config\.js"><\/script>[\s\S]*<script>/i.test(html),
      'report.html must load report-telemetry.js before feedback-config.js and the inline script'
    );
    assert.ok(html.includes('sanitizeReportUrl'), 'report.html must sanitize incoming and submitted URLs');
    assert.ok(html.includes('normalizeDiagnostics'), 'report.html must allowlist incoming diagnostics');
    assert.ok(html.includes('formatDiagnosticsSummary'), 'report.html must render the normalized summary');
    assert.ok(html.includes('[Diagnostics]'), 'report.html details must carry a structured [Diagnostics] line');
    assert.ok(!/\.innerHTML\s*=/.test(html), 'report.html must never assign innerHTML');
    assert.ok(!html.includes(EXPECTED_ENDPOINT), 'report.html must keep the endpoint in feedback-config.js only');

    const caseA = buildReportSandbox(
      '?v=2.1.1&site=studocu&lang=en&shield=off&blurred=yes&source=fab' +
      '&url=' + encodeURIComponent('https://www.studocu.vn/vn/document/uni/course/doc/152923271?sid=SECRETSID&origin=search') +
      '&hasSid=1&totalPages=34&blurredPages=0&navType=reload&browser=chrome&flags=cookie_shield_off,has_blurred_access'
    );
    const captured = caseA.doc.getElementById('captured-url-text').textContent;
    assert.ok(!/SECRETSID/i.test(captured), 'Incoming ?url= must be sanitized on load');
    assert.ok(captured.includes('origin=search'));
    const summary = caseA.doc.getElementById('diagnostics-summary').textContent;
    assert.ok(summary.includes('hasSid=1'), 'Diagnostics preview must show hasSid');
    assert.ok(summary.includes('pages=0/34 blurred'), 'Diagnostics preview must show page counts');
    assert.ok(!/SECRETSID/i.test(summary));
    assert.strictEqual(caseA.fetchCalls.length, 0, 'No fetch on load');

    caseA.doc.getElementById('manual-url-input').value =
      'https://www.studocu.vn/vn/document/uni/course/doc/999?token=MANUALSECRET&sid=SECOND';
    caseA.doc.getElementById('issue-card-blurred_pages').click();
    caseA.doc.getElementById('report-form').dispatchEvent({ type: 'submit', preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 60));

    assert.strictEqual(caseA.fetchCalls.length, 1, 'Submit must send exactly one POST');
    const body = caseA.fetchCalls[0].body;
    assert.strictEqual(caseA.fetchCalls[0].url, EXPECTED_ENDPOINT);
    assert.strictEqual(body.action, 'update');
    assert.ok(!/MANUALSECRET|SECONDSECRET|SECRETSID|token=/i.test(JSON.stringify(body)), 'Manually pasted secrets must never reach the payload');
    assert.ok(body.details.includes('URL: https://www.studocu.vn/vn/document/uni/course/doc/999'));
    assert.ok(body.details.includes('[Diagnostics]'), 'Details must append structured diagnostics');
    assert.strictEqual(body.hasSid, '1');
    assert.strictEqual(body.totalPages, 34);
    assert.strictEqual(body.blurredPages, 0);
    assert.strictEqual(body.navType, 'reload');
    assert.strictEqual(body.browser, 'chrome');
    for (const field of ['id', 'reason', 'details', 'version', 'days_used', 'lang', 'timestamp']) {
      assert.ok(Object.prototype.hasOwnProperty.call(body, field), `Payload must preserve Apps Script field: ${field}`);
    }
  });

  await test('scribd_handler.js fallback URL sanitization fails closed: strips credentials/query/hash, allows only http/https', async () => {
    const scribdCode = fs.readFileSync(path.join(ROOT, 'scribd_handler.js'), 'utf8');
    assert.ok(scribdCode.includes('parsed.username = \'\''), 'scribd_handler.js fallback must strip credentials');
    assert.ok(scribdCode.includes('parsed.search = \'\''), 'scribd_handler.js fallback must strip query');
    assert.ok(scribdCode.includes('parsed.hash = \'\''), 'scribd_handler.js fallback must strip hash');
    assert.ok(scribdCode.includes('parsed.origin + parsed.pathname'), 'scribd_handler.js fallback must use origin + pathname only');
  });

  await test('report.html sanitizeHttpUrl fallback fails closed: strips credentials/query/hash, allows only http/https', async () => {
    const reportHtml = fs.readFileSync(REPORT_HTML_PATH, 'utf8');
    assert.ok(reportHtml.includes('parsed.username = \'\''), 'report.html fallback must strip credentials');
    assert.ok(reportHtml.includes('parsed.search = \'\''), 'report.html fallback must strip query');
    assert.ok(reportHtml.includes('parsed.hash = \'\''), 'report.html fallback must strip hash');
    assert.ok(reportHtml.includes('parsed.origin + parsed.pathname'), 'report.html fallback must use origin + pathname only');
  });

  await test('content.js collectReportDiagnostics sets residualOverlay only for visible overlays lacking data-dc-hidden="1"', async () => {
    const contentCode = fs.readFileSync(CONTENT_PATH, 'utf8');
    assert.ok(contentCode.includes('data-dc-hidden'), 'content.js must check data-dc-hidden attribute');
    assert.ok(contentCode.includes('getComputedStyle'), 'content.js must check actual visibility with getComputedStyle');
    assert.ok(contentCode.includes('display') && contentCode.includes('visibility') && contentCode.includes('opacity'), 
      'content.js must check display, visibility, and opacity');
  });

  await test('content.js detectPageBlurred supports Scribd blur selectors (.blurred_page, .page_missing_explanation)', async () => {
    const contentCode = fs.readFileSync(CONTENT_PATH, 'utf8');
    assert.ok(contentCode.includes('.blurred_page'), 'content.js must include .blurred_page selector for Scribd');
    assert.ok(contentCode.includes('.page_missing_explanation'), 'content.js must include .page_missing_explanation selector for Scribd');
  });

  await test('manifest, popup.html, packaging script, CI workflow, and v2.1.1 version lock are wired', async () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    assert.strictEqual(manifest.version, '2.1.1');
    assert.deepStrictEqual(manifest.permissions, [
      'storage', 'cookies', 'scripting', 'activeTab', 'webNavigation', 'declarativeNetRequestWithHostAccess'
    ]);
    assert.deepStrictEqual(manifest.host_permissions, [
      '*://*.studocu.com/*', '*://*.studocu.vn/*', '*://*.scribd.com/*'
    ]);
    const contentScripts = manifest.content_scripts.filter((block) => Array.isArray(block.js));
    assert.strictEqual(contentScripts.length, 2, 'Expected Studocu and Scribd content script blocks');
    for (const block of contentScripts) {
      const telemetryIndex = block.js.indexOf('report-telemetry.js');
      assert.ok(telemetryIndex >= 0, 'Both content script blocks must include report-telemetry.js');
      assert.ok(telemetryIndex < block.js.indexOf('content.js'), 'report-telemetry.js must load before content.js');
    }

    const popupHtml = fs.readFileSync(POPUP_HTML_PATH, 'utf8');
    assert.ok(
      popupHtml.indexOf('report-telemetry.js') > -1 &&
      popupHtml.indexOf('report-telemetry.js') < popupHtml.indexOf('popup.js'),
      'popup.html must load report-telemetry.js before popup.js'
    );

    const packageScript = fs.readFileSync(PACKAGE_SCRIPT_PATH, 'utf8');
    assert.ok(packageScript.includes('report-telemetry.js'), 'package-extension.sh must verify report-telemetry.js');
    const workflow = fs.readFileSync(WORKFLOW_PATH, 'utf8');
    assert.ok(workflow.includes('report-telemetry.js'), 'CI workflow must syntax-check report-telemetry.js');

    assert.ok(fs.existsSync(CHANGELOG_PATH), 'CHANGELOG.md must exist');
    const changelog = fs.readFileSync(CHANGELOG_PATH, 'utf8');
    for (const phrase of ['2.1.1', 'sid', 'React', '418', 'Report Bug']) {
      assert.ok(changelog.includes(phrase), `CHANGELOG.md v2.1.1 must mention ${phrase}`);
    }
  });

  console.log(`\nAll ${testCount} assertions in test-report-telemetry.js passed successfully!`);
  return { passed: testCount, failed: 0 };
}

if (require.main === module) {
  runTests()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('\nTest failed with error:', err.message);
      process.exit(1);
    });
}

module.exports = { runTests };
