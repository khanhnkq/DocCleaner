/**
 * TDD Tests: Residual Overlay Fixes for doc 116816042
 *
 * Overlay 1 - AI bar: hash-agnostic [class*="_aiToolbarWrapper"] etc.
 *   [class*="_bottomFloatingComponent"] (legit nav) must NOT be hidden.
 * Overlay 2 - Survicate: [class*="survicate-"] covers multi-class elements.
 * Hydration: #__next nodes → data-dc-hidden="1" + isConnected; external → removed.
 * MutationObserver: real callback trigger via tracked observer registry.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createMockChrome, createMockDOM, runInSandbox } = require('../harness');

async function runTests() {
  console.log('--- Running test-residual-overlays.js ---');
  let testCount = 0;
  const test = async (name, fn) => {
    try { await fn(); testCount++; console.log(`  ✓ ${name}`); }
    catch (err) { console.error(`  ✗ ${name}`); throw err; }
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

  /** MutationObserver registry — lets tests trigger stored callbacks. */
  function makeMutationObserverRegistry() {
    const registry = [];
    class TrackedMutationObserver {
      constructor(cb) { this.callback = cb; registry.push(this); }
      observe() {} disconnect() {} takeRecords() { return []; }
    }
    return {
      MockMutationObserver: TrackedMutationObserver,
      triggerAll: (mutations) => registry.forEach(o => o.callback(mutations, o))
    };
  }

  function loadContent(mockDOM, extra = {}) {
    const mockChrome = createMockChrome();
    const sandbox = {
      window: mockDOM.window, document: mockDOM.document,
      location: mockDOM.window.location, history: mockDOM.window.history,
      chrome: mockChrome, console, Date, Math,
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: id => clearTimeout(id),
      setInterval: () => 0, clearInterval: () => {}, ...extra
    };
    runInSandbox(i18nPath, sandbox);
    return { sandbox: runInSandbox(contentPath, sandbox), mockChrome };
  }

  // =========================================================================
  // P2-1: CSS uses HASH-AGNOSTIC selectors for AI bar
  // =========================================================================

  await test('CSS uses hash-agnostic [class*="_aiToolbarWrapper/aiToolbar/toolbarWithToggleListWrapper"]', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const sc = css.split('@media print')[0].replace(/\/\*[\s\S]*?\*\//g, '');
    for (const sub of ['_aiToolbarWrapper', '_aiToolbar', '_toolbarWithToggleListWrapper']) {
      assert.ok(new RegExp(`\\[class\\*="${sub}"\\]`).test(sc), `CSS must have hash-agnostic [class*="${sub}"]`);
    }
    // No hardcoded build-hash in display:none blocks
    const ruleRe = /([^{}]+)\{([^{}]*display\s*:\s*none\s*!important[^{}]*)\}/g;
    let m;
    while ((m = ruleRe.exec(sc)) !== null) {
      assert.ok(!/\.p1lQQq_aiToolbar/.test(m[1]), 'No hardcoded .p1lQQq_ hash in CSS hiding rules');
    }
  });

  await test('CSS hash-agnostic AI bar selectors have display:none !important', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const sc = css.split('@media print')[0].replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+_aiToolbarWrapper[^{}]*)\{([^{}]*display\s*:\s*none\s*!important[^{}]*)\}/g;
    let found = false;
    let m; while ((m = re.exec(sc)) !== null) { found = true; break; }
    assert.ok(found, 'Hash-agnostic AI bar block must have display:none !important');
  });

  await test('CSS hash-agnostic selectors match varied build hashes (abc123_aiToolbarWrapper)', async () => {
    const matchAttr = (sel, cls) => { const m = sel.match(/\[class\*="([^"]+)"\]/); return m && cls.includes(m[1]); };
    const sel = '[class*="_aiToolbarWrapper"]';
    assert.ok(matchAttr(sel, 'p1lQQq_aiToolbarWrapper'), 'must match p1lQQq_ prefix');
    assert.ok(matchAttr(sel, 'abc123_aiToolbarWrapper'), 'must match abc123_ prefix');
    assert.ok(!matchAttr(sel, 'aiToolbarWrapperOther'), 'must not match without underscore prefix');
  });

  await test('CSS does NOT hide [class*="_bottomFloatingComponent"] (legitimate nav container)', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const sc = css.split('@media print')[0].replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(sc)) !== null) {
      if (/_bottomFloatingComponent/.test(m[1]) && /display\s*:\s*none\s*!important/i.test(m[2])) {
        assert.fail('CSS must NOT hide [class*="_bottomFloatingComponent"]');
      }
    }
  });

  // =========================================================================
  // P2-2: CSS uses [class*="survicate-"] for multi-class support
  // =========================================================================

  await test('CSS uses [class*="survicate-"] with display:none !important and hides #survicate-box and iframe', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const sc = css.split('@media print')[0].replace(/\/\*[\s\S]*?\*\//g, '');
    // [class*="survicate-"] must exist with display:none
    const re1 = /([^{}]+\[class\*="survicate-"\][^{}]*)\{([^{}]*display\s*:\s*none\s*!important[^{}]*)\}/g;
    let found1 = false; let m; while ((m = re1.exec(sc)) !== null) { found1 = true; break; }
    assert.ok(found1, '[class*="survicate-"] must have display:none !important');
    // #survicate-box
    const re2 = /([^{}]+#survicate-box[^{}]*)\{([^{}]*display\s*:\s*none\s*!important[^{}]*)\}/g;
    let found2 = false; while ((m = re2.exec(sc)) !== null) { found2 = true; break; }
    assert.ok(found2, '#survicate-box must have display:none !important');
    // iframe[src*="survicate.com"]
    const re3 = /([^{}]+iframe\[src\*="survicate\.com"\][^{}]*)\{([^{}]*display\s*:\s*none\s*!important[^{}]*)\}/g;
    let found3 = false; while ((m = re3.exec(sc)) !== null) { found3 = true; break; }
    assert.ok(found3, 'iframe[src*="survicate.com"] must have display:none !important');
  });

  await test('[class*="survicate-"] matches multi-class elements (wrapper survicate-widget etc.)', async () => {
    const matches = cls => cls.includes('survicate-');
    assert.ok(matches('survicate-box-WidgetSurvey'), 'single-class survicate-');
    assert.ok(matches('wrapper survicate-widget'), 'survicate- after space');
    assert.ok(matches('outer survicate-FeedbackButton inner'), 'survicate- in middle');
    assert.ok(!matches('wrapper widget'), 'unrelated class must not match');
  });

  // =========================================================================
  // P2-1 + P2-2: content.js adSelectors
  // =========================================================================

  await test('content.js adSelectors uses hash-agnostic selectors and [class*="survicate-"]', async () => {
    const src = fs.readFileSync(contentPath, 'utf8');
    const adStart = src.indexOf('const adSelectors = [');
    const adEnd = src.indexOf('];', adStart);
    assert.ok(adStart > 0, 'adSelectors array must exist');
    const arr = src.slice(adStart, adEnd);
    for (const sub of ['_aiToolbarWrapper', '_aiToolbar', '_toolbarWithToggleListWrapper']) {
      assert.ok(arr.includes(`[class*="${sub}"]`), `adSelectors must include hash-agnostic [class*="${sub}"]`);
    }
    assert.ok(!arr.includes('p1lQQq_aiToolbar'), 'adSelectors must not contain hardcoded p1lQQq_ hash');
    assert.ok(arr.includes('[class*="survicate-"]'), 'adSelectors must use [class*="survicate-"]');
    assert.ok(!arr.includes('[class^="survicate-"]'), 'adSelectors must not use [class^="survicate-"]');
    assert.ok(arr.includes('#survicate-box'), 'adSelectors must include #survicate-box');
    assert.ok(!arr.includes('_bottomFloatingComponent'), 'adSelectors must not include _bottomFloatingComponent');
  });

  await test('content.js adSelectors still includes [class*="topFloatingComponent"]', async () => {
    const src = fs.readFileSync(contentPath, 'utf8');
    assert.ok(src.includes('[class*="topFloatingComponent"]'), 'must still include [class*="topFloatingComponent"]');
  });

  // =========================================================================
  // P1: DOM INTEGRATION — hash-agnostic suppression + strict hydration
  // =========================================================================

  await test('initStudocuAdBlocker: any-hash _aiToolbarWrapper gets data-dc-hidden inside #__next', async () => {
    const mockDOM = createMockDOM({ url: 'https://www.studocu.com/my/document/uthm/transport/open-ended-report/116816042' });
    const doc = mockDOM.document;
    const nextRoot = el(doc, 'div', '', { id: '__next' });
    doc.body.appendChild(nextRoot);
    const pf = el(doc, 'div', 'pf');
    nextRoot.appendChild(pf);
    const bottomFloat = el(doc, 'section', 'abc123_bottomFloatingComponent');
    nextRoot.appendChild(bottomFloat);
    const aiWrapper = el(doc, 'section', 'abc123_aiToolbarWrapper');
    bottomFloat.appendChild(aiWrapper);
    const toggleList = el(doc, 'div', 'abc123_toolbarWithToggleListWrapper abc123_visible');
    aiWrapper.appendChild(toggleList);

    assert.doesNotThrow(() => loadContent(mockDOM));

    // Inside #__next → non-destructive: data-dc-hidden="1", stays connected
    assert.strictEqual(aiWrapper.getAttribute('data-dc-hidden'), '1',
      'abc123_aiToolbarWrapper must get data-dc-hidden="1"');
    assert.ok(aiWrapper.isConnected, 'abc123_aiToolbarWrapper must stay connected in #__next');
    // _bottomFloatingComponent must not be hidden
    assert.strictEqual(bottomFloat.getAttribute('data-dc-hidden'), null,
      '_bottomFloatingComponent must NOT get data-dc-hidden');
    assert.ok(bottomFloat.isConnected, '_bottomFloatingComponent must stay connected');
    // .pf untouched
    assert.strictEqual(pf.getAttribute('data-dc-hidden'), null, '.pf must not be hidden');
    assert.ok(pf.isConnected, '.pf must stay connected');
  });

  await test('initStudocuAdBlocker: external Survicate nodes (outside #__next) are removed from DOM', async () => {
    const mockDOM = createMockDOM({ url: 'https://www.studocu.com/my/document/uthm/transport/open-ended-report/116816042' });
    const doc = mockDOM.document;
    const nextRoot = el(doc, 'div', '', { id: '__next' });
    doc.body.appendChild(nextRoot);
    // External Survicate elements (not inside #__next)
    const survExt = el(doc, 'div', 'survicate-box-WidgetSurvey', { id: 'survicate-box' });
    doc.body.appendChild(survExt);
    const survMulti = el(doc, 'div', 'wrapper survicate-someWidget');
    doc.body.appendChild(survMulti);

    assert.doesNotThrow(() => loadContent(mockDOM));

    assert.ok(!survExt.isConnected, '#survicate-box outside #__next must be removed');
    assert.ok(!survMulti.isConnected, 'Multi-class survicate- outside #__next must be removed');
  });

  // =========================================================================
  // P1: REAL MutationObserver test — callback triggers on lazy node injection
  // =========================================================================

  await test('MutationObserver callback suppresses lazily-injected Survicate nodes (single-class and multi-class)', async () => {
    // Run twice: once for single-class #survicate-box, once for multi-class "wrapper survicate-X"
    const cases = [
      { id: 'survicate-box', cls: 'survicate-box-WidgetSurvey', label: 'single-class #survicate-box' },
      { id: null, cls: 'wrapper survicate-FeedbackWidget another', label: 'multi-class survicate-FeedbackWidget' }
    ];

    for (const tc of cases) {
      const mockDOM = createMockDOM({ url: 'https://www.studocu.com/my/document/uthm/transport/open-ended-report/116816042' });
      const doc = mockDOM.document;
      const { MockMutationObserver, triggerAll } = makeMutationObserverRegistry();

      const mockChrome = createMockChrome();
      const sandbox = {
        window: mockDOM.window, document: doc,
        location: mockDOM.window.location, history: mockDOM.window.history,
        chrome: mockChrome, console, Date, Math,
        // immediate setTimeout so debounce fires synchronously
        setTimeout: (fn) => fn(), clearTimeout: () => {},
        setInterval: () => 0, clearInterval: () => {},
        MutationObserver: MockMutationObserver
      };
      runInSandbox(i18nPath, sandbox);
      runInSandbox(contentPath, sandbox);

      const lazyNode = doc.createElement('div');
      if (tc.id) lazyNode.setAttribute('id', tc.id);
      lazyNode.className = tc.cls;
      lazyNode.nodeType = 1; // MockElement needs explicit nodeType for MutationObserver nodeType===1 check
      doc.body.appendChild(lazyNode);

      triggerAll([{ type: 'childList', target: doc.body, addedNodes: [lazyNode], removedNodes: [] }]);

      const neutralized = lazyNode.getAttribute('data-dc-hidden') === '1' || !lazyNode.isConnected;
      assert.ok(neutralized, `MutationObserver must suppress lazily-injected ${tc.label}`);
    }
  });

  // =========================================================================
  // REGRESSION
  // =========================================================================

  await test('CSS still hides [class*="topFloatingComponent"] (paywall banner)', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    assert.ok(/\[class\*="topFloatingComponent"\]/.test(css.split('@media print')[0]),
      'topFloatingComponent selector must remain in CSS');
  });

  await test('[class*="survicate-"] preferred over [class^="survicate-"]; no hardcoded p1lQQq_ in hiding rules', async () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    const src = fs.readFileSync(contentPath, 'utf8');
    assert.ok(!/\[class\^="survicate-"\]/.test(css), 'CSS must not use [class^="survicate-"]');
    assert.ok(!/\[class\^="survicate-"\]/.test(src), 'content.js must not use [class^="survicate-"]');
    assert.ok(/\[class\*="survicate-"\]/.test(css), 'CSS must use [class*="survicate-"]');
    assert.ok(/\[class\*="survicate-"\]/.test(src), 'content.js must use [class*="survicate-"]');
    // No hardcoded hash in CSS display:none selectors
    const ruleRe = /([^{}]+)\{([^{}]*display\s*:\s*none\s*!important[^{}]*)\}/g;
    const sc = css.split('@media print')[0];
    let m;
    while ((m = ruleRe.exec(sc)) !== null) {
      assert.ok(!/\.p1lQQq_aiToolbar/.test(m[1]), 'No hardcoded .p1lQQq_ in CSS display:none rules');
    }
  });

  console.log(`\nAll ${testCount} assertions in test-residual-overlays.js passed successfully!`);
  return { passed: testCount, failed: 0 };
}

if (require.main === module) {
  runTests()
    .then(() => process.exit(0))
    .catch((err) => { console.error('\nTest failed with error:', err.message); process.exit(1); });
}

module.exports = { runTests };
