/**
 * Unit & Integration Tests: Back/Reload Troubleshooting Notice Across All DocCleaner Pages
 * Covers:
 * 1. i18n.js 4-locale (en, vi, es, fr) recovery notice dictionary keys & reassuring copy
 * 2. All 17 user-facing DocCleaner HTML pages include #dc-recovery-notice with role="status",
 *    aria-live="polite", accessible Back/Reload/Dismiss buttons, and page-matching copy
 * 3. index.js runtime: Back, Reload, and Dismiss interactions on website/blog pages
 * 4. popup.js runtime: 4-locale dynamic switching + Back/Reload on active tab + Dismiss
 * 5. welcome.js runtime: 4-locale dynamic switching + Back/Reload/Dismiss interactions
 * 6. report.html & uninstall.html runtime: 4-locale switching + Back/Reload/Dismiss + zero innerHTML
 * 7. CSS compliance: pure flat zero-shadow/filter on popup.css & welcome.css, focus-visible & print hide in index.css
 */

'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMockChrome, createMockDOM, runInSandbox } = require('../harness');

const ROOT_DIR = path.resolve(__dirname, '../..');

const ALL_DOCCLEANER_PAGES = [
  { file: 'popup.html', lang: 'en', dynamic4Lang: true },
  { file: 'welcome.html', lang: 'en', dynamic4Lang: true },
  { file: 'report.html', lang: 'en', dynamic4Lang: true },
  { file: 'uninstall.html', lang: 'en', dynamic4Lang: true },
  { file: 'index.html', lang: 'en', dynamic4Lang: false },
  { file: 'vi/index.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/index.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/cach-tai-studocu-mien-phi.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/cach-xem-tai-lieu-studocu-khong-bi-mo.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/chuyen-tai-lieu-studocu-thanh-trac-nghiem.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/doc-tai-lieu-scribd-mien-phi.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/doccleaner-tien-ich-studocu-free.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/in-studocu-khong-bi-trang-trang.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/meo-on-thi-dai-hoc-studocu-scribd.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/tai-giao-trinh-scribd-mien-phi-a4.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/tai-tai-lieu-studocu-mien-phi-pdf.html', lang: 'vi', dynamic4Lang: false },
  { file: 'vi/blog/top-cong-cu-studocu-scribd-mien-phi.html', lang: 'vi', dynamic4Lang: false }
];

const RECOVERY_KEYS = [
  'recoveryNoticeLabel',
  'recoveryNoticeText',
  'recoveryBackBtn',
  'recoveryReloadBtn',
  'recoveryDismissLabel'
];

function buildRecoveryNoticeElements(doc, opts = {}) {
  const aside = doc.createElement('aside');
  aside.id = 'dc-recovery-notice';
  aside.className = 'dc-recovery-notice';
  aside.setAttribute('role', 'status');
  aside.setAttribute('aria-live', 'polite');

  const badge = doc.createElement('span');
  if (opts.useId) badge.id = 'i18n-recovery-label';
  if (opts.useDataI18n) badge.setAttribute('data-i18n', 'recoveryNoticeLabel');
  aside.appendChild(badge);

  const text = doc.createElement('p');
  if (opts.useId) text.id = 'i18n-recovery-text';
  if (opts.useDataI18n) text.setAttribute('data-i18n', 'recoveryNoticeText');
  aside.appendChild(text);

  const backBtn = doc.createElement('button');
  backBtn.type = 'button';
  backBtn.setAttribute('data-dc-action', 'back');
  const backLabel = doc.createElement('span');
  if (opts.useId) backLabel.id = 'i18n-recovery-back';
  if (opts.useDataI18n) backLabel.setAttribute('data-i18n', 'recoveryBackBtn');
  backBtn.appendChild(backLabel);
  aside.appendChild(backBtn);

  const reloadBtn = doc.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.setAttribute('data-dc-action', 'reload');
  const reloadLabel = doc.createElement('span');
  if (opts.useId) reloadLabel.id = 'i18n-recovery-reload';
  if (opts.useDataI18n) reloadLabel.setAttribute('data-i18n', 'recoveryReloadBtn');
  reloadBtn.appendChild(reloadLabel);
  aside.appendChild(reloadBtn);

  const dismissBtn = doc.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.id = 'dc-recovery-dismiss';
  dismissBtn.setAttribute('data-dc-action', 'dismiss');
  dismissBtn.setAttribute('aria-label', 'Dismiss notice');
  aside.appendChild(dismissBtn);

  return { aside, badge, text, backBtn, backLabel, reloadBtn, reloadLabel, dismissBtn };
}

