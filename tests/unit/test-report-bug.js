/**
 * Unit & Integration Tests: 1-Click Report Bug Button & Hosted report.html -> Google Sheet (Option 1)
 * Covers:
 * 1. buildReportBugUrl() URL construction, param encoding, scheme sanitization, length capping, blur detection
 * 2. content.js floating #dc-report-fab-btn, @media print hide, DOCCLEANER_IGNORE_SELECTOR, Reader Bar #dc-report-bar-btn
 * 3. scribd_handler.js SCRIBD_IGNORE_SELECTOR and Reader Bar #dc-report-bar-btn
 * 4. popup.html / popup.css / popup.js / i18n.js Report Issue button across 4 locales + zero shadows/filters
 * 5. Zero external network calls to script.google.com inside extension scripts & manifest lock
 * 6. report.html 4-language UI, 4 issue cards, XSS-safe rendering, zero load-time fetch, init+update POST, double-submit guard
 */

const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { createMockChrome, createMockDOM, runInSandbox } = require('../harness');

async function runTests() {
  console.log('--- Running test-report-bug.js ---');
  let testCount = 0;

  function test(name, fn) {
    return (async () => {
      try {
        await fn();
        testCount++;
        console.log(`  ✓ ${name}`);
      } catch (err) {
        console.error(`  ✗ ${name}`);
        throw err;
      }
    })();
  }

  const rootDir = path.resolve(__dirname, '../..');
  const manifestPath = path.join(rootDir, 'manifest.json');
  const bgPath = path.join(rootDir, 'background.js');
  const contentPath = path.join(rootDir, 'content.js');
  const telemetryPath = path.join(rootDir, 'report-telemetry.js');
  const scribdPath = path.join(rootDir, 'scribd_handler.js');
  const viewerCssPath = path.join(rootDir, 'viewer_styles.css');
  const popupHtmlPath = path.join(rootDir, 'popup.html');
  const popupCssPath = path.join(rootDir, 'popup.css');
  const popupJsPath = path.join(rootDir, 'popup.js');
  const i18nPath = path.join(rootDir, 'i18n.js');
  const uninstallPath = path.join(rootDir, 'uninstall.html');
  const reportHtmlPath = path.join(rootDir, 'report.html');
  const feedbackConfigPath = path.join(rootDir, 'feedback-config.js');
  const customStylePath = path.join(rootDir, 'custom_style.css');
  const EXPECTED_FEEDBACK_ENDPOINT = 'https://script.google.com/macros/s/AKfycbxof_X_89aD5F9sYzrPzecgfb5XSDph8XTm6jNQgwnBd52O5vkVKjKn8x_1iSodQ6nfTw/exec';

  function initContent(mockDOM, initialStorage = {}, extraSandbox = {}) {
    const mockChrome = createMockChrome({ local: initialStorage });
    const openedUrls = [];
    mockDOM.window.open = (url, target, features) => {
      openedUrls.push({ url, target, features });
      return null;
    };
    const sandbox = {
      window: mockDOM.window,
      document: mockDOM.document,
      location: mockDOM.window.location,
      history: mockDOM.window.history,
      chrome: mockChrome,
      console,
      Date,
      Math,
      URL,
      URLSearchParams,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id),
      setInterval: () => 0,
      clearInterval: () => {},
      ...extraSandbox
    };
    runInSandbox(telemetryPath, sandbox);
    runInSandbox(i18nPath, sandbox);
    const ctx = runInSandbox(contentPath, sandbox);
    return { sandbox: ctx, mockChrome, openedUrls };
  }

  // =========================================================================
  // 1. SHARED REPORT URL BUILDER (content.js)
  // =========================================================================

  await test('buildReportBugUrl encodes v, site, url, lang, shield, blurred, source safely via URLSearchParams', async () => {
    const mockDOM = createMockDOM({
      url: 'https://www.studocu.vn/vn/document/uni/course/sample/152923271?origin=search'
    });
    const { sandbox } = initContent(mockDOM);
    const buildFn = sandbox.buildReportBugUrl || sandbox.window.buildReportBugUrl;
    assert.strictEqual(typeof buildFn, 'function', 'buildReportBugUrl must be exported from content.js');

    const built = buildFn({
      v: '2.1.1',
      site: 'studocu',
      url: 'https://www.studocu.vn/vn/document/uni/course/sample/152923271?origin=search&ref=abc',
      lang: 'vi',
      shield: 'on',
      blurred: 'yes',
      source: 'fab'
    });

    const parsed = new URL(built);
    assert.strictEqual(parsed.origin + parsed.pathname, 'https://khanhnkq.github.io/DocCleaner/report.html');
    assert.strictEqual(parsed.searchParams.get('v'), '2.1.1');
    assert.strictEqual(parsed.searchParams.get('site'), 'studocu');
    assert.strictEqual(
      parsed.searchParams.get('url'),
      'https://www.studocu.vn/vn/document/uni/course/sample/152923271?origin=search&ref=abc'
    );
    assert.strictEqual(parsed.searchParams.get('lang'), 'vi');
    assert.strictEqual(parsed.searchParams.get('shield'), 'on');
    assert.strictEqual(parsed.searchParams.get('blurred'), 'yes');
    assert.strictEqual(parsed.searchParams.get('source'), 'fab');
  });

  await test('buildReportBugUrl rejects non-http(s) schemes (javascript:, data:, chrome:) and caps URLs to <= 500 chars', async () => {
    const mockDOM = createMockDOM({
      url: 'https://www.studocu.com/en/document/test/123'
    });
    const { sandbox } = initContent(mockDOM);
    const buildFn = sandbox.buildReportBugUrl || sandbox.window.buildReportBugUrl;
    assert.strictEqual(typeof buildFn, 'function', 'buildReportBugUrl must be exported');

    for (const badUrl of [
      'javascript:alert(1)',
      'JAVASCRIPT:void(0)',
      'data:text/html,<script>alert(1)</script>',
      'chrome://extensions/',
      'file:///etc/passwd'
    ]) {
      const built = buildFn({ url: badUrl, site: 'other', source: 'popup' });
      const parsed = new URL(built);
      const urlParam = parsed.searchParams.get('url') || '';
      assert.strictEqual(urlParam, '', `Disallowed scheme must be omitted/empty for: ${badUrl}`);
      assert.ok(!built.toLowerCase().includes('javascript:'), 'Output URL must never contain javascript:');
    }

    const longUrl = 'https://www.studocu.com/en/document/' + 'a'.repeat(700);
    const builtLong = buildFn({ url: longUrl, site: 'studocu', lang: 'vn', shield: false, blurred: false, source: 'reader_bar' });
    const parsedLong = new URL(builtLong);
    const capped = parsedLong.searchParams.get('url');
    assert.ok(capped && capped.length <= 500, `URL param must be capped to <= 500 chars (got ${capped ? capped.length : 0})`);
    assert.ok(capped.startsWith('https://www.studocu.com/en/document/'));
    assert.strictEqual(parsedLong.searchParams.get('lang'), 'vi', 'vn alias must normalize to vi');
    assert.strictEqual(parsedLong.searchParams.get('shield'), 'off');
    assert.strictEqual(parsedLong.searchParams.get('blurred'), 'no');
    assert.strictEqual(parsedLong.searchParams.get('source'), 'reader_bar');
  });

  await test('content.js detectPageBlurred detects blurred Studocu and Scribd pages accurately', async () => {
    // 1. Studocu with __NEXT_DATA__ hasBlurredPages: true
    const domNext = createMockDOM({ url: 'https://www.studocu.vn/vn/document/uni/doc/12345' });
    const script = domNext.document.createElement('script');
    script.id = '__NEXT_DATA__';
    script.textContent = JSON.stringify({
      props: { pageProps: { documentAccess: { hasBlurredPages: true } } }
    });
    domNext.document.body.appendChild(script);
    const { sandbox: sbNext } = initContent(domNext);
    const detectFn = sbNext.detectPageBlurred || sbNext.window.detectPageBlurred;
    assert.strictEqual(typeof detectFn, 'function', 'detectPageBlurred must be exported');
    assert.strictEqual(detectFn('studocu', domNext.document), 'yes');

    // 2. Studocu with blurredImageWrapper class
    const domWrap = createMockDOM({ url: 'https://www.studocu.com/en/document/uni/doc/999' });
    const blurDiv = domWrap.document.createElement('div');
    blurDiv.className = 'Page_blurredImageWrapper__xyz';
    domWrap.document.body.appendChild(blurDiv);
    assert.strictEqual(detectFn('studocu', domWrap.document), 'yes');

    // 3. Clean Studocu page -> 'no'
    const domClean = createMockDOM({ url: 'https://www.studocu.com/en/document/uni/doc/888' });
    const cleanP = domClean.document.createElement('p');
    cleanP.innerText = 'Normal readable text';
    domClean.document.body.appendChild(cleanP);
    assert.strictEqual(detectFn('studocu', domClean.document), 'no');

    // 4. Scribd with .blurred_page -> 'yes'
    const domScribd = createMockDOM({ url: 'https://www.scribd.com/document/12345/sample' });
    const sBlur = domScribd.document.createElement('div');
    sBlur.className = 'blurred_page';
    domScribd.document.body.appendChild(sBlur);
    assert.strictEqual(detectFn('scribd', domScribd.document), 'yes');
  });

  // =========================================================================
  // 2. FLOATING REPORT FAB & READER BAR BUTTONS (content.js & scribd_handler.js)
  // =========================================================================

  await test('content.js injects #dc-report-fab-btn next to #studocu-fab-btn, includes print hide & ignore selector, and opens report URL on click', async () => {
    const mockDOM = createMockDOM({
      url: 'https://www.studocu.vn/vn/document/uni/course/doc-a/152923271'
    });
    const { openedUrls } = initContent(mockDOM, { lang: 'vi', dc_cookie_shield: false });

    await new Promise((r) => setTimeout(r, 30));

    const downloadFab = mockDOM.document.getElementById('studocu-fab-btn');
    const reportFab = mockDOM.document.getElementById('dc-report-fab-btn');
    assert.ok(downloadFab, '#studocu-fab-btn must be attached');
    assert.ok(reportFab, '#dc-report-fab-btn must be attached alongside #studocu-fab-btn');

    const fabStyleEl = mockDOM.document.getElementById('studocu-fab-styles');
    assert.ok(fabStyleEl, '#studocu-fab-styles must exist');
    const styleCss = fabStyleEl.textContent || fabStyleEl.innerText || '';
    assert.ok(styleCss.includes('#dc-report-fab-btn'), 'FAB styles must style #dc-report-fab-btn');
    assert.ok(/right:\s*76px/i.test(styleCss), '#dc-report-fab-btn must be positioned at right: 76px');
    assert.ok(/@media\s+print[\s\S]*?#dc-report-fab-btn[\s\S]*?display:\s*none/i.test(styleCss), '@media print must hide #dc-report-fab-btn');

    // Click report FAB and verify window.open call
    reportFab.click();
    await new Promise((r) => setTimeout(r, 30));

    assert.strictEqual(openedUrls.length, 1, 'Clicking #dc-report-fab-btn must call window.open once');
    assert.strictEqual(openedUrls[0].target, '_blank');
    assert.strictEqual(openedUrls[0].features, 'noopener,noreferrer');

    const opened = new URL(openedUrls[0].url);
    assert.strictEqual(opened.origin + opened.pathname, 'https://khanhnkq.github.io/DocCleaner/report.html');
    assert.strictEqual(opened.searchParams.get('v'), '2.1.1');
    assert.strictEqual(opened.searchParams.get('site'), 'studocu');
    assert.strictEqual(opened.searchParams.get('lang'), 'vi');
    assert.strictEqual(opened.searchParams.get('shield'), 'off');
    assert.strictEqual(opened.searchParams.get('source'), 'fab');
    assert.strictEqual(opened.searchParams.get('url'), 'https://www.studocu.vn/vn/document/uni/course/doc-a/152923271');

    // Verify DOCCLEANER_IGNORE_SELECTOR & Reader Bar button in content.js source
    const contentSrc = fs.readFileSync(contentPath, 'utf8');
    const ignoreMatch = contentSrc.match(/DOCCLEANER_IGNORE_SELECTOR\s*=\s*['"]([^'"]+)['"]/);
    assert.ok(ignoreMatch && ignoreMatch[1].includes('#dc-report-fab-btn'), 'DOCCLEANER_IGNORE_SELECTOR must include #dc-report-fab-btn');
    assert.ok(contentSrc.includes('id="dc-report-bar-btn"'), 'content.js Reader Bar must include #dc-report-bar-btn');
    assert.ok(contentSrc.includes('dc-btn-report'), 'content.js Reader Bar must style .dc-btn-report');

    // Verify viewer_styles.css and custom_style.css hide #dc-report-fab-btn in @media print
    const viewerCss = fs.readFileSync(viewerCssPath, 'utf8');
    assert.ok(viewerCss.includes('#dc-report-fab-btn'), 'viewer_styles.css must hide #dc-report-fab-btn in @media print');
    assert.ok(viewerCss.includes('.dc-btn-report'), 'viewer_styles.css must include .dc-btn-report styles');

    const customCss = fs.readFileSync(customStylePath, 'utf8');
    assert.ok(
      /@media\s+print[\s\S]*?#studocu-fab-btn[\s\S]*?#dc-report-fab-btn[\s\S]*?display:\s*none/i.test(customCss),
      'custom_style.css @media print must hide #dc-report-fab-btn alongside #studocu-fab-btn'
    );
  });

  await test('scribd_handler.js includes #dc-report-fab-btn in SCRIBD_IGNORE_SELECTOR and adds #dc-report-bar-btn inside Reader Bar', async () => {
    const scribdSrc = fs.readFileSync(scribdPath, 'utf8');
    const ignoreMatch = scribdSrc.match(/SCRIBD_IGNORE_SELECTOR\s*=\s*['"]([^'"]+)['"]/);
    assert.ok(ignoreMatch && ignoreMatch[1].includes('#dc-report-fab-btn'), 'SCRIBD_IGNORE_SELECTOR must include #dc-report-fab-btn');
    assert.ok(scribdSrc.includes('id="dc-report-bar-btn"'), 'scribd_handler.js Reader Bar must include #dc-report-bar-btn');
    assert.ok(scribdSrc.includes('dc-btn-report'), 'scribd_handler.js must style .dc-btn-report');
    assert.ok(scribdSrc.includes("source: 'reader_bar'") || scribdSrc.includes('reader_bar'), 'scribd_handler.js must pass source=reader_bar');
  });

  // =========================================================================
  // 3. POPUP REPORT BUTTON & 4-LANGUAGE i18n
  // =========================================================================

  await test('i18n.js provides reportBugLabel, reportBugShort, reportBugTooltip across en, vi, es, fr', async () => {
    const i18n = require(i18nPath);
    for (const lang of ['en', 'vi', 'es', 'fr']) {
      const dict = i18n.I18N_DICTIONARY[lang];
      assert.ok(dict, `Missing dictionary for ${lang}`);
      for (const key of ['reportBugLabel', 'reportBugShort', 'reportBugTooltip']) {
        assert.ok(
          typeof dict[key] === 'string' && dict[key].trim().length > 0,
          `Missing i18n key "${key}" for locale "${lang}"`
        );
      }
    }
    assert.strictEqual(i18n.t('vi', 'reportBugShort'), 'Báo lỗi');
    assert.strictEqual(i18n.t('en', 'reportBugShort'), 'Report');
    assert.strictEqual(i18n.t('es', 'reportBugShort'), 'Reportar');
    assert.strictEqual(i18n.t('fr', 'reportBugShort'), 'Signaler');
  });

  await test('popup.html, popup.css, and popup.js render #reportBugBtn across all 4 locales and open report.html on click', async () => {
    const popupHtml = fs.readFileSync(popupHtmlPath, 'utf8');
    assert.ok(popupHtml.includes('id="reportBugBtn"'), 'popup.html must contain #reportBugBtn');

    const popupCss = fs.readFileSync(popupCssPath, 'utf8');
    const cleanCss = popupCss.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const decl of cleanCss.split(';')) {
      const trimmed = decl.trim();
      const shadowMatch = trimmed.match(/box-shadow\s*:\s*([^;]+)/i);
      if (shadowMatch) assert.ok(/^none(\s*!important)?$/i.test(shadowMatch[1].trim()), `Disallowed box-shadow: ${shadowMatch[1]}`);
      const filterMatch = trimmed.match(/(?<!backdrop-)filter\s*:\s*([^;]+)/i);
      if (filterMatch) assert.ok(/^none(\s*!important)?$/i.test(filterMatch[1].trim()), `Disallowed filter: ${filterMatch[1]}`);
      const backdropMatch = trimmed.match(/backdrop-filter\s*:\s*([^;]+)/i);
      if (backdropMatch) assert.ok(/^none(\s*!important)?$/i.test(backdropMatch[1].trim()), `Disallowed backdrop-filter: ${backdropMatch[1]}`);
    }

    const mockChrome = createMockChrome({ local: { lang: 'vi', dc_cookie_shield: true } });
    mockChrome.tabs._tabs = [
      { id: 1, url: 'https://www.studocu.vn/vn/document/uni/course/test/987654', active: true }
    ];
    const createdTabs = [];
    mockChrome.tabs.create = async (props) => {
      createdTabs.push(props);
      return { id: 99, ...props };
    };

    const mockDOM = createMockDOM({
      url: 'chrome-extension://doccleaner-mock-id/popup.html',
      title: 'DocCleaner Pro'
    });

    const langSwitch = mockDOM.document.createElement('div');
    langSwitch.id = 'langSwitch';
    for (const l of ['vi', 'en', 'es', 'fr']) {
      const opt = mockDOM.document.createElement('span');
      opt.className = 'lang-opt';
      opt.setAttribute('data-lang', l);
      opt.innerText = l.toUpperCase();
      langSwitch.appendChild(opt);
    }
    mockDOM.document.body.appendChild(langSwitch);

    const shieldToggle = mockDOM.document.createElement('input');
    shieldToggle.id = 'cookieShieldToggle';
    shieldToggle.checked = true;
    mockDOM.document.body.appendChild(shieldToggle);

    const reportBtn = mockDOM.document.createElement('button');
    reportBtn.id = 'reportBugBtn';
    const reportSpan = mockDOM.document.createElement('span');
    reportSpan.setAttribute('data-i18n', 'reportBugLabel');
    reportSpan.innerText = 'Report Bug';
    reportBtn.appendChild(reportSpan);
    mockDOM.document.body.appendChild(reportBtn);

    const sandbox = {
      window: mockDOM.window,
      document: mockDOM.document,
      location: mockDOM.window.location,
      chrome: mockChrome,
      console,
      Date,
      Math,
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout
    };
    runInSandbox(telemetryPath, sandbox);
    runInSandbox(i18nPath, sandbox);
    runInSandbox(popupJsPath, sandbox);

    await new Promise((r) => setTimeout(r, 40));

    // Verify localized Vietnamese label applied on load
    assert.strictEqual(reportSpan.innerText, 'Báo lỗi');

    // Click report button -> opens report.html via chrome.tabs.create with source=popup
    reportBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    assert.strictEqual(createdTabs.length, 1, 'Clicking #reportBugBtn must open report.html in a new tab');
    const opened = new URL(createdTabs[0].url);
    assert.strictEqual(opened.origin + opened.pathname, 'https://khanhnkq.github.io/DocCleaner/report.html');
    assert.strictEqual(opened.searchParams.get('v'), '2.1.1');
    assert.strictEqual(opened.searchParams.get('site'), 'studocu');
    assert.strictEqual(opened.searchParams.get('lang'), 'vi');
    assert.strictEqual(opened.searchParams.get('shield'), 'on');
    assert.strictEqual(opened.searchParams.get('source'), 'popup');
    assert.strictEqual(opened.searchParams.get('url'), 'https://www.studocu.vn/vn/document/uni/course/test/987654');
  });

  // =========================================================================
  // 4. SECURITY & ZERO EXTERNAL NETWORK CALLS INSIDE EXTENSION SCRIPTS
  // =========================================================================

  await test('Extension scripts contain ZERO fetch() calls to script.google.com and manifest stays locked at v2.1.1 with no new permissions', async () => {
    for (const filePath of [bgPath, contentPath, scribdPath, popupJsPath]) {
      const src = fs.readFileSync(filePath, 'utf8');
      assert.ok(
        !src.includes('script.google.com'),
        `${path.basename(filePath)} must NOT reference script.google.com directly`
      );
      assert.ok(
        !src.includes('aHR0cHM6Ly9zY3JpcHQuZ29vZ2xl'),
        `${path.basename(filePath)} must NOT embed Apps Script endpoint`
      );
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.strictEqual(manifest.version, '2.1.1');
    assert.deepStrictEqual(manifest.permissions, [
      'storage',
      'cookies',
      'scripting',
      'activeTab',
      'webNavigation',
      'declarativeNetRequestWithHostAccess'
    ]);
  });

  // =========================================================================
  // 5. SHARED feedback-config.js & HOSTED REPORT PAGE (report.html)
  // =========================================================================

  await test('feedback-config.js centralizes the verified Apps Script endpoint and report.html uses it cleanly (novalidate, role="group", no duplicated _k, no innerHTML)', async () => {
    assert.ok(fs.existsSync(feedbackConfigPath), 'feedback-config.js must exist at repo root');
    const configCode = fs.readFileSync(feedbackConfigPath, 'utf8');
    const configSandbox = { window: {}, globalThis: {} };
    vm.runInContext(configCode, vm.createContext(configSandbox));
    const endpoint =
      (typeof configSandbox.window.getDocCleanerFeedbackEndpoint === 'function' && configSandbox.window.getDocCleanerFeedbackEndpoint()) ||
      configSandbox.window.DOCCLEANER_FEEDBACK_ENDPOINT;
    assert.strictEqual(endpoint, EXPECTED_FEEDBACK_ENDPOINT, 'feedback-config.js must expose the verified Apps Script endpoint');

    assert.ok(fs.existsSync(reportHtmlPath), 'report.html must exist at repo root');
    const reportHtml = fs.readFileSync(reportHtmlPath, 'utf8');

    // Loads shared feedback-config.js and removes duplicated hardcoded _k array
    assert.ok(
      /<script\s+src="feedback-config\.js"><\/script>/i.test(reportHtml),
      'report.html must load <script src="feedback-config.js"></script>'
    );
    assert.ok(!/const\s+_k\s*=/.test(reportHtml), 'report.html must NOT hardcode duplicated _k endpoint array');

    // Critical bump-version.js regex markers in report.html
    assert.ok(
      /<span class="version-tag" id="version-badge">v2\.1\.1<\/span>/.test(reportHtml),
      'report.html must preserve exact <span class="version-tag" id="version-badge">v2.1.1</span> marker'
    );
    assert.ok(
      /searchParams\.get\('v'\) \|\| '2\.1\.1'/.test(reportHtml),
      "report.html must preserve exact searchParams.get('v') || '2.1.1' marker"
    );

    // P1-2: novalidate on form + type="text" inputmode="url" on manual-url-input
    assert.ok(/<form[^>]*id="report-form"[^>]*\bnovalidate\b/i.test(reportHtml), 'report.html form must include novalidate');
    assert.ok(
      /<input[^>]*type="text"[^>]*inputmode="url"[^>]*id="manual-url-input"|<input[^>]*id="manual-url-input"[^>]*type="text"[^>]*inputmode="url"/i.test(reportHtml),
      'report.html #manual-url-input must use type="text" inputmode="url"'
    );

    // P2-1: WAI-ARIA role="group" (not role="radiogroup") for button aria-pressed cards
    assert.ok(
      /<div[^>]*class="issue-grid"[^>]*role="group"/i.test(reportHtml),
      'report.html .issue-grid must use role="group"'
    );
    assert.ok(!/role="radiogroup"/i.test(reportHtml), 'report.html must NOT use role="radiogroup" on button cards');

    // Must contain all 4 issue card values
    for (const issueId of ['blurred_pages', 'missing_pages', 'pdf_export_fail', 'layout_or_ads']) {
      assert.ok(reportHtml.includes(issueId), `report.html must define issue card "${issueId}"`);
    }

    // Must contain all 4 language codes
    for (const lang of ['vi:', 'en:', 'es:', 'fr:']) {
      assert.ok(reportHtml.includes(lang), `report.html must include translations for ${lang}`);
    }

    // Must NOT use innerHTML anywhere inside inline script
    const scriptMatch = reportHtml.match(/<script>([\s\S]*?)<\/script>/i);
    assert.ok(scriptMatch && scriptMatch[1], 'report.html must have an inline <script>');
    assert.ok(
      !scriptMatch[1].includes('innerHTML'),
      'report.html script must use .textContent only (zero innerHTML to prevent reflected XSS)'
    );
  });

  await test('report.html runtime: rejects javascript: URL, sends ZERO fetch on load, sends SINGLE update POST on submit, infers site from pasted URL, and prevents double-submit', async () => {
    const reportHtml = fs.readFileSync(reportHtmlPath, 'utf8');
    const configCode = fs.readFileSync(feedbackConfigPath, 'utf8');
    const scriptMatch = reportHtml.match(/<script>([\s\S]*?)<\/script>/i);
    assert.ok(scriptMatch && scriptMatch[1], 'report.html must have an inline <script>');
    const scriptCode = scriptMatch[1];

    // Helper to create a minimal DOM for report.html
    function buildReportSandbox(searchQuery) {
      const mockDOM = createMockDOM({
        url: 'https://khanhnkq.github.io/DocCleaner/report.html' + searchQuery
      });
      const doc = mockDOM.document;

      const makeEl = (tag, id, attrs = {}) => {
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

      // Top bar + language pills
      const versionBadge = makeEl('span', 'version-badge');
      doc.body.appendChild(versionBadge);
      for (const l of ['vi', 'en', 'es', 'fr']) {
        const btn = makeEl('button', `lang-btn-${l}`, { className: 'lang-opt', 'data-lang': l });
        doc.body.appendChild(btn);
      }

      // Context strip
      const siteBadge = makeEl('span', 'context-site-badge');
      const capturedUrlBox = makeEl('div', 'captured-url-box');
      const capturedUrlText = makeEl('span', 'captured-url-text');
      capturedUrlBox.appendChild(capturedUrlText);
      const manualUrlWrap = makeEl('div', 'manual-url-wrap');
      const manualUrlInput = makeEl('input', 'manual-url-input', { value: '' });
      manualUrlWrap.appendChild(manualUrlInput);
      const contextMeta = makeEl('span', 'context-meta-text');
      doc.body.appendChild(siteBadge);
      doc.body.appendChild(capturedUrlBox);
      doc.body.appendChild(manualUrlWrap);
      doc.body.appendChild(contextMeta);

      // Headings & labels
      for (const id of [
        'i18n-badge-pill',
        'i18n-heading',
        'i18n-subtext',
        'i18n-context-label',
        'i18n-step-title',
        'i18n-manual-url-label',
        'i18n-note-label',
        'i18n-submit-hint',
        'i18n-success-title',
        'i18n-success-text',
        'i18n-close-btn',
        'i18n-close-fallback',
        'i18n-footer-copy'
      ]) {
        doc.body.appendChild(makeEl('span', id));
      }

      // Form + 4 issue cards
      const form = makeEl('form', 'report-form');
      for (const issueId of ['blurred_pages', 'missing_pages', 'pdf_export_fail', 'layout_or_ads']) {
        const card = makeEl('button', `issue-card-${issueId}`, {
          type: 'button',
          className: 'issue-card',
          'data-issue': issueId,
          'aria-pressed': 'false'
        });
        const labelEl = makeEl('span', `i18n-issue-${issueId}`);
        card.appendChild(labelEl);
        form.appendChild(card);
      }
      const noteInput = makeEl('input', 'note-input', { value: '' });
      form.appendChild(noteInput);
      const submitBtn = makeEl('button', 'submit-btn', { type: 'submit', disabled: true });
      form.appendChild(submitBtn);
      doc.body.appendChild(form);

      // Success box + close button
      const successBox = makeEl('div', 'success-box');
      const closeBtn = makeEl('button', 'close-tab-btn', { type: 'button' });
      successBox.appendChild(closeBtn);
      doc.body.appendChild(successBox);

      const fetchCalls = [];
      let closedCount = 0;
      mockDOM.window.close = () => { closedCount++; };

      const sandbox = {
        window: mockDOM.window,
        document: doc,
        location: mockDOM.window.location,
        URL,
        URLSearchParams,
        fetch: (url, opts) => {
          fetchCalls.push({ url, opts, body: JSON.parse(opts.body) });
          return Promise.resolve({ ok: true });
        },
        console,
        Date,
        Math,
        setTimeout,
        clearTimeout
      };

      const ctx = vm.createContext(sandbox);
      vm.runInContext(configCode, ctx);
      vm.runInContext(scriptCode, ctx);
      doc.dispatchEvent({ type: 'DOMContentLoaded' });

      return { doc, fetchCalls, getClosedCount: () => closedCount, sandbox: ctx };
    }

    // Case A: Malicious javascript: URL -> rejected, manual URL input shown, ZERO fetch on load
    const badCase = buildReportSandbox('?v=2.1.1&site=studocu&url=javascript%3Aalert(1)&lang=vi&shield=on&blurred=yes&source=fab');
    assert.strictEqual(badCase.fetchCalls.length, 0, 'report.html MUST NOT call fetch on page load');
    assert.strictEqual(badCase.doc.getElementById('captured-url-text').textContent, '');
    assert.strictEqual(badCase.doc.getElementById('captured-url-box').style.display, 'none');
    assert.notStrictEqual(badCase.doc.getElementById('manual-url-wrap').style.display, 'none');
    assert.strictEqual(badCase.doc.documentElement.lang, 'vi');
    assert.strictEqual(badCase.doc.getElementById('submit-btn').disabled, true, 'Submit must be disabled until an issue card is selected');

    // Case B: Valid pre-filled report -> select issue -> submit -> SINGLE action:'update' POST + double-submit guard
    const validCase = buildReportSandbox(
      '?v=2.1.1&site=studocu&url=' + encodeURIComponent('https://www.studocu.vn/vn/document/uni/course/doc/152923271') +
      '&lang=vi&shield=on&blurred=yes&source=fab'
    );
    assert.strictEqual(validCase.fetchCalls.length, 0, 'Zero fetch calls before user clicks submit');
    assert.strictEqual(
      validCase.doc.getElementById('captured-url-text').textContent,
      'https://www.studocu.vn/vn/document/uni/course/doc/152923271'
    );
    assert.strictEqual(validCase.doc.getElementById('submit-btn').disabled, true);

    // Tap 1: select issue card 'blurred_pages'
    validCase.doc.getElementById('issue-card-blurred_pages').click();
    assert.strictEqual(validCase.doc.getElementById('submit-btn').disabled, false, 'Selecting issue card must enable submit');
    assert.strictEqual(validCase.doc.getElementById('issue-card-blurred_pages').getAttribute('aria-pressed'), 'true');

    // Optional note
    validCase.doc.getElementById('note-input').value = 'Trang 5 bi mo';

    // Tap 2: submit form twice -> double-submit guard + SINGLE update POST (zero init POST)
    const submitEvent = { type: 'submit', preventDefault: () => {} };
    validCase.doc.getElementById('report-form').dispatchEvent(submitEvent);
    validCase.doc.getElementById('report-form').dispatchEvent(submitEvent);

    await new Promise((r) => setTimeout(r, 320));

    assert.strictEqual(validCase.fetchCalls.length, 1, 'Submit must send EXACTLY 1 POST (no init+update duplicate, duplicate submit blocked)');
    const updateCall = validCase.fetchCalls[0];
    assert.strictEqual(updateCall.url, EXPECTED_FEEDBACK_ENDPOINT, 'POST must target shared feedback-config.js endpoint');
    assert.strictEqual(updateCall.opts.method, 'POST');
    assert.strictEqual(updateCall.opts.mode, 'no-cors');
    assert.strictEqual(updateCall.opts.keepalive, true);
    assert.strictEqual(updateCall.body.action, 'update', 'Single POST must use action: update');
    assert.ok(updateCall.body.id.startsWith('bug_'), 'Report ID must start with bug_');
    assert.ok(updateCall.body.reason.startsWith('[BUG][studocu] '), `Reason must have [BUG][studocu] prefix (got: ${updateCall.body.reason})`);
    assert.strictEqual(updateCall.body.days_used, 'bug_report');
    assert.strictEqual(updateCall.body.version, '2.1.1');
    assert.strictEqual(updateCall.body.lang, 'vi');
    assert.ok(updateCall.body.details.includes('URL: https://www.studocu.vn/vn/document/uni/course/doc/152923271'));
    assert.ok(updateCall.body.details.includes('Shield: on'));
    assert.ok(updateCall.body.details.includes('Blurred: yes'));
    assert.ok(updateCall.body.details.includes('Source: fab'));
    assert.ok(updateCall.body.details.includes('Note: Trang 5 bi mo'));
    assert.ok(validCase.doc.getElementById('success-box').classList.contains('show'), 'Confirmation screen must be shown after submit');

    // Case C (P2-3): Direct visit (?lang=vi, site=other) with manually pasted studocu.vn URL -> infers [BUG][studocu]
    const manualCase = buildReportSandbox('?lang=vi');
    assert.strictEqual(manualCase.fetchCalls.length, 0);
    manualCase.doc.getElementById('manual-url-input').value = 'https://www.studocu.vn/vn/document/foo/123';
    manualCase.doc.getElementById('issue-card-missing_pages').click();
    manualCase.doc.getElementById('report-form').dispatchEvent(submitEvent);
    assert.strictEqual(manualCase.fetchCalls.length, 1);
    assert.ok(
      manualCase.fetchCalls[0].body.reason.startsWith('[BUG][studocu] '),
      `Manually pasted studocu.vn URL must infer [BUG][studocu] (got: ${manualCase.fetchCalls[0].body.reason})`
    );
    assert.ok(manualCase.fetchCalls[0].body.details.includes('URL: https://www.studocu.vn/vn/document/foo/123'));
  });

  // =========================================================================
  // 6. UPGRADED OFFBOARDING PAGE (uninstall.html) — 4 LOCALES, 6 DIAGNOSTIC CARDS
  // =========================================================================

  await test('uninstall.html uses feedback-config.js, preserves bump-version.js markers, novalidate, role="group", 4 locales, 6 diagnostic cards, and avoids innerHTML', async () => {
    const uninstallHtml = fs.readFileSync(uninstallPath, 'utf8');

    // Loads shared feedback-config.js and removes duplicated hardcoded _k array
    assert.ok(
      /<script\s+src="feedback-config\.js"><\/script>/i.test(uninstallHtml),
      'uninstall.html must load <script src="feedback-config.js"></script>'
    );
    assert.ok(!/const\s+_k\s*=/.test(uninstallHtml), 'uninstall.html must NOT hardcode duplicated _k endpoint array');

    // Critical bump-version.js regex markers
    assert.ok(
      /<span class="version-tag" id="version-badge">v2\.1\.1<\/span>/.test(uninstallHtml),
      'uninstall.html must preserve exact <span class="version-tag" id="version-badge">v2.1.1</span> marker'
    );
    assert.ok(
      /searchParams\.get\('v'\) \|\| '2\.1\.1'/.test(uninstallHtml),
      "uninstall.html must preserve exact searchParams.get('v') || '2.1.1' marker"
    );

    // P1-2: novalidate on form + type="text" inputmode="url" on #broken-url
    assert.ok(/<form[^>]*id="survey-form"[^>]*\bnovalidate\b/i.test(uninstallHtml), 'uninstall.html form must include novalidate');
    assert.ok(
      /<input[^>]*type="text"[^>]*inputmode="url"[^>]*id="broken-url"|<input[^>]*id="broken-url"[^>]*type="text"[^>]*inputmode="url"/i.test(uninstallHtml),
      'uninstall.html #broken-url must use type="text" inputmode="url"'
    );

    // P2-1: WAI-ARIA role="group" (not role="radiogroup")
    assert.ok(
      /<div[^>]*class="reason-grid"[^>]*role="group"/i.test(uninstallHtml),
      'uninstall.html .reason-grid must use role="group"'
    );
    assert.ok(!/role="radiogroup"/i.test(uninstallHtml), 'uninstall.html must NOT use role="radiogroup" on button cards');

    // Preserve Reinstall CTA and point secondary issue CTA to hosted report.html
    assert.ok(
      uninstallHtml.includes('https://chromewebstore.google.com/detail/fnhdoegoihnkgggnaiemommemdejhbkb'),
      'uninstall.html must preserve Chrome Web Store Reinstall CTA link'
    );
    assert.ok(
      uninstallHtml.includes('https://khanhnkq.github.io/DocCleaner/report.html'),
      'uninstall.html secondary issue CTA must link to https://khanhnkq.github.io/DocCleaner/report.html'
    );

    // 4 languages
    for (const lang of ['vi:', 'en:', 'es:', 'fr:']) {
      assert.ok(uninstallHtml.includes(lang), `uninstall.html must include translations for ${lang}`);
    }

    // 6 actionable 1-tap diagnostic reason cards
    for (const reasonId of [
      'blurred_pages',
      'missing_pages',
      'pdf_export_fail',
      'logged_out_cookie',
      'one_time_use',
      'other'
    ]) {
      assert.ok(uninstallHtml.includes(reasonId), `uninstall.html must define reason card "${reasonId}"`);
    }

    // Optional diagnostic bar inputs (platform chips + broken-url + feedback-text)
    assert.ok(uninstallHtml.includes('id="diagnostic-bar"'), 'uninstall.html must include #diagnostic-bar');
    assert.ok(uninstallHtml.includes('id="broken-url"'), 'uninstall.html must include #broken-url input');
    assert.ok(uninstallHtml.includes('id="feedback-text"'), 'uninstall.html must include #feedback-text input');

    // Zero innerHTML in inline script
    const scriptMatch = uninstallHtml.match(/<script>([\s\S]*?)<\/script>/i);
    assert.ok(scriptMatch && scriptMatch[1], 'uninstall.html must have an inline <script>');
    assert.ok(
      !scriptMatch[1].includes('innerHTML'),
      'uninstall.html script must use .textContent only (zero innerHTML)'
    );
  });

  await test('uninstall.html runtime: sends init on load to shared endpoint, toggles diagnostic bar + disabled broken-url for bug cards 1-4, sanitizes broken-url, sends [UNINSTALL] update payload, and prevents double-submit', async () => {
    const uninstallHtml = fs.readFileSync(uninstallPath, 'utf8');
    const configCode = fs.readFileSync(feedbackConfigPath, 'utf8');
    const scriptMatch = uninstallHtml.match(/<script>([\s\S]*?)<\/script>/i);
    assert.ok(scriptMatch && scriptMatch[1], 'uninstall.html must have an inline <script>');
    const scriptCode = scriptMatch[1];

    function buildUninstallSandbox(searchQuery) {
      const mockDOM = createMockDOM({
        url: 'https://khanhnkq.github.io/DocCleaner/uninstall.html' + searchQuery
      });
      const doc = mockDOM.document;

      const makeEl = (tag, id, attrs = {}) => {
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

      doc.body.appendChild(makeEl('span', 'version-badge'));
      for (const l of ['vi', 'en', 'es', 'fr']) {
        doc.body.appendChild(makeEl('button', `lang-btn-${l}`, { className: 'lang-opt', 'data-lang': l }));
      }

      for (const id of [
        'i18n-badge-pill',
        'i18n-heading',
        'i18n-subtext',
        'i18n-privacy',
        'i18n-survey-title',
        'i18n-diag-site-label',
        'i18n-site-other',
        'i18n-url-label',
        'i18n-textarea-label',
        'i18n-submit-hint',
        'i18n-success-title',
        'i18n-success-text',
        'i18n-support-title',
        'i18n-support-text',
        'i18n-btn-reinstall',
        'i18n-btn-issue',
        'i18n-link-home',
        'i18n-link-coffee',
        'i18n-footer-copy'
      ]) {
        doc.body.appendChild(makeEl('span', id));
      }

      const form = makeEl('form', 'survey-form');
      for (const reasonId of [
        'blurred_pages',
        'missing_pages',
        'pdf_export_fail',
        'logged_out_cookie',
        'one_time_use',
        'other'
      ]) {
        const card = makeEl('button', `reason-card-${reasonId}`, {
          type: 'button',
          className: 'reason-card',
          'data-reason': reasonId,
          'aria-pressed': 'false'
        });
        card.appendChild(makeEl('span', `i18n-reason-${reasonId}-title`));
        card.appendChild(makeEl('span', `i18n-reason-${reasonId}-sub`));
        form.appendChild(card);
      }

      const diagBar = makeEl('div', 'diagnostic-bar', { className: 'diagnostic-bar' });
      for (const siteId of ['studocu', 'scribd', 'other']) {
        diagBar.appendChild(makeEl('button', `site-chip-${siteId}`, {
          type: 'button',
          className: 'site-chip',
          'data-site': siteId,
          'aria-pressed': 'false'
        }));
      }
      const brokenUrlInput = makeEl('input', 'broken-url', { value: '', disabled: true });
      diagBar.appendChild(brokenUrlInput);
      form.appendChild(diagBar);

      const feedbackText = makeEl('textarea', 'feedback-text', { value: '' });
      form.appendChild(feedbackText);

      const submitBtn = makeEl('button', 'i18n-submit-btn', { type: 'submit', disabled: true });
      form.appendChild(submitBtn);
      doc.body.appendChild(form);

      doc.body.appendChild(makeEl('div', 'success-box'));

      const fetchCalls = [];
      const sandbox = {
        window: mockDOM.window,
        document: doc,
        location: mockDOM.window.location,
        URL,
        URLSearchParams,
        fetch: (url, opts) => {
          fetchCalls.push({ url, opts, body: JSON.parse(opts.body) });
          return Promise.resolve({ ok: true });
        },
        console,
        Date,
        Math,
        setTimeout,
        clearTimeout
      };

      const ctx = vm.createContext(sandbox);
      vm.runInContext(configCode, ctx);
      vm.runInContext(scriptCode, ctx);
      doc.dispatchEvent({ type: 'DOMContentLoaded' });

      return { doc, fetchCalls, sandbox: ctx };
    }

    // Case A: Bug reason card (1-4) + platform chip + valid URL + note + double-submit guard
    const caseA = buildUninstallSandbox('?v=2.1.1&lang=vi&days=7&ref=ext_uninstall');
    assert.strictEqual(caseA.fetchCalls.length, 1, 'uninstall.html must send 1 init POST on load');
    assert.strictEqual(caseA.fetchCalls[0].url, EXPECTED_FEEDBACK_ENDPOINT, 'init POST must target shared feedback-config.js endpoint');
    assert.strictEqual(caseA.fetchCalls[0].body.action, 'init');
    assert.ok(caseA.fetchCalls[0].body.id.startsWith('dc_'), 'init id must keep dc_ session prefix');
    assert.strictEqual(caseA.fetchCalls[0].body.version, '2.1.1');
    assert.strictEqual(caseA.fetchCalls[0].body.days_used, '7');
    assert.strictEqual(caseA.fetchCalls[0].body.lang, 'vi');
    assert.strictEqual(caseA.doc.documentElement.lang, 'vi');
    assert.strictEqual(caseA.doc.getElementById('i18n-submit-btn').disabled, true);
    assert.ok(!caseA.doc.getElementById('diagnostic-bar').classList.contains('show'), 'Diagnostic bar hidden before selecting a bug card');

    // Selecting non-bug card keeps diagnostic bar hidden and #broken-url disabled
    caseA.doc.getElementById('reason-card-one_time_use').click();
    assert.strictEqual(caseA.doc.getElementById('i18n-submit-btn').disabled, false);
    assert.ok(!caseA.doc.getElementById('diagnostic-bar').classList.contains('show'), 'Diagnostic bar stays hidden for one_time_use');
    assert.strictEqual(caseA.doc.getElementById('broken-url').disabled, true, '#broken-url must be disabled for non-bug cards');

    // Selecting bug card 1 (blurred_pages) reveals diagnostic bar and enables #broken-url
    caseA.doc.getElementById('reason-card-blurred_pages').click();
    assert.ok(caseA.doc.getElementById('diagnostic-bar').classList.contains('show'), 'Diagnostic bar must appear for bug cards 1-4');
    assert.strictEqual(caseA.doc.getElementById('broken-url').disabled, false, '#broken-url must be enabled for bug cards 1-4');

    // Select platform chip 'studocu', enter valid URL & note
    caseA.doc.getElementById('site-chip-studocu').click();
    caseA.doc.getElementById('broken-url').value = 'https://www.studocu.vn/vn/document/uni/doc/12345';
    caseA.doc.getElementById('feedback-text').value = 'Trang 3 van bi mo';

    // Submit twice immediately -> double-submit guard must allow only 1 update POST
    const ev = { type: 'submit', preventDefault: () => {} };
    caseA.doc.getElementById('survey-form').dispatchEvent(ev);
    caseA.doc.getElementById('survey-form').dispatchEvent(ev);

    assert.strictEqual(caseA.fetchCalls.length, 2, 'Total fetch calls must be 2 (1 init + 1 update, duplicate blocked)');
    assert.strictEqual(caseA.fetchCalls[1].url, EXPECTED_FEEDBACK_ENDPOINT);
    const updA = caseA.fetchCalls[1].body;
    assert.strictEqual(updA.action, 'update');
    assert.strictEqual(updA.id, caseA.fetchCalls[0].body.id, 'update must reuse exact sessionId from init');
    assert.ok(updA.reason.startsWith('[UNINSTALL][studocu] '), `Expected [UNINSTALL][studocu] prefix (got: ${updA.reason})`);
    assert.ok(updA.reason.includes('Trang vẫn bị mờ / khóa'), 'Reason must contain localized card title');
    assert.strictEqual(
      updA.details,
      'Site: studocu | URL: https://www.studocu.vn/vn/document/uni/doc/12345 | Note: Trang 3 van bi mo'
    );

    // Case B: Switch from bug card (with invalid text in #broken-url) to non-bug card -> #broken-url disabled & submit succeeds cleanly
    const caseB = buildUninstallSandbox('?v=2.1.1&lang=es&days=2');
    assert.strictEqual(caseB.doc.documentElement.lang, 'es');
    caseB.doc.getElementById('reason-card-logged_out_cookie').click();
    assert.strictEqual(caseB.doc.getElementById('broken-url').disabled, false);
    caseB.doc.getElementById('broken-url').value = 'javascript:alert(1)';
    caseB.doc.getElementById('reason-card-one_time_use').click();
    assert.strictEqual(caseB.doc.getElementById('broken-url').disabled, true, '#broken-url must be disabled again when switching to non-bug card');
    caseB.doc.getElementById('survey-form').dispatchEvent(ev);
    assert.strictEqual(caseB.fetchCalls.length, 2);
    const updB = caseB.fetchCalls[1].body;
    assert.ok(updB.reason.startsWith('[UNINSTALL] '), `Expected [UNINSTALL] prefix without platform (got: ${updB.reason})`);
    assert.ok(!updB.details.includes('javascript:'), 'javascript: URL must never be sent in details');
    assert.strictEqual(updB.details, '', 'Empty details when no platform, valid URL, or note provided');
  });

  console.log(`\nAll ${testCount} assertions in test-report-bug.js passed successfully!`);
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
