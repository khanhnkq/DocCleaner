/**
 * Unit & Integration Tests: Option A — Instant Studocu Clean Session (DNR Cookie Shield)
 * + SPA __NEXT_DATA__ Refresh + Studocu Real Page Numbering + Scanned PDF / Blur Fallback + Popup Toggle
 */

const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const { createMockChrome, createMockDOM, runInSandbox } = require('../harness');

async function runTests() {
  console.log('--- Running test-cookie-shield-and-studocu-fixes.js ---');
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
  const customStylePath = path.join(rootDir, 'custom_style.css');
  const popupHtmlPath = path.join(rootDir, 'popup.html');
  const popupJsPath = path.join(rootDir, 'popup.js');
  const popupCssPath = path.join(rootDir, 'popup.css');
  const i18nPath = path.join(rootDir, 'i18n.js');

  function initBackground(initialState = {}, options = {}) {
    const mockChrome = createMockChrome(initialState);
    if (options.omitDnr) {
      delete mockChrome.declarativeNetRequest;
    }
    const sentMessages = [];
    mockChrome.tabs.sendMessage = async (tabId, message) => {
      sentMessages.push({ tabId, message });
      return { ok: true };
    };
    const sandbox = {
      chrome: mockChrome,
      console,
      Date,
      Math,
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams
    };
    const ctx = runInSandbox(bgPath, sandbox);
    return { mockChrome, sandbox: ctx, sentMessages };
  }

  function initContent(mockDOM, extraSandbox = {}) {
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

  // =========================================================================
  // 1. MANIFEST PERMISSIONS & VERSION LOCK
  // =========================================================================

  await test('Manifest declares declarativeNetRequestWithHostAccess + existing permissions & version 2.1.0', async () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const perms = manifest.permissions || [];
    assert.strictEqual(manifest.version, '2.1.0', 'Version must stay locked at 2.1.0');
    assert.ok(perms.includes('declarativeNetRequestWithHostAccess'), 'Missing declarativeNetRequestWithHostAccess');
    for (const required of ['storage', 'cookies', 'scripting', 'activeTab', 'webNavigation']) {
      assert.ok(perms.includes(required), `Missing required permission: ${required}`);
    }
    const hosts = manifest.host_permissions || [];
    assert.ok(hosts.includes('*://*.studocu.com/*'));
    assert.ok(hosts.includes('*://*.studocu.vn/*'));
    assert.ok(hosts.includes('*://*.scribd.com/*'));
  });

  // =========================================================================
  // 2. BACKGROUND DNR COOKIE SHIELD RULE & EXPORTS
  // =========================================================================

  await test('background.js exports COOKIE_SHIELD_RULE_ID, syncCookieShieldRules, isCookieShieldEnabled, clearTargetCookies', async () => {
    const { sandbox } = initBackground();
    assert.strictEqual(sandbox.COOKIE_SHIELD_RULE_ID, 1001, 'COOKIE_SHIELD_RULE_ID must be 1001');
    assert.strictEqual(typeof sandbox.syncCookieShieldRules, 'function', 'syncCookieShieldRules must be exported');
    assert.strictEqual(typeof sandbox.isCookieShieldEnabled, 'function', 'isCookieShieldEnabled must be exported');
    assert.strictEqual(typeof sandbox.clearTargetCookies, 'function', 'clearTargetCookies must be exported');
  });

  await test('background.js installs DNR rule 1001 by default on boot/install/startup with exact header & domain conditions', async () => {
    const { mockChrome } = initBackground();
    await new Promise((r) => setTimeout(r, 40));

    let rules = await mockChrome.declarativeNetRequest.getDynamicRules();
    assert.strictEqual(rules.length, 2, 'Rules 1001 and 1002 must be installed on boot by default');

    const rule = rules.find((r) => r.id === 1001);
    assert.ok(rule, 'Rule 1001 must be present');
    assert.strictEqual(rule.priority, 1);
    assert.strictEqual(rule.action.type, 'modifyHeaders');
    assert.deepStrictEqual(rule.action.requestHeaders, [{ header: 'cookie', operation: 'remove' }]);
    assert.deepStrictEqual(rule.action.responseHeaders, [{ header: 'set-cookie', operation: 'remove' }]);
    assert.deepStrictEqual(rule.condition.requestDomains, ['studocu.com', 'studocu.vn', 'scribd.com']);
    assert.deepStrictEqual(rule.condition.excludedRequestDomains, ['doc-assets.studocu.com']);
    assert.deepStrictEqual(rule.condition.resourceTypes, ['main_frame', 'sub_frame', 'xmlhttprequest', 'other']);
    const sidRule = rules.find((r) => r.id === 1002);
    assert.ok(sidRule, 'Rule 1002 must be present');

    // Verify onStartup and onInstalled also keep both rules installed
    await mockChrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [1001, 1002], addRules: [] });
    await mockChrome.runtime.onStartup.dispatch();
    rules = await mockChrome.declarativeNetRequest.getDynamicRules();
    assert.strictEqual(rules.length, 2, 'onStartup must re-install DNR rules 1001 & 1002 when shield is enabled');

    await mockChrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [1001, 1002], addRules: [] });
    await mockChrome.runtime.onInstalled.dispatch({ reason: 'update' });
    rules = await mockChrome.declarativeNetRequest.getDynamicRules();
    assert.strictEqual(rules.length, 2, 'onInstalled must re-install DNR rules 1001 & 1002 when shield is enabled');
  });

  await test('background.js respects dc_cookie_shield: false on cold boot without installing rule 1001', async () => {
    const { mockChrome } = initBackground({
      local: { dc_cookie_shield: false },
      dynamicRules: [
        { id: 1001, priority: 1, action: { type: 'modifyHeaders' }, condition: {} },
        { id: 1002, priority: 2, action: { type: 'redirect' }, condition: {} }
      ]
    });
    await new Promise((r) => setTimeout(r, 40));
    const rules = await mockChrome.declarativeNetRequest.getDynamicRules();
    assert.strictEqual(rules.length, 0, 'Rule 1001 must be removed on boot when dc_cookie_shield is false');
  });

  await test('background.js guards safely when chrome.declarativeNetRequest is unavailable', async () => {
    const { sandbox } = initBackground({}, { omitDnr: true });
    const res = await sandbox.syncCookieShieldRules(true);
    assert.strictEqual(res, false, 'Should return false cleanly without throwing when DNR is absent');
  });

  await test('background.js serializes syncCookieShieldRules so delayed boot get() cannot overwrite newer dc_cookie_shield: false', async () => {
    const mockChrome = createMockChrome();
    const originalGet = mockChrome.storage.local.get.bind(mockChrome.storage.local);
    let resolveDelayedBootGet = null;
    let delayedOnce = false;

    mockChrome.storage.local.get = (keys) => {
      const requestedKeys = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : []);
      if (!delayedOnce && requestedKeys.includes('dc_cookie_shield')) {
        delayedOnce = true;
        return new Promise((resolve) => {
          resolveDelayedBootGet = () => resolve({});
        });
      }
      return originalGet(keys);
    };

    const sandbox = {
      chrome: mockChrome,
      console,
      Date,
      Math,
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams
    };
    const ctx = runInSandbox(bgPath, sandbox);

    // Wait a tick so boot syncCookieShieldRules() is suspended inside its delayed storage.local.get()
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(typeof resolveDelayedBootGet, 'function', 'Boot should have issued dc_cookie_shield get()');

    // User turns shield OFF while boot get() is still pending
    await mockChrome.storage.local.set({ dc_cookie_shield: false });

    // Now the stale delayed boot get() resolves with {} (default true)
    resolveDelayedBootGet();
    await new Promise((r) => setTimeout(r, 50));

    const rules = await mockChrome.declarativeNetRequest.getDynamicRules();
    assert.strictEqual(rules.length, 0, 'DNR rule 1001 must be ABSENT after boot get() and dc_cookie_shield: false race settle');

    // Verify queue isolates a transient updateDynamicRules failure so subsequent syncs still succeed
    const originalUpdate = mockChrome.declarativeNetRequest.updateDynamicRules;
    let failOnce = true;
    mockChrome.declarativeNetRequest.updateDynamicRules = async (opts) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('Transient DNR failure');
      }
      return originalUpdate(opts);
    };
    const [r1, r2] = await Promise.all([
      ctx.syncCookieShieldRules(true),
      ctx.syncCookieShieldRules(true)
    ]);
    assert.strictEqual(r1, false, 'Failed queued sync should resolve false cleanly');
    assert.strictEqual(r2, true, 'Subsequent queued sync must still execute and succeed after prior failure');
    assert.strictEqual((await mockChrome.declarativeNetRequest.getDynamicRules()).length, 2);
  });

  // =========================================================================
  // 3. TOGGLING dc_cookie_shield & LOGGED-IN COOKIE PRESERVATION
  // =========================================================================

  await test('Toggling dc_cookie_shield false removes rule 1001 & stops clearTargetCookies; toggling true re-installs rule 1001', async () => {
    const { mockChrome, sandbox } = initBackground({
      cookies: [
        { domain: '.studocu.vn', name: 'fdisi', path: '/', secure: true, storeId: '0' },
        { domain: '.studocu.com', name: 'session_auth', path: '/', secure: true, storeId: '0' }
      ]
    });
    await new Promise((r) => setTimeout(r, 40));

    // Confirm initially ON
    assert.strictEqual((await mockChrome.declarativeNetRequest.getDynamicRules()).length, 2);
    assert.strictEqual(await sandbox.isCookieShieldEnabled(), true);

    // Turn OFF via storage.local.set -> triggers storage.onChanged
    await mockChrome.storage.local.set({ dc_cookie_shield: false });
    await new Promise((r) => setTimeout(r, 40));

    assert.strictEqual((await mockChrome.declarativeNetRequest.getDynamicRules()).length, 0, 'Rules 1001 & 1002 must be removed when dc_cookie_shield is false');
    assert.strictEqual(await sandbox.isCookieShieldEnabled(), false);

    // Attempting to clear cookies while shield is OFF must NOT remove logged-in user cookies
    await sandbox.clearTargetCookies('https://www.studocu.vn/vn/document/test/152923271');
    const remaining = await mockChrome.cookies.getAll({ domain: 'studocu.vn' });
    assert.strictEqual(remaining.length, 1, 'User cookies must remain intact when shield is OFF');

    // Turn back ON -> rule 1001 re-installed
    await mockChrome.storage.local.set({ dc_cookie_shield: true });
    await new Promise((r) => setTimeout(r, 40));
    assert.strictEqual((await mockChrome.declarativeNetRequest.getDynamicRules()).length, 2, 'Rules 1001 & 1002 must be re-installed when toggled back ON');
  });

  // =========================================================================
  // 4. onCompleted & onHistoryStateUpdated COOKIE CLEANUP
  // =========================================================================

  await test('onCompleted and onHistoryStateUpdated wipe JS cookies when shield is ON and skip when shield is OFF', async () => {
    const { mockChrome, sentMessages } = initBackground({
      cookies: [
        { domain: '.studocu.vn', name: 'fdisi', path: '/', secure: true, storeId: '0' }
      ]
    });
    await new Promise((r) => setTimeout(r, 40));

    // 1. onCompleted wipes cookie when shield is ON
    await mockChrome.webNavigation.onCompleted.dispatch({
      frameId: 0,
      tabId: 1,
      url: 'https://www.studocu.vn/vn/document/test/152923271'
    });
    assert.strictEqual((await mockChrome.cookies.getAll({ domain: 'studocu.vn' })).length, 0, 'onCompleted must clear fdisi when shield is ON');

    // 2. Re-seed fdisi, test onHistoryStateUpdated wipes cookie AND sends SPA_ROUTE_CHANGED
    await mockChrome.cookies.set({ domain: '.studocu.vn', name: 'fdisi', path: '/', secure: true, storeId: '0' });
    await mockChrome.webNavigation.onHistoryStateUpdated.dispatch({
      frameId: 0,
      tabId: 1,
      url: 'https://www.studocu.vn/vn/document/test/122145490'
    });
    assert.strictEqual((await mockChrome.cookies.getAll({ domain: 'studocu.vn' })).length, 0, 'onHistoryStateUpdated must clear fdisi when shield is ON');
    assert.ok(
      sentMessages.some((m) => m.tabId === 1 && m.message.action === 'SPA_ROUTE_CHANGED'),
      'onHistoryStateUpdated must still dispatch SPA_ROUTE_CHANGED'
    );

    // 3. Turn shield OFF, re-seed cookies, verify onCompleted & onHistoryStateUpdated do NOT wipe them
    await mockChrome.storage.local.set({ dc_cookie_shield: false });
    await mockChrome.cookies.set({ domain: '.studocu.vn', name: 'user_login', path: '/', secure: true, storeId: '0' });

    await mockChrome.webNavigation.onCompleted.dispatch({
      frameId: 0,
      tabId: 1,
      url: 'https://www.studocu.vn/vn/document/test/152923271'
    });
    await mockChrome.webNavigation.onHistoryStateUpdated.dispatch({
      frameId: 0,
      tabId: 1,
      url: 'https://www.studocu.vn/vn/document/test/122145490'
    });
    assert.strictEqual((await mockChrome.cookies.getAll({ domain: 'studocu.vn' })).length, 1, 'Cookies must be preserved when shield is OFF');
  });

  // =========================================================================
  // 5. CONTENT.JS HELPERS & CUSTOM_STYLE.CSS
  // =========================================================================

  await test('content.js extractStudocuDocIdFromUrl extracts numeric document IDs cleanly', async () => {
    const mockDOM = createMockDOM({
      url: 'https://www.studocu.vn/vn/document/truong-dai-hoc-mo-ha-noi/de-an-mon-hoc/de-an/152923271?origin=search'
    });
    const { sandbox } = initContent(mockDOM);
    const fn = sandbox.extractStudocuDocIdFromUrl || sandbox.window.extractStudocuDocIdFromUrl;
    assert.strictEqual(typeof fn, 'function', 'extractStudocuDocIdFromUrl must be exported');

    assert.strictEqual(fn('https://www.studocu.vn/vn/document/uni/course/slug/152923271'), '152923271');
    assert.strictEqual(fn('https://www.studocu.com/en/document/uni/course/slug/122145490/?ref=1#p2'), '122145490');
    assert.strictEqual(fn('https://www.studocu.vn/vn/home'), null);
  });

  await test('content.js resolveFreshStudocuDocumentAccess refreshes stale #__NEXT_DATA__ after SPA navigation with credentials: omit', async () => {
    const targetUrl = 'https://www.studocu.vn/vn/document/uni/course/doc-two/122145490';
    const mockDOM = createMockDOM({ url: targetUrl });

    // Stale __NEXT_DATA__ left over from previous document 152923271
    const staleScript = mockDOM.document.createElement('script');
    staleScript.id = '__NEXT_DATA__';
    staleScript.textContent = JSON.stringify({
      props: {
        pageProps: {
          document: { id: 152923271 },
          documentAccess: {
            objectKey: 'stale-key-152923271',
            signedQueryParams: { png: '?Policy=STALE_PNG' }
          }
        }
      }
    });
    mockDOM.document.body.appendChild(staleScript);

    const fetchCalls = [];
    const mockFetch = async (url, opts) => {
      fetchCalls.push({ url, opts });
      const freshJson = JSON.stringify({
        props: {
          pageProps: {
            document: { id: 122145490 },
            documentAccess: {
              objectKey: 'fresh-key-122145490',
              signedQueryParams: { global: '?Policy=FRESH_GLOBAL' }
            }
          }
        }
      });
      return {
        ok: true,
        text: async () => `<html><body><script id="__NEXT_DATA__" type="application/json">${freshJson}</script></body></html>`
      };
    };

    const { sandbox } = initContent(mockDOM, { fetch: mockFetch });
    const resolveFn = sandbox.resolveFreshStudocuDocumentAccess || sandbox.window.resolveFreshStudocuDocumentAccess;
    assert.strictEqual(typeof resolveFn, 'function', 'resolveFreshStudocuDocumentAccess must be exported');

    const access = await resolveFn();
    assert.strictEqual(fetchCalls.length, 1, 'Must fetch fresh HTML when __NEXT_DATA__ doc id is stale');
    assert.strictEqual(fetchCalls[0].url, targetUrl);
    assert.strictEqual(fetchCalls[0].opts.credentials, 'omit', 'Must fetch with credentials: omit');
    assert.strictEqual(access.objectKey, 'fresh-key-122145490');
    assert.strictEqual(access.signedQueryParams.global, '?Policy=FRESH_GLOBAL');

    // When __NEXT_DATA__ matches current URL doc ID, should NOT fetch
    staleScript.textContent = JSON.stringify({
      props: {
        pageProps: {
          document: { id: 122145490 },
          documentAccess: {
            objectKey: 'matching-local-key',
            signedQueryParams: { global: '?Policy=LOCAL' }
          }
        }
      }
    });
    const localAccess = await resolveFn();
    assert.strictEqual(fetchCalls.length, 1, 'Should not fetch when local __NEXT_DATA__ matches current doc ID');
    assert.strictEqual(localAccess.objectKey, 'matching-local-key');
  });

  await test('content.js resolveFreshStudocuDocumentAccess returns null (never stale localAccess) on fetch failure or mismatched freshDocId', async () => {
    const targetUrl = 'https://www.studocu.vn/vn/document/uni/course/doc-b/999888777';
    const makeStaleDom = () => {
      const mockDOM = createMockDOM({ url: targetUrl });
      const staleScript = mockDOM.document.createElement('script');
      staleScript.id = '__NEXT_DATA__';
      staleScript.textContent = JSON.stringify({
        props: {
          pageProps: {
            document: { id: 111222333 },
            documentAccess: {
              objectKey: 'stale-doc-a-key',
              signedQueryParams: { png: '?Policy=STALE_DOC_A' }
            }
          }
        }
      });
      mockDOM.document.body.appendChild(staleScript);
      return mockDOM;
    };

    // (a1) Stale localAccess + rejecting fetch -> MUST return null, NOT stale Doc A access
    const domReject = makeStaleDom();
    const { sandbox: sbReject } = initContent(domReject, {
      fetch: async () => { throw new Error('Network error'); }
    });
    const resReject = await (sbReject.resolveFreshStudocuDocumentAccess || sbReject.window.resolveFreshStudocuDocumentAccess)();
    assert.strictEqual(resReject, null, 'Must return null when SPA refresh fetch rejects and localAccess is stale');

    // (a2) Stale localAccess + non-OK HTTP response -> MUST return null
    const domNonOk = makeStaleDom();
    const { sandbox: sbNonOk } = initContent(domNonOk, {
      fetch: async () => ({ ok: false, status: 500, text: async () => '' })
    });
    const resNonOk = await (sbNonOk.resolveFreshStudocuDocumentAccess || sbNonOk.window.resolveFreshStudocuDocumentAccess)();
    assert.strictEqual(resNonOk, null, 'Must return null when SPA refresh fetch returns non-OK status and localAccess is stale');

    // (b) Fresh HTML returns mismatched document.id -> MUST reject freshAccess and return null
    const domMismatch = makeStaleDom();
    const mismatchedJson = JSON.stringify({
      props: {
        pageProps: {
          document: { id: 111222333 },
          documentAccess: {
            objectKey: 'wrong-doc-key-from-fetch',
            signedQueryParams: { global: '?Policy=WRONG_DOC' }
          }
        }
      }
    });
    const { sandbox: sbMismatch } = initContent(domMismatch, {
      fetch: async () => ({
        ok: true,
        text: async () => `<html><body><script id="__NEXT_DATA__">${mismatchedJson}</script></body></html>`
      })
    });
    const resMismatch = await (sbMismatch.resolveFreshStudocuDocumentAccess || sbMismatch.window.resolveFreshStudocuDocumentAccess)();
    assert.strictEqual(resMismatch, null, 'Must reject freshAccess when freshNd document.id does not match URL doc ID');
  });

  await test('content.js resolveStudocuPageNumber reads data-page-content-number, data-page-index, inner .pf[data-page-no], and fallback', async () => {
    const mockDOM = createMockDOM();
    const { sandbox } = initContent(mockDOM);
    const fn = sandbox.resolveStudocuPageNumber || sandbox.window.resolveStudocuPageNumber;
    assert.strictEqual(typeof fn, 'function', 'resolveStudocuPageNumber must be exported');

    // 1. data-page-content-number
    const n1 = mockDOM.document.createElement('div');
    n1.setAttribute('data-page-content-number', '7');
    assert.strictEqual(fn(n1, 0), 7);

    // 2. data-page-index (0-based -> +1)
    const n2 = mockDOM.document.createElement('div');
    n2.setAttribute('data-page-index', '4');
    assert.strictEqual(fn(n2, 0), 5);

    // 3. inner .pf[data-page-no] hex ('a' -> 10, '10' with fallbackIndex 15 -> 16)
    const wrapper = mockDOM.document.createElement('div');
    const pfHex = mockDOM.document.createElement('div');
    pfHex.className = 'pf';
    pfHex.setAttribute('data-page-no', 'a');
    wrapper.appendChild(pfHex);
    assert.strictEqual(fn(wrapper, 9), 10);

    const pfHex16 = mockDOM.document.createElement('div');
    pfHex16.className = 'pf';
    pfHex16.id = 'pf10';
    pfHex16.setAttribute('data-page-no', '10');
    assert.strictEqual(fn(pfHex16, 15), 16);

    // 4. ancestor data-page-index when pageNode is inner .pf
    const outerIdx = mockDOM.document.createElement('div');
    outerIdx.setAttribute('data-page-index', '11');
    const innerPf = mockDOM.document.createElement('div');
    innerPf.className = 'pf';
    outerIdx.appendChild(innerPf);
    assert.strictEqual(fn(innerPf, 0), 12);

    // 5. Fallback to fallbackIndex + 1
    const plain = mockDOM.document.createElement('div');
    assert.strictEqual(fn(plain, 2), 3);
  });

  await test('content.js resolveStudocuPageImageUrl & fallback handle text PDF, scanned PDF (0 .t spans), pageParams, and blurParam without mixing sp.png onto .webp', async () => {
    const mockDOM = createMockDOM();
    const { sandbox } = initContent(mockDOM);
    const buildPattern = sandbox.buildStudocuImagePattern || sandbox.window.buildStudocuImagePattern;
    const resolveImg = sandbox.resolveStudocuPageImageUrl || sandbox.window.resolveStudocuPageImageUrl;
    const getFallbacks = sandbox.getStudocuFallbackImageUrls || sandbox.window.getStudocuFallbackImageUrls;

    assert.strictEqual(typeof buildPattern, 'function', 'buildStudocuImagePattern must be exported');
    assert.strictEqual(typeof resolveImg, 'function', 'resolveStudocuPageImageUrl must be exported');
    assert.strictEqual(typeof getFallbacks, 'function', 'getStudocuFallbackImageUrls must be exported');

    const pattern = buildPattern({
      objectKey: 'doc-key-abc',
      signedQueryParams: {
        png: '?Policy=PNG_SIG',
        blurredPage: '?Policy=BLUR_SIG',
        pages: [
          { pageNumber: 12, signedQueryParams: '?Policy=PAGE12_WEBP_SIG' }
        ]
      }
    }, mockDOM.document);

    // (a) Text PDF (152923271): hasText === true -> bg{hex}.png + sp.png
    const textClone = mockDOM.document.createElement('div');
    textClone.className = 'pf';
    const textImg = mockDOM.document.createElement('img');
    textImg.className = 'bi';
    const urlText = resolveImg({ clone: textClone, imgEl: textImg, pageNum: 10, hasText: true, pattern });
    assert.strictEqual(urlText, 'https://doc-assets.studocu.com/doc-key-abc/html/bg' + 'a' + '.png?Policy=PNG_SIG');

    // (b) Scanned PDF (122145490): 0 .t spans (hasText === false), valid bg{hex}.png in live imgEl -> MUST preserve bg{hex}.png!
    const scannedClone = mockDOM.document.createElement('div');
    scannedClone.className = 'pf';
    const scannedImg = mockDOM.document.createElement('img');
    scannedImg.className = 'bi';
    const existingBgUrl = 'https://doc-assets.studocu.com/doc-key-abc/html/bg5.png?Policy=GLOBAL_LIVE';
    scannedImg.setAttribute('src', existingBgUrl);
    scannedClone.appendChild(scannedImg);
    const urlScannedExisting = resolveImg({ clone: scannedClone, imgEl: scannedImg, pageNum: 5, hasText: false, pattern });
    assert.strictEqual(urlScannedExisting, existingBgUrl, 'Must preserve valid live doc-assets bg{hex}.png URL');

    // (b2) Scanned PDF with 0 .t spans, NO existing img src, NOT blurred -> MUST use bg{hex}.png, NEVER pages/page{N}.webp + bgParam!
    const scannedCloneNoSrc = mockDOM.document.createElement('div');
    scannedCloneNoSrc.className = 'pf';
    const scannedImgEmpty = mockDOM.document.createElement('img');
    scannedImgEmpty.className = 'bi';
    scannedCloneNoSrc.appendChild(scannedImgEmpty);
    const urlScannedComputed = resolveImg({ clone: scannedCloneNoSrc, imgEl: scannedImgEmpty, pageNum: 15, hasText: false, pattern });
    assert.strictEqual(urlScannedComputed, 'https://doc-assets.studocu.com/doc-key-abc/html/bgf.png?Policy=PNG_SIG');
    assert.ok(!urlScannedComputed.includes('.webp?Policy=PNG_SIG'), 'Must NEVER combine bgParam onto .webp');

    // (c) Blurred page with page-specific .webp signature in pattern.pageParams[12] -> uses pageParams[12]
    const blurredClone12 = mockDOM.document.createElement('div');
    blurredClone12.className = 'pf';
    const blurWrapper12 = mockDOM.document.createElement('div');
    blurWrapper12.className = 'blurredImageWrapper_xyz';
    const blurImg12 = mockDOM.document.createElement('img');
    blurImg12.setAttribute('src', 'https://doc-assets.studocu.com/doc-key-abc/html/pages/blurred/page12.webp?Policy=BLUR_SIG');
    blurWrapper12.appendChild(blurImg12);
    blurredClone12.appendChild(blurWrapper12);
    const urlPage12 = resolveImg({ clone: blurredClone12, imgEl: blurImg12, pageNum: 12, hasText: false, pattern });
    assert.strictEqual(urlPage12, 'https://doc-assets.studocu.com/doc-key-abc/html/pages/page12.webp?Policy=PAGE12_WEBP_SIG');

    // (d) Blurred page WITHOUT page-specific .webp signature -> NEVER combines bgParam onto .webp
    const blurredClone13 = mockDOM.document.createElement('div');
    blurredClone13.className = 'pf';
    const blurWrapper13 = mockDOM.document.createElement('div');
    blurWrapper13.className = 'blurredImageWrapper_xyz';
    const blurImg13 = mockDOM.document.createElement('img');
    blurImg13.setAttribute('src', 'https://doc-assets.studocu.com/doc-key-abc/html/pages/blurred/page13.webp?Policy=BLUR_SIG');
    blurWrapper13.appendChild(blurImg13);
    blurredClone13.appendChild(blurWrapper13);
    const urlPage13 = resolveImg({ clone: blurredClone13, imgEl: blurImg13, pageNum: 13, hasText: false, pattern });
    assert.ok(!urlPage13.includes('.webp?Policy=PNG_SIG'), 'Must NEVER combine sp.png onto .webp URL');

    // (e) Fallback chain in embedImagesAsDataUris:
    // From failed page12.webp -> tries bg{hex}.png FIRST, then blurred/page12.webp with blurParam (sp.blurredPage), NEVER bgParam!
    const fallbacksFromWebp = Array.from(getFallbacks('https://doc-assets.studocu.com/doc-key-abc/html/pages/page12.webp?Policy=PAGE12_WEBP_SIG', 12, pattern));
    assert.deepStrictEqual(fallbacksFromWebp, [
      'https://doc-assets.studocu.com/doc-key-abc/html/bgc.png?Policy=PNG_SIG',
      'https://doc-assets.studocu.com/doc-key-abc/html/pages/blurred/page12.webp?Policy=BLUR_SIG'
    ]);

    // From failed bgc.png -> skips bgc.png (already tried) and falls back to blurPrefix + blurParam
    const fallbacksFromBg = Array.from(getFallbacks('https://doc-assets.studocu.com/doc-key-abc/html/bgc.png?Policy=PNG_SIG', 12, pattern));
    assert.deepStrictEqual(fallbacksFromBg, [
      'https://doc-assets.studocu.com/doc-key-abc/html/pages/blurred/page12.webp?Policy=BLUR_SIG'
    ]);

    // When blurredPage and global are both absent, must NOT reuse sp.png as blurParam!
    const pngOnlyPattern = buildPattern({
      objectKey: 'doc-key-only-png',
      signedQueryParams: { png: '?Policy=ONLY_PNG' }
    }, mockDOM.document);
    assert.strictEqual(pngOnlyPattern.blurSuffix, '', 'blurSuffix must be empty when neither blurredPage nor global exists');
    const fbPngOnly = Array.from(getFallbacks('https://doc-assets.studocu.com/doc-key-only-png/html/bg1.png?Policy=ONLY_PNG', 1, pngOnlyPattern));
    assert.deepStrictEqual(fbPngOnly, [], 'Must NOT fall back to blurred .webp signed with sp.png');

    // Non-doc-assets.studocu.com image URLs must NEVER receive Studocu page-background fallbacks
    const nonAssetFallbacks = Array.from(getFallbacks('https://cdn.example.com/images/avatar.png', 12, pattern));
    assert.deepStrictEqual(nonAssetFallbacks, [], 'Non-doc-assets.studocu.com URL must return empty fallback list');
    const emptyUrlFallbacks = Array.from(getFallbacks('', 12, pattern));
    assert.deepStrictEqual(emptyUrlFallbacks, [], 'Empty URL must return empty fallback list');
  });

  await test('content.js stripStudocuPaywallBanners non-destructively hides new inline paywall cards (data-dc-hidden) while preserving .pf, .pc, .page-content, .t, img.bi', async () => {
    const mockDOM = createMockDOM();
    const { sandbox } = initContent(mockDOM);
    const stripFn = sandbox.stripStudocuPaywallBanners || sandbox.window.stripStudocuPaywallBanners;
    assert.strictEqual(typeof stripFn, 'function', 'stripStudocuPaywallBanners must be exported');

    const pf = mockDOM.document.createElement('div');
    pf.className = 'pf';

    const pc = mockDOM.document.createElement('div');
    pc.className = 'pc page-content';
    const imgBi = mockDOM.document.createElement('img');
    imgBi.className = 'bi';
    const textSpan = mockDOM.document.createElement('div');
    textSpan.className = 't';
    textSpan.innerText = 'Real financial analysis text';
    pc.appendChild(imgBi);
    pc.appendChild(textSpan);
    pf.appendChild(pc);

    const inlineBanner = mockDOM.document.createElement('div');
    inlineBanner.className = 'DocumentViewer_inlineBannerWrapper__abc123';
    inlineBanner.innerText = 'Unlock full document';
    pf.appendChild(inlineBanner);

    const previewBanner = mockDOM.document.createElement('div');
    previewBanner.className = 'Preview_previewBanner__xyz999';
    previewBanner.innerText = 'Preview';
    pf.appendChild(previewBanner);

    const focusCard = mockDOM.document.createElement('div');
    focusCard.className = 'unknown_module_card';
    focusCard.innerText = 'Why is this page out of focus? Become Premium to read the whole document.';
    pf.appendChild(focusCard);

    // Non-.bi doc-assets.studocu.com image wrapped in a container with "banner" in its class MUST be preserved
    const scannedWrapper = mockDOM.document.createElement('div');
    scannedWrapper.className = 'custom_banner_wrapper';
    const nonBiAssetImg = mockDOM.document.createElement('img');
    nonBiAssetImg.setAttribute('src', 'https://doc-assets.studocu.com/doc-key-abc/html/bg2.png?Policy=SIG');
    scannedWrapper.appendChild(nonBiAssetImg);
    pf.appendChild(scannedWrapper);

    // Attach inside React SSR root (#__next) to verify hydration-safe non-removal
    const nextRoot = mockDOM.document.createElement('div');
    nextRoot.id = '__next';
    nextRoot.appendChild(pf);
    mockDOM.document.body.appendChild(nextRoot);

    stripFn(pf);

    assert.ok(pf.querySelector('.pc'), '.pc must be preserved');
    assert.ok(pf.querySelector('.page-content'), '.page-content must be preserved');
    assert.ok(pf.querySelector('.t'), '.t text span must be preserved');
    assert.ok(pf.querySelector('img.bi'), 'img.bi must be preserved');
    assert.ok(pf.querySelector('img[src*="doc-assets.studocu.com"]'), 'Non-.bi doc-assets.studocu.com img must be preserved even inside a banner/paywall container');
    assert.strictEqual(nonBiAssetImg.getAttribute('data-dc-hidden'), null, 'Protected asset image must never be marked hidden');

    const hiddenInline = pf.querySelector('[class*="inlineBannerWrapper"]');
    const hiddenPreview = pf.querySelector('[class*="previewBanner"]');
    const hiddenCard = pf.querySelector('.unknown_module_card');
    assert.ok(hiddenInline, 'inlineBannerWrapper must remain connected (non-destructive hydration-safe hiding)');
    assert.ok(hiddenPreview, 'previewBanner must remain connected (non-destructive hydration-safe hiding)');
    assert.ok(hiddenCard, 'Out-of-focus / Become Premium sibling card must remain connected');
    assert.strictEqual(hiddenInline.getAttribute('data-dc-hidden'), '1', 'inlineBannerWrapper must get data-dc-hidden="1"');
    assert.strictEqual(hiddenPreview.getAttribute('data-dc-hidden'), '1', 'previewBanner must get data-dc-hidden="1"');
    assert.strictEqual(hiddenCard.getAttribute('data-dc-hidden'), '1', 'Paywall text card must get data-dc-hidden="1"');
    assert.strictEqual(hiddenInline.isConnected, true, 'SSR inlineBannerWrapper must stay connected');
    assert.strictEqual(hiddenPreview.isConnected, true, 'SSR previewBanner must stay connected');
    assert.strictEqual(hiddenCard.isConnected, true, 'SSR paywall card must stay connected');
  });

  await test('custom_style.css hides Studocu CSS Module banners and unblurs .page-content & blurred image wrappers without hiding core content', async () => {
    const css = fs.readFileSync(customStylePath, 'utf8');
    assert.ok(css.includes('[class*="inlineBannerWrapper"]'), 'Missing [class*="inlineBannerWrapper"] selector');
    assert.ok(css.includes('[class*="previewBanner"]'), 'Missing [class*="previewBanner"] selector');
    assert.ok(css.includes('.page-content'), 'Missing .page-content unblur selector');
    assert.ok(css.includes('[class*="blurredImageWrapper"]'), 'Missing [class*="blurredImageWrapper"] unblur selector');
    assert.ok(css.includes('[class*="blurred"] img'), 'Missing [class*="blurred"] img unblur selector');

    // Ensure none of the core content selectors appear in the display:none hidden block
    const hiddenBlockMatch = css.match(/\/\* Studocu Ads & Overlays \*\/[\s\S]*?display:\s*none\s*!important;/);
    assert.ok(hiddenBlockMatch, 'Hidden block must exist');
    const hiddenBlock = hiddenBlockMatch[0];
    assert.ok(!/\.pf\b/.test(hiddenBlock), 'Must never hide .pf');
    assert.ok(!/\.pc\b/.test(hiddenBlock), 'Must never hide .pc');
    assert.ok(!/\.page-content\b/.test(hiddenBlock), 'Must never hide .page-content');
    assert.ok(!/\.t\b/.test(hiddenBlock), 'Must never hide .t');
    assert.ok(!/img\.bi\b/.test(hiddenBlock), 'Must never hide img.bi');
  });

  // =========================================================================
  // 6. POPUP TOGGLE & 4-LANGUAGE I18N
  // =========================================================================

  await test('i18n.js provides cookieShieldTitle and cookieShieldDesc across en, vi, es, fr', async () => {
    const i18n = require(i18nPath);
    for (const lang of ['en', 'vi', 'es', 'fr']) {
      const title = i18n.I18N_DICTIONARY[lang]?.cookieShieldTitle;
      const desc = i18n.I18N_DICTIONARY[lang]?.cookieShieldDesc;
      assert.ok(typeof title === 'string' && title.trim().length > 0, `Missing cookieShieldTitle for ${lang}`);
      assert.ok(typeof desc === 'string' && desc.trim().length > 0, `Missing cookieShieldDesc for ${lang}`);
    }
  });

  await test('popup.html & popup.js render #cookieShieldToggle (default checked), expose a11y/focus-visible, persist & sync dc_cookie_shield', async () => {
    const html = fs.readFileSync(popupHtmlPath, 'utf8');
    const css = fs.readFileSync(popupCssPath, 'utf8');
    assert.ok(html.includes('id="cookieShieldToggle"'), 'popup.html must include #cookieShieldToggle');
    assert.ok(html.includes('id="cookieShieldTitleLabel"'), 'popup.html must include #cookieShieldTitleLabel');
    assert.ok(html.includes('id="cookieShieldDescLabel"'), 'popup.html must include #cookieShieldDescLabel');
    assert.ok(html.includes('role="switch"'), 'popup.html toggle must include role="switch"');
    assert.ok(html.includes('aria-labelledby="cookieShieldTitleLabel"'), 'popup.html toggle must include aria-labelledby="cookieShieldTitleLabel"');
    assert.ok(html.includes('aria-describedby="cookieShieldDescLabel"'), 'popup.html toggle must include aria-describedby="cookieShieldDescLabel"');
    assert.ok(html.includes('data-i18n="cookieShieldTitle"'), 'popup.html must bind cookieShieldTitle i18n key');
    assert.ok(html.includes('data-i18n="cookieShieldDesc"'), 'popup.html must bind cookieShieldDesc i18n key');
    assert.ok(css.includes('.toggle-switch input:focus-visible + .slider'), 'popup.css must style keyboard :focus-visible on toggle slider');

    const mockChrome = createMockChrome({ local: { lang: 'en' } });
    const mockDOM = createMockDOM({ url: 'chrome-extension://doccleaner-mock-id/popup.html' });

    const toggle = mockDOM.document.createElement('input');
    toggle.id = 'cookieShieldToggle';
    toggle.setAttribute('type', 'checkbox');
    toggle.checked = false; // start false to prove loadInitialState sets it to true by default
    mockDOM.document.body.appendChild(toggle);

    const titleEl = mockDOM.document.createElement('span');
    titleEl.setAttribute('data-i18n', 'cookieShieldTitle');
    mockDOM.document.body.appendChild(titleEl);

    const descEl = mockDOM.document.createElement('span');
    descEl.setAttribute('data-i18n', 'cookieShieldDesc');
    mockDOM.document.body.appendChild(descEl);

    const langSwitch = mockDOM.document.createElement('div');
    langSwitch.id = 'langSwitch';
    for (const l of ['vi', 'en', 'es', 'fr']) {
      const opt = mockDOM.document.createElement('span');
      opt.className = 'lang-opt' + (l === 'en' ? ' active' : '');
      opt.setAttribute('data-lang', l);
      langSwitch.appendChild(opt);
    }
    mockDOM.document.body.appendChild(langSwitch);

    const sandbox = {
      window: mockDOM.window,
      document: mockDOM.document,
      location: mockDOM.window.location,
      chrome: mockChrome,
      console,
      Date,
      Math,
      setTimeout,
      clearTimeout
    };

    runInSandbox(i18nPath, sandbox);
    runInSandbox(popupJsPath, sandbox);
    await new Promise((r) => setTimeout(r, 40));

    assert.strictEqual(toggle.checked, true, 'cookieShieldToggle must default to checked when dc_cookie_shield is undefined');
    assert.strictEqual(titleEl.innerText, 'Instant Clean Session');

    // Verify 4-locale live translation updates for toggle label & description
    const expectedTitles = {
      vi: 'Tự động mở khóa phiên',
      es: 'Sesión Limpia Instantánea',
      fr: 'Session Propre Instantanée',
      en: 'Instant Clean Session'
    };
    for (const [lang, expectedTitle] of Object.entries(expectedTitles)) {
      const pill = mockDOM.document.querySelector(`[data-lang="${lang}"]`);
      pill.click();
      await new Promise((r) => setTimeout(r, 30));
      assert.strictEqual(titleEl.innerText, expectedTitle, `Toggle title mismatch for locale ${lang}`);
      assert.ok(descEl.innerText.length > 0, `Toggle desc missing for locale ${lang}`);
    }

    // Simulate user turning OFF the toggle
    toggle.checked = false;
    toggle.dispatchEvent({ type: 'change', target: toggle });
    await new Promise((r) => setTimeout(r, 40));
    let stored = await mockChrome.storage.local.get('dc_cookie_shield');
    assert.strictEqual(stored.dc_cookie_shield, false, 'Turning OFF toggle must persist dc_cookie_shield: false');

    // Simulate user turning ON the toggle
    toggle.checked = true;
    toggle.dispatchEvent({ type: 'change', target: toggle });
    await new Promise((r) => setTimeout(r, 40));
    stored = await mockChrome.storage.local.get('dc_cookie_shield');
    assert.strictEqual(stored.dc_cookie_shield, true, 'Turning ON toggle must persist dc_cookie_shield: true');

    // Simulate external chrome.storage.local update -> must sync #cookieShieldToggle.checked via storage.onChanged
    await mockChrome.storage.local.set({ dc_cookie_shield: false });
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(toggle.checked, false, 'External dc_cookie_shield: false storage change must uncheck #cookieShieldToggle');

    await mockChrome.storage.local.set({ dc_cookie_shield: true });
    await new Promise((r) => setTimeout(r, 30));
    assert.strictEqual(toggle.checked, true, 'External dc_cookie_shield: true storage change must check #cookieShieldToggle');
  });

  console.log(`\nAll ${testCount} assertions in test-cookie-shield-and-studocu-fixes.js passed successfully!`);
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
