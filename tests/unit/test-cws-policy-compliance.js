/**
 * Chrome Web Store "Red Nickel" Policy Compliance Regression Suite
 * Enforces:
 * 1. _locales/{en,vi,es,es_419,fr}/messages.json contain zero Red Nickel promotional/status keywords & meet CWS char limits.
 * 2. scripts/marketing-harness/{generate-english-assets.js,generate-all-assets.js,mock-popup-view.html,gallery.html}
 *    contain zero Red Nickel badges, status-impersonation labels, or paywall-bypass phrases and use v2.1.0.
 * 3. Legacy non-compliant static banners (hero_concept_banner.jpg, before_after_feature.jpg) are removed.
 * 4. docs/CHROMEWEBSTORE.md is synced to cleaned locale names and CWS-compliant copy.
 * 5. DocCleaner-v2.1.0.zip and dist/DocCleaner-v2.1.0.zip contain cleaned _locales at v2.1.0 and exclude non-extension files.
 */

'use strict';

const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '../..');

const EXPECTED_LOCALE_NAMES = {
  en: 'DocCleaner - Better Studocu & Scribd Reader',
  vi: 'DocCleaner - Đọc Studocu & Scribd Tốt Hơn',
  es: 'DocCleaner - Mejor Lector de Studocu y Scribd',
  es_419: 'DocCleaner - Mejor Lector de Studocu y Scribd',
  fr: 'DocCleaner - Meilleur Lecteur Studocu & Scribd'
};

