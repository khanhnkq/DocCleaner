#!/usr/bin/env node
/**
 * bump-version.js — Automatically increments and synchronizes extension version
 * across manifest.json, popup.html, README.md, and CHROMEWEBSTORE.md.
 * 
 * Usage:
 *   node bump-version.js           # Auto-bump (e.g. 1.3 -> 1.4, 1.3.1 -> 1.3.2)
 *   node bump-version.js patch     # Patch bump (e.g. 1.3 -> 1.3.1, 1.3.1 -> 1.3.2)
 *   node bump-version.js minor     # Minor bump (e.g. 1.3 -> 1.4, 1.3.1 -> 1.4)
 *   node bump-version.js major     # Major bump (e.g. 1.3 -> 2.0)
 *   node bump-version.js 1.5       # Explicit version
 *   node bump-version.js --no-bump # Keep current version (no changes)
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'manifest.json');
const POPUP_PATH = path.join(ROOT_DIR, 'popup.html');
const WELCOME_PATH = path.join(ROOT_DIR, 'welcome.html');
const BACKGROUND_PATH = path.join(ROOT_DIR, 'background.js');
const UNINSTALL_PATH = path.join(ROOT_DIR, 'uninstall.html');
const REPORT_PATH = path.join(ROOT_DIR, 'report.html');
const INDEX_PATH = path.join(ROOT_DIR, 'index.html');
const VI_INDEX_PATH = path.join(ROOT_DIR, 'vi', 'index.html');
const VI_BLOG_DIR = path.join(ROOT_DIR, 'vi', 'blog');
const README_PATH = path.join(ROOT_DIR, 'README.md');
const STORE_PATH = path.join(ROOT_DIR, 'docs', 'CHROMEWEBSTORE.md');

function calculateNextVersion(currentVersion, bumpType = 'auto') {
    if (!bumpType || bumpType === 'auto') {
        const parts = currentVersion.split('.').map(Number);
        if (parts.length === 2) {
            return `${parts[0]}.${parts[1] + 1}`;
        } else {
            parts[parts.length - 1]++;
            return parts.join('.');
        }
    }

    if (bumpType === '--no-bump' || bumpType === 'keep' || bumpType === '--current') {
        return currentVersion;
    }

    if (/^\d+(\.\d+)+$/.test(bumpType)) {
        return bumpType;
    }

    const parts = currentVersion.split('.').map(Number);
    if (bumpType === 'major') {
        return `${parts[0] + 1}.0`;
    }
    if (bumpType === 'minor') {
        return `${parts[0]}.${parts[1] + 1}`;
    }
    if (bumpType === 'patch') {
        if (parts.length === 2) {
            return `${parts[0]}.${parts[1]}.1`;
        }
        parts[parts.length - 1]++;
        return parts.join('.');
    }

    throw new Error(`Unknown bump type: ${bumpType}`);
}

function main() {
    const arg = process.argv[2] || 'auto';

    if (!fs.existsSync(MANIFEST_PATH)) {
        console.error('❌ Error: manifest.json not found in', ROOT_DIR);
        process.exit(1);
    }

    const manifestRaw = fs.readFileSync(MANIFEST_PATH, 'utf8');
    const manifest = JSON.parse(manifestRaw);
    const currentVersion = manifest.version;

    // Validate Chrome Web Store limits
    if (manifest.description && manifest.description.length > 132) {
        console.error(`❌ Error: manifest.json "description" is ${manifest.description.length} chars (maximum allowed is 132 chars)!`);
        process.exit(1);
    }
    if (manifest.name && manifest.name.length > 75) {
        console.error(`❌ Error: manifest.json "name" is ${manifest.name.length} chars (maximum allowed is 75 chars)!`);
        process.exit(1);
    }

    // Validate _locales/messages.json if _locales directory exists
    const localesDir = path.join(ROOT_DIR, '_locales');
    if (fs.existsSync(localesDir)) {
        if (manifest.default_locale) {
            const defaultLocalePath = path.join(localesDir, manifest.default_locale, 'messages.json');
            if (!fs.existsSync(defaultLocalePath)) {
                console.error(`❌ Error: Missing default locale file: ${defaultLocalePath}`);
                process.exit(1);
            }
        }
        const entries = fs.readdirSync(localesDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const msgPath = path.join(localesDir, entry.name, 'messages.json');
            if (!fs.existsSync(msgPath)) {
                console.error(`❌ Error: Missing messages.json in _locales/${entry.name}`);
                process.exit(1);
            }
            let msgs;
            try {
                msgs = JSON.parse(fs.readFileSync(msgPath, 'utf8'));
            } catch (e) {
                console.error(`❌ Error: Invalid JSON in _locales/${entry.name}/messages.json: ${e.message}`);
                process.exit(1);
            }
            const extName = msgs?.extName?.message || '';
            const extDesc = msgs?.extDescription?.message || '';
            if (extName.length > 75) {
                console.error(`❌ Error: _locales/${entry.name} "extName" is ${extName.length} chars (maximum allowed is 75 chars)!`);
                process.exit(1);
            }
            if (extDesc.length > 132) {
                console.error(`❌ Error: _locales/${entry.name} "extDescription" is ${extDesc.length} chars (maximum allowed is 132 chars)!`);
                process.exit(1);
            }
        }
    }

    const nextVersion = calculateNextVersion(currentVersion, arg);

    if (nextVersion === currentVersion) {
        console.log(`ℹ️ Keeping current version: v${currentVersion}`);
        // Output version to stdout for shell script capturing if needed
        return nextVersion;
    }

    console.log(`🆙 Bumping version: v${currentVersion} ➔ v${nextVersion} (mode: ${arg})`);
    const shortVer = nextVersion.replace(/\.0$/, '');

    // 1. Update manifest.json
    manifest.version = nextVersion;
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(`  ✓ Updated manifest.json -> "version": "${nextVersion}"`);

    // 2. Update popup.html
    if (fs.existsSync(POPUP_PATH)) {
        let popupContent = fs.readFileSync(POPUP_PATH, 'utf8');
        const popupRe = /<span class="badge-ver">v[0-9.]+<\/span>/;
        if (popupRe.test(popupContent)) {
            popupContent = popupContent.replace(popupRe, `<span class="badge-ver">v${nextVersion}</span>`);
            fs.writeFileSync(POPUP_PATH, popupContent, 'utf8');
            console.log(`  ✓ Updated popup.html -> v${nextVersion}`);
        }
    }

    // 3. Update welcome.html
    if (fs.existsSync(WELCOME_PATH)) {
        let welcomeContent = fs.readFileSync(WELCOME_PATH, 'utf8');
        const welcomeRe = /<span class="version-tag">v[0-9.]+<\/span>/;
        if (welcomeRe.test(welcomeContent)) {
            welcomeContent = welcomeContent.replace(welcomeRe, `<span class="version-tag">v${nextVersion}</span>`);
            fs.writeFileSync(WELCOME_PATH, welcomeContent, 'utf8');
            console.log(`  ✓ Updated welcome.html -> v${nextVersion}`);
        }
    }

    // 4. Update background.js fallback version
    if (fs.existsSync(BACKGROUND_PATH)) {
        let bgContent = fs.readFileSync(BACKGROUND_PATH, 'utf8');
        const bgRe = /const currentVersion = manifest\.version \|\| '[0-9.]+';/;
        if (bgRe.test(bgContent)) {
            bgContent = bgContent.replace(bgRe, `const currentVersion = manifest.version || '${nextVersion}';`);
            fs.writeFileSync(BACKGROUND_PATH, bgContent, 'utf8');
            console.log(`  ✓ Updated background.js -> ${nextVersion}`);
        }
    }

    // 5. Update uninstall.html
    if (fs.existsSync(UNINSTALL_PATH)) {
        let uninstallContent = fs.readFileSync(UNINSTALL_PATH, 'utf8');
        uninstallContent = uninstallContent.replace(
            /<span class="version-tag" id="version-badge">v[0-9.]+<\/span>/,
            `<span class="version-tag" id="version-badge">v${nextVersion}</span>`
        );
        uninstallContent = uninstallContent.replace(
            /searchParams\.get\('v'\) \|\| '[0-9.]+'/,
            `searchParams.get('v') || '${nextVersion}'`
        );
        uninstallContent = uninstallContent.replace(
            /slice\(0, 20\) \|\| '[0-9.]+'/,
            `slice(0, 20) || '${nextVersion}'`
        );
        fs.writeFileSync(UNINSTALL_PATH, uninstallContent, 'utf8');
        console.log(`  ✓ Updated uninstall.html -> v${nextVersion}`);
    }

    // 5b. Update report.html
    if (fs.existsSync(REPORT_PATH)) {
        let reportContent = fs.readFileSync(REPORT_PATH, 'utf8');
        reportContent = reportContent.replace(
            /<span class="version-tag" id="version-badge">v[0-9.]+<\/span>/,
            `<span class="version-tag" id="version-badge">v${nextVersion}</span>`
        );
        reportContent = reportContent.replace(
            /searchParams\.get\('v'\) \|\| '[0-9.]+'/,
            `searchParams.get('v') || '${nextVersion}'`
        );
        reportContent = reportContent.replace(
            /version:\s*'[0-9.]+',/,
            `version: '${nextVersion}',`
        );
        reportContent = reportContent.replace(
            /replace\(\/\[\^0-9a-zA-Z\._-\]\/g, ''\) \|\| '[0-9.]+'/,
            `replace(/[^0-9a-zA-Z._-]/g, '') || '${nextVersion}'`
        );
        fs.writeFileSync(REPORT_PATH, reportContent, 'utf8');
        console.log(`  ✓ Updated report.html -> v${nextVersion}`);
    }

    // 6. Update index.html (EN landing)
    if (fs.existsSync(INDEX_PATH)) {
        let indexContent = fs.readFileSync(INDEX_PATH, 'utf8');
        indexContent = indexContent.replace(
            /<span class="brand-badge">FREE · v[0-9.]+<\/span>/,
            `<span class="brand-badge">FREE · v${shortVer}</span>`
        );
        indexContent = indexContent.replace(
            /A4 PRINT READY · v[0-9.]+/,
            `A4 PRINT READY · v${shortVer}`
        );
        indexContent = indexContent.replace(
            /"softwareVersion":\s*"[0-9.]+"/,
            `"softwareVersion": "${nextVersion}"`
        );
        fs.writeFileSync(INDEX_PATH, indexContent, 'utf8');
        console.log(`  ✓ Updated index.html -> v${shortVer} (${nextVersion})`);
    }

    // 7. Update vi/index.html (VI landing)
    if (fs.existsSync(VI_INDEX_PATH)) {
        let viIndexContent = fs.readFileSync(VI_INDEX_PATH, 'utf8');
        viIndexContent = viIndexContent.replace(
            /<span class="brand-badge">MIỄN PHÍ · v[0-9.]+<\/span>/,
            `<span class="brand-badge">MIỄN PHÍ · v${shortVer}</span>`
        );
        viIndexContent = viIndexContent.replace(
            /IN A4 CHUẨN ĐẸP · v[0-9.]+/,
            `IN A4 CHUẨN ĐẸP · v${shortVer}`
        );
        viIndexContent = viIndexContent.replace(
            /"softwareVersion":\s*"[0-9.]+"/,
            `"softwareVersion": "${nextVersion}"`
        );
        fs.writeFileSync(VI_INDEX_PATH, viIndexContent, 'utf8');
        console.log(`  ✓ Updated vi/index.html -> v${shortVer} (${nextVersion})`);
    }

    // 8. Update vi/blog/*.html brand badges
    if (fs.existsSync(VI_BLOG_DIR)) {
        const blogFiles = fs.readdirSync(VI_BLOG_DIR).filter((f) => f.endsWith('.html'));
        for (const file of blogFiles) {
            const filePath = path.join(VI_BLOG_DIR, file);
            let blogContent = fs.readFileSync(filePath, 'utf8');
            const updated = blogContent.replace(
                /<span class="brand-badge">MIỄN PHÍ · v[0-9.]+<\/span>/g,
                `<span class="brand-badge">MIỄN PHÍ · v${shortVer}</span>`
            );
            if (updated !== blogContent) {
                fs.writeFileSync(filePath, updated, 'utf8');
            }
        }
        console.log(`  ✓ Updated ${blogFiles.length} files in vi/blog/ -> v${shortVer}`);
    }

    // 9. Update README.md
    if (fs.existsSync(README_PATH)) {
        let readmeContent = fs.readFileSync(README_PATH, 'utf8');
        readmeContent = readmeContent.replace(
            /> \*\*Version:\*\* `v[0-9.]+`/,
            `> **Version:** \`v${nextVersion}\``
        );
        readmeContent = readmeContent.replace(
            /DocCleaner v[0-9.]+ Demo/g,
            `DocCleaner v${nextVersion} Demo`
        );
        readmeContent = readmeContent.replace(
            /Interactive Clean Reader Mode \(v[0-9.]+\)/,
            `Interactive Clean Reader Mode (v${shortVer})`
        );
        readmeContent = readmeContent.replace(
            /DocCleaner-v[0-9.]+\.zip/g,
            `DocCleaner-v${nextVersion}.zip`
        );
        fs.writeFileSync(README_PATH, readmeContent, 'utf8');
        console.log(`  ✓ Updated README.md -> v${nextVersion}`);
    }

    // 10. Update CHROMEWEBSTORE.md
    if (fs.existsSync(STORE_PATH)) {
        let storeContent = fs.readFileSync(STORE_PATH, 'utf8');
        storeContent = storeContent.replace(
            /# Chrome Web Store Listing — DocCleaner v[0-9.]+/,
            `# Chrome Web Store Listing — DocCleaner v${nextVersion}`
        );
        storeContent = storeContent.replace(
            /> \*\*Release Version:\*\* `[0-9.]+`/,
            `> **Release Version:** \`${nextVersion}\``
        );
        storeContent = storeContent.replace(
            /DocCleaner-v[0-9.]+\.zip/g,
            `DocCleaner-v${nextVersion}.zip`
        );
        storeContent = storeContent.replace(
            /Release v[0-9.]+ —/g,
            `Release v${nextVersion} —`
        );
        fs.writeFileSync(STORE_PATH, storeContent, 'utf8');
        console.log(`  ✓ Updated CHROMEWEBSTORE.md -> Version ${nextVersion}`);
    }

    return nextVersion;
}

if (require.main === module) {
    main();
}

module.exports = { calculateNextVersion, main };
