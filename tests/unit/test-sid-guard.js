/**
 * Phase 2 Unit & Integration Tests: sid-guard.js URL hygiene, blur detection,
 * recovery state machine (30s cooldown), content.js wiring, manifest order,
 * packaging script & CI syntax lock.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createMockChrome, createMockDOM, runInSandbox } = require('../harness');

async function runTests() {
  console.log('--- Running test-sid-guard.js ---');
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
  const manifestPath = path.join(rootDir, 'manifest.json');
  const packageScriptPath = path.join(rootDir, 'scripts/package-extension.sh');
  const workflowPath = path.join(rootDir, '.github/workflows/test.yml');
  const i18nPath = path.join(rootDir, 'i18n.js');

  const toHost = (value) => JSON.parse(JSON.stringify(value));
  const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
  const DOC_BASE = 'https://www.studocu.vn/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345';

  function loadGuard(extraGlobals = {}) {
    const win = {};
    const sandbox = {
      window: win,
      console,
      Date,
      Math,
      URL,
      URLSearchParams,
      ...extraGlobals
    };
    const ctx = runInSandbox(sidGuardPath, sandbox);
    return { ctx, win, sandbox };
  }

  function makeMemoryStorage() {
    const map = new Map();
    const calls = [];
    return {
      map,
      calls,
      getItem: (k) => {
        calls.push(['get', k]);
        return map.has(k) ? map.get(k) : null;
      },
      setItem: (k, v) => {
        calls.push(['set', k, v]);
        map.set(k, String(v));
      }
    };
  }

  function makeMockDocument({ nextData, nextDataRaw, imgs = [] } = {}) {
    const mockDOM = createMockDOM({ url: DOC_BASE });
    const doc = mockDOM.document;
    if (nextData !== undefined || nextDataRaw !== undefined) {
      const script = doc.createElement('script');
      script.id = '__NEXT_DATA__';
      script.textContent = nextDataRaw !== undefined ? nextDataRaw : JSON.stringify(nextData);
      doc.body.appendChild(script);
    }
    for (const imgSpec of imgs) {
      const img = doc.createElement('img');
      for (const [attr, val] of Object.entries(imgSpec)) {
        img.setAttribute(attr, val);
      }
      doc.body.appendChild(img);
    }
    return mockDOM;
  }

  function nextDataWith(hasBlurredPages) {
    return {
      props: {
        pageProps: {
          documentAccess: { hasBlurredPages }
        }
      }
    };
  }

  // =========================================================================
  // 1. MODULE EXPORTS & SIZE
  // =========================================================================

  await test('sid-guard.js exists, is under 200 lines, and exports helpers in browser globals and CommonJS', async () => {
    assert.ok(fs.existsSync(sidGuardPath), 'sid-guard.js must exist');
    const lineCount = fs.readFileSync(sidGuardPath, 'utf8').split(/\r?\n/).length;
    assert.ok(lineCount < 200, `sid-guard.js must be < 200 lines (got ${lineCount})`);

    const { ctx, win } = loadGuard();
    const expectedFns = ['isStudocuDocumentUrl', 'stripSidFromUrl', 'detectBlurredStudocuState', 'evaluateSidRecovery'];
    for (const fn of expectedFns) {
      assert.strictEqual(typeof ctx[fn], 'function', `${fn} must be on globalThis`);
      assert.strictEqual(typeof win[fn], 'function', `${fn} must be on window`);
      assert.strictEqual(typeof ctx.DocCleanerSidGuard[fn], 'function', `${fn} must be on DocCleanerSidGuard`);
      assert.strictEqual(win.DocCleanerSidGuard, ctx.DocCleanerSidGuard, 'window and globalThis must share DocCleanerSidGuard');
    }

    const mod = require(sidGuardPath);
    for (const fn of expectedFns) {
      assert.strictEqual(typeof mod[fn], 'function', `${fn} must be exported via module.exports`);
    }
  });

  // =========================================================================
  // 2. isStudocuDocumentUrl
  // =========================================================================

  await test('isStudocuDocumentUrl accepts Studocu .com/.vn document URLs and rejects everything else', async () => {
    const { ctx } = loadGuard();
    const positives = [
      'https://www.studocu.vn/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345',
      'https://www.studocu.com/en/document/uni/course/slug/122145490?sid=1#x',
      'http://studocu.com/document/doc-123', 'https://STUDOCU.VN/vn/document/UPPER/123/'
    ];
    for (const url of positives) {
      assert.strictEqual(ctx.isStudocuDocumentUrl(url), true, `Should accept ${url}`);
    }
    const negatives = [
      'https://www.studocu.vn/vn/login?sid=1', 'https://www.studocu.vn/vn/documents/123?sid=1',
      'https://www.scribd.com/document/123?sid=1', 'https://studocu.com.evil.com/document/123?sid=1',
      'https://evilstudocu.com/document/123?sid=1', 'https://example.com/document/123?sid=1',
      'not a url', '', null, undefined, 123
    ];
    for (const url of negatives) {
      assert.strictEqual(ctx.isStudocuDocumentUrl(url), false, `Should reject ${String(url)}`);
    }
  });

  // =========================================================================
  // 3. stripSidFromUrl
  // =========================================================================

  await test('stripSidFromUrl removes only sid params case-insensitively, preserving other params and hash byte-for-byte', async () => {
    const { ctx } = loadGuard();
    const cases = [
      [`${DOC_BASE}?sid=SECRET`, DOC_BASE],
      [`${DOC_BASE}?SID=SECRET`, DOC_BASE],
      [`${DOC_BASE}?Sid=SECRET`, DOC_BASE],
      [`${DOC_BASE}?sid=SECRET#section-2`, `${DOC_BASE}#section-2`],
      [`${DOC_BASE}?sid=1&foo=2`, `${DOC_BASE}?foo=2`],
      [`${DOC_BASE}?foo=1&sid=2`, `${DOC_BASE}?foo=1`],
      [`${DOC_BASE}?foo=1&sid=2&bar=3`, `${DOC_BASE}?foo=1&bar=3`],
      [`${DOC_BASE}?foo=1&sid=2&bar=3#frag?sid=keep`, `${DOC_BASE}?foo=1&bar=3#frag?sid=keep`],
      [`${DOC_BASE}?sid=1&sid=2&foo=3`, `${DOC_BASE}?foo=3`],
      [`${DOC_BASE}?q=a%20b&sid=SECRET&tag=x%2Fy`, `${DOC_BASE}?q=a%20b&tag=x%2Fy`],
      [`${DOC_BASE}?sid_extra=2`, `${DOC_BASE}?sid_extra=2`],
      [`${DOC_BASE}?x=sid=1`, `${DOC_BASE}?x=sid=1`],
      [`${DOC_BASE}?foo=1#sid=2`, `${DOC_BASE}?foo=1#sid=2`],
      [DOC_BASE, DOC_BASE]
    ];
    for (const [input, expected] of cases) {
      assert.strictEqual(ctx.stripSidFromUrl(input), expected, `stripSidFromUrl(${input})`);
    }
  });

  await test('stripSidFromUrl returns invalid/non-absolute/non-string input unchanged without throwing', async () => {
    const { ctx } = loadGuard();
    for (const bad of ['not a url?sid=1', '/document/123?sid=1', '', null, undefined, 42, {}]) {
      assert.strictEqual(ctx.stripSidFromUrl(bad), bad, `Must return ${String(bad)} unchanged`);
    }
  });

  // =========================================================================
  // 4. detectBlurredStudocuState
  // =========================================================================

  await test('detectBlurredStudocuState strictly reads __NEXT_DATA__ hasBlurredPages === true', async () => {
    const { ctx } = loadGuard();

    const noData = makeMockDocument();
    assert.deepStrictEqual(toHost(ctx.detectBlurredStudocuState(noData.document)), {
      hasBlurredPages: false,
      blurredAssetCount: 0
    });

    const malformed = makeMockDocument({ nextDataRaw: '{bad json' });
    assert.deepStrictEqual(toHost(ctx.detectBlurredStudocuState(malformed.document)), {
      hasBlurredPages: false,
      blurredAssetCount: 0
    });

    for (const nonTrue of [false, 'true', 1, null, undefined]) {
      const dom = makeMockDocument({ nextData: nextDataWith(nonTrue) });
      assert.strictEqual(ctx.detectBlurredStudocuState(dom.document).hasBlurredPages, false, `hasBlurredPages ${JSON.stringify(nonTrue)} must be false`);
    }

    const blurred = makeMockDocument({ nextData: nextDataWith(true) });
    assert.strictEqual(ctx.detectBlurredStudocuState(blurred.document).hasBlurredPages, true);
  });

  await test('detectBlurredStudocuState counts image URLs containing /html/pages/blurred/ only', async () => {
    const { ctx } = loadGuard();
    const dom = makeMockDocument({
      nextData: nextDataWith(false),
      imgs: [
        { src: 'https://doc-assets.studocu.com/key/html/pages/blurred/page1.webp?Policy=SIG' },
        { src: 'https://doc-assets.studocu.com/key/html/pages/blurred/page2.webp?Policy=SIG' },
        { src: 'https://doc-assets.studocu.com/key/html/pages/page3.webp?Policy=SIG' },
        { src: 'https://doc-assets.studocu.com/key/html/bg4.png?Policy=SIG' },
        { 'data-src': 'https://doc-assets.studocu.com/key/html/pages/blurred/page5.webp' },
        { srcset: 'https://doc-assets.studocu.com/key/html/pages/blurred/page6-1x.webp 1x, https://doc-assets.studocu.com/key/html/pages/blurred/page6-2x.webp 2x' },
        { src: 'https://doc-assets.studocu.com/key/html/pages/blurred/page7.webp', 'data-src': 'https://doc-assets.studocu.com/key/html/pages/blurred/page7.webp' }
      ]
    });
    const state = ctx.detectBlurredStudocuState(dom.document);
    assert.strictEqual(state.blurredAssetCount, 5, 'Must count each blurred image once (5 images)');
    assert.strictEqual(state.hasBlurredPages, false);
  });

  // =========================================================================
  // 5. evaluateSidRecovery
  // =========================================================================

  await test('evaluateSidRecovery returns none/null for non-document, no-sid, or invalid URLs', async () => {
    const { ctx } = loadGuard();
    const storage = makeMemoryStorage();
    const cases = [
      { url: 'https://www.studocu.com/login?sid=SECRET', isBlurred: true, storage, nowMs: 1000 },
      { url: 'https://www.scribd.com/document/1?sid=SECRET', isBlurred: true, storage, nowMs: 1000 },
      { url: DOC_BASE, isBlurred: true, storage, nowMs: 1000 },
      { url: `${DOC_BASE}?foo=1`, isBlurred: true, storage, nowMs: 1000 },
      { url: 'not a url', isBlurred: true, storage, nowMs: 1000 }
    ];
    for (const opts of cases) {
      assert.deepStrictEqual(toHost(ctx.evaluateSidRecovery(opts)), { action: 'none', cleanUrl: null }, `opts=${JSON.stringify(opts)}`);
    }
    assert.strictEqual(storage.calls.length, 0, 'No storage access when no sid stripping is needed');
  });

  await test('evaluateSidRecovery returns clean-history for unblurred pages without writing cooldown', async () => {
    const { ctx } = loadGuard();
    const storage = makeMemoryStorage();
    const url = `${DOC_BASE}?foo=1&sid=SECRET#frag`;
    const result = toHost(ctx.evaluateSidRecovery({ url, isBlurred: false, storage, nowMs: 50000 }));
    assert.deepStrictEqual(result, {
      action: 'clean-history',
      cleanUrl: `${DOC_BASE}?foo=1#frag`
    });
    assert.strictEqual(storage.map.size, 0, 'Unblurred recovery must not write cooldown');
  });

  await test('evaluateSidRecovery blurred first attempt writes string nowMs under trailing-slash-normalized key and reloads', async () => {
    const { ctx } = loadGuard();
    const storage = makeMemoryStorage();
    const url = `${DOC_BASE}/?sid=SECRET#frag`;
    const result = toHost(ctx.evaluateSidRecovery({ url, state: { hasBlurredPages: true, blurredAssetCount: 2 }, storage, nowMs: 1700000000000 }));
    assert.deepStrictEqual(result, {
      action: 'reload-clean',
      cleanUrl: `${DOC_BASE}/#frag`
    });
    const key = 'dc_sid_reload_v1:/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345';
    assert.strictEqual(storage.map.get(key), '1700000000000', 'Cooldown stamp must be stored as string nowMs');
    assert.deepStrictEqual(storage.calls.filter((c) => c[0] === 'set'), [['set', key, '1700000000000']]);
  });

  await test('evaluateSidRecovery enforces 30s cooldown per normalized path and reloads again after expiry', async () => {
    const { ctx } = loadGuard();
    const storage = makeMemoryStorage();
    const key = 'dc_sid_reload_v1:/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345';
    storage.map.set(key, '1000000');

    const within = toHost(ctx.evaluateSidRecovery({ url: `${DOC_BASE}?sid=SECRET`, isBlurred: true, storage, nowMs: 1029999 }));
    assert.deepStrictEqual(within, { action: 'none', cleanUrl: DOC_BASE }, 'Within 30s cooldown must return none with cleanUrl');
    assert.strictEqual(storage.map.get(key), '1000000', 'Cooldown stamp must not be overwritten within cooldown');

    const atBoundary = toHost(ctx.evaluateSidRecovery({ url: `${DOC_BASE}?sid=SECRET`, isBlurred: true, storage, nowMs: 1030000 }));
    assert.deepStrictEqual(atBoundary, { action: 'reload-clean', cleanUrl: DOC_BASE }, 'At 30s boundary reload must be allowed');
    assert.strictEqual(storage.map.get(key), '1030000');

    const otherDoc = ctx.evaluateSidRecovery({
      url: 'https://www.studocu.com/en/document/uni/course/other/999?sid=SECRET',
      state: { hasBlurredPages: false, blurredAssetCount: 1 },
      storage,
      nowMs: 1030001
    });
    assert.strictEqual(otherDoc.action, 'reload-clean', 'Different document path must have an independent cooldown key');
    assert.strictEqual(storage.map.get('dc_sid_reload_v1:/en/document/uni/course/other/999'), '1030001');
  });

  await test('evaluateSidRecovery supports plain-object storage, numeric timestamps, and fails safe on storage failures', async () => {
    const { ctx } = loadGuard();
    const key = 'dc_sid_reload_v1:/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345';
    const plain = {};
    const result = toHost(ctx.evaluateSidRecovery({ url: `${DOC_BASE}?sid=SECRET`, isBlurred: true, storage: plain, nowMs: 500 }));
    assert.strictEqual(result.action, 'reload-clean');
    assert.strictEqual(plain[key], '500');

    const numericPlain = { [key]: 1000 };
    const resultNumeric = toHost(ctx.evaluateSidRecovery({ url: `${DOC_BASE}?sid=SECRET`, isBlurred: true, storage: numericPlain, nowMs: 2000 }));
    assert.deepStrictEqual(resultNumeric, { action: 'none', cleanUrl: DOC_BASE }, 'Numeric timestamp in plain object must enforce cooldown');
    assert.strictEqual(numericPlain[key], 1000);

    const throwingStorage = {
      getItem() { throw new Error('SecurityError'); },
      setItem() { throw new Error('QuotaExceededError'); }
    };
    const resultThrow = toHost(ctx.evaluateSidRecovery({ url: `${DOC_BASE}?sid=SECRET`, isBlurred: true, storage: throwingStorage, nowMs: 900 }));
    assert.deepStrictEqual(resultThrow, { action: 'none', cleanUrl: DOC_BASE }, 'Throwing storage must fail safe without reloading');
    const blockedStorage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    assert.deepStrictEqual(toHost(ctx.evaluateSidRecovery({ url: `${DOC_BASE}?sid=SECRET`, isBlurred: true, storage: blockedStorage, nowMs: 901 })), { action: 'none', cleanUrl: DOC_BASE });
    assert.deepStrictEqual(toHost(ctx.evaluateSidRecovery({ url: `${DOC_BASE}?sid=SECRET`, isBlurred: true, storage: null, nowMs: 902 })), { action: 'none', cleanUrl: DOC_BASE }, 'Null storage must fail safe without reloading');

    const corruptStorage = makeMemoryStorage();
    corruptStorage.map.set(key, 'not-a-number');
    const resultCorrupt = toHost(ctx.evaluateSidRecovery({ url: `${DOC_BASE}?sid=SECRET`, isBlurred: true, storage: corruptStorage, nowMs: 1200 }));
    assert.strictEqual(resultCorrupt.action, 'reload-clean', 'Corrupt cooldown value must be treated as missing');
  });

  await test('evaluateSidRecovery also accepts positional arguments (url, isBlurred, storage, nowMs)', async () => {
    const { ctx } = loadGuard();
    const storage = makeMemoryStorage();
    const result = toHost(ctx.evaluateSidRecovery(`${DOC_BASE}?sid=SECRET`, false, storage, 1234));
    assert.deepStrictEqual(result, { action: 'clean-history', cleanUrl: DOC_BASE });
  });

  // =========================================================================
  // 6. MANIFEST, PACKAGING & CI WIRING
  // =========================================================================

  await test('manifest.json loads sid-guard.js before content.js for Studocu without changing permissions/version', async () => {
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
    assert.deepStrictEqual(manifest.host_permissions, [
      '*://*.studocu.com/*',
      '*://*.studocu.vn/*',
      '*://*.scribd.com/*'
    ]);
    const studocuEntry = manifest.content_scripts.find(
      (entry) => Array.isArray(entry.js) && entry.matches.some((m) => m.includes('studocu.com'))
    );
    assert.ok(studocuEntry, 'Studocu content_scripts entry must exist');
    assert.deepStrictEqual(studocuEntry.js, ['i18n.js', 'report-telemetry.js', 'sid-guard.js', 'content.js']);
    assert.ok(studocuEntry.js.indexOf('sid-guard.js') < studocuEntry.js.indexOf('content.js'), 'sid-guard.js must load before content.js');
  });

  await test('packaging script explicitly verifies sid-guard.js inclusion and CI syntax-checks it', async () => {
    const script = fs.readFileSync(packageScriptPath, 'utf8');
    assert.ok(/sid-guard\.js/.test(script), 'scripts/package-extension.sh must explicitly reference/verify sid-guard.js');
    const workflow = fs.readFileSync(workflowPath, 'utf8');
    assert.ok(/node -c sid-guard\.js/.test(workflow), 'CI workflow must syntax-check sid-guard.js');
  });

  // =========================================================================
  // 7. CONTENT.JS RUNTIME INTEGRATION (init hook, replaceState, pageshow)
  // =========================================================================

  function initContentWithGuard({ url, nextData, imgs = [], extraStorage = {} } = {}) {
    const mockDOM = createMockDOM({ url: url || DOC_BASE });
    if (nextData !== undefined) {
      const script = mockDOM.document.createElement('script');
      script.id = '__NEXT_DATA__';
      script.textContent = JSON.stringify(nextData);
      mockDOM.document.body.appendChild(script);
    }
    for (const spec of imgs) {
      const img = mockDOM.document.createElement('img');
      for (const [k, v] of Object.entries(spec)) img.setAttribute(k, v);
      mockDOM.document.body.appendChild(img);
    }
    const replaced = [];
    mockDOM.window.location.replace = (newUrl) => {
      replaced.push(newUrl);
    };
    const storageMap = new Map(Object.entries(extraStorage));
    const sessionStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v))
    };
    const mockChrome = createMockChrome();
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
    return { mockDOM, sandbox, replaced, storageMap, mockChrome };
  }

  await test('content.js initial load on blurred ?sid= page writes cooldown and calls location.replace(cleanUrl)', async () => {
    const url = `${DOC_BASE}?foo=1&sid=SECRET#frag`;
    const { replaced, storageMap } = initContentWithGuard({
      url,
      nextData: nextDataWith(true),
      imgs: [{ src: 'https://doc-assets.studocu.com/key/html/pages/blurred/page1.webp' }]
    });
    await wait();
    assert.strictEqual(replaced.length, 1, 'Blurred initial load must trigger exactly one location.replace');
    assert.strictEqual(replaced[0], `${DOC_BASE}?foo=1#frag`, 'Must navigate to clean URL preserving other params & hash');
    const key = 'dc_sid_reload_v1:/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345';
    assert.ok(/^\d+$/.test(storageMap.get(key) || ''), 'Cooldown stamp must be a numeric string');
  });

  await test('content.js initial load on unblurred ?sid= page cleans history via native replaceState without reload', async () => {
    const url = `${DOC_BASE}?foo=1&sid=SECRET#frag`;
    const { mockDOM, replaced } = initContentWithGuard({
      url,
      nextData: nextDataWith(false)
    });
    await wait();
    assert.strictEqual(replaced.length, 0, 'Unblurred page must not reload');
    assert.strictEqual(mockDOM.window.location.href, `${DOC_BASE}?foo=1#frag`, 'History URL must be cleaned in place');
  });

  await test('content.js history.replaceState hook strips client-appended sid (clean-history and blurred reload-clean)', async () => {
    const { mockDOM, replaced, storageMap } = initContentWithGuard({
      url: DOC_BASE,
      nextData: nextDataWith(false)
    });
    await wait();
    assert.strictEqual(mockDOM.window.location.href, DOC_BASE);

    // Unblurred: client-side replaceState appends sid -> clean in place, no navigation
    mockDOM.window.history.replaceState({ keep: true }, '', '?foo=2&sid=CLIENT#h');
    assert.strictEqual(replaced.length, 0, 'Unblurred replaceState must clean history without reload');
    assert.strictEqual(mockDOM.window.location.href, `${DOC_BASE}?foo=2#h`, 'Client-appended sid must be stripped from history URL');

    // Blurred state + client-side sid replaceState -> reload-clean
    mockDOM.document.getElementById('__NEXT_DATA__').textContent = JSON.stringify(nextDataWith(true));
    mockDOM.window.history.replaceState({}, '', '?sid=CLIENT2');
    assert.strictEqual(replaced.length, 1, 'Blurred client-side sid navigation must trigger location.replace');
    assert.strictEqual(replaced[0], DOC_BASE, 'Reload target must be clean URL');
    assert.ok(storageMap.has('dc_sid_reload_v1:/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345'));
  });

  await test('content.js pageshow hook only runs recovery when event.persisted is true', async () => {
    const { mockDOM, replaced } = initContentWithGuard({
      url: DOC_BASE,
      nextData: nextDataWith(false)
    });
    await wait();
    const key = 'dc_sid_reload_v1:/vn/document/truong-dai-hoc/kinh-te/kinh-te-vi-mo/12345';

    // Simulate bfcache/Orca appending sid + server blur marker before pageshow
    mockDOM.window.location.href = `${DOC_BASE}?sid=SECRET`;
    mockDOM.document.getElementById('__NEXT_DATA__').textContent = JSON.stringify(nextDataWith(true));

    mockDOM.window.dispatchEvent({ type: 'pageshow', persisted: false });
    assert.strictEqual(replaced.length, 0, 'pageshow persisted:false must not trigger recovery');

    mockDOM.window.dispatchEvent({ type: 'pageshow', persisted: true });
    assert.strictEqual(replaced.length, 1, 'pageshow persisted:true must trigger recovery');
    assert.strictEqual(replaced[0], DOC_BASE);
  });

  console.log(`\nAll ${testCount} assertions in test-sid-guard.js passed successfully!`);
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