const LOCALE_RED_NICKEL_PATTERNS = [
  { label: 'free', re: /\bfree\b/i },
  { label: 'miễn phí', re: /miễn\s+phí/i },
  { label: 'gratis', re: /\bgratis\b/i },
  { label: 'gratuit inflections (FR/ES)', re: /\bgratuit(?:e|s|es|o|a|os|as)?\b/i },
  { label: 'featured', re: /\bfeatured\b/i },
  { label: 'đề xuất', re: /đề\s+xuất/i },
  { label: 'đặc biệt', re: /đặc\s+biệt/i },
  { label: '#1', re: /#1\b/i },
  { label: 'verified', re: /\bverified\b/i },
  { label: 'pro ready', re: /\bpro\s+ready\b/i },
  { label: 'PRO badge', re: /\bpro\b/i },
  { label: 'new', re: /\bnew\b/i },
  { label: 'mới', re: /(?:^|[^\p{L}])mới(?:$|[^\p{L}])/iu }
];

const MEDIA_PROHIBITED_PATTERNS = [
  { label: '100% Free', re: /100%\s*free/i },
  { label: 'Free Forever', re: /free\s+forever/i },
  { label: '100% Miễn phí / Miễn phí 100%', re: /(?:100%\s*miễn\s+phí|miễn\s+phí\s*100%)/i },
  { label: 'miễn phí', re: /miễn\s+phí/i },
  { label: 'free-pill class', re: /free-pill/i },
  { label: 'Add to Chrome (Free)', re: /add\s+to\s+chrome\s*\(\s*free\s*\)/i },
  { label: '(Free)', re: /\(\s*free\s*\)/i },
  { label: '(Miễn Phí)', re: /\(\s*miễn\s+phí\s*\)/i },
  { label: '(Gratis)', re: /\(\s*gratis\s*\)/i },
  { label: '(Gratuit)', re: /\(\s*gratuit\s*\)/i },
  { label: 'Chrome Web Store Verified', re: /chrome\s+web\s+store\s+verified/i },
  { label: 'MANIFEST V3 VERIFIED', re: /manifest\s+v3\s+verified/i },
  { label: 'PRO READY', re: /pro\s+ready/i },
  { label: 'v2.0.0 PRO', re: /v2\.0\.0\s+pro/i },
  { label: 'PRO badge tag', re: />\s*PRO\s*</ },
  { label: 'Bypass Paywalls', re: /bypass\s+paywalls?/i },
  { label: 'Gỡ Bỏ Paywall', re: /gỡ\s+bỏ\s+paywall/i },
  { label: 'unblur paywalled', re: /unblur\s+paywalled/i },
  { label: 'loại bỏ paywall', re: /loại\s+bỏ\s+paywall/i },
  { label: 'Unblur Pages', re: /unblur\s+pages/i },
  { label: 'Unblur Content', re: /unblur\s+content/i },
  { label: 'Remove Paywalls', re: /remove\s+paywalls?/i },
  { label: 'Xoá mờ', re: /xo[áa]\s+mờ/i },
  { label: '100% unblurred', re: /100%\s*unblurred/i },
  { label: 'Đã unblur', re: /đã\s+unblur/i },
  { label: 'BLURRED PAYWALL', re: /blurred\s+paywall/i },
  { label: 'Khóa Paywall', re: /khóa\s+paywall/i },
  { label: 'stale v2.0.0 version label', re: /\bv2\.0\.0\b/i }
];

async function runTests() {
  console.log('--- Running test-cws-policy-compliance.js ---');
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

  await test('CWS Red Nickel: All 5 _locales/*/messages.json have exact cleaned names, valid lengths, and zero prohibited keywords', () => {
    for (const [locale, expectedName] of Object.entries(EXPECTED_LOCALE_NAMES)) {
      const msgPath = path.join(ROOT_DIR, '_locales', locale, 'messages.json');
      assert.ok(fs.existsSync(msgPath), `Missing ${msgPath}`);
      const msgs = JSON.parse(fs.readFileSync(msgPath, 'utf8'));

      const extName = msgs?.extName?.message || '';
      const extDesc = msgs?.extDescription?.message || '';
      const actionTitle = msgs?.actionTitle?.message || '';

      assert.strictEqual(extName, expectedName, `_locales/${locale} extName mismatch`);
      assert.strictEqual(actionTitle, expectedName, `_locales/${locale} actionTitle mismatch`);
      assert.ok(extName.length > 0 && extName.length <= 75, `_locales/${locale} extName length invalid (${extName.length})`);
      assert.ok(extDesc.length > 0 && extDesc.length <= 132, `_locales/${locale} extDescription length invalid (${extDesc.length})`);

      for (const [field, value] of Object.entries({ extName, extDescription: extDesc, actionTitle })) {
        for (const { label, re } of LOCALE_RED_NICKEL_PATTERNS) {
          assert.ok(
            !re.test(value),
            `Red Nickel violation in _locales/${locale}/messages.json (${field}): matched "${label}" in "${value}"`
          );
        }
      }
    }
  });

  await test('CWS Red Nickel: Marketing harness generators & showcase HTML contain zero prohibited badges, paywall-bypass copy, or stale v2.0.0 labels', () => {
    const filesToCheck = [
      'scripts/marketing-harness/generate-english-assets.js',
      'scripts/marketing-harness/generate-all-assets.js',
      'scripts/marketing-harness/mock-popup-view.html',
      'scripts/marketing-harness/gallery.html'
    ];

    for (const relPath of filesToCheck) {
      const fullPath = path.join(ROOT_DIR, relPath);
      assert.ok(fs.existsSync(fullPath), `Missing ${relPath}`);
      const content = fs.readFileSync(fullPath, 'utf8');

      for (const { label, re } of MEDIA_PROHIBITED_PATTERNS) {
        assert.ok(
          !re.test(content),
          `Red Nickel / policy violation in ${relPath}: matched "${label}"`
        );
      }

      assert.ok(
        content.includes('v2.1.0') || content.includes('V2.1.0'),
        `${relPath} must reference current release v2.1.0`
      );
    }
  });

  await test('CWS Red Nickel: Legacy static concept banners (hero_concept_banner.jpg, before_after_feature.jpg) are removed and unreferenced', () => {
    const heroPath = path.join(ROOT_DIR, 'store-assets', 'hero_concept_banner.jpg');
    const beforeAfterPath = path.join(ROOT_DIR, 'store-assets', 'before_after_feature.jpg');

    assert.ok(!fs.existsSync(heroPath), 'store-assets/hero_concept_banner.jpg must be removed');
    assert.ok(!fs.existsSync(beforeAfterPath), 'store-assets/before_after_feature.jpg must be removed');

    const rootAssets = fs.readdirSync(path.join(ROOT_DIR, 'store-assets'));
    const leftoverJpgs = rootAssets.filter((f) => /\.jpe?g$/i.test(f));
    assert.deepStrictEqual(leftoverJpgs, [], `Unexpected JPEG files in store-assets/: ${leftoverJpgs.join(', ')}`);

    const docsToCheck = [
      'README.md',
      'index.html',
      'vi/index.html',
      'docs/CHROMEWEBSTORE.md',
      'docs/DESIGN_SYSTEM.md',
      'scripts/marketing-harness/gallery.html'
    ];
    for (const relPath of docsToCheck) {
      const fullPath = path.join(ROOT_DIR, relPath);
      if (fs.existsSync(fullPath)) {
        const content = fs.readFileSync(fullPath, 'utf8');
        assert.ok(!content.includes('hero_concept_banner.jpg'), `${relPath} still references hero_concept_banner.jpg`);
        assert.ok(!content.includes('before_after_feature.jpg'), `${relPath} still references before_after_feature.jpg`);
      }
    }
  });

  await test('CWS Red Nickel: docs/CHROMEWEBSTORE.md matches cleaned locale names and excludes promotional keywords in Section 1 & media checklist', () => {
    const storeDocPath = path.join(ROOT_DIR, 'docs', 'CHROMEWEBSTORE.md');
    const content = fs.readFileSync(storeDocPath, 'utf8');

    for (const [locale, expectedName] of Object.entries(EXPECTED_LOCALE_NAMES)) {
      assert.ok(
        content.includes(`\`${expectedName}\``),
        `docs/CHROMEWEBSTORE.md missing cleaned name for ${locale}: ${expectedName}`
      );
    }

    assert.ok(!/\(Free\)|\(Miễn Phí\)|\(Gratis\)|\(Gratuit\)/i.test(content), 'docs/CHROMEWEBSTORE.md still contains promotional parentheticals');
    assert.ok(!/Unblur Content|Remove Paywalls/i.test(content), 'docs/CHROMEWEBSTORE.md still contains paywall-bypass phrases in asset checklist');

    const sec1End = content.indexOf('## 2. Permissions Justification');
    assert.ok(sec1End > 0, 'Section 2 heading must exist in docs/CHROMEWEBSTORE.md');
    const section1 = content.slice(0, sec1End);

    const sec1Prohibited = [
      { label: 'free (promotional)', re: /(?<!distraction-)\bfree\b/i },
      { label: 'miễn phí', re: /miễn\s+phí/i },
      { label: 'gratis', re: /\bgratis\b/i },
      { label: 'gratuit inflections (FR/ES)', re: /\bgratuit(?:e|s|es|o|a|os|as)?\b/i },
      { label: 'verified', re: /\bverified\b/i },
      { label: 'featured', re: /\bfeatured\b/i },
      { label: '#1', re: /#1\b/i },
      { label: 'pro ready', re: /\bpro\s+ready\b/i },
      { label: 'đề xuất', re: /đề\s+xuất/i },
      { label: 'đặc biệt', re: /đặc\s+biệt/i }
    ];
    for (const { label, re } of sec1Prohibited) {
      assert.ok(
        !re.test(section1),
        `docs/CHROMEWEBSTORE.md Section 1 contains prohibited promotional keyword "${label}"`
      );
    }

    for (const privacyRelPath of ['PRIVACY_POLICY.md', 'docs/PRIVACY_POLICY.md']) {
      const privacyFullPath = path.join(ROOT_DIR, privacyRelPath);
      assert.ok(fs.existsSync(privacyFullPath), `Missing ${privacyRelPath}`);
      const firstLine = fs.readFileSync(privacyFullPath, 'utf8').split(/\r?\n/)[0];
      assert.ok(!/\(\s*free\s*\)/i.test(firstLine), `${privacyRelPath} title still contains "(Free)": ${firstLine}`);
      assert.ok(firstLine.includes(EXPECTED_LOCALE_NAMES.en), `${privacyRelPath} title must match cleaned English extension name`);
    }
  });

  await test('CWS Red Nickel: DocCleaner-v2.1.2.zip & dist/DocCleaner-v2.1.2.zip exist with cleaned _locales at v2.1.2, identical SHA256, and exclude non-extension files', () => {
    const rootZip = path.join(ROOT_DIR, 'DocCleaner-v2.1.2.zip');
    const distZip = path.join(ROOT_DIR, 'dist', 'DocCleaner-v2.1.2.zip');

    if (!fs.existsSync(rootZip) || !fs.existsSync(distZip)) {
      execFileSync('bash', [path.join(ROOT_DIR, 'scripts', 'package-extension.sh'), '--no-bump'], {
        cwd: ROOT_DIR,
        stdio: 'pipe'
      });
    }

    assert.ok(fs.existsSync(rootZip), 'DocCleaner-v2.1.2.zip must exist at project root');
    assert.ok(fs.existsSync(distZip), 'dist/DocCleaner-v2.1.2.zip must exist');

    const rootSha256 = crypto.createHash('sha256').update(fs.readFileSync(rootZip)).digest('hex');
    const distSha256 = crypto.createHash('sha256').update(fs.readFileSync(distZip)).digest('hex');
    assert.strictEqual(rootSha256, distSha256, 'DocCleaner-v2.1.2.zip and dist/DocCleaner-v2.1.2.zip must be byte-for-byte identical');

    const zipList = execFileSync('unzip', ['-l', rootZip], { encoding: 'utf8' });
    for (const required of ['manifest.json', 'background.js', 'content.js', 'sid-guard.js', 'report-telemetry.js', 'custom_style.css']) {
      assert.ok(zipList.includes(required), `DocCleaner-v2.1.2.zip must include ${required}`);
    }

    const excluded = [
      'feedback-config.js',
      'report.html',
      'uninstall.html',
      'store-assets/',
      'scripts/',
      'tests/',
      'docs/'
    ];
    for (const item of excluded) {
      assert.ok(!zipList.includes(item), `DocCleaner-v2.1.2.zip must exclude ${item}`);
    }

    const zipManifest = JSON.parse(
      execFileSync('unzip', ['-p', rootZip, 'manifest.json'], { encoding: 'utf8' })
    );
    assert.strictEqual(zipManifest.version, '2.1.2', 'Packaged manifest.json must be v2.1.2');

    for (const [locale, expectedName] of Object.entries(EXPECTED_LOCALE_NAMES)) {
      const zipMsgRaw = execFileSync('unzip', ['-p', rootZip, `_locales/${locale}/messages.json`], {
        encoding: 'utf8'
      });
      const zipMsgs = JSON.parse(zipMsgRaw);
      assert.strictEqual(zipMsgs.extName.message, expectedName, `ZIP _locales/${locale} extName must match cleaned name`);
      assert.strictEqual(zipMsgs.actionTitle.message, expectedName, `ZIP _locales/${locale} actionTitle must match cleaned name`);

      for (const { label, re } of LOCALE_RED_NICKEL_PATTERNS) {
        assert.ok(
          !re.test(zipMsgs.extName.message) && !re.test(zipMsgs.extDescription.message) && !re.test(zipMsgs.actionTitle.message),
          `ZIP _locales/${locale}/messages.json contains prohibited keyword "${label}"`
        );
      }
    }
  });

  console.log(`\nAll ${testCount} assertions in test-cws-policy-compliance.js passed successfully!`);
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
