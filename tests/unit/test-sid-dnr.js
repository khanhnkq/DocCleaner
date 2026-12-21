/**
 * Phase 2 Unit Tests: DNR ?sid= network strip rule 1002 + manifest permission lock
 *
 * TDD RED/GREEN coverage:
 * - Rule 1001 remains unchanged; rule 1002 strips the `sid` query parameter on Studocu main_frame document navigations.
 * - syncCookieShieldRules atomically removes/adds both rules and serializes concurrent syncs.
 * - regexFilter positives/negatives (localized, non-localized, sid first/middle/last, hash-only, non-document, non-Studocu).
 * - manifest.json permissions/host_permissions stay byte-for-byte identical to v2.1.0.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createMockChrome, runInSandbox } = require('../harness');

async function runTests() {
  console.log('--- Running test-sid-dnr.js ---');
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
  const backgroundPath = path.join(rootDir, 'background.js');
  const manifestPath = path.join(rootDir, 'manifest.json');

  const EXPECTED_COOKIE_RULE = {
    id: 1001,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [{ header: 'cookie', operation: 'remove' }],
      responseHeaders: [{ header: 'set-cookie', operation: 'remove' }]
    },
    condition: {
      requestDomains: ['studocu.com', 'studocu.vn', 'scribd.com'],
      excludedRequestDomains: ['doc-assets.studocu.com'],
      resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'other']
    }
  };

  const EXPECTED_SID_REGEX = '^https?://([^/]+\\.)?studocu\\.(com|vn)/(?:[^?#]*/)?document/[^?#]*\\?(?:[^#]*&)?sid=';
  const SID_REMOVE_PARAMS = ['sid', 'SID', 'Sid', 'sId', 'siD', 'SId', 'SiD', 'sID'];

  const toHost = (value) => JSON.parse(JSON.stringify(value));

  function initBackground(initialState = {}, options = {}) {
    const mockChrome = createMockChrome(initialState);
    if (options.omitDnr) delete mockChrome.declarativeNetRequest;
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
    const ctx = runInSandbox(backgroundPath, sandbox);
    return { mockChrome, sandbox: ctx };
  }

  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));

  // =========================================================================
  // 1. PURE RULE BUILDERS & REGEX MATCHER
  // =========================================================================

  await test('background.js exports SID_STRIP_RULE_ID, regex filter, rule builders, and URL matcher', async () => {
    const { sandbox } = initBackground();
    assert.strictEqual(sandbox.COOKIE_SHIELD_RULE_ID, 1001);
    assert.strictEqual(sandbox.SID_STRIP_RULE_ID, 1002);
    assert.strictEqual(sandbox.SID_STRIP_REGEX_FILTER, EXPECTED_SID_REGEX);
    assert.strictEqual(typeof sandbox.buildCookieShieldRule, 'function');
    assert.strictEqual(typeof sandbox.buildSidStripRule, 'function');
    assert.strictEqual(typeof sandbox.buildCookieShieldRules, 'function');
    assert.strictEqual(typeof sandbox.matchesSidStripUrl, 'function');
  });

  await test('buildCookieShieldRule() and buildSidStripRule() produce exact rule 1001 & 1002 structures', async () => {
    const { sandbox } = initBackground();
    assert.deepStrictEqual(toHost(sandbox.buildCookieShieldRule()), EXPECTED_COOKIE_RULE);
    assert.deepStrictEqual(toHost(sandbox.buildSidStripRule()), {
      id: 1002,
      priority: 2,
      action: {
        type: 'redirect',
        redirect: {
          transform: {
            queryTransform: {
              removeParams: SID_REMOVE_PARAMS
            }
          }
        }
      },
      condition: {
        regexFilter: EXPECTED_SID_REGEX,
        isUrlFilterCaseSensitive: false,
        resourceTypes: ['main_frame']
      }
    });
    assert.deepStrictEqual(
      Array.from(sandbox.buildCookieShieldRules(), (r) => r.id),
      [1001, 1002]
    );
  });

  await test('regexFilter matches all reported Sid URL patterns, .com/.vn, localized/non-localized, sid first/middle/last', async () => {
    const { sandbox } = initBackground();
    const positives = [
      'https://www.studocu.vn/vn/document/hoc-vien-cong-nghe-buu-chinh-vien-thong/co-so-an-toan-thong-tin/atbmtt-trac-nghiem-trac-nghiem-csat/115000795?sid=<SID>',
      'https://www.studocu.vn/vn/document/truong-dai-hoc-duy-tan/thuong-mai-quoc-te/tong-on-tmqt-ib/98176921?sid=<SID>',
      'https://www.studocu.vn/vn/document/dai-hoc-hang-hai-viet-nam/quan-tri-tai-chinh/quan-tri-du-an-dau-tu/50961355?sid=<SID>',
      'https://www.studocu.com/en/document/uni/course/slug/122145490?sid=<SID>',
      'https://studocu.com/document/doc-123?sid=1',
      'https://www.studocu.vn/document/123?sid=1',
      'https://www.studocu.vn/vn/document/123?sid=1&foo=2',
      'https://www.studocu.vn/vn/document/123?foo=1&sid=2&bar=3',
      'https://www.studocu.vn/vn/document/123?foo=1&bar=2&sid=3',
      'https://www.studocu.vn/vn/document/123?SID=1',
      'http://www.studocu.vn/vn/document/123?sid=1'
    ];
    for (const url of positives) {
      assert.strictEqual(sandbox.matchesSidStripUrl(url), true, `Expected match: ${url}`);
    }
  });

  await test('rule 1002 removeParams enumerates all 8 sid case permutations for case-sensitive DNR execution', async () => {
    const { sandbox } = initBackground();
    const rule = toHost(sandbox.buildSidStripRule());
    const removeParams = rule.action.redirect.transform.queryTransform.removeParams;
    assert.deepStrictEqual(removeParams, SID_REMOVE_PARAMS);

    for (const variant of SID_REMOVE_PARAMS) {
      const url = `https://www.studocu.vn/vn/document/uni/course/slug/123?${variant}=SECRET&foo=1`;
      assert.strictEqual(sandbox.matchesSidStripUrl(url), true, `regexFilter must match ?${variant}=`);
      const parsed = new URL(url);
      for (const key of [...parsed.searchParams.keys()]) {
        if (removeParams.includes(key)) parsed.searchParams.delete(key);
      }
      assert.strictEqual(parsed.href, 'https://www.studocu.vn/vn/document/uni/course/slug/123?foo=1', `case-sensitive removeParams must strip ?${variant}=`);
    }
  });

  await test('regexFilter rejects clean URLs, non-document paths, hash-only sid, and non-Studocu domains', async () => {
    const { sandbox } = initBackground();
    const negatives = [
      'https://www.studocu.vn/vn/document/uni/course/slug/123',
      'https://www.studocu.vn/vn/document/uni/course/slug/123?foo=1',
      'https://www.studocu.vn/vn/document/uni/course/slug/123?foo=1&sid_extra=2',
      'https://www.studocu.vn/vn/document/uni/course/slug/123#sid=1',
      'https://www.studocu.vn/vn/document/uni/course/slug/123?x=sid=1',
      'https://www.studocu.vn/vn/document/uni/course/slug/123?foo=1&x=sid=1',
      'https://www.studocu.vn/login?sid=1',
      'https://www.studocu.vn/search?sid=1',
      'https://www.studocu.vn/home?sid=1',
      'https://www.studocu.vn/vn/documents/123?sid=1',
      'https://example.com/document/123?sid=1',
      'https://evilstudocu.com/document/123?sid=1',
      'https://studocu.com.evil.com/document/123?sid=1',
      'https://studocu.com/document/123?foo=1&sid_extra=2'
    ];
    for (const url of negatives) {
      assert.strictEqual(sandbox.matchesSidStripUrl(url), false, `Expected no match: ${url}`);
    }
  });

  // =========================================================================
  // 2. BOOT / LIFECYCLE / ATOMIC UPDATES / SERIALIZATION
  // =========================================================================

  await test('Service Worker boot installs both rules atomically [1001, 1002]', async () => {
    const { mockChrome } = initBackground();
    await wait();
    const rules = await mockChrome.declarativeNetRequest.getDynamicRules();
    assert.strictEqual(rules.length, 2);
    const byId = Object.fromEntries(rules.map((r) => [r.id, toHost(r)]));
    assert.deepStrictEqual(byId[1001], EXPECTED_COOKIE_RULE);
    assert.strictEqual(byId[1002].priority, 2);
    assert.deepStrictEqual(byId[1002].action.redirect.transform.queryTransform, { removeParams: SID_REMOVE_PARAMS });
    assert.strictEqual(byId[1002].condition.regexFilter, EXPECTED_SID_REGEX);
    assert.strictEqual(byId[1002].condition.isUrlFilterCaseSensitive, false);
    assert.deepStrictEqual(byId[1002].condition.resourceTypes, ['main_frame']);
  });

  await test('updateDynamicRules calls atomically remove [1001, 1002] and re-add both when enabled / none when disabled', async () => {
    const mockChrome = createMockChrome();
    const calls = [];
    const originalUpdate = mockChrome.declarativeNetRequest.updateDynamicRules.bind(mockChrome.declarativeNetRequest);
    mockChrome.declarativeNetRequest.updateDynamicRules = async (opts) => {
      calls.push(structuredClone(opts));
      return originalUpdate(opts);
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
    const ctx = runInSandbox(backgroundPath, sandbox);
    await wait(60);

    const bootCall = calls[calls.length - 1];
    assert.deepStrictEqual(bootCall.removeRuleIds, [1001, 1002]);
    assert.deepStrictEqual(bootCall.addRules.map((r) => r.id), [1001, 1002]);

    calls.length = 0;
    assert.strictEqual(await ctx.syncCookieShieldRules(true), true);
    assert.deepStrictEqual(calls[0].removeRuleIds, [1001, 1002]);
    assert.deepStrictEqual(calls[0].addRules.map((r) => r.id), [1001, 1002]);

    calls.length = 0;
    assert.strictEqual(await ctx.syncCookieShieldRules(false), true);
    assert.deepStrictEqual(calls[0].removeRuleIds, [1001, 1002]);
    assert.deepStrictEqual(calls[0].addRules, []);
    assert.strictEqual((await mockChrome.declarativeNetRequest.getDynamicRules()).length, 0);
  });

  await test('onStartup, onInstalled, and dc_cookie_shield toggle all install/remove both rules', async () => {
    const { mockChrome } = initBackground();
    await wait();
    const dnr = mockChrome.declarativeNetRequest;
    const ids = async () => (await dnr.getDynamicRules()).map((r) => r.id).sort((a, b) => a - b);

    await dnr.updateDynamicRules({ removeRuleIds: [1001, 1002], addRules: [] });
    assert.deepStrictEqual(await ids(), []);
    await mockChrome.runtime.onStartup.dispatch();
    assert.deepStrictEqual(await ids(), [1001, 1002]);

    await dnr.updateDynamicRules({ removeRuleIds: [1001, 1002], addRules: [] });
    await mockChrome.runtime.onInstalled.dispatch({ reason: 'update' });
    assert.deepStrictEqual(await ids(), [1001, 1002]);

    await mockChrome.storage.local.set({ dc_cookie_shield: false });
    await wait(30);
    assert.deepStrictEqual(await ids(), []);

    await mockChrome.storage.local.set({ dc_cookie_shield: true });
    await wait(30);
    assert.deepStrictEqual(await ids(), [1001, 1002]);
  });

  await test('cold boot with dc_cookie_shield:false removes pre-existing rule 1002 too', async () => {
    const { mockChrome } = initBackground({
      local: { dc_cookie_shield: false },
      dynamicRules: [
        { id: 1001, priority: 1, action: { type: 'modifyHeaders' }, condition: {} },
        { id: 1002, priority: 2, action: { type: 'redirect' }, condition: {} }
      ]
    });
    await wait();
    assert.deepStrictEqual(await mockChrome.declarativeNetRequest.getDynamicRules(), []);
  });

  await test('concurrent enable/disable syncs are serialized with no overlapping updateDynamicRules calls and deterministic final state', async () => {
    const mockChrome = createMockChrome();
    const originalUpdate = mockChrome.declarativeNetRequest.updateDynamicRules.bind(mockChrome.declarativeNetRequest);
    let active = 0;
    let maxActive = 0;
    const order = [];
    mockChrome.declarativeNetRequest.updateDynamicRules = async (opts) => {
      active++;
      maxActive = Math.max(maxActive, active);
      order.push(opts.addRules.length ? 'add' : 'remove');
      await wait(10);
      const result = await originalUpdate(opts);
      active--;
      return result;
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
    const ctx = runInSandbox(backgroundPath, sandbox);
    await wait(50);
    order.length = 0;

    const results = await Promise.all([
      ctx.syncCookieShieldRules(true),
      ctx.syncCookieShieldRules(false),
      ctx.syncCookieShieldRules(true)
    ]);
    assert.deepStrictEqual(results, [true, true, true]);
    assert.strictEqual(maxActive, 1, 'updateDynamicRules must never overlap');
    assert.deepStrictEqual(order, ['add', 'remove', 'add']);
    const rules = await mockChrome.declarativeNetRequest.getDynamicRules();
    assert.deepStrictEqual(rules.map((r) => r.id).sort((a, b) => a - b), [1001, 1002]);
  });

  await test('stale delayed boot get() cannot overwrite newer dc_cookie_shield:false after serialization', async () => {
    const mockChrome = createMockChrome();
    const originalGet = mockChrome.storage.local.get.bind(mockChrome.storage.local);
    let releaseDelayed = null;
    let delayedOnce = false;
    mockChrome.storage.local.get = (keys) => {
      const requested = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : []);
      if (!delayedOnce && requested.includes('dc_cookie_shield')) {
        delayedOnce = true;
        return new Promise((resolve) => {
          releaseDelayed = () => resolve({});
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
    runInSandbox(backgroundPath, sandbox);
    await wait(10);
    assert.strictEqual(typeof releaseDelayed, 'function');
    await mockChrome.storage.local.set({ dc_cookie_shield: false });
    releaseDelayed();
    await wait(60);
    assert.deepStrictEqual(await mockChrome.declarativeNetRequest.getDynamicRules(), []);
  });

  await test('DNR absence is handled gracefully by syncCookieShieldRules and boot', async () => {
    const { sandbox, mockChrome } = initBackground({}, { omitDnr: true });
    await wait(20);
    assert.strictEqual(await sandbox.syncCookieShieldRules(true), false);
    assert.strictEqual(mockChrome.declarativeNetRequest, undefined);
  });

  // =========================================================================
  // 3. MANIFEST PERMISSION REGRESSION LOCK
  // =========================================================================

  await test('manifest.json permissions, host_permissions, version remain 100% unchanged', async () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.strictEqual(manifest.version, '2.1.0');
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
  });

  console.log(`\nAll ${testCount} assertions in test-sid-dnr.js passed successfully!`);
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