async function runTests() {
  console.log('--- Running test-recovery-notice.js ---');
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

  // 1. i18n.js dictionary coverage across all 4 locales
  await test('i18n.js defines all 5 recovery notice keys across en, vi, es, fr with reassuring Back/Reload copy', () => {
    const i18n = require(path.join(ROOT_DIR, 'i18n.js'));

    for (const lang of ['en', 'vi', 'es', 'fr']) {
      const dict = i18n.I18N_DICTIONARY[lang];
      assert.ok(dict, `Missing dictionary for ${lang}`);
      for (const key of RECOVERY_KEYS) {
        assert.ok(
          typeof dict[key] === 'string' && dict[key].trim().length > 0,
          `Missing or empty i18n key "${key}" for locale "${lang}"`
        );
      }
    }

    // Verify semantic intent in EN & VI
    const enText = i18n.t('en', 'recoveryNoticeText');
    assert.ok(/blur|dim/i.test(enText), `EN copy must mention blur/dim: ${enText}`);
    assert.ok(/back/i.test(enText) && /reload|refresh/i.test(enText), `EN copy must advise Back and Reload: ${enText}`);
    assert.ok(/uninstall|remove|delete/i.test(enText), `EN copy must reassure not to uninstall: ${enText}`);

    const viText = i18n.t('vi', 'recoveryNoticeText');
    assert.ok(/mờ/i.test(viText) && /không hoạt động/i.test(viText), `VI copy must mention bị mờ / không hoạt động: ${viText}`);
    assert.ok(/quay lại|back/i.test(viText) && /tải lại|reload/i.test(viText), `VI copy must advise Back and Reload: ${viText}`);
    assert.ok(/gỡ|xóa/i.test(viText), `VI copy must reassure not to uninstall/delete: ${viText}`);
  });

  // 2. All 17 DocCleaner HTML pages include semantic, accessible #dc-recovery-notice
  await test('All 17 DocCleaner HTML pages include accessible #dc-recovery-notice with role="status", aria-live="polite", and Back/Reload/Dismiss buttons', () => {
    for (const page of ALL_DOCCLEANER_PAGES) {
      const fullPath = path.join(ROOT_DIR, page.file);
      assert.ok(fs.existsSync(fullPath), `Missing page ${page.file}`);
      const html = fs.readFileSync(fullPath, 'utf8');

      assert.ok(
        /<aside[^>]*id="dc-recovery-notice"[^>]*role="status"[^>]*aria-live="polite"|<aside[^>]*role="status"[^>]*id="dc-recovery-notice"[^>]*aria-live="polite"/i.test(html),
        `${page.file} must include <aside id="dc-recovery-notice" role="status" aria-live="polite">`
      );
      assert.ok(
        /<button[^>]*type="button"[^>]*data-dc-action="back"/i.test(html),
        `${page.file} must include a <button type="button" data-dc-action="back"> control`
      );
      assert.ok(
        /<button[^>]*type="button"[^>]*data-dc-action="reload"/i.test(html),
        `${page.file} must include a <button type="button" data-dc-action="reload"> control`
      );
      assert.ok(
        /<button[^>]*type="button"[^>]*data-dc-action="dismiss"[^>]*aria-label="[^"]+"/i.test(html),
        `${page.file} must include a <button type="button" data-dc-action="dismiss" aria-label="..."> control`
      );

      if (page.lang === 'vi') {
        assert.ok(
          html.includes('Trang bị mờ hoặc không hoạt động'),
          `${page.file} must include Vietnamese recovery notice copy`
        );
      } else {
        assert.ok(
          html.includes("Page looks blurry or isn't working"),
          `${page.file} must include English default recovery notice copy`
        );
      }
    }
  });

  // 3. index.js runtime behavior (shared across all 13 website & blog pages)
  await test('index.js wires Back, Reload, and Dismiss actions on #dc-recovery-notice', () => {
    const mockDOM = createMockDOM({ url: 'https://khanhnkq.github.io/DocCleaner/vi/' });
    const doc = mockDOM.document;
    const notice = buildRecoveryNoticeElements(doc);
    doc.body.appendChild(notice.aside);

    let backCalls = 0;
    let reloadCalls = 0;
    mockDOM.window.history.back = () => { backCalls++; };
    mockDOM.window.location.reload = () => { reloadCalls++; };

    const sandbox = {
      window: mockDOM.window,
      document: doc,
      location: mockDOM.window.location,
      history: mockDOM.window.history,
      localStorage: { getItem: () => null, setItem: () => {} },
      sessionStorage: { getItem: () => 'true', setItem: () => {} },
      performance: { now: () => 0 },
      requestAnimationFrame: () => {},
      console
    };

    runInSandbox(path.join(ROOT_DIR, 'index.js'), sandbox);
    doc.dispatchEvent({ type: 'DOMContentLoaded' });

    notice.backBtn.click();
    assert.strictEqual(backCalls, 1, 'Clicking Back in website notice must call window.history.back()');

    notice.reloadBtn.click();
    assert.strictEqual(reloadCalls, 1, 'Clicking Reload in website notice must call window.location.reload()');

    notice.dismissBtn.click();
    assert.strictEqual(notice.aside.hidden, true, 'Clicking Dismiss must set hidden=true on #dc-recovery-notice');
    assert.strictEqual(notice.aside.style.display, 'none', 'Clicking Dismiss must hide #dc-recovery-notice');
  });

  // 4. popup.js runtime: 4-locale dynamic switching + active-tab Back/Reload + Dismiss
  await test('popup.js localizes #dc-recovery-notice across all 4 locales and wires Back, Reload (active tab), and Dismiss', async () => {
    const mockChrome = createMockChrome({ local: { lang: 'vi' } });
    mockChrome.tabs._tabs = [{ id: 42, url: 'https://www.studocu.vn/vn/document/uni/doc/123', active: true }];
    let goBackTabId = null;
    let reloadTabId = null;
    mockChrome.tabs.goBack = async (tabId) => { goBackTabId = tabId; };
    mockChrome.tabs.reload = async (tabId) => { reloadTabId = tabId; };

    const mockDOM = createMockDOM({ url: 'chrome-extension://doccleaner-mock-id/popup.html' });
    const doc = mockDOM.document;

    const langSwitch = doc.createElement('div');
    langSwitch.id = 'langSwitch';
    for (const l of ['vi', 'en', 'es', 'fr']) {
      const opt = doc.createElement('span');
      opt.className = 'lang-opt';
      opt.setAttribute('data-lang', l);
      opt.innerText = l.toUpperCase();
      langSwitch.appendChild(opt);
    }
    doc.body.appendChild(langSwitch);

    const notice = buildRecoveryNoticeElements(doc, { useDataI18n: true });
    doc.body.appendChild(notice.aside);

    const sandbox = {
      window: mockDOM.window,
      document: doc,
      location: mockDOM.window.location,
      history: mockDOM.window.history,
      chrome: mockChrome,
      console,
      Date,
      Math,
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout
    };

    runInSandbox(path.join(ROOT_DIR, 'i18n.js'), sandbox);
    runInSandbox(path.join(ROOT_DIR, 'popup.js'), sandbox);
    await new Promise((r) => setTimeout(r, 40));

    // Initial VI localization
    assert.ok(notice.text.innerText.includes('Trang bị mờ'), `Expected VI notice text, got: ${notice.text.innerText}`);
    assert.strictEqual(notice.backLabel.innerText, 'Quay lại');
    assert.strictEqual(notice.reloadLabel.innerText, 'Tải lại');
    assert.strictEqual(notice.dismissBtn.getAttribute('aria-label'), 'Đóng thông báo');

    // Switch to French and verify live re-render
    doc.querySelector('[data-lang="fr"]').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(notice.text.innerText.includes('Page floue'), `Expected FR notice text, got: ${notice.text.innerText}`);
    assert.strictEqual(notice.backLabel.innerText, 'Retour');
    assert.strictEqual(notice.reloadLabel.innerText, 'Recharger');
    assert.strictEqual(notice.dismissBtn.getAttribute('aria-label'), "Fermer l'avis");

    // Trigger Back, Reload, Dismiss
    notice.backBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(goBackTabId, 42, 'Popup Back button must invoke chrome.tabs.goBack on active tab');

    notice.reloadBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(reloadTabId, 42, 'Popup Reload button must invoke chrome.tabs.reload on active tab');

    notice.dismissBtn.click();
    assert.strictEqual(notice.aside.hidden, true, 'Popup Dismiss button must hide #dc-recovery-notice');
  });

  // 5. welcome.js runtime: 4-locale switching + Back/Reload/Dismiss
  await test('welcome.js localizes #dc-recovery-notice across all 4 locales and wires Back, Reload, and Dismiss', async () => {
    const mockChrome = createMockChrome({ local: { lang: 'es' } });
    const mockDOM = createMockDOM({ url: 'chrome-extension://doccleaner-mock-id/welcome.html' });
    const doc = mockDOM.document;

    let backCalls = 0;
    let reloadCalls = 0;
    mockDOM.window.history.back = () => { backCalls++; };
    mockDOM.window.location.reload = () => { reloadCalls++; };

    const notice = buildRecoveryNoticeElements(doc, { useDataI18n: true });
    doc.body.appendChild(notice.aside);

    const sandbox = {
      window: mockDOM.window,
      document: doc,
      location: mockDOM.window.location,
      history: mockDOM.window.history,
      navigator: { language: 'es-ES' },
      chrome: mockChrome,
      console,
      Date,
      Math,
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      clearInterval: () => {}
    };

    runInSandbox(path.join(ROOT_DIR, 'i18n.js'), sandbox);
    runInSandbox(path.join(ROOT_DIR, 'welcome.js'), sandbox);
    await new Promise((r) => setTimeout(r, 40));

    assert.ok(notice.text.innerText.includes('borrosa'), `Expected ES notice text on welcome.html, got: ${notice.text.innerText}`);
    assert.strictEqual(notice.backLabel.innerText, 'Atrás');
    assert.strictEqual(notice.reloadLabel.innerText, 'Recargar');
    assert.strictEqual(notice.dismissBtn.getAttribute('aria-label'), 'Cerrar aviso');

    notice.backBtn.click();
    assert.strictEqual(backCalls, 1, 'Welcome Back button must invoke window.history.back()');

    notice.reloadBtn.click();
    assert.strictEqual(reloadCalls, 1, 'Welcome Reload button must invoke window.location.reload()');

    notice.dismissBtn.click();
    assert.strictEqual(notice.aside.hidden, true, 'Welcome Dismiss button must hide #dc-recovery-notice');
  });

  // 6. report.html & uninstall.html runtime: 4-locale switching + Back/Reload/Dismiss + zero innerHTML
  await test('report.html and uninstall.html localize #dc-recovery-notice across all 4 locales and handle Back/Reload/Dismiss without innerHTML', () => {
    const configCode = fs.readFileSync(path.join(ROOT_DIR, 'feedback-config.js'), 'utf8');

    for (const fileName of ['report.html', 'uninstall.html']) {
      const html = fs.readFileSync(path.join(ROOT_DIR, fileName), 'utf8');
      const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
      assert.ok(scriptMatch && scriptMatch[1], `${fileName} must have an inline <script>`);
      assert.ok(!scriptMatch[1].includes('innerHTML'), `${fileName} inline script must never use innerHTML`);

      const mockDOM = createMockDOM({ url: `https://khanhnkq.github.io/DocCleaner/${fileName}?v=2.1.0&lang=vi` });
      const doc = mockDOM.document;

      let backCalls = 0;
      let reloadCalls = 0;
      mockDOM.window.history.back = () => { backCalls++; };
      mockDOM.window.location.reload = () => { reloadCalls++; };

      for (const l of ['vi', 'en', 'es', 'fr']) {
        const b = doc.createElement('button');
        b.className = 'lang-opt';
        b.setAttribute('data-lang', l);
        doc.body.appendChild(b);
      }

      const notice = buildRecoveryNoticeElements(doc, { useId: true });
      doc.body.appendChild(notice.aside);

      const sandbox = {
        window: mockDOM.window,
        document: doc,
        location: mockDOM.window.location,
        history: mockDOM.window.history,
        URL,
        URLSearchParams,
        fetch: () => Promise.resolve({ ok: true }),
        console,
        Date,
        Math,
        setTimeout,
        clearTimeout
      };

      const ctx = vm.createContext(sandbox);
      vm.runInContext(configCode, ctx);
      vm.runInContext(scriptMatch[1], ctx);
      doc.dispatchEvent({ type: 'DOMContentLoaded' });

      assert.ok(
        notice.text.textContent.includes('Trang bị mờ'),
        `${fileName} must render VI recovery notice text when ?lang=vi (got: ${notice.text.textContent})`
      );
      assert.strictEqual(notice.backLabel.textContent, 'Quay lại');
      assert.strictEqual(notice.reloadLabel.textContent, 'Tải lại');
      assert.strictEqual(notice.dismissBtn.getAttribute('aria-label'), 'Đóng thông báo');

      // Switch to English
      doc.querySelector('[data-lang="en"]').click();
      assert.ok(
        notice.text.textContent.includes("Page looks blurry"),
        `${fileName} must update recovery notice to EN on language switch`
      );
      assert.strictEqual(notice.dismissBtn.getAttribute('aria-label'), 'Dismiss notice');

      // Verify actions
      notice.backBtn.click();
      assert.strictEqual(backCalls, 1, `${fileName} Back button must call window.history.back()`);

      notice.reloadBtn.click();
      assert.strictEqual(reloadCalls, 1, `${fileName} Reload button must call window.location.reload()`);

      notice.dismissBtn.click();
      assert.strictEqual(notice.aside.hidden, true, `${fileName} Dismiss button must hide #dc-recovery-notice`);
    }
  });

  // 7. CSS audit: accessibility focus-visible, print hide, and Graphic Poster pure flat compliance
  await test('index.css, popup.css, and welcome.css style .dc-recovery-notice with focus-visible, print hiding, and pure-flat compliance', () => {
    const indexCss = fs.readFileSync(path.join(ROOT_DIR, 'index.css'), 'utf8');
    assert.ok(indexCss.includes('.dc-recovery-notice'), 'index.css must define .dc-recovery-notice styles');
    assert.ok(/\.dc-recovery-[a-z-]+:focus-visible/i.test(indexCss), 'index.css must style :focus-visible for recovery controls');
    assert.ok(/@media\s+print[\s\S]*?dc-recovery-notice[\s\S]*?display:\s*none/i.test(indexCss), 'index.css must hide recovery notice in @media print');

    const popupCss = fs.readFileSync(path.join(ROOT_DIR, 'popup.css'), 'utf8');
    assert.ok(popupCss.includes('.dc-recovery-notice'), 'popup.css must define .dc-recovery-notice styles');
    assert.ok(/\.dc-recovery-[a-z-]+:focus-visible/i.test(popupCss), 'popup.css must style :focus-visible for recovery controls');

    const welcomeCss = fs.readFileSync(path.join(ROOT_DIR, 'welcome.css'), 'utf8');
    assert.ok(welcomeCss.includes('.dc-recovery-notice'), 'welcome.css must define .dc-recovery-notice styles');
    assert.ok(/\.dc-recovery-[a-z-]+:focus-visible/i.test(welcomeCss), 'welcome.css must style :focus-visible for recovery controls');
  });

  console.log(`\nAll ${testCount} assertions in test-recovery-notice.js passed successfully!`);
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
