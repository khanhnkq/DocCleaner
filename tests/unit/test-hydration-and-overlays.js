/**
 * Phase 2 Unit & Integration Tests: hydration-safe banner hiding + residual
 * premium/ad overlay selectors. Ensures React-managed SSR nodes are never
 * removed from #__next / #main-wrapper; they are marked data-dc-hidden="1"
 * and hidden non-destructively via CSS.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createMockChrome, createMockDOM, runInSandbox } = require('../harness');

async function runTests() {
  console.log('--- Running test-hydration-and-overlays.js ---');
  let testCount = 0;

  const test = async (name, fn) => {
    try {
      await fn();
      testCount++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      console.error(`  ✗ ${name}`);
      throw err;
    }
  };

  const rootDir = path.resolve(__dirname, '../..');
  const contentPath = path.join(rootDir, 'content.js');
  const i18nPath = path.join(rootDir, 'i18n.js');
  const cssPath = path.join(rootDir, 'custom_style.css');

  function el(doc, tag, className, attrs = {}) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  function loadContent(mockDOM, extraSandbox = {}) {
    const mockChrome = createMockChrome();
    const sandbox = {
      window: mockDOM.window,
      document: mockDOM.document,
      location: mockDOM.window.location,
      history: mockDOM.window.history,
      chrome: mockChrome,
      console,
      Date,
      Math,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id),
      setInterval: () => 0,
      clearInterval: () => {},
      ...extraSandbox
    };
    runInSandbox(i18nPath, sandbox);
    const ctx = runInSandbox(contentPath, sandbox);
    return { sandbox: ctx, mockChrome };
  }

  function assertHidden(el, label) {
    assert.strictEqual(el.getAttribute('data-dc-hidden'), '1', `${label} must get data-dc-hidden="1"`);
    assert.ok(el.isConnected, `${label} must stay connected in the DOM (non-destructive)`);
  }

  function assertUntouchedCore(el, label) {
    assert.ok(el.isConnected, `${label} must stay connected`);
    assert.strictEqual(el.getAttribute('data-dc-hidden'), null, `${label} must NOT get data-dc-hidden`);
  }

  // =========================================================================
  // 1. HYDRATION-SAFE STRIPPING INSIDE #__next / #main-wrapper
  // =========================================================================

  await test('stripStudocuPaywallBanners hides React-managed SSR banners non-destructively without calling remove()', async () => {
    const mockDOM = createMockDOM({ url: 'https://www.studocu.com/en/document/uni/course/doc/12345' });
    const doc = mockDOM.document;

    const nextRoot = el(doc, 'div', '', { id: '__next' });
    const mainWrapper = el(doc, 'div', '', { id: 'main-wrapper' });
    nextRoot.appendChild(mainWrapper);
    doc.body.appendChild(nextRoot);

    const pf = el(doc, 'div', 'pf');
    mainWrapper.appendChild(pf);
    const pc = el(doc, 'div', 'pc page-content');
    pf.appendChild(pc);
    const tSpan = el(doc, 'div', 't');
    tSpan.innerText = 'Legit lecture notes for economics 101';
    pc.appendChild(tSpan);
    const bi = el(doc, 'img', 'bi');
    bi.setAttribute('src', 'https://doc-assets.studocu.com/key/html/bg1.png?Policy=SIG');
    pc.appendChild(bi);

    const inlineBanner = el(doc, 'div', 'DocumentViewer_inlineBannerWrapper__abc123');
    inlineBanner.innerText = 'Unlock full document';
    pf.appendChild(inlineBanner);
    const previewBanner = el(doc, 'div', 'Preview_previewBanner__xyz999');
    previewBanner.innerText = 'Preview';
    pf.appendChild(previewBanner);
    const paywallCard = el(doc, 'div', 'unknown_module_card');
    paywallCard.innerText = 'Why is this page out of focus? Become Premium to read the whole document.';
    pf.appendChild(paywallCard);
    const blurredProtected = el(doc, 'div', 'custom_banner_wrapper');
    const docAssetImg = el(doc, 'img', '');
    docAssetImg.setAttribute('src', 'https://doc-assets.studocu.com/key/html/bg2.png?Policy=SIG');
    blurredProtected.appendChild(docAssetImg);
    pf.appendChild(blurredProtected);

    const premiumWrapper = el(doc, 'div', 's8pwRG_mobilePremiumBannerWrapper');
    const lowerPremiumWrapper = el(doc, 'div', 's8pwRG_premiumBannerWrapper');
    const blobContainer = el(doc, 'div', 'vHt8Pq_blobContainer');
    const illustrationBanner = el(doc, 'div', 'LvXanq_illustrationBannerWrapper');
    const topFloating = el(doc, 'div', 'JGlYUa_topFloatingComponent');
    pf.appendChild(premiumWrapper);
    pf.appendChild(lowerPremiumWrapper);
    pf.appendChild(blobContainer);
    pf.appendChild(illustrationBanner);
    pf.appendChild(topFloating);

    for (const node of [inlineBanner, previewBanner, paywallCard, premiumWrapper, lowerPremiumWrapper, blobContainer, illustrationBanner, topFloating]) {
      node.remove = () => {
        throw new Error('React-managed SSR node must never be removed during hydration');
      };
    }

    const { sandbox } = loadContent(mockDOM);
    const stripFn = sandbox.stripStudocuPaywallBanners || sandbox.window.stripStudocuPaywallBanners;
    assert.doesNotThrow(() => stripFn(mainWrapper));

    assertUntouchedCore(pf, '.pf');
    assertUntouchedCore(pc, '.pc.page-content');
    assertUntouchedCore(tSpan, '.t');
    assertUntouchedCore(bi, 'img.bi');
    assertUntouchedCore(docAssetImg, 'doc-assets non-.bi img in banner wrapper');

    assertHidden(inlineBanner, 'inlineBannerWrapper');
    assertHidden(previewBanner, 'previewBanner');
    assertHidden(paywallCard, 'out-of-focus paywall card');
    assertHidden(premiumWrapper, 'mobilePremiumBannerWrapper');
    assertHidden(lowerPremiumWrapper, 'premiumBannerWrapper (lowercase p)');
    assertHidden(blobContainer, 'blobContainer');
    assertHidden(illustrationBanner, 'illustrationBannerWrapper');
    assertHidden(topFloating, 'topFloatingComponent');

    // Protected core text that happens to contain paywall copy must not be hidden
    const protectedText = el(doc, 'div', 'pc page-content');
    const innerCore = el(doc, 'div', 'pf');
    protectedText.innerText = 'Why is this page out of focus? Become Premium to read the whole document.';
    innerCore.appendChild(protectedText);
    stripFn(innerCore);
    assert.strictEqual(protectedText.getAttribute('data-dc-hidden'), null, 'Core container content must never be hidden');
  });

  await test('initStudocuAdBlocker suppresses SSR ad/paywall nodes inside #__next non-destructively (no remove)', async () => {
    const mockDOM = createMockDOM({ url: 'https://www.studocu.com/en/document/uni/course/doc/12345' });
    const doc = mockDOM.document;
    const nextRoot = el(doc, 'div', '', { id: '__next' });
    const mainWrapper = el(doc, 'div', '', { id: 'main-wrapper' });
    nextRoot.appendChild(mainWrapper);
    doc.body.appendChild(nextRoot);

    const pf = el(doc, 'div', 'pf');
    mainWrapper.appendChild(pf);
    const pc = el(doc, 'div', 'pc page-content');
    pf.appendChild(pc);
    const tSpan = el(doc, 'div', 't');
    tSpan.innerText = 'Real content';
    pc.appendChild(tSpan);
    const bi = el(doc, 'img', 'bi');
    pf.appendChild(bi);

    const ssrBannerWrapper = el(doc, 'div', 'banner-wrapper');
    const ssrUpgradeOverlay = el(doc, 'div', '', { id: 'upgrade-overlay' });
    const ssrInline = el(doc, 'div', 'DocumentViewer_inlineBannerWrapper__ssr');
    mainWrapper.appendChild(ssrBannerWrapper);
    mainWrapper.appendChild(ssrUpgradeOverlay);
    mainWrapper.appendChild(ssrInline);

    for (const node of [ssrBannerWrapper, ssrUpgradeOverlay, ssrInline]) {
      node.remove = () => {
        throw new Error('SSR ad node inside #__next must never be removed');
      };
    }

    const externalOverlay = el(doc, 'div', '', { id: 'onetrust-consent-sdk' });
    doc.body.appendChild(externalOverlay);

    // Page-level residual wrappers outside .pf must also be hidden non-destructively
    const docWrapper = el(doc, 'div', '', { id: 'document-wrapper' });
    const pageBlurredWrapper = el(doc, 'div', 'Page_blurredImageWrapper__xyz');
    docWrapper.appendChild(pageBlurredWrapper);
    mainWrapper.appendChild(docWrapper);
    const pageLevelWrappers = [
      el(doc, 'div', 's8pwRG_premiumBannerWrapper'),
      el(doc, 'div', 's8pwRG_mobilePremiumBannerWrapper'),
      el(doc, 'div', 'vHt8Pq_blobContainer'),
      el(doc, 'div', 'LvXanq_illustrationBannerWrapper'),
      el(doc, 'div', 'JGlYUa_topFloatingComponent')
    ];
    pageLevelWrappers.forEach((node) => mainWrapper.appendChild(node));

    // Boundary selectors must never hide these false-positive collision classes
    const collisionClasses = ['downloadWrapper', 'uploadWrapper', 'loadWrapper', 'headWrapper', 'readWrapper', 'downloadSlot', 'headSlot'];
    const collisionNodes = collisionClasses.map((cls) => {
      const node = el(doc, 'div', cls);
      mainWrapper.appendChild(node);
      return node;
    });

    assert.doesNotThrow(() => loadContent(mockDOM));

    assertUntouchedCore(pf, '.pf');
    assertUntouchedCore(pc, '.pc.page-content');
    assertUntouchedCore(tSpan, '.t');
    assertUntouchedCore(bi, 'img.bi');
    assertUntouchedCore(docWrapper, '#document-wrapper');
    assertUntouchedCore(pageBlurredWrapper, '[class*="blurredImageWrapper"]');
    pageLevelWrappers.forEach((node, i) => assertHidden(node, `page-level wrapper ${i + 1}`));
    collisionNodes.forEach((node, i) => assertUntouchedCore(node, `collision class ${collisionClasses[i]}`));

    // Finding 9: initStudocuAdBlocker must not clobber inline styles on live SSR nodes
    for (const [label, node] of [['.pf', pf], ['.pc', pc], ['#document-wrapper', docWrapper], ['blurredImageWrapper', pageBlurredWrapper]]) {
      assert.strictEqual(node.style.filter, undefined, `${label} style.filter must stay untouched`);
      assert.strictEqual(node.style.webkitFilter, undefined, `${label} style.webkitFilter must stay untouched`);
      assert.strictEqual(node.style.opacity, undefined, `${label} style.opacity must stay untouched`);
      assert.strictEqual(node.style.visibility, undefined, `${label} style.visibility must stay untouched`);
      assert.strictEqual(node.style.display, undefined, `${label} style.display must stay untouched`);
    }
    const unblurCss = fs.readFileSync(cssPath, 'utf8');
    assert.ok(/\.pf,\s*\.pc,\s*#document-wrapper\s*\{[^}]*filter:\s*none\s*!important/i.test(unblurCss), 'CSS must unblur .pf/.pc/#document-wrapper');
    assert.ok(/\.page-content,\s*\[class\*="blurredImageWrapper"\][\s\S]*?filter:\s*none\s*!important/i.test(unblurCss), 'CSS must unblur .page-content and blurredImageWrapper');

    assertUntouchedCore(pf, '.pf');
    assertUntouchedCore(pc, '.pc.page-content');
    assertUntouchedCore(tSpan, '.t');
    assertUntouchedCore(bi, 'img.bi');
    assertHidden(ssrBannerWrapper, 'SSR .banner-wrapper');
    assertHidden(ssrUpgradeOverlay, 'SSR #upgrade-overlay');
    assertHidden(ssrInline, 'SSR inlineBannerWrapper');

    // Clearly external overlay may be removed OR hidden, but must be neutralized
    const externalNeutralized = !externalOverlay.isConnected || externalOverlay.getAttribute('data-dc-hidden') === '1';
    assert.ok(externalNeutralized, 'External consent overlay must be removed or hidden');

    // DocCleaner FAB controls must remain visible/unhidden
    for (const id of ['studocu-fab-btn', 'dc-report-fab-btn']) {
      const fab = doc.getElementById(id);
      if (fab) {
        assert.strictEqual(fab.getAttribute('data-dc-hidden'), null, `#${id} must not be hidden`);
      }
    }
  });

  // =========================================================================
  // 2. CSS SELECTORS & HYDRATION FLAG
  // =========================================================================

  await test('custom_style.css hides [data-dc-hidden="1"] with full non-destructive property set', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const screenCss = css.split('@media print')[0].replace(/\/\*[\s\S]*?\*\//g, '');
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    let hiddenBlock = '';
    while ((match = ruleRe.exec(screenCss)) !== null) {
      const selectors = match[1];
      const body = match[2];
      if (selectors.includes('[data-dc-hidden="1"]') && /display\s*:\s*none\s*!important/i.test(body)) {
        hiddenBlock = body;
        break;
      }
    }
    assert.ok(hiddenBlock, 'Must have a display:none !important rule for [data-dc-hidden="1"]');
    for (const prop of [
      /display\s*:\s*none\s*!important/i,
      /visibility\s*:\s*hidden\s*!important/i,
      /opacity\s*:\s*0\s*!important/i,
      /pointer-events\s*:\s*none\s*!important/i,
      /height\s*:\s*0\s*!important/i,
      /width\s*:\s*0\s*!important/i,
      /margin\s*:\s*0\s*!important/i,
      /padding\s*:\s*0\s*!important/i
    ]) {
      assert.ok(prop.test(hiddenBlock), `[data-dc-hidden="1"] rule must include ${prop}`);
    }
  });

  await test('custom_style.css hides premium wrappers, Refinery89, Google GPT, ad testids, AdSlot/stickyAd/betweenPagesAd', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const screenCss = css.split('@media print')[0].replace(/\/\*[\s\S]*?\*\//g, '');
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    const hiddenSelectors = [];
    while ((match = ruleRe.exec(screenCss)) !== null) {
      if (/display\s*:\s*none\s*!important/i.test(match[2])) {
        hiddenSelectors.push(match[1]);
      }
    }
    const hiddenSelectorText = hiddenSelectors.join(',\n');
    const requiredSelectors = [
      '[data-dc-hidden="1"]',
      '[class*="mobilePremiumBannerWrapper"]',
      '[class*="premiumBannerWrapper"]',
      '[class*="blobContainer"]',
      '[class*="illustrationBannerWrapper"]',
      '[class*="topFloatingComponent"]',
      'refinery89',
      'google_ads_iframe',
      'adsbygoogle',
      '[data-testid*="ad-slot"]',
      '[data-testid*="adSlot"]',
      '[data-testid*="advertisement"]',
      '.AdSlot',
      '.adSlot',
      '.ad-slot',
      '.adWrapper',
      '[class^="adWrapper"]',
      '[class*=" adWrapper"]',
      '[class*="_adWrapper"]',
      '[class*="-adWrapper"]',
      '[class^="adSlot"]',
      '[class*=" adSlot"]',
      '[class*="_adSlot"]',
      '[class*="-adSlot"]',
      '.stickyAd',
      '.betweenPagesAd'
    ];
    for (const selector of requiredSelectors) {
      assert.ok(hiddenSelectorText.includes(selector), `Hidden screen CSS must cover selector: ${selector}`);
    }

    // Never use the broad [class*="ad"] or [class*="banner"] catch-alls
    assert.ok(!/\[class\*=["']?ad["']?\]/i.test(screenCss), 'Must never use broad [class*="ad"] selector');
    assert.ok(!/\[class\*=["']?banner["']?\]/i.test(screenCss), 'Must never use broad [class*="banner"] selector');
    const contentSrc = fs.readFileSync(contentPath, 'utf8');
    assert.ok(!/\[class\*=["']?ad["']?\]/i.test(contentSrc), 'content.js must never use broad [class*="ad"] selector');
    assert.ok(!/\[class\*=["']?banner["']?\]/i.test(contentSrc), 'content.js must never use broad [class*="banner"] selector');

    // Protected core/UI selectors must never appear in the hidden screen selector list
    for (const protectedSel of ['.pf', '.pc', '.page-content', 'img.bi', '#studocu-fab-btn', '#dc-report-fab-btn']) {
      const escaped = protectedSel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const tokenRe = new RegExp(`(^|[\\s,])${escaped}($|[\\s,])`);
      assert.ok(!tokenRe.test(hiddenSelectorText), `Hidden CSS must NOT hide protected selector ${protectedSel}`);
    }
  });

  await test('custom_style.css residual wrappers and boundary adWrapper/adSlot selectors have zero false-positive collisions', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const screenCss = css.split('@media print')[0].replace(/\/\*[\s\S]*?\*\//g, '');
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    const hiddenSelectors = [];
    while ((match = ruleRe.exec(screenCss)) !== null) {
      if (/display\s*:\s*none\s*!important/i.test(match[2])) {
        match[1].split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => hiddenSelectors.push(s));
      }
    }

    function classSelectorMatches(selector, className) {
      let rest = selector.trim();
      if (!rest || /[\s>+~:()]/.test(rest)) return false;
      const tokens = className.split(/\s+/).filter(Boolean);
      while (rest.length > 0) {
        let m;
        if ((m = rest.match(/^\.([A-Za-z0-9_-]+)/))) {
          if (!tokens.includes(m[1])) return false;
          rest = rest.slice(m[0].length);
        } else if ((m = rest.match(/^\[class\*="([^"]*)"\]/))) {
          if (!className.includes(m[1])) return false;
          rest = rest.slice(m[0].length);
        } else if ((m = rest.match(/^\[class\^="([^"]*)"\]/))) {
          if (!className.startsWith(m[1])) return false;
          rest = rest.slice(m[0].length);
        } else {
          return false;
        }
      }
      return true;
    }

    const positiveClasses = [
      's8pwRG_premiumBannerWrapper', 's8pwRG_mobilePremiumBannerWrapper',
      'vHt8Pq_blobContainer', 'LvXanq_illustrationBannerWrapper', 'JGlYUa_topFloatingComponent',
      'adWrapper', 'adWrapper_x', 'foo adWrapper', 'foo_adWrapper', 'foo-adWrapper',
      'adSlot', 'adSlot_x', 'foo adSlot', 'foo_adSlot', 'foo-adSlot'
    ];
    for (const cls of positiveClasses) {
      assert.ok(hiddenSelectors.some((sel) => classSelectorMatches(sel, cls)), `Hidden CSS must match positive class: ${cls}`);
    }

    const collisionClasses = ['downloadWrapper', 'uploadWrapper', 'loadWrapper', 'headWrapper', 'readWrapper', 'downloadSlot', 'headSlot'];
    for (const cls of collisionClasses) {
      const matched = hiddenSelectors.filter((sel) => classSelectorMatches(sel, cls));
      assert.deepStrictEqual(matched, [], `${cls} must never be matched by hidden CSS selectors: ${matched.join(', ')}`);
    }

    assert.ok(!css.includes('[class*="adWrapper"]'), 'Unanchored [class*="adWrapper"] must be removed from custom_style.css');
    assert.ok(!css.includes('[class*="adSlot"]'), 'Unanchored [class*="adSlot"] must be removed from custom_style.css');
    const contentSrc = fs.readFileSync(contentPath, 'utf8');
    assert.ok(!contentSrc.includes('[class*="adWrapper"]'), 'content.js must never use unanchored [class*="adWrapper"]');
    assert.ok(!contentSrc.includes('[class*="adSlot"]'), 'content.js must never use unanchored [class*="adSlot"]');
  });

  console.log(`\nAll ${testCount} assertions in test-hydration-and-overlays.js passed successfully!`);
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
