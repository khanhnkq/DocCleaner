/**
 * Phase 2 Audit Round 1 Integration Tests:
 * - dc_cookie_shield toggle gating (replaceState + blurred reloads)
 * - SPA pushState / popstate recovery
 * - Clean Reader detached-clone sanitization
 * - Stale #__NEXT_DATA__ doc-id detection
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createMockChrome, createMockDOM, runInSandbox } = require('../harness');

async function runTests() {
  console.log('--- Running test-sid-guard-integration.js ---');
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
  const sidGuardPath = path.join(rootDir, 'sid-guard.js');
  const contentPath = path.join(rootDir, 'content.js');
  const i18nPath = path.join(rootDir, 'i18n.js');

  const DOC_BASE = 'https://www.studocu.vn/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345';
  const COOLDOWN_KEY = 'dc_sid_reload_v1:/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345';
  const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

  function nextDataWith(hasBlurredPages, docId) {
    const document = docId !== undefined ? { id: docId } : undefined;
    return {
      props: {
        pageProps: {
          ...(document ? { document } : {}),
          documentAccess: { hasBlurredPages }
        }
      }
    };
  }

  function makeMockDOMWith({ url, nextData, nextDataRaw, imgs = [] }) {
    const mockDOM = createMockDOM({ url: url || DOC_BASE });
    if (nextData !== undefined || nextDataRaw !== undefined) {
      const script = mockDOM.document.createElement('script');
      script.id = '__NEXT_DATA__';
      script.textContent = nextDataRaw !== undefined ? nextDataRaw : JSON.stringify(nextData);
      mockDOM.document.body.appendChild(script);
    }
    for (const spec of imgs) {
      const img = mockDOM.document.createElement('img');
      for (const [k, v] of Object.entries(spec)) img.setAttribute(k, v);
      mockDOM.document.body.appendChild(img);
    }
    return mockDOM;
  }

  function initContentWithGuard({ url, nextData, nextDataRaw, imgs = [], local = {}, session = {} } = {}) {
    const mockDOM = makeMockDOMWith({ url, nextData, nextDataRaw, imgs });
    const replaced = [];
    mockDOM.window.location.replace = (newUrl) => replaced.push(newUrl);
    const sessionMap = new Map(Object.entries(session));
    const sessionStorage = {
      getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
      setItem: (k, v) => sessionMap.set(k, String(v))
    };
    const mockChrome = createMockChrome({ local });
    const sandbox = {
      window: mockDOM.window,
      document: mockDOM.document,
      location: mockDOM.window.location,
      history: mockDOM.window.history,
      chrome: mockChrome,
      sessionStorage,
      console,
      Date,
      Math,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id),
      setInterval: () => 0,
      clearInterval: () => {}
    };
    runInSandbox(i18nPath, sandbox);
    runInSandbox(sidGuardPath, sandbox);
    runInSandbox(contentPath, sandbox);
    return { mockDOM, sandbox, replaced, sessionMap, mockChrome };
  }

  // =========================================================================
  // 1. FINDING 3: dc_cookie_shield gating in initSidGuard
  // =========================================================================

  await test('dc_cookie_shield:false disables initial blurred reload and replaceState sid stripping; toggling true re-enables recovery', async () => {
    const { mockDOM, replaced, sessionMap, mockChrome } = initContentWithGuard({
      url: `${DOC_BASE}?sid=INITIAL`,
      nextData: nextDataWith(true),
      local: { dc_cookie_shield: false }
    });
    await wait();

    assert.strictEqual(replaced.length, 0, 'Initial blurred ?sid= load must not reload while shield is disabled');
    assert.strictEqual(mockDOM.window.location.href, `${DOC_BASE}?sid=INITIAL`, 'Location must stay untouched while shield is disabled');
    assert.strictEqual(sessionMap.has(COOLDOWN_KEY), false, 'Disabled shield must not write cooldown stamp');

    mockDOM.window.history.replaceState({ keep: 1 }, '', '?foo=2&sid=CLIENT#h');
    assert.strictEqual(mockDOM.window.location.href, `${DOC_BASE}?foo=2&sid=CLIENT#h`, 'replaceState must not strip sid while shield is disabled');
    assert.strictEqual(replaced.length, 0, 'Disabled shield replaceState must not trigger reload');

    await mockChrome.storage.local.set({ dc_cookie_shield: true });
    await wait();

    mockDOM.document.getElementById('__NEXT_DATA__').textContent = JSON.stringify(nextDataWith(false));
    mockDOM.window.history.replaceState({ keep: 2 }, '', '?foo=3&sid=CLIENT2#frag');
    assert.strictEqual(mockDOM.window.location.href, `${DOC_BASE}?foo=3#frag`, 'Toggling shield true must re-enable replaceState stripping');
    assert.strictEqual(replaced.length, 0, 'Unblurred recovery must stay clean-history without reload');
    assert.strictEqual(mockDOM.window.history.state && mockDOM.window.history.state.keep, 2, 'history.state must be preserved');

    mockDOM.document.getElementById('__NEXT_DATA__').textContent = JSON.stringify(nextDataWith(true));
    mockDOM.window.history.pushState({ keep: 3 }, '', '?sid=CLIENT3');
    assert.strictEqual(replaced.length, 1, 'Toggling shield true must re-enable blurred reload recovery');
    assert.strictEqual(replaced[0], DOC_BASE, 'Blurred reload target must be the clean URL');
    assert.strictEqual(sessionMap.get(COOLDOWN_KEY) === undefined, false, 'Enabled blurred recovery must write cooldown stamp');
  });

  await test('dc_cookie_shield defaults to enabled when undefined or chrome.storage is unavailable', async () => {
    const withUndefined = initContentWithGuard({
      url: `${DOC_BASE}?sid=SECRET`,
      nextData: nextDataWith(false),
      local: {}
    });
    await wait();
    assert.strictEqual(withUndefined.mockDOM.window.location.href, DOC_BASE, 'Undefined dc_cookie_shield must default to enabled');

    const mockDOM = makeMockDOMWith({ url: `${DOC_BASE}?sid=SECRET`, nextData: nextDataWith(false) });
    const replaced = [];
    mockDOM.window.location.replace = (u) => replaced.push(u);
    const sandbox = {
      window: mockDOM.window, document: mockDOM.document, location: mockDOM.window.location,
      history: mockDOM.window.history, console, Date, Math,
      setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id)
    };
    runInSandbox(sidGuardPath, sandbox);
    runInSandbox(contentPath, sandbox);
    await wait(5);
    assert.strictEqual(mockDOM.window.location.href, DOC_BASE, 'Missing chrome.storage.local must default to enabled');
  });

  // =========================================================================
  // 2. FINDING 4: SPA pushState & popstate recovery
  // =========================================================================

  await test('history.pushState onto unblurred ?sid= cleans via replaceState preserving state; blurred pushState reloads once', async () => {
    const { mockDOM, replaced, sessionMap } = initContentWithGuard({
      url: DOC_BASE,
      nextData: nextDataWith(false)
    });
    await wait();

    mockDOM.window.history.pushState({ p: 1 }, '', '?foo=7&sid=PUSH#frag');
    assert.strictEqual(mockDOM.window.location.href, `${DOC_BASE}?foo=7#frag`, 'pushState ?sid= on unblurred doc must be cleaned in history');
    assert.strictEqual(replaced.length, 0, 'Unblurred pushState cleanup must not reload');
    assert.strictEqual(mockDOM.window.history.state && mockDOM.window.history.state.p, 1, 'pushState history.state must be preserved');

    mockDOM.document.getElementById('__NEXT_DATA__').textContent = JSON.stringify(nextDataWith(true));
    mockDOM.window.history.pushState({ p: 2 }, '', '?sid=PUSH2');
    assert.strictEqual(replaced.length, 1, 'Blurred pushState must trigger exactly one reload');
    assert.strictEqual(replaced[0], DOC_BASE, 'Blurred pushState reload target must be clean URL');
    assert.strictEqual(sessionMap.has(COOLDOWN_KEY), true, 'Blurred pushState recovery must write cooldown stamp');
  });

  await test('popstate onto unblurred ?sid= cleans history; popstate onto blurred ?sid= recovers once within cooldown', async () => {
    const unblurred = initContentWithGuard({ url: DOC_BASE, nextData: nextDataWith(false) });
    await wait();
    unblurred.mockDOM.window.location.href = `${DOC_BASE}?foo=5&sid=POP#h`;
    unblurred.mockDOM.window.dispatchEvent({ type: 'popstate' });
    assert.strictEqual(unblurred.mockDOM.window.location.href, `${DOC_BASE}?foo=5#h`, 'Unblurred popstate must clean ?sid= in place');
    assert.strictEqual(unblurred.replaced.length, 0, 'Unblurred popstate must not reload');

    const blurred = initContentWithGuard({ url: DOC_BASE, nextData: nextDataWith(true) });
    await wait();
    blurred.mockDOM.window.location.href = `${DOC_BASE}?sid=POP2`;
    blurred.mockDOM.window.dispatchEvent({ type: 'popstate' });
    assert.strictEqual(blurred.replaced.length, 1, 'Blurred popstate must trigger reload recovery');
    assert.strictEqual(blurred.replaced[0], DOC_BASE, 'Blurred popstate reload target must be clean URL');
    assert.strictEqual(blurred.sessionMap.has(COOLDOWN_KEY), true, 'Blurred popstate must write cooldown stamp');

    blurred.mockDOM.window.location.href = `${DOC_BASE}?sid=POP3`;
    blurred.mockDOM.window.dispatchEvent({ type: 'popstate' });
    assert.strictEqual(blurred.replaced.length, 1, 'Second blurred popstate within 30s cooldown must not reload again');
  });

  // =========================================================================
  // 3. FINDING 5: Clean Reader detached-clone sanitization
  // =========================================================================

  await test('detached Clean Reader clones physically remove hidden banners/promo images and never select them as primary img', async () => {
    const mockDOM = makeMockDOMWith({ url: DOC_BASE, nextData: nextDataWith(false) });
    const doc = mockDOM.document;
    const nextRoot = doc.createElement('div');
    nextRoot.id = '__next';
    const mainWrapper = doc.createElement('div');
    mainWrapper.id = 'main-wrapper';
    nextRoot.appendChild(mainWrapper);
    doc.body.appendChild(nextRoot);

    const pf = doc.createElement('div');
    pf.className = 'pf';
    mainWrapper.appendChild(pf);
    const pc = doc.createElement('div');
    pc.className = 'pc page-content';
    pf.appendChild(pc);
    const coreSrc = 'https://doc-assets.studocu.com/doc-key-abc/html/bg1.png?Policy=SIG';
    const coreImg = doc.createElement('img');
    coreImg.className = 'bi';
    coreImg.setAttribute('src', coreSrc);
    pc.appendChild(coreImg);
    const tSpan = doc.createElement('div');
    tSpan.className = 't';
    tSpan.innerText = 'Legitimate text';
    pc.appendChild(tSpan);

    const bannerWrapper = doc.createElement('div');
    bannerWrapper.className = 's8pwRG_mobilePremiumBannerWrapper';
    const promoImg = doc.createElement('img');
    promoImg.setAttribute('src', 'https://cdn.example.com/promo-1.png');
    bannerWrapper.appendChild(promoImg);
    pf.appendChild(bannerWrapper);

    const hiddenBox = doc.createElement('div');
    hiddenBox.className = 'random_promo_box';
    hiddenBox.setAttribute('data-dc-hidden', '1');
    const hiddenImg = doc.createElement('img');
    hiddenImg.setAttribute('src', 'https://cdn.example.com/promo-2.png');
    hiddenBox.appendChild(hiddenImg);
    pf.appendChild(hiddenBox);

    const hiddenDirectImg = doc.createElement('img');
    hiddenDirectImg.setAttribute('src', 'https://cdn.example.com/promo-3.png');
    hiddenDirectImg.setAttribute('data-dc-hidden', '1');
    pf.appendChild(hiddenDirectImg);

    const sandbox = {
      window: mockDOM.window, document: doc, location: mockDOM.window.location,
      history: mockDOM.window.history, chrome: createMockChrome(),
      console, Date, Math, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id)
    };
    runInSandbox(i18nPath, sandbox);
    runInSandbox(contentPath, sandbox);
    const stripFn = sandbox.stripStudocuPaywallBanners || sandbox.window.stripStudocuPaywallBanners;
    assert.strictEqual(typeof stripFn, 'function');

    stripFn(pf);
    assert.strictEqual(bannerWrapper.isConnected, true, 'Live SSR banner must stay connected');
    assert.strictEqual(bannerWrapper.getAttribute('data-dc-hidden'), '1', 'Live SSR banner must be marked hidden');
    assert.strictEqual(hiddenDirectImg.isConnected, true, 'Live SSR hidden promo img must stay connected');
    assert.strictEqual(coreImg.getAttribute('data-dc-hidden'), null, 'Core img.bi must never be hidden');

    const clone = pf.cloneNode(true);
    stripFn(clone);
    assert.strictEqual(clone.querySelector('[class*="mobilePremiumBannerWrapper"]'), null, 'Cloned banner wrapper must be physically removed');
    assert.strictEqual(clone.querySelector('.random_promo_box'), null, 'Cloned hidden promo box must be physically removed');
    const cloneImgs = clone.querySelectorAll('img');
    assert.strictEqual(cloneImgs.length, 1, 'Cloned page must retain only the core document image');
    assert.strictEqual(cloneImgs[0].getAttribute('src'), coreSrc, 'Retained clone image must be core doc-assets image');
    assert.strictEqual(clone.querySelector('img.bi'), cloneImgs[0], 'Primary img selection must resolve to core img.bi');
    assert.strictEqual(clone.querySelector('img'), cloneImgs[0], 'Fallback img selection must never pick a promo image');
    assert.ok(cloneImgs.every((img) => !String(img.getAttribute('src') || '').includes('promo-')), 'No promo image URL may survive in clone');

    const contentSrc = fs.readFileSync(contentPath, 'utf8');
    assert.ok(/closest\('\[data-dc-hidden="1"\]'\)/.test(contentSrc), 'Clean Viewer must skip elements inside data-dc-hidden');
    assert.ok(/querySelectorAll\('\[data-dc-hidden="1"\]'\)/.test(contentSrc), 'Clean Viewer must purge data-dc-hidden nodes from detached clones');
  });

  // =========================================================================
  // 4. FINDING 7: stale #__NEXT_DATA__ after SPA navigation
  // =========================================================================

  await test('detectBlurredStudocuState ignores stale #__NEXT_DATA__.hasBlurredPages when URL doc ID mismatches', async () => {
    const guard = require(sidGuardPath);
    const docB = 'https://www.studocu.com/en/document/uni/course/doc-b/22222';
    const dom = makeMockDOMWith({
      url: docB,
      nextData: nextDataWith(true, 11111),
      imgs: []
    });
    const staleState = guard.detectBlurredStudocuState(dom.document, `${docB}?sid=SECRET`);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(staleState)), { hasBlurredPages: false, blurredAssetCount: 0 });
    const result = guard.evaluateSidRecovery({ url: `${docB}?sid=SECRET`, state: staleState, nowMs: 1000, storage: null });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(result)), { action: 'clean-history', cleanUrl: docB });

    const withLiveBlur = makeMockDOMWith({
      url: docB,
      nextData: nextDataWith(true, 11111),
      imgs: [{ src: 'https://doc-assets.studocu.com/key/html/pages/blurred/page1.webp' }]
    });
    const liveState = guard.detectBlurredStudocuState(withLiveBlur.document, `${docB}?sid=SECRET`);
    assert.strictEqual(liveState.hasBlurredPages, false, 'Stale NEXT_DATA blur flag must be ignored');
    assert.strictEqual(liveState.blurredAssetCount, 1, 'Live blurred assets must still count');

    const objectState = guard.detectBlurredStudocuState({
      nextDataText: JSON.stringify(nextDataWith(true, 11111)),
      imageSrcs: ['https://doc-assets.studocu.com/key/html/pages/blurred/page2.webp'],
      href: `${docB}?sid=SECRET`
    });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(objectState)), { hasBlurredPages: false, blurredAssetCount: 1 });

    const matching = makeMockDOMWith({ url: docB, nextData: nextDataWith(true, 22222) });
    assert.strictEqual(guard.detectBlurredStudocuState(matching.document, `${docB}?sid=SECRET`).hasBlurredPages, true, 'Matching doc ID must keep hasBlurredPages true');
  });

  await test('content.js SPA/initial ?sid= with stale #__NEXT_DATA__ cleans history instead of false reload; live blurred asset still reloads', async () => {
    const docB = 'https://www.studocu.com/en/document/uni/course/doc-b/22222';
    const unblurred = initContentWithGuard({
      url: `${docB}?sid=SECRET`,
      nextData: nextDataWith(true, 11111)
    });
    await wait();
    assert.strictEqual(unblurred.replaced.length, 0, 'Stale NEXT_DATA blur flag must not trigger a reload');
    assert.strictEqual(unblurred.mockDOM.window.location.href, docB, 'URL must be cleaned via clean-history');

    const blurred = initContentWithGuard({
      url: `${docB}?sid=SECRET`,
      nextData: nextDataWith(true, 11111),
      imgs: [{ src: 'https://doc-assets.studocu.com/key/html/pages/blurred/page1.webp' }]
    });
    await wait();
    assert.strictEqual(blurred.replaced.length, 1, 'Live blurred asset must still trigger reload-clean');
    assert.strictEqual(blurred.replaced[0], docB, 'Reload target must be clean URL');
  });

  console.log(`\nAll ${testCount} assertions in test-sid-guard-integration.js passed successfully!`);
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
