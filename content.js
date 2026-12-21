// Content script injected into Studocu & Scribd document pages
// Creates a floating "Tải PDF HD" button and initializes domain-specific cleaners

// =========================================================================
// DocCleaner Phase 2 - Metadata Extraction & In-Page Engine
// =========================================================================

const REPORT_BUG_BASE_URL = 'https://khanhnkq.github.io/DocCleaner/report.html';

function detectReportSite(urlOrHost) {
    const raw = (urlOrHost || (typeof window !== 'undefined' && window.location ? window.location.hostname : '') || '').toLowerCase();
    if (raw.includes('studocu.com') || raw.includes('studocu.vn')) return 'studocu';
    if (raw.includes('scribd.com')) return 'scribd';
    return 'other';
}

function normalizeReportLang(lang) {
    if (typeof window !== 'undefined' && typeof window.normalizeLang === 'function') {
        return window.normalizeLang(lang);
    }
    if (typeof normalizeLang === 'function') {
        return normalizeLang(lang);
    }
    if (!lang || typeof lang !== 'string') return 'en';
    const clean = lang.toLowerCase().trim().replace(/_/g, '-');
    if (clean === 'vn' || clean.startsWith('vn-')) return 'vi';
    if (['en', 'vi', 'es', 'fr'].includes(clean)) return clean;
    const primary = clean.split('-')[0];
    return ['en', 'vi', 'es', 'fr'].includes(primary) ? primary : 'en';
}

function detectPageBlurred(site, doc) {
    const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
    const resolvedSite = site || detectReportSite();
    if (!targetDoc) return 'no';

    try {
        if (resolvedSite === 'studocu') {
            const nextDataEl = targetDoc.getElementById
                ? targetDoc.getElementById('__NEXT_DATA__')
                : (targetDoc.querySelector ? targetDoc.querySelector('#__NEXT_DATA__') : null);
            if (nextDataEl && nextDataEl.textContent) {
                try {
                    const parsed = JSON.parse(nextDataEl.textContent);
                    if (
                        parsed?.props?.pageProps?.documentAccess?.hasBlurredPages === true ||
                        parsed?.props?.pageProps?.document?.hasBlurredPages === true
                    ) {
                        return 'yes';
                    }
                } catch (e) {}
            }
            if (targetDoc.querySelector && targetDoc.querySelector('[class*="blurredImageWrapper"]')) {
                return 'yes';
            }
            const bodyText = targetDoc.body ? (targetDoc.body.innerText || targetDoc.body.textContent || '') : '';
            if (/out of focus|Become Premium/i.test(bodyText)) {
                return 'yes';
            }
        } else if (resolvedSite === 'scribd') {
            if (targetDoc.querySelector && targetDoc.querySelector('.blurred_page, .page_missing_explanation')) {
                return 'yes';
            }
        }
    } catch (e) {}

    return 'no';
}

function getReportTelemetryClient() {
    try {
        if (typeof window !== 'undefined' && window.DocCleanerReportTelemetry) return window.DocCleanerReportTelemetry;
        if (typeof globalThis !== 'undefined' && globalThis.DocCleanerReportTelemetry) return globalThis.DocCleanerReportTelemetry;
    } catch (e) {}
    return null;
}

function hasSidInUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    try {
        const parsed = new URL(rawUrl.trim());
        let found = false;
        parsed.searchParams.forEach((value, key) => {
            if (key.toLowerCase() === 'sid') found = true;
        });
        return found;
    } catch (e) {
        return /[?&]sid=/i.test(rawUrl);
    }
}

function collectReportDiagnostics(opts = {}) {
    let totalPages = null;
    let blurredPages = null;
    let residualOverlay = false;
    let cleanReaderOpen = false;
    try {
        const doc = typeof document !== 'undefined' ? document : null;
        if (doc && typeof doc.querySelectorAll === 'function') {
            // Detect if on Scribd
            const hostname = typeof location !== 'undefined' && location.hostname ? location.hostname : '';
            const isScribd = (opts && opts.site === 'scribd') || /scribd\.com$/i.test(hostname);
            
            if (isScribd) {
                // Scribd page counting: .outer_page first, fallback to .document_page
                const outerPages = doc.querySelectorAll('.outer_page');
                totalPages = outerPages.length || doc.querySelectorAll('.document_page').length;
                
                // Scribd blur counting: deduplicate nested .blurred_page, .page_missing_explanation
                const blurCandidates = doc.querySelectorAll('.blurred_page, .page_missing_explanation');
                let blurCount = 0;
                for (let i = 0; i < blurCandidates.length; i++) {
                    const candidate = blurCandidates[i];
                    let hasAncestorMatch = false;
                    let parent = candidate.parentElement;
                    while (parent) {
                        if (parent.classList && (parent.classList.contains('blurred_page') || parent.classList.contains('page_missing_explanation'))) {
                            hasAncestorMatch = true;
                            break;
                        }
                        parent = parent.parentElement;
                    }
                    if (!hasAncestorMatch) blurCount++;
                }
                blurredPages = blurCount;
            } else {
                // Studocu page counting (default)
                totalPages = typeof opts.totalPages === 'number' ? opts.totalPages : doc.querySelectorAll('.pf').length;
                const blurredImgs = doc.querySelectorAll('img[src*="/html/pages/blurred/"]');
                blurredPages = blurredImgs ? blurredImgs.length : 0;
            }
            
            // Check for visible residual overlays (not hidden with data-dc-hidden="1")
            const overlaySelectors = [
                '[class*="premiumBannerWrapper"]', '[class*="mobilePremiumBannerWrapper"]',
                '[class*="illustrationBannerWrapper"]', '[class*="blobContainer"]',
                '[class*="topFloatingComponent"]', '[class*="inlineBannerWrapper"]',
                '[class*="previewBanner"]',
                '[class^="adWrapper"]', '[class*=" adWrapper"]', '[class*="_adWrapper"]', '[class*="-adWrapper"]',
                '[class^="adSlot"]', '[class*=" adSlot"]', '[class*="_adSlot"]', '[class*="-adSlot"]'
            ];
            const potentialOverlays = doc.querySelectorAll(overlaySelectors.join(', '));
            for (let i = 0; i < potentialOverlays.length; i++) {
                const el = potentialOverlays[i];
                // Check if element or any ancestor has data-dc-hidden="1"
                let isHidden = false;
                let current = el;
                while (current && current.nodeType === 1) {
                    if (current.getAttribute('data-dc-hidden') === '1') {
                        isHidden = true;
                        break;
                    }
                    current = current.parentElement;
                }
                if (!isHidden) {
                    // Check actual visibility if getComputedStyle is available
                    let isVisible = true;
                    const hasComputedStyle = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function';
                    if (hasComputedStyle) {
                        try {
                            const style = window.getComputedStyle(el);
                            if (style.display === 'none' || style.visibility === 'hidden') {
                                isVisible = false;
                            }
                            const opacity = parseFloat(style.opacity);
                            if (!isNaN(opacity) && opacity === 0) {
                                isVisible = false;
                            }
                        } catch (e) {}
                    }
                    const hasBoundingRect = typeof el.getBoundingClientRect === 'function';
                    if (isVisible && hasBoundingRect) {
                        try {
                            const rect = el.getBoundingClientRect();
                            // Only check dimensions if rect has real values (not all zeros from mock)
                            if (hasComputedStyle && rect.width === 0 && rect.height === 0) {
                                isVisible = false;
                            }
                        } catch (e) {}
                    }
                    if (isVisible) {
                        residualOverlay = true;
                        break;
                    }
                }
            }
        }
        if (doc && typeof doc.getElementById === 'function') {
            cleanReaderOpen = Boolean(doc.getElementById('clean-viewer-container'));
        }
    } catch (e) {}

    const pageUrl = opts.pageUrl !== undefined
        ? opts.pageUrl
        : (typeof location !== 'undefined' && location.href ? location.href : '');
    const rawHasSid = opts.hasSid !== undefined ? opts.hasSid : (hasSidInUrl(pageUrl) ? '1' : '0');
    const hasSid = (rawHasSid === '1' || rawHasSid === true)
        ? '1'
        : ((rawHasSid === '0' || rawHasSid === false) ? '0' : 'unknown');

    let navType = 'unknown';
    try {
        if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
            const entries = performance.getEntriesByType('navigation');
            if (entries && entries[0] && typeof entries[0].type === 'string') {
                navType = entries[0].type;
            }
        }
    } catch (e) {}

    let extVersion = 'unknown';
    try {
        if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
            extVersion = chrome.runtime.getManifest().version || 'unknown';
        }
    } catch (e) {}

    const telemetry = getReportTelemetryClient();
    const browser = telemetry && typeof telemetry.detectBrowserFamily === 'function'
        ? telemetry.detectBrowserFamily(typeof navigator !== 'undefined' ? navigator.userAgent : '')
        : 'other';

    const flags = [];
    const addFlag = (flag) => {
        if (typeof flag === 'string' && flags.indexOf(flag) === -1) flags.push(flag);
    };
    if (opts.shield === 'off' || opts.shield === false) addFlag('cookie_shield_off');
    if (opts.blurred === 'yes' || opts.blurred === true) addFlag('has_blurred_access');
    if (typeof blurredPages === 'number' && blurredPages > 0) addFlag('blurred_assets_detected');
    if (residualOverlay) addFlag('residual_overlay');
    if (cleanReaderOpen || opts.cleanReaderOpen === true) addFlag('clean_reader_open');
    if (opts.sidReloadCooldown) addFlag('sid_reload_cooldown');
    if (Array.isArray(opts.flags)) opts.flags.forEach(addFlag);

    return {
        extVersion,
        hasSid,
        totalPages,
        blurredPages,
        navType,
        browser,
        flags
    };
}

function buildReportBugUrl(opts = {}) {
    const rawUrlInput = opts.url !== undefined
        ? opts.url
        : (typeof window !== 'undefined' && window.location ? window.location.href : '');

    let version = opts.v || '';
    if (!version) {
        try {
            if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
                version = chrome.runtime.getManifest().version || '';
            }
        } catch (e) {}
    }
    version = version || '2.1.2';

    const site = opts.site || detectReportSite(rawUrlInput || (typeof window !== 'undefined' && window.location ? window.location.hostname : ''));
    const safeSite = ['studocu', 'scribd', 'other'].includes(site) ? site : 'other';
    const shieldState = (opts.shield === 'off' || opts.shield === false) ? 'off' : 'on';
    const blurred = opts.blurred !== undefined
        ? ((opts.blurred === 'yes' || opts.blurred === true) ? 'yes' : 'no')
        : detectPageBlurred(site);

    const diagnostics = opts.diagnostics || collectReportDiagnostics({
        pageUrl: rawUrlInput,
        shield: shieldState,
        blurred,
        cleanReaderOpen: opts.cleanReaderOpen === true
    });

    const telemetry = getReportTelemetryClient();
    let reportUrl = REPORT_BUG_BASE_URL;
    if (telemetry && typeof telemetry.buildReportPageUrl === 'function') {
        reportUrl = telemetry.buildReportPageUrl({
            baseReportUrl: REPORT_BUG_BASE_URL,
            pageUrl: rawUrlInput,
            extVersion: version,
            diagnostics
        });
    }

    const params = new URL(reportUrl).searchParams;
    params.set('site', safeSite);
    params.set('lang', normalizeReportLang(opts.lang || 'en'));
    params.set('shield', shieldState);
    params.set('blurred', blurred);
    params.set('source', ['fab', 'reader_bar', 'popup'].includes(opts.source) ? opts.source : 'fab');

    const baseUrl = new URL(reportUrl);
    return `${baseUrl.origin}${baseUrl.pathname}?${params.toString()}`;
}

async function openReportBugPage(source = 'fab', extraOpts = {}) {
    let lang = extraOpts.lang || 'en';
    let shield = extraOpts.shield;

    try {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
            const stored = await chrome.storage.local.get(['lang', 'dc_cookie_shield']);
            if (!extraOpts.lang && stored && stored.lang) {
                lang = stored.lang;
            }
            if (shield === undefined) {
                shield = stored && stored.dc_cookie_shield === false ? 'off' : 'on';
            }
        }
    } catch (e) {}

    const site = extraOpts.site || detectReportSite();
    const shieldState = shield === undefined ? 'on' : shield;
    const blurred = extraOpts.blurred !== undefined ? extraOpts.blurred : detectPageBlurred(site);
    const pageUrl = extraOpts.url !== undefined
        ? extraOpts.url
        : (typeof window !== 'undefined' && window.location ? window.location.href : '');
    const diagnostics = extraOpts.diagnostics || collectReportDiagnostics({
        pageUrl,
        shield: shieldState,
        blurred,
        cleanReaderOpen: extraOpts.cleanReaderOpen === true || source === 'reader_bar'
    });
    const reportUrl = buildReportBugUrl({
        v: extraOpts.v,
        site,
        url: pageUrl,
        lang,
        shield: shieldState,
        blurred,
        source,
        diagnostics
    });

    if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(reportUrl, '_blank', 'noopener,noreferrer');
    }
    return reportUrl;
}

/**
 * Deterministic 32-bit hash function (DJB2 variant)
 */
function computeDeterministicHash(str) {
    let hash = 0;
    if (!str || typeof str !== 'string') return '0';
    for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0; // Convert to 32-bit integer
    }
    return Math.abs(hash).toString(16);
}

/**
 * Normalizes document title using centralized i18n sanitizer or fallback regex
 */
function cleanDocTitle(rawTitle, platform) {
    if (!rawTitle) return '';
    let title = String(rawTitle).trim();
    if (typeof window !== 'undefined' && typeof window.sanitizeTitle === 'function') {
        title = window.sanitizeTitle(title);
    } else if (typeof sanitizeTitle === 'function') {
        title = sanitizeTitle(title);
    } else {
        if (platform === 'scribd') {
            title = title.replace(/\s*\|\s*Scribd.*$/i, '').trim();
        } else {
            title = title.replace(/\s*-\s*Studocu.*$/i, '').trim();
        }
    }
    return title;
}

/**
 * Normalizes canonical URL (strips query parameters, hash anchors, and trailing slashes)
 */
function getCanonicalUrl() {
    const loc = (typeof window !== 'undefined' && window.location) ? window.location : (typeof location !== 'undefined' ? location : null);
    if (!loc) return '';
    let url = '';
    if (loc.origin && loc.pathname) {
        const cleanPath = loc.pathname.replace(/\/+$/, '') || '/';
        url = loc.origin + cleanPath;
    } else if (loc.href) {
        url = loc.href.split('?')[0].split('#')[0];
    }
    if (!url) return '';
    return url.replace(/(?<!^https?:\/\/[^\/]+)\/+$/, '');
}

/**
 * Extracts document metadata for Studocu & Scribd
 * Conforms strictly to DocCleanerDocument interface
 * @param {string} [platform] - 'studocu' or 'scribd'
 * @returns {Object} DocCleanerDocument
 */
function extractPageMetadata(platform) {
    const loc = (typeof window !== 'undefined' && window.location) ? window.location : (typeof location !== 'undefined' ? location : null);
    const hostname = (loc && loc.hostname) ? loc.hostname.toLowerCase() : '';
    const resolvedPlatform = platform || (hostname.includes('scribd.com') ? 'scribd' : 'studocu');

    const canonicalUrl = getCanonicalUrl();
    let title = '';
    let pageCount = 0;

    const doc = (typeof document !== 'undefined') ? document : null;

    if (resolvedPlatform === 'studocu') {
        // Studocu Title extraction hierarchy:
        // 1. h1[data-qa="document-title"]
        // 2. meta[property="og:title"]
        // 3. __NEXT_DATA__
        // 4. document.title fallback
        const h1 = doc && doc.querySelector ? doc.querySelector('h1[data-qa="document-title"]') : null;
        if (h1 && (h1.innerText || h1.textContent)) {
            title = h1.innerText || h1.textContent;
        } else {
            const ogMeta = doc && doc.querySelector ? doc.querySelector('meta[property="og:title"]') : null;
            const ogContent = ogMeta ? (ogMeta.getAttribute('content') || ogMeta.content) : null;
            if (ogContent) {
                title = ogContent;
            } else {
                let nextTitle = '';
                const nextScript = doc ? (doc.getElementById ? doc.getElementById('__NEXT_DATA__') : (doc.querySelector ? doc.querySelector('#__NEXT_DATA__') : null)) : null;
                if (nextScript && nextScript.textContent) {
                    try {
                        const parsed = JSON.parse(nextScript.textContent);
                        nextTitle = parsed?.props?.pageProps?.document?.title || '';
                    } catch (e) {}
                }
                if (nextTitle) {
                    title = nextTitle;
                } else if (doc && doc.title) {
                    title = doc.title;
                }
            }
        }

        // Studocu Page count hierarchy:
        // 1. document.querySelectorAll('.pf, div[data-page-index]').length
        // 2. meta[name="doc:page_count"]
        // 3. __NEXT_DATA__
        // 4. Fallback 0
        const pageNodes = doc && doc.querySelectorAll ? doc.querySelectorAll('.pf, div[data-page-index]') : [];
        if (pageNodes && pageNodes.length > 0) {
            pageCount = pageNodes.length;
        } else {
            const metaCountEl = doc && doc.querySelector ? doc.querySelector('meta[name="doc:page_count"]') : null;
            const metaCount = metaCountEl ? (metaCountEl.getAttribute('content') || metaCountEl.content) : null;
            const parsedCount = metaCount ? parseInt(metaCount, 10) : NaN;
            if (!isNaN(parsedCount) && parsedCount > 0) {
                pageCount = parsedCount;
            } else {
                const nextScript = doc ? (doc.getElementById ? doc.getElementById('__NEXT_DATA__') : (doc.querySelector ? doc.querySelector('#__NEXT_DATA__') : null)) : null;
                if (nextScript && nextScript.textContent) {
                    try {
                        const parsed = JSON.parse(nextScript.textContent);
                        const pages = parsed?.props?.pageProps?.documentAccess?.signedQueryParams?.pages;
                        if (Array.isArray(pages) && pages.length > 0) {
                            pageCount = pages.length;
                        } else if (typeof parsed?.props?.pageProps?.document?.pagesCount === 'number') {
                            pageCount = parsed.props.pageProps.document.pagesCount;
                        }
                    } catch (e) {}
                }
            }
        }
    } else {
        // Scribd Title extraction hierarchy:
        // 1. .document_title, [class*="DocumentTitle"]
        // 2. meta[property="og:title"]
        // 3. h1
        // 4. document.title fallback
        const docTitleEl = doc && doc.querySelector ? doc.querySelector('.document_title, [class*="DocumentTitle"]') : null;
        if (docTitleEl && (docTitleEl.innerText || docTitleEl.textContent)) {
            title = docTitleEl.innerText || docTitleEl.textContent;
        } else {
            const ogMeta = doc && doc.querySelector ? doc.querySelector('meta[property="og:title"]') : null;
            const ogContent = ogMeta ? (ogMeta.getAttribute('content') || ogMeta.content) : null;
            if (ogContent) {
                title = ogContent;
            } else {
                const h1 = doc && doc.querySelector ? doc.querySelector('h1') : null;
                if (h1 && (h1.innerText || h1.textContent)) {
                    title = h1.innerText || h1.textContent;
                } else if (doc && doc.title) {
                    title = doc.title;
                }
            }
        }

        // Scribd Page count hierarchy:
        // 1. .page_counter, [class*="page_counter"] regex /of\s+(\d+)/i
        // 2. .outer_page, .document_page length
        // 3. Fallback 0
        const counterEl = doc && doc.querySelector ? doc.querySelector('.page_counter, [class*="page_counter"]') : null;
        if (counterEl) {
            const txt = counterEl.innerText || counterEl.textContent || '';
            const m = txt.match(/of\s+(\d+)/i);
            if (m && m[1]) {
                const parsed = parseInt(m[1], 10);
                if (!isNaN(parsed) && parsed > 0) pageCount = parsed;
            }
        }
        if (pageCount === 0) {
            const pages = doc && doc.querySelectorAll ? doc.querySelectorAll('.outer_page, .document_page') : [];
            if (pages && pages.length > 0) {
                pageCount = pages.length;
            }
        }
    }

    const sanitizedTitle = cleanDocTitle(title, resolvedPlatform);
    const prefix = resolvedPlatform === 'scribd' ? 'scr_' : 'stu_';
    const id = `${prefix}${computeDeterministicHash(canonicalUrl)}`;

    return {
        id,
        title: sanitizedTitle,
        canonicalUrl,
        platform: resolvedPlatform,
        pageCount: pageCount || 0,
        lastOpenedAt: Date.now(),
        isStarred: false
    };
}

/**
 * SPA Route Navigation Observer
 * Intercepts pushState, replaceState, popstate, and SPA_ROUTE_CHANGED messages
 * Debounces callbacks by 400ms for React hydration
 */
let spaTimer = null;
const spaListeners = [];

function triggerSpaDebounced(url) {
    if (spaTimer) {
        clearTimeout(spaTimer);
    }
    spaTimer = setTimeout(() => {
        spaTimer = null;
        const currentUrl = url || (typeof window !== 'undefined' && window.location ? window.location.href : '');
        for (const cb of spaListeners) {
            try {
                cb(currentUrl);
            } catch (err) {
                console.error('[DocCleaner] SPA navigation callback error:', err);
            }
        }
    }, 400);
}

function observeSpaNavigation(callback) {
    if (typeof callback !== 'function') return;
    spaListeners.push(callback);

    const win = typeof window !== 'undefined' ? window : null;
    const hist = win ? win.history : (typeof history !== 'undefined' ? history : null);

    if (hist && !hist.__dc_wrapped) {
        hist.__dc_wrapped = true;
        const origPush = hist.pushState;
        if (typeof origPush === 'function') {
            hist.pushState = function (...args) {
                const ret = origPush.apply(this, args);
                triggerSpaDebounced(args[2]);
                return ret;
            };
        }
        const origReplace = hist.replaceState;
        if (typeof origReplace === 'function') {
            hist.replaceState = function (...args) {
                const ret = origReplace.apply(this, args);
                triggerSpaDebounced(args[2]);
                return ret;
            };
        }
    }

    if (win && !win.__dc_popstate_attached && typeof win.addEventListener === 'function') {
        win.__dc_popstate_attached = true;
        win.addEventListener('popstate', () => {
            triggerSpaDebounced();
        });
    }

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage && !chrome.runtime.__dc_spa_listener) {
        const hostname = (typeof window !== 'undefined' && window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
        if (!hostname.includes('scribd.com')) {
            chrome.runtime.__dc_spa_listener = true;
            chrome.runtime.onMessage.addListener((msg) => {
                if (msg && msg.action === 'SPA_ROUTE_CHANGED') {
                    const currentHost = (typeof window !== 'undefined' && window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
                    if (currentHost.includes('scribd.com')) {
                        return;
                    }
                    triggerSpaDebounced(msg.url);
                }
            });
        }
    }
}

/**
 * Displays a 3-second floating toast #dc-study-toast (Disabled per user request)
 */
async function showStudyShelfToast() {
    // Disabled per user request (no toast spam on document load / reload)
}

/**
 * Checks if the current page URL represents a valid Studocu or Scribd document
 */
function isDocumentUrl(platform) {
    const loc = (typeof window !== 'undefined' && window.location) ? window.location : (typeof location !== 'undefined' ? location : null);
    const href = loc ? (loc.href || loc.pathname || '') : '';
    const doc = (typeof document !== 'undefined') ? document : null;
    if (platform === 'scribd' || href.includes('scribd.com')) {
        return href.includes('/document/') || href.includes('/doc/') || Boolean(doc && doc.querySelector && doc.querySelector('.document_title, [class*="DocumentTitle"], .outer_page, .document_page'));
    }
    return href.includes('/document/') || Boolean(doc && doc.querySelector && doc.querySelector('h1[data-qa="document-title"], .pf, div[data-page-index]'));
}

let lastRecordedCanonicalUrl = '';

/**
 * Extracts metadata, dispatches RECORD_RECENT_DOC to background, and displays #dc-study-toast
 */
function autoRecordDocument(platform) {
    try {
        const hostname = (typeof window !== 'undefined' && window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
        if (hostname.includes('scribd.com')) {
            // Leave Scribd auto-recording exclusively to scribd_handler.js
            return;
        }
        if (!isDocumentUrl(platform)) return;
        const metadata = extractPageMetadata(platform);
        if (!metadata || !metadata.title || !metadata.canonicalUrl) return;

        if (lastRecordedCanonicalUrl === metadata.canonicalUrl) {
            return;
        }
        lastRecordedCanonicalUrl = metadata.canonicalUrl;

        if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
            chrome.runtime.sendMessage({ action: 'RECORD_RECENT_DOC', doc: metadata }, () => {
                if (chrome.runtime.lastError) {}
            });
        }
    } catch (err) {
        console.warn('[DocCleaner] autoRecordDocument error:', err);
    }
}

// Memory Purge Listener for PURGE_TRANSIENT_MEMORY
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    const hostname = (typeof window !== 'undefined' && window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
    if (!hostname.includes('scribd.com')) {
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            if (message && message.action === 'PURGE_TRANSIENT_MEMORY') {
                const currentHost = (typeof window !== 'undefined' && window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
                if (currentHost.includes('scribd.com')) {
                    return;
                }
                if (typeof revokeStudocuObjectUrls === 'function') {
                    revokeStudocuObjectUrls();
                }
                const container = document.getElementById('clean-viewer-container');
                const bar = document.getElementById('doccleaner-reader-bar');
                if (container) container.remove();
                if (bar) bar.remove();
                if (typeof cleanupStudocuReaderMode === 'function') {
                    cleanupStudocuReaderMode();
                }
                if (typeof sendResponse === 'function') {
                    sendResponse({ status: 'PURGED' });
                }
                return true;
            }
        });
    }
}

// ==========================================================================
// STUDOCU HELPER UTILITIES (SPA __NEXT_DATA__, Page Numbers, Image Resolution, Banner Cleanup)
// ==========================================================================

function extractStudocuDocIdFromUrl(url) {
    const raw = url || (typeof window !== 'undefined' && window.location ? window.location.href : '');
    if (!raw || typeof raw !== 'string') return null;
    try {
        const parsed = new URL(raw, 'https://www.studocu.com');
        const match = parsed.pathname.match(/\/document\/(?:[^/]+\/)*(\d+)\/?$/i);
        return match ? match[1] : null;
    } catch (e) {
        const clean = raw.split('?')[0].split('#')[0];
        const match = clean.match(/\/document\/(?:[^/]+\/)*(\d+)\/?$/i);
        return match ? match[1] : null;
    }
}

function parseNextDataFromHtml(html) {
    if (!html || typeof html !== 'string') return null;
    const match = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!match || !match[1]) return null;
    try {
        return JSON.parse(match[1]);
    } catch (e) {
        return null;
    }
}

async function resolveFreshStudocuDocumentAccess(options = {}) {
    const doc = options.document || (typeof document !== 'undefined' ? document : null);
    const loc = options.location || (typeof window !== 'undefined' && window.location ? window.location : (typeof location !== 'undefined' ? location : null));
    const fetchFn = options.fetch || (typeof fetch === 'function' ? fetch : null);
    const currentHref = (loc && loc.href) || '';
    const urlDocId = extractStudocuDocIdFromUrl(currentHref);

    let localAccess = null;
    let localDocId = null;

    try {
        const nextDataEl = doc && doc.querySelector ? doc.querySelector('#__NEXT_DATA__') : null;
        if (nextDataEl && nextDataEl.textContent) {
            const nd = JSON.parse(nextDataEl.textContent);
            localDocId = nd?.props?.pageProps?.document?.id;
            localAccess = nd?.props?.pageProps?.documentAccess || null;
        }
    } catch (e) {}

    const idMatches = !urlDocId || (localDocId !== undefined && localDocId !== null && String(localDocId) === String(urlDocId));
    if (localAccess && idMatches) {
        return localAccess;
    }

    if (fetchFn && currentHref) {
        try {
            const res = await fetchFn(currentHref, { credentials: 'omit' });
            if (res && res.ok) {
                const html = await res.text();
                const freshNd = parseNextDataFromHtml(html);
                const freshAccess = freshNd?.props?.pageProps?.documentAccess || null;
                const freshDocId = freshNd?.props?.pageProps?.document?.id;
                const freshIdMatches = !urlDocId || freshDocId === undefined || freshDocId === null || String(freshDocId) === String(urlDocId);
                if (freshAccess && freshIdMatches) {
                    return freshAccess;
                }
            }
        } catch (e) {}
    }

    return idMatches ? localAccess : null;
}

function buildStudocuImagePattern(documentAccess, doc) {
    let baseDocPath = '';
    let bgParam = '';
    let blurParam = '';
    const pageParams = {};
    let hasTextLayer = false;

    if (documentAccess && typeof documentAccess === 'object') {
        if (documentAccess.objectKey) {
            baseDocPath = 'https://doc-assets.studocu.com/' + documentAccess.objectKey;
        }
        const sp = documentAccess.signedQueryParams || {};
        bgParam = (typeof sp.png === 'string' && sp.png) || (typeof sp.global === 'string' && sp.global) || '';
        blurParam = (typeof sp.blurredPage === 'string' && sp.blurredPage) || (typeof sp.global === 'string' && sp.global) || '';
        if (Array.isArray(sp.pages)) {
            hasTextLayer = true;
            sp.pages.forEach(pg => {
                if (pg && pg.pageNumber && typeof pg.signedQueryParams === 'string') {
                    pageParams[pg.pageNumber] = pg.signedQueryParams;
                }
            });
        }
    }

    const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
    if ((!baseDocPath || !bgParam) && targetDoc && targetDoc.querySelectorAll) {
        const imgs = targetDoc.querySelectorAll('img');
        for (const img of imgs) {
            const s = (img.getAttribute && img.getAttribute('src')) || img.src || (img.dataset ? img.dataset.src : '') || '';
            if (s.includes('doc-assets.studocu.com') && (s.includes('/html/bg') || s.includes('/html/pages/'))) {
                try {
                    const urlObj = new URL(s);
                    const sig = urlObj.search;
                    const m = s.match(/(https:\/\/doc-assets\.studocu\.com\/[^/]+)/);
                    if (m) {
                        if (!baseDocPath) baseDocPath = m[1];
                        if (s.includes('/html/bg') && !bgParam) bgParam = sig;
                        if (s.includes('/blurred/') && !blurParam) blurParam = sig;
                    }
                } catch (e) {}
            }
        }
    }

    if (baseDocPath && (bgParam || blurParam || Object.keys(pageParams).length > 0)) {
        return {
            baseDocPath,
            bgPrefix: baseDocPath + '/html/bg',
            bgSuffix: bgParam ? ('.png' + bgParam) : '',
            pagePrefix: baseDocPath + '/html/pages/page',
            blurPrefix: baseDocPath + '/html/pages/blurred/page',
            blurSuffix: blurParam ? ('.webp' + blurParam) : '',
            bgParam,
            blurParam,
            pageParams,
            hasTextLayer
        };
    }
    return null;
}

function resolveStudocuPageNumber(pageNode, fallbackIndex) {
    const fallback = (typeof fallbackIndex === 'number' && fallbackIndex >= 0) ? fallbackIndex + 1 : 1;
    if (!pageNode) return fallback;

    const getAttrWithAncestor = (attr) => {
        if (typeof pageNode.getAttribute === 'function') {
            const direct = pageNode.getAttribute(attr);
            if (direct !== null && direct !== '') return direct;
        }
        if (typeof pageNode.closest === 'function') {
            const anc = pageNode.closest(`[${attr}]`);
            if (anc && typeof anc.getAttribute === 'function') {
                const val = anc.getAttribute(attr);
                if (val !== null && val !== '') return val;
            }
        }
        return null;
    };

    const contentNumRaw = getAttrWithAncestor('data-page-content-number');
    if (contentNumRaw !== null) {
        const parsed = parseInt(contentNumRaw, 10);
        if (!isNaN(parsed) && parsed > 0) return parsed;
    }

    const pageIdxRaw = getAttrWithAncestor('data-page-index');
    if (pageIdxRaw !== null) {
        const parsed = parseInt(pageIdxRaw, 10);
        if (!isNaN(parsed) && parsed >= 0) return parsed + 1;
    }

    let pageNoEl = null;
    if (typeof pageNode.getAttribute === 'function' && pageNode.getAttribute('data-page-no')) {
        pageNoEl = pageNode;
    } else if (typeof pageNode.querySelector === 'function') {
        pageNoEl = pageNode.querySelector('.pf[data-page-no], [data-page-no]');
    }
    if (pageNoEl) {
        const raw = String(pageNoEl.getAttribute('data-page-no') || '').trim();
        if (/^[0-9a-f]+$/i.test(raw)) {
            if (/[a-f]/i.test(raw)) {
                const hexVal = parseInt(raw, 16);
                if (!isNaN(hexVal) && hexVal > 0) return hexVal;
            } else {
                const decVal = parseInt(raw, 10);
                const hexVal = parseInt(raw, 16);
                if (decVal === hexVal && decVal > 0) return decVal;
                const elId = (pageNoEl.id || (typeof pageNoEl.getAttribute === 'function' ? pageNoEl.getAttribute('id') : '') || '').toLowerCase();
                if ((typeof fallbackIndex === 'number' && hexVal === fallback) || elId === `pf${raw.toLowerCase()}`) {
                    if (!isNaN(hexVal) && hexVal > 0) return hexVal;
                }
                if (!isNaN(decVal) && decVal > 0) return decVal;
            }
        }
    }

    return fallback;
}

function resolveStudocuPageImageUrl({ clone, imgEl, pageNum, hasText, pattern } = {}) {
    const existingSrc = (imgEl && (
        (typeof imgEl.getAttribute === 'function' && imgEl.getAttribute('src')) ||
        imgEl.src ||
        (imgEl.dataset && imgEl.dataset.src) ||
        (typeof imgEl.getAttribute === 'function' && imgEl.getAttribute('data-src'))
    )) || '';

    if (
        existingSrc &&
        existingSrc.startsWith('http') &&
        existingSrc.includes('doc-assets.studocu.com') &&
        !existingSrc.includes('/blurred/')
    ) {
        return existingSrc;
    }

    const isBlurred = Boolean(
        (existingSrc && existingSrc.includes('/blurred/')) ||
        (clone && typeof clone.querySelector === 'function' && clone.querySelector('[class*="blurredImageWrapper"], [class*="blurred"]')) ||
        (clone && typeof clone.matches === 'function' && clone.matches('[class*="blurredImageWrapper"], [class*="blurred"]'))
    );

    const hexPage = (typeof pageNum === 'number' && pageNum > 0) ? pageNum.toString(16) : '1';

    if ((hasText || !isBlurred) && pattern && pattern.bgPrefix && pattern.bgSuffix) {
        return `${pattern.bgPrefix}${hexPage}${pattern.bgSuffix}`;
    }

    if (pattern && pattern.pagePrefix && pattern.pageParams && pattern.pageParams[pageNum]) {
        return `${pattern.pagePrefix}${pageNum}.webp${pattern.pageParams[pageNum]}`;
    }

    if (pattern && pattern.bgPrefix && pattern.bgSuffix) {
        return `${pattern.bgPrefix}${hexPage}${pattern.bgSuffix}`;
    }

    if (pattern && pattern.blurPrefix && pattern.blurSuffix) {
        return `${pattern.blurPrefix}${pageNum}${pattern.blurSuffix}`;
    }

    if (existingSrc && existingSrc.startsWith('http')) {
        return existingSrc;
    }

    return '';
}

function getStudocuFallbackImageUrls(failedUrl, pageNum, pattern) {
    const fallbacks = [];
    if (!failedUrl || typeof failedUrl !== 'string' || !failedUrl.includes('doc-assets.studocu.com')) {
        return fallbacks;
    }
    if (!pattern) return fallbacks;
    const validPageNum = (typeof pageNum === 'number' && pageNum > 0) ? pageNum : null;
    const hexPage = validPageNum ? validPageNum.toString(16) : null;

    if (pattern.bgPrefix && pattern.bgSuffix && hexPage) {
        const bgUrl = `${pattern.bgPrefix}${hexPage}${pattern.bgSuffix}`;
        if (failedUrl !== bgUrl && !(failedUrl && failedUrl.includes('/html/bg'))) {
            fallbacks.push(bgUrl);
        }
    }

    if (pattern.blurPrefix && pattern.blurSuffix && validPageNum) {
        const blurUrl = `${pattern.blurPrefix}${validPageNum}${pattern.blurSuffix}`;
        if (failedUrl !== blurUrl) {
            fallbacks.push(blurUrl);
        }
    }

    return fallbacks;
}

function isInsideHydrationProtectedRoot(el) {
    if (!el) return false;
    try {
        if (typeof el.closest === 'function' && el.closest('#__next, #main-wrapper')) return true;
        let node = el.parentElement;
        while (node) {
            if (node.id === '__next' || node.id === 'main-wrapper') return true;
            node = node.parentElement;
        }
    } catch (e) {}
    return false;
}

function hideElementNonDestructively(el) {
    if (!el) return;
    try {
        el.setAttribute('data-dc-hidden', '1');
    } catch (e) {}
}

function suppressElementForHydration(el) {
    if (!el) return;
    if (isInsideHydrationProtectedRoot(el)) {
        hideElementNonDestructively(el);
        return;
    }
    try {
        el.remove();
    } catch (e) {
        hideElementNonDestructively(el);
    }
}

function stripStudocuPaywallBanners(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const CORE_CONTENT_SELECTOR = '.pf, .pc, .page-content, .t, img.bi, img[src*="doc-assets.studocu.com"]';
    const isProtected = (el) => {
        if (!el || el === root) return true;
        if (typeof el.matches === 'function' && el.matches('.pf, .pc, .page-content, .t, img.bi, img[src*="doc-assets.studocu.com"], img[src*="doc-assets.studocu.vn"]')) {
            return true;
        }
        if (typeof el.querySelector === 'function' && el.querySelector(CORE_CONTENT_SELECTOR)) {
            return true;
        }
        return false;
    };

    const bannerSelectors = [
        '.download-button-1',
        '.github-button',
        '[data-studocuhack]',
        '.banner-wrapper',
        '[class*="inlineBannerWrapper"]',
        '[class*="previewBanner"]',
        '[class*="paywall-overlay"]',
        '[class*="PaywallOverlay"]',
        '[class*="paywall_overlay"]',
        '[class*="mobilePremiumBannerWrapper"]',
        '[class*="premiumBannerWrapper"]',
        '[class*="PremiumBannerWrapper"]',
        '[class*="illustrationBannerWrapper"]',
        '[class*="topFloatingComponent"]',
        '[class*="blobContainer"]',
        '[data-dc-hidden="1"]'
    ].join(', ');

    root.querySelectorAll(bannerSelectors).forEach(el => {
        if (!isProtected(el)) {
            suppressElementForHydration(el);
        }
    });

    const paywallTextPattern = /Why is this page out of focus\??|Become Premium/i;
    root.querySelectorAll('div, section, aside').forEach(el => {
        if (isProtected(el)) return;
        const text = (el.innerText || el.textContent || '').trim();
        if (text && paywallTextPattern.test(text)) {
            suppressElementForHydration(el);
        }
    });
}

let sidGuardRunning = false;

function getSidGuardApi() {
    if (typeof window !== 'undefined' && window.DocCleanerSidGuard) return window.DocCleanerSidGuard;
    if (typeof globalThis !== 'undefined' && globalThis.DocCleanerSidGuard) return globalThis.DocCleanerSidGuard;
    return null;
}

function buildRelativeCleanUrl(cleanUrl) {
    try {
        const parsed = new URL(cleanUrl, window.location.href);
        return parsed.pathname + parsed.search + parsed.hash;
    } catch (e) {
        return cleanUrl;
    }
}

function applySidRecovery(result, nativeReplaceState) {
    if (!result || !result.cleanUrl || !result.action || result.action === 'none') return;
    if (result.action === 'reload-clean') {
        if (typeof window !== 'undefined' && window.location && typeof window.location.replace === 'function') {
            window.location.replace(result.cleanUrl);
        }
        return;
    }
    if (result.action === 'clean-history' && typeof nativeReplaceState === 'function') {
        try {
            const historyObj = window.history;
            nativeReplaceState.call(historyObj, historyObj.state, '', buildRelativeCleanUrl(result.cleanUrl));
        } catch (e) {}
    }
}

function initSidGuard() {
    if (typeof window === 'undefined' || !window.location) return;
    const guard = getSidGuardApi();
    if (!guard || typeof guard.evaluateSidRecovery !== 'function') return;
    if (window.__dc_sid_guard_initialized) return;
    window.__dc_sid_guard_initialized = true;

    const historyObj = window.history;
    const nativePushState = historyObj && typeof historyObj.pushState === 'function'
        ? historyObj.pushState
        : null;
    const nativeReplaceState = historyObj && typeof historyObj.replaceState === 'function'
        ? historyObj.replaceState
        : null;

    let guardEnabled = false;
    let guardReady = false;
    let navDepth = 0;

    const applyShieldFlag = (value) => {
        guardEnabled = value !== false;
    };

    try {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged &&
            typeof chrome.storage.onChanged.addListener === 'function') {
            chrome.storage.onChanged.addListener((changes, areaName) => {
                if (areaName !== 'local' || !changes || !Object.prototype.hasOwnProperty.call(changes, 'dc_cookie_shield')) return;
                const change = changes.dc_cookie_shield;
                applyShieldFlag(change ? change.newValue : undefined);
            });
        }
    } catch (e) {}

    const runRecovery = (href) => {
        if (!guardReady || !guardEnabled || sidGuardRunning) return;
        if (!href || typeof guard.isStudocuDocumentUrl !== 'function' || !guard.isStudocuDocumentUrl(href)) return;
        if (typeof guard.stripSidFromUrl === 'function' && guard.stripSidFromUrl(href) === href) return;
        sidGuardRunning = true;
        try {
            const state = typeof guard.detectBlurredStudocuState === 'function'
                ? guard.detectBlurredStudocuState(document, href)
                : null;
            const result = guard.evaluateSidRecovery({ url: href, state: state, nowMs: Date.now() });
            applySidRecovery(result, nativeReplaceState);
        } catch (err) {
            console.warn('[DocCleaner] sid guard recovery error:', err);
        } finally {
            sidGuardRunning = false;
        }
    };

    const wrapHistoryMethod = (methodName, nativeMethod) => {
        historyObj[methodName] = function (...args) {
            const baseHref = (typeof window !== 'undefined' && window.location && window.location.href)
                ? window.location.href
                : '';
            let ret;
            navDepth++;
            try {
                ret = nativeMethod.apply(this, args);
            } finally {
                navDepth--;
            }
            if (navDepth > 0 || sidGuardRunning || !guardReady || !guardEnabled) return ret;
            let nextHref = '';
            try {
                const target = args && args[2] !== undefined && args[2] !== null ? String(args[2]) : baseHref;
                nextHref = new URL(target, baseHref || window.location.href).href;
            } catch (e) {
                nextHref = '';
            }
            if (nextHref) runRecovery(nextHref);
            return ret;
        };
    };

    if (historyObj && nativePushState) wrapHistoryMethod('pushState', nativePushState);
    if (historyObj && nativeReplaceState) wrapHistoryMethod('replaceState', nativeReplaceState);

    if (typeof window.addEventListener === 'function') {
        window.addEventListener('popstate', () => {
            runRecovery(window.location.href || '');
        });
        window.addEventListener('pageshow', (event) => {
            if (event && event.persisted) runRecovery(window.location.href || '');
        });
    }

    const finishInit = () => {
        guardReady = true;
        runRecovery(window.location.href || '');
    };

    try {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local &&
            typeof chrome.storage.local.get === 'function') {
            Promise.resolve(chrome.storage.local.get(['dc_cookie_shield'])).then((data) => {
                applyShieldFlag(data ? data.dc_cookie_shield : undefined);
                finishInit();
            }).catch(() => {
                applyShieldFlag(undefined);
                finishInit();
            });
        } else {
            applyShieldFlag(undefined);
            finishInit();
        }
    } catch (e) {
        applyShieldFlag(undefined);
        finishInit();
    }
}

// Global exports across browser window, sandbox context, and Node.js
if (typeof window !== 'undefined') {
    window.extractPageMetadata = extractPageMetadata;
    window.observeSpaNavigation = observeSpaNavigation;
    window.extractStudocuDocIdFromUrl = extractStudocuDocIdFromUrl;
    window.resolveFreshStudocuDocumentAccess = resolveFreshStudocuDocumentAccess;
    window.buildStudocuImagePattern = buildStudocuImagePattern;
    window.resolveStudocuPageNumber = resolveStudocuPageNumber;
    window.resolveStudocuPageImageUrl = resolveStudocuPageImageUrl;
    window.getStudocuFallbackImageUrls = getStudocuFallbackImageUrls;
    window.stripStudocuPaywallBanners = stripStudocuPaywallBanners;
    window.initSidGuard = initSidGuard;
    window.REPORT_BUG_BASE_URL = REPORT_BUG_BASE_URL;
    window.detectPageBlurred = detectPageBlurred;
    window.buildReportBugUrl = buildReportBugUrl;
    window.openReportBugPage = openReportBugPage;
    window.DocCleaner = window.DocCleaner || {};
    window.DocCleaner.extractPageMetadata = extractPageMetadata;
    window.DocCleaner.observeSpaNavigation = observeSpaNavigation;
    window.DocCleaner.autoRecordDocument = autoRecordDocument;
    window.DocCleaner.showStudyShelfToast = showStudyShelfToast;
    window.DocCleaner.extractStudocuDocIdFromUrl = extractStudocuDocIdFromUrl;
    window.DocCleaner.resolveFreshStudocuDocumentAccess = resolveFreshStudocuDocumentAccess;
    window.DocCleaner.buildStudocuImagePattern = buildStudocuImagePattern;
    window.DocCleaner.resolveStudocuPageNumber = resolveStudocuPageNumber;
    window.DocCleaner.resolveStudocuPageImageUrl = resolveStudocuPageImageUrl;
    window.DocCleaner.getStudocuFallbackImageUrls = getStudocuFallbackImageUrls;
    window.DocCleaner.stripStudocuPaywallBanners = stripStudocuPaywallBanners;
    window.DocCleaner.initSidGuard = initSidGuard;
    window.DocCleaner.detectPageBlurred = detectPageBlurred;
    window.DocCleaner.buildReportBugUrl = buildReportBugUrl;
    window.DocCleaner.openReportBugPage = openReportBugPage;
}
if (typeof globalThis !== 'undefined') {
    globalThis.extractPageMetadata = extractPageMetadata;
    globalThis.observeSpaNavigation = observeSpaNavigation;
    globalThis.extractStudocuDocIdFromUrl = extractStudocuDocIdFromUrl;
    globalThis.resolveFreshStudocuDocumentAccess = resolveFreshStudocuDocumentAccess;
    globalThis.buildStudocuImagePattern = buildStudocuImagePattern;
    globalThis.resolveStudocuPageNumber = resolveStudocuPageNumber;
    globalThis.resolveStudocuPageImageUrl = resolveStudocuPageImageUrl;
    globalThis.getStudocuFallbackImageUrls = getStudocuFallbackImageUrls;
    globalThis.stripStudocuPaywallBanners = stripStudocuPaywallBanners;
    globalThis.initSidGuard = initSidGuard;
    globalThis.REPORT_BUG_BASE_URL = REPORT_BUG_BASE_URL;
    globalThis.detectPageBlurred = detectPageBlurred;
    globalThis.buildReportBugUrl = buildReportBugUrl;
    globalThis.openReportBugPage = openReportBugPage;
}
if (typeof this !== 'undefined') {
    this.extractPageMetadata = extractPageMetadata;
    this.observeSpaNavigation = observeSpaNavigation;
    this.extractStudocuDocIdFromUrl = extractStudocuDocIdFromUrl;
    this.resolveFreshStudocuDocumentAccess = resolveFreshStudocuDocumentAccess;
    this.buildStudocuImagePattern = buildStudocuImagePattern;
    this.resolveStudocuPageNumber = resolveStudocuPageNumber;
    this.resolveStudocuPageImageUrl = resolveStudocuPageImageUrl;
    this.getStudocuFallbackImageUrls = getStudocuFallbackImageUrls;
    this.stripStudocuPaywallBanners = stripStudocuPaywallBanners;
    this.initSidGuard = initSidGuard;
    this.REPORT_BUG_BASE_URL = REPORT_BUG_BASE_URL;
    this.detectPageBlurred = detectPageBlurred;
    this.buildReportBugUrl = buildReportBugUrl;
    this.openReportBugPage = openReportBugPage;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        extractPageMetadata,
        observeSpaNavigation,
        autoRecordDocument,
        showStudyShelfToast,
        extractStudocuDocIdFromUrl,
        resolveFreshStudocuDocumentAccess,
        buildStudocuImagePattern,
        resolveStudocuPageNumber,
        resolveStudocuPageImageUrl,
        getStudocuFallbackImageUrls,
        stripStudocuPaywallBanners,
        initSidGuard,
        REPORT_BUG_BASE_URL,
        detectPageBlurred,
        buildReportBugUrl,
        openReportBugPage
    };
}

// Initialize sid URL hygiene/recovery BEFORE observeSpaNavigation wraps history.replaceState
initSidGuard();

// Auto-record document on initial page load (debounced 500ms after DOM ready)
if (typeof setTimeout !== 'undefined') {
    setTimeout(() => {
        const hostname = (typeof window !== 'undefined' && window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
        if (!hostname.includes('scribd.com')) {
            autoRecordDocument('studocu');
        }
    }, 500);
}

// Auto-record document on SPA route transitions
observeSpaNavigation(() => {
    const hostname = (typeof window !== 'undefined' && window.location && window.location.hostname) ? window.location.hostname.toLowerCase() : '';
    if (!hostname.includes('scribd.com')) {
        autoRecordDocument('studocu');
    }
});

(function initDocHelper() {
    // Prevent duplicate injection
    if (document.getElementById('studocu-fab-btn')) return;

    const hostname = window.location.hostname;
    const isScribd = hostname.includes('scribd.com');
    const isStudocu = hostname.includes('studocu.com') || hostname.includes('studocu.vn');

    // 1. Initialize Ad Blocker & Page Cleaners immediately
    if (isScribd && typeof window.initScribdAdBlocker === 'function') {
        window.initScribdAdBlocker();
    } else if (isStudocu) {
        initStudocuAdBlocker();
    }

    // 2. Inject styles for the floating action button (FAB) - Graphic Poster Theme
    const fabBadgeBg = isScribd ? '#58c474' : '#c6eb34';
    const brandName = isScribd ? 'Better Scribd · Free' : (isStudocu ? 'Better Studocu · Free' : 'DocCleaner');

    const fabStyle = document.createElement('style');
    fabStyle.id = 'studocu-fab-styles';
    fabStyle.textContent = `
        #studocu-fab-btn {
            position: fixed !important;
            bottom: 24px !important;
            right: 24px !important;
            z-index: 2147483647 !important;
            width: 44px !important;
            height: 44px !important;
            padding: 0 !important;
            background-color: ${fabBadgeBg} !important;
            color: #091b42 !important;
            border-radius: 12px !important;
            border: 1.5px solid #091b42 !important;
            cursor: pointer !important;
            box-shadow: none !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
            transition: transform 0.18s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.18s ease !important;
            user-select: none !important;
            outline: none !important;
        }

        #studocu-fab-btn:hover {
            transform: translateY(-2px) scale(1.06) !important;
            filter: brightness(0.96) !important;
        }

        #studocu-fab-btn:active {
            transform: scale(0.94) !important;
        }

        #studocu-fab-btn .fab-icon-spinner {
            display: none;
        }

        #studocu-fab-btn .fab-icon-download {
            display: block;
        }

        #studocu-fab-btn.processing {
            background-color: #293856 !important;
            color: #f6f7ef !important;
            cursor: wait !important;
            opacity: 0.95 !important;
        }

        #studocu-fab-btn.processing .fab-icon-download {
            display: none;
        }

        #studocu-fab-btn.processing .fab-icon-spinner {
            display: block;
            animation: fabSpin 0.85s linear infinite;
        }

        @keyframes fabSpin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
        }

        @media (prefers-reduced-motion: reduce) {
            #studocu-fab-btn,
            #dc-report-fab-btn {
                transition-duration: 0.01ms !important;
                transform: none !important;
            }
            #studocu-fab-btn.processing .fab-icon-spinner {
                animation: none !important;
            }
        }

        #dc-report-fab-btn {
            position: fixed !important;
            bottom: 24px !important;
            right: 76px !important;
            z-index: 2147483647 !important;
            height: 44px !important;
            padding: 0 12px !important;
            background-color: #f6f7ef !important;
            color: #091b42 !important;
            border-radius: 12px !important;
            border: 1.5px solid #091b42 !important;
            cursor: pointer !important;
            box-shadow: none !important;
            text-shadow: none !important;
            filter: none !important;
            backdrop-filter: none !important;
            display: inline-flex !important;
            align-items: center !important;
            justify-content: center !important;
            gap: 6px !important;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
            font-size: 12.5px !important;
            font-weight: 800 !important;
            line-height: 1 !important;
            white-space: nowrap !important;
            transition: transform 0.18s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.18s ease !important;
            user-select: none !important;
            outline: none !important;
            box-sizing: border-box !important;
        }

        #dc-report-fab-btn:hover {
            transform: translateY(-2px) !important;
            background-color: #ffffff !important;
            box-shadow: none !important;
        }

        #dc-report-fab-btn:active {
            transform: scale(0.96) !important;
        }

        #dc-report-fab-btn:focus-visible {
            outline: 2px solid #c6eb34 !important;
            outline-offset: 2px !important;
        }

        #dc-report-fab-btn svg {
            color: #d94826 !important;
            flex-shrink: 0 !important;
        }

        @media print {
            #studocu-fab-btn,
            #dc-report-fab-btn { display: none !important; }
            #dc-fab-tooltip, #dc-print-toast { display: none !important; }
        }

        /* Day-0 Onboarding: Flat Tooltip & Outline Pulse (No Shadow, No Blur) */
        #dc-fab-tooltip {
            position: fixed !important;
            bottom: 78px !important;
            right: 24px !important;
            z-index: 2147483647 !important;
            background-color: #091b42 !important;
            color: #f6f7ef !important;
            border: 1.5px solid #c6eb34 !important;
            border-radius: 12px !important;
            padding: 9px 14px !important;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
            font-size: 13px !important;
            font-weight: 700 !important;
            box-shadow: none !important;
            text-shadow: none !important;
            filter: none !important;
            backdrop-filter: none !important;
            display: flex !important;
            align-items: center !important;
            gap: 8px !important;
            pointer-events: none !important;
            user-select: none !important;
            transition: opacity 0.25s ease, transform 0.25s ease !important;
        }

        #dc-fab-tooltip.hiding {
            opacity: 0 !important;
            transform: translateY(6px) !important;
        }

        #dc-fab-tooltip::after {
            content: '' !important;
            position: absolute !important;
            bottom: -6px !important;
            right: 24px !important;
            width: 0 !important;
            height: 0 !important;
            border-left: 6px solid transparent !important;
            border-right: 6px solid transparent !important;
            border-top: 6px solid #c6eb34 !important;
            box-shadow: none !important;
            filter: none !important;
        }

        @keyframes dcFlatPulse {
            0%, 100% {
                outline: 2px solid transparent;
                outline-offset: 0px;
            }
            50% {
                outline: 2.5px solid #c6eb34;
                outline-offset: 3.5px;
            }
        }

        #studocu-fab-btn.first-run-pulse {
            animation: dcFlatPulse 1.2s ease-in-out 3 !important;
            box-shadow: none !important;
        }

        /* Day-0 Onboarding: Flat Print Tips Toast (No Shadow, No Blur) */
        #dc-print-toast {
            position: fixed !important;
            bottom: 24px !important;
            left: 24px !important;
            z-index: 2147483647 !important;
            max-width: 380px !important;
            background-color: #091b42 !important;
            color: #f6f7ef !important;
            border: 1.5px solid #c6eb34 !important;
            border-radius: 14px !important;
            padding: 12px 16px !important;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
            font-size: 13px !important;
            line-height: 1.5 !important;
            box-shadow: none !important;
            text-shadow: none !important;
            filter: none !important;
            backdrop-filter: none !important;
            display: flex !important;
            align-items: flex-start !important;
            gap: 12px !important;
            user-select: none !important;
            transition: opacity 0.25s ease, transform 0.25s ease !important;
        }

        #dc-print-toast.hiding {
            opacity: 0 !important;
            transform: translateY(8px) !important;
        }

        .dc-toast-icon {
            width: 22px !important;
            height: 22px !important;
            flex-shrink: 0 !important;
            background-color: #c6eb34 !important;
            color: #091b42 !important;
            border-radius: 6px !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
        }

        .dc-toast-body {
            flex: 1 !important;
        }

        .dc-toast-body strong {
            color: #c6eb34 !important;
            font-weight: 800 !important;
        }

        .dc-toast-close {
            background: transparent !important;
            border: none !important;
            color: #8fa0c0 !important;
            cursor: pointer !important;
            font-size: 16px !important;
            line-height: 1 !important;
            padding: 2px !important;
            margin-left: 4px !important;
        }

        .dc-toast-close:hover {
            color: #ffffff !important;
        }
    `;
    document.head.appendChild(fabStyle);

    // 3. Create floating action button (Compact Icon-Only FAB) + High-Visibility Report Bug Pill
    const fabBtn = document.createElement('button');
    fabBtn.id = 'studocu-fab-btn';
    fabBtn.setAttribute('aria-label', 'Format for Print');
    fabBtn.title = 'Format for Print A4 (DocCleaner)';

    const reportFabBtn = document.createElement('button');
    reportFabBtn.id = 'dc-report-fab-btn';
    reportFabBtn.type = 'button';
    reportFabBtn.setAttribute('aria-label', 'Report an issue on this page');
    reportFabBtn.title = 'Report an issue on this page';
    reportFabBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m8 2 1.88 1.88"></path>
            <path d="M14.12 3.88 16 2"></path>
            <path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"></path>
            <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"></path>
            <path d="M12 20v-9"></path>
            <path d="M6.53 9C4.6 8.8 3 7.1 3 5"></path>
            <path d="M6 13H2"></path>
            <path d="M3 21c0-2.1 1.7-3.9 3.8-4"></path>
            <path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"></path>
            <path d="M22 13h-4"></path>
            <path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"></path>
        </svg>
        <span class="dc-report-fab-label">Report</span>
    `;

    function getLocalizedReportText(lang, key, fallback) {
        const norm = normalizeReportLang(lang);
        if (typeof window !== 'undefined' && typeof window.t === 'function') {
            const val = window.t(norm, key);
            if (val && val !== key) return val;
        }
        if (typeof t === 'function') {
            const val = t(norm, key);
            if (val && val !== key) return val;
        }
        return fallback;
    }

    async function updateFabLabel() {
        try {
            let lang = 'en';
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                const stored = await chrome.storage.local.get({ lang: 'en' });
                lang = normalizeReportLang(stored.lang);
            }
            const titleText = lang === 'vi' ? 'Định dạng in A4 (DocCleaner)' : 'Format for Print A4 (DocCleaner)';
            fabBtn.title = titleText;
            fabBtn.setAttribute('aria-label', titleText);

            const reportShort = getLocalizedReportText(lang, 'reportBugShort', lang === 'vi' ? 'Báo lỗi' : 'Report');
            const reportTip = getLocalizedReportText(lang, 'reportBugTooltip', lang === 'vi' ? 'Báo lỗi trang tài liệu này' : 'Report an issue on this page');
            const labelSpan = reportFabBtn.querySelector ? reportFabBtn.querySelector('.dc-report-fab-label') : null;
            if (labelSpan) labelSpan.textContent = reportShort;
            reportFabBtn.title = reportTip;
            reportFabBtn.setAttribute('aria-label', reportTip);
        } catch (e) {}
    }

    reportFabBtn.addEventListener('click', () => {
        openReportBugPage('fab');
    });

    fabBtn.innerHTML = `
        <svg class="fab-icon-download" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 15V3"></path>
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <path d="m7 10 5 5 5-5"></path>
        </svg>
        <svg class="fab-icon-spinner" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12a9 9 0 1 1-6.219-8.56"></path>
        </svg>
    `;

    updateFabLabel();

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes.lang) {
                updateFabLabel();
            }
        });
    }

    // =========================================================================
    // DAY-0 ONBOARDING: FLAT TOOLTIP & PULSE
    // =========================================================================
    let fabTooltipEl = null;
    let tooltipTimer = null;

    function hideFabTooltip() {
        if (tooltipTimer) {
            clearTimeout(tooltipTimer);
            tooltipTimer = null;
        }
        if (fabTooltipEl) {
            fabTooltipEl.classList.add('hiding');
            setTimeout(() => {
                if (fabTooltipEl) {
                    fabTooltipEl.remove();
                    fabTooltipEl = null;
                }
            }, 250);
        }
        if (fabBtn) {
            fabBtn.classList.remove('first-run-pulse');
        }
    }

    async function checkFirstRunTooltip() {
        try {
            if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
            const data = await chrome.storage.local.get(['isFirstRun', 'lang']);
            if (data.isFirstRun && !document.getElementById('dc-fab-tooltip') && document.body) {
                const isVi = data.lang === 'vi';
                fabTooltipEl = document.createElement('div');
                fabTooltipEl.id = 'dc-fab-tooltip';
                fabTooltipEl.innerText = isVi ? 'Bấm đây để dọn trang & in PDF A4' : 'Click here to clean & print A4 PDF';
                document.body.appendChild(fabTooltipEl);

                fabBtn.classList.add('first-run-pulse');

                tooltipTimer = setTimeout(() => {
                    hideFabTooltip();
                }, 8000);
            }
        } catch (e) {
            console.warn('[DocCleaner] checkFirstRunTooltip error:', e);
        }
    }

    fabBtn.addEventListener('click', async () => {
        if (fabBtn.classList.contains('processing')) return;

        // Dismiss first-run tooltip and persist completion
        hideFabTooltip();
        try {
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                chrome.storage.local.set({ isFirstRun: false });
            }
        } catch (e) {}

        fabBtn.classList.add('processing');

        const statusCallback = (msg) => {
            fabBtn.title = msg;
        };

        try {
            if (isScribd) {
                if (typeof window.runScribdCleaner === 'function') {
                    await window.runScribdCleaner(statusCallback);
                } else {
                    alert('Error: Scribd Handler is not ready.');
                }
            } else if (isStudocu) {
                fabBtn.title = 'Processing Studocu...';
                await runStudocuCleanViewer();
            } else {
                alert('Current web page is not supported.');
            }
        } catch (e) {
            console.error('DocCleaner error:', e);
            alert('Error: ' + e.message);
        } finally {
            fabBtn.classList.remove('processing');
            updateFabLabel();
        }
    });

    const attachFab = () => {
        if (!document.body) return;
        if (!document.getElementById('studocu-fab-btn')) {
            document.body.appendChild(fabBtn);
            checkFirstRunTooltip();
        }
        if (!document.getElementById('dc-report-fab-btn')) {
            document.body.appendChild(reportFabBtn);
        }
    };

    if (document.body) {
        attachFab();
    } else {
        document.addEventListener('DOMContentLoaded', attachFab);
    }

    // Continuous safeguard for dynamic SPA route transitions (Scribd & Studocu)
    setInterval(attachFab, 1500);
})();

// ==========================================================================
// DAY-0 ONBOARDING: PRINT TIPS TOAST (PURE FLAT, ZERO SHADOW / BLUR)
// ==========================================================================
window.__dcShowPrintToast = async function() {
    try {
        if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
        const data = await chrome.storage.local.get(['hasSeenPrintTip', 'lang']);
        if (data.hasSeenPrintTip) return;

        if (document.getElementById('dc-print-toast')) return;

        const isVi = data.lang === 'vi';
        const toast = document.createElement('div');
        toast.id = 'dc-print-toast';
        toast.innerHTML = `
            <div class="dc-toast-icon">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="9" y1="18" x2="15" y2="18"></line>
                    <line x1="10" y1="22" x2="14" y2="22"></line>
                    <path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"></path>
                </svg>
            </div>
            <div class="dc-toast-body">
                ${isVi 
                    ? '<strong>Mẹo in đẹp:</strong> Trong hộp thoại in, chọn Margins <strong>"None"</strong> và bật <strong>"Background graphics"</strong> để bản in chuẩn khổ A4 không trang trắng.'
                    : '<strong>Pro Tip:</strong> In Chrome print dialog, set Margins to <strong>"None"</strong> and check <strong>"Background graphics"</strong> for crisp zero-blank A4 prints.'
                }
            </div>
            <button class="dc-toast-close" title="Close" aria-label="Close">✕</button>
        `;

        document.body.appendChild(toast);

        // Mark as seen
        chrome.storage.local.set({ hasSeenPrintTip: true });

        const closeBtn = toast.querySelector('.dc-toast-close');
        const dismissToast = () => {
            toast.classList.add('hiding');
            setTimeout(() => { if (toast.parentNode) toast.remove(); }, 250);
        };

        if (closeBtn) closeBtn.addEventListener('click', dismissToast);
        setTimeout(dismissToast, 9000);
    } catch (e) {
        console.warn('[DocCleaner] showPrintToast error:', e);
    }
};

// ==========================================================================
// STUDOCU SPECIFIC CLEANER & AD BLOCKER
// ==========================================================================

// Module-level tracking for transient Blob Object URLs to prevent RAM bloat
let studocuObjectUrls = [];

function revokeStudocuObjectUrls() {
    if (studocuObjectUrls.length > 0) {
        studocuObjectUrls.forEach(url => {
            try {
                URL.revokeObjectURL(url);
            } catch (e) {}
        });
        studocuObjectUrls = [];
    }
}

/**
 * Accurately measures the browser's CSS pixel equivalent for A4 dimensions (210mm x 296mm).
 * Uses a 296mm height (1mm safety margin below 297mm) to prevent 1px subpixel overflow.
 */
function getA4DimensionsPx() {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:210mm;height:296mm;visibility:hidden;pointer-events:none;';
    document.body.appendChild(probe);
    const rect = probe.getBoundingClientRect();
    const w = rect.width || (210 * 96 / 25.4);
    const h = rect.height || (296 * 96 / 25.4);
    probe.remove();
    return { a4WidthPx: w, a4HeightPx: h };
}

/**
 * Wraps a captured page DOM node in an exact A4 container with mathematical scaling.
 */
function wrapInA4Page(contentNode, origWidth, origHeight, pageIndex, a4W, a4H) {
    const validA4W = (typeof a4W === 'number' && isFinite(a4W) && a4W > 0) ? a4W : (210 * 96 / 25.4);
    const validA4H = (typeof a4H === 'number' && isFinite(a4H) && a4H > 0) ? a4H : (296 * 96 / 25.4);
    const validOrigW = (typeof origWidth === 'number' && isFinite(origWidth) && origWidth > 0) ? origWidth : validA4W;
    const validOrigH = (typeof origHeight === 'number' && isFinite(origHeight) && origHeight > 0) ? origHeight : validA4H;

    const scaleW = validA4W / validOrigW;
    const scaleH = validA4H / validOrigH;
    const scaleRatio = Math.min(scaleW, scaleH);
    const safeScale = Math.floor(scaleRatio * 10000) / 10000;

    const scaledW = validOrigW * safeScale;
    const scaledH = validOrigH * safeScale;
    const offsetX = Math.max(0, (validA4W - scaledW) / 2);
    const offsetY = Math.max(0, (validA4H - scaledH) / 2);

    const wrapper = document.createElement('div');
    wrapper.className = 'clean-page-wrapper';
    wrapper.dataset.pageIndex = pageIndex.toString();

    const scaledContainer = document.createElement('div');
    scaledContainer.className = 'scaled-content';
    scaledContainer.style.width = validOrigW + 'px';
    scaledContainer.style.height = validOrigH + 'px';
    scaledContainer.style.transformOrigin = 'top left';
    scaledContainer.style.transform = `translate(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px) scale(${safeScale.toFixed(4)})`;

    contentNode.style.width = validOrigW + 'px';
    contentNode.style.height = validOrigH + 'px';
    contentNode.style.margin = '0 auto';

    scaledContainer.appendChild(contentNode);
    wrapper.appendChild(scaledContainer);
    return wrapper;
}

function initStudocuAdBlocker() {
    let cleanDebounceTimer = null;

    const removeStudocuAds = () => {
        const adSelectors = [
            '#upgrade-overlay',
            '.banner-wrapper',
            '[class*="inlineBannerWrapper"]',
            '[class*="previewBanner"]',
            '[class*="paywall-overlay"]',
            '[class*="PaywallOverlay"]',
            '[class*="paywall_overlay"]',
            '[class*="mobilePremiumBannerWrapper"]',
            '[class*="premiumBannerWrapper"]',
            '[class*="PremiumBannerWrapper"]',
            '[class*="blobContainer"]',
            '[class*="illustrationBannerWrapper"]',
            '[class*="topFloatingComponent"]',
            '.viewer-paywall-banner',
            '.AdSlot', '.adSlot', '.ad-slot', '.adWrapper',
            '[class^="adWrapper"]', '[class*=" adWrapper"]', '[class*="_adWrapper"]', '[class*="-adWrapper"]',
            '[class^="adSlot"]', '[class*=" adSlot"]', '[class*="_adSlot"]', '[class*="-adSlot"]',
            '[class*="AdSlot"]', '[class*="AdWrapper"]',
            '#onetrust-consent-sdk',
            '.onetrust-pc-dark-filter',
            '#didomi-host',
            '#credential_picker_container',
            '#credential_picker_iframe',
            'iframe[src*="accounts.google.com/gsi"]',
            // Residual Overlay 1: Studocu AI floating bar (Ask a question / Mock exam / Summary / Quiz)
            // Hash-agnostic: CSS-module hash prefix rotates between builds; match stable suffix
            '[class*="_aiToolbarWrapper"]',
            '[class*="_aiToolbar"]',
            '[class*="_toolbarWithToggleListWrapper"]',
            // Residual Overlay 2: Survicate lazy-loaded bottom-right survey/feedback popup
            // class*= (not class^=) covers multi-class elements like "wrapper survicate-widget"
            '#survicate-box',
            '[class*="survicate-"]',
            'iframe[src*="survicate.com"]'
        ];
        adSelectors.forEach(sel => {
            document.querySelectorAll(sel).forEach(el => {
                if (el.matches && el.matches('.pf, .pc, .page-content, .t, img.bi, img[src*="doc-assets.studocu.com"]')) return;
                if (el.querySelector && el.querySelector('.pf, .pc, .page-content, .t, img.bi, img[src*="doc-assets.studocu.com"]')) return;
                suppressElementForHydration(el);
            });
        });

        // Strip inline paywall cards inside live .pf containers without touching core content
        document.querySelectorAll('.pf').forEach(pf => {
            stripStudocuPaywallBanners(pf);
        });
    };

    removeStudocuAds();

    const DOCCLEANER_IGNORE_SELECTOR = '#clean-viewer-container, #studocu-fab-btn, #dc-report-fab-btn, #studocu-preload-overlay, #scribd-preload-overlay, #clean-reader-bar, #doccleaner-reader-bar, #clean-viewer-styles';

    const observer = new MutationObserver((mutations) => {
        let shouldClean = false;
        for (const mutation of mutations) {
            const targetEl = mutation.target && mutation.target.nodeType === 1 
                ? mutation.target 
                : (mutation.target && mutation.target.parentElement);

            // Explicitly ignore mutations originating from or inside any DocCleaner UI component
            if (targetEl && targetEl.closest && targetEl.closest(DOCCLEANER_IGNORE_SELECTOR)) {
                continue;
            }

            // Check if any added node is from outside DocCleaner
            if (mutation.addedNodes && mutation.addedNodes.length > 0) {
                for (const node of mutation.addedNodes) {
                    if (node.nodeType === 1) {
                        if (!node.matches(DOCCLEANER_IGNORE_SELECTOR) && (!node.closest || !node.closest(DOCCLEANER_IGNORE_SELECTOR))) {
                            shouldClean = true;
                            break;
                        }
                    } else if (node.nodeType === 3) {
                        if (!node.parentElement || !node.parentElement.closest(DOCCLEANER_IGNORE_SELECTOR)) {
                            shouldClean = true;
                            break;
                        }
                    }
                }
            }
            if (shouldClean) break;
        }

        if (shouldClean) {
            if (cleanDebounceTimer) clearTimeout(cleanDebounceTimer);
            // Debounced 300ms window to prevent rapid subtree re-evaluations
            cleanDebounceTimer = setTimeout(removeStudocuAds, 300);
        }
    });

    if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
    }
}

async function runStudocuCleanViewer() {
    if (document.getElementById('clean-viewer-container')) {
        window.print();
        return;
    }

    // Auto-record document on clean reader activation
    try {
        autoRecordDocument('studocu');
    } catch (e) {}

    // 1. Identify all document pages
    let pageNodes = Array.from(document.querySelectorAll('.pf'));
    if (pageNodes.length === 0) {
        pageNodes = Array.from(document.querySelectorAll('div[data-page-index]'));
    }
    if (pageNodes.length === 0) {
        pageNodes = Array.from(document.querySelectorAll('.page-content, .pc'));
    }
    if (pageNodes.length === 0) {
        alert("Không tìm thấy trang nào.\n(Vui lòng mở một tài liệu Studocu để tải!)");
        return;
    }

    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const totalPages = pageNodes.length;
    let overlayUI = null;

    try {
        // Fullscreen solid progress overlay (user sees zero jumping/scrolling)
        function showStudocuOverlay(isVi) {
            const existing = document.getElementById('studocu-preload-overlay');
            if (existing) try { existing.remove(); } catch (e) {}

            const overlay = document.createElement('div');
            overlay.id = 'studocu-preload-overlay';
            overlay.style.cssText = `
                position: fixed !important; top: 0 !important; left: 0 !important;
                width: 100vw !important; height: 100vh !important;
                background: #091b42 !important;
                z-index: 2147483647 !important;
                display: flex !important; align-items: center !important; justify-content: center !important;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
                color: #f6f7ef !important; user-select: none !important;
            `;
            overlay.innerHTML = `
                <div style="background:#11224d;border:1.5px solid #091b42;border-radius:20px;padding:32px 36px;max-width:440px;width:90%;text-align:center;box-shadow:none;display:flex;flex-direction:column;align-items:center;gap:16px;">
                    <div style="width:56px;height:56px;border-radius:18px;background:rgba(198,235,52,0.15);border:1px solid rgba(198,235,52,0.35);display:flex;align-items:center;justify-content:center;color:#c6eb34;">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation:stdSpin 0.9s linear infinite;">
                            <path d="M21 12a9 9 0 1 1-6.219-8.56"></path>
                        </svg>
                    </div>
                    <div>
                        <h3 style="margin:0;font-size:17.5px;font-weight:700;color:#fff;letter-spacing:-0.2px;">
                            ${isVi ? 'Đang nạp & tối ưu PDF Studocu HD' : 'Loading & Optimizing Studocu HD PDF'}
                        </h3>
                        <p id="std-preload-subtitle" style="margin:6px 0 0 0;font-size:13px;color:rgba(246,247,239,0.75);font-weight:500;">
                            ${isVi ? 'Đang tự động nạp bảng biểu & hình ảnh ngầm...' : 'Loading tables & images in background...'}
                        </p>
                    </div>
                    <div style="width:100%;background:rgba(255,255,255,0.1);border-radius:999px;height:8px;overflow:hidden;margin-top:4px;">
                        <div id="std-preload-bar" style="width:3%;height:100%;background:linear-gradient(90deg,#c6eb34,#e0f77a);border-radius:999px;transition:width 0.15s ease;"></div>
                    </div>
                    <div style="display:flex;justify-content:space-between;width:100%;font-size:12px;color:rgba(246,247,239,0.65);font-weight:600;">
                        <span id="std-preload-percent">3%</span>
                        <span id="std-preload-count">${isVi ? 'Đang khởi động...' : 'Initializing...'}</span>
                    </div>
                </div>
                <style>@keyframes stdSpin{0%{transform:rotate(0deg)}100%{transform:rotate(360deg)}}</style>
            `;
            document.body.appendChild(overlay);

            return {
                update(percent, current, total, customMsg) {
                    const bar = document.getElementById('std-preload-bar');
                    const pct = document.getElementById('std-preload-percent');
                    const cnt = document.getElementById('std-preload-count');
                    const sub = document.getElementById('std-preload-subtitle');
                    const clamped = Math.min(100, Math.max(0, Math.round(percent)));
                    if (bar) bar.style.width = clamped + '%';
                    if (pct) pct.textContent = clamped + '%';
                    if (cnt && total) cnt.textContent = isVi ? `Trang ${current || 1}/${total}` : `Page ${current || 1}/${total}`;
                    if (sub && customMsg) sub.textContent = customMsg;
                },
                remove() {
                    try { overlay.remove(); } catch (e) {}
                }
            };
        }

        // Detect language
        let activeLang = 'en';
        let isVi = false;
        try {
            if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
                const { lang } = await chrome.storage.local.get({ lang: 'en' });
                activeLang = normalizeReportLang(lang);
                isVi = activeLang === 'vi';
            }
        } catch (e) {}

        // Show solid overlay immediately
        overlayUI = showStudocuOverlay(isVi);
        overlayUI.update(3, 1, totalPages, isVi ? 'Đang trích xuất cấu trúc tài liệu...' : 'Extracting document structure...');

        // 2. Extract Document Asset Pattern & CloudFront Signature (refreshing stale SPA __NEXT_DATA__)
        const freshDocumentAccess = await resolveFreshStudocuDocumentAccess();
        const pattern = buildStudocuImagePattern(freshDocumentAccess, document);

        // 3. True Page Readiness Detection
        function pageRendered(pf) {
            if (!pf) return false;
            const hasSpans = pf.querySelectorAll('.t, span').length > 3;
            const img = pf.querySelector('img.bi') || pf.querySelector('img');
            const imgLoaded = img && img.complete && img.naturalWidth > 0;
            return (pf.innerHTML.length > 500 && hasSpans) || (imgLoaded && pf.innerHTML.length > 300);
        }

        function waitForPageReady(pf) {
            return new Promise((resolve) => {
                let lastLen = -1;
                let stable = 0;
                let tries = 0;
                function check() {
                    const len = pf.innerHTML.length;
                    if (pageRendered(pf)) {
                        if (len === lastLen) {
                            stable++;
                        } else {
                            stable = 0;
                            lastLen = len;
                        }
                        if (stable >= 2) {
                            resolve();
                            return;
                        }
                    }
                    if (tries++ > 16) { // max ~2 seconds per page
                        resolve();
                        return;
                    }
                    setTimeout(check, 120);
                }
                check();
            });
        }

        // 4. Scrolling Container Setup
        const container = document.getElementById('viewer-wrapper') ||
                          document.getElementById('document-wrapper') ||
                          document.scrollingElement || document.documentElement || document.body;
        const savedScrollTop = container ? container.scrollTop : (window.scrollY || 0);

        // 5. Targeted Page Capture Loop
        const capturedPages = [];
        const { a4WidthPx, a4HeightPx } = getA4DimensionsPx();

        for (let i = 0; i < totalPages; i++) {
            const pageNode = pageNodes[i];
            const pageNum = resolveStudocuPageNumber(pageNode, i);

            // Scroll page into viewport to trigger React virtualizer & IntersectionObserver
            if (pageNode) {
                pageNode.scrollIntoView({ behavior: 'instant', block: 'center' });
                if (container && container.dispatchEvent) {
                    container.dispatchEvent(new Event('scroll', { bubbles: true }));
                }
                window.dispatchEvent(new Event('scroll', { bubbles: true }));
            }

            // Wait until the page has truly rendered its text spans & images
            await waitForPageReady(pageNode);

            // Clone the page node (.pf or fallback)
            const pf = pageNode.matches('.pf') ? pageNode : (pageNode.querySelector('.pf') || pageNode);
            const clone = pf.cloneNode(true);

            // Strip ad banners, paywall overlays, inline paywall cards, or buttons
            stripStudocuPaywallBanners(clone);

            // Physically purge hydration-hidden banners/promo nodes from the detached clone
            clone.querySelectorAll('[data-dc-hidden="1"]').forEach(el => {
                try { el.remove(); } catch (e) {}
            });

            // Unhide any force-hidden non-sanitized elements inside clone
            clone.querySelectorAll('[style]').forEach(el => {
                if (typeof el.closest === 'function' && el.closest('[data-dc-hidden="1"]')) return;
                const st = el.getAttribute('style') || '';
                if (/display:\s*none/i.test(st)) {
                    el.style.setProperty('display', 'block', 'important');
                }
            });

            // Ensure .page-content and .pc are visible
            clone.querySelectorAll('.page-content, .pc').forEach(pc => {
                pc.style.setProperty('display', 'block', 'important');
                pc.style.setProperty('filter', 'none', 'important');
                pc.style.setProperty('visibility', 'visible', 'important');
                pc.style.setProperty('opacity', '1', 'important');
            });

            // Ensure text layer (.t) is visible with high z-index
            clone.querySelectorAll('.t').forEach(tEl => {
                tEl.style.setProperty('visibility', 'visible', 'important');
                tEl.style.setProperty('opacity', '1', 'important');
                tEl.style.setProperty('filter', 'none', 'important');
                tEl.style.setProperty('z-index', '5', 'important');
            });

            // Handle background image layer
            const hasText = clone.querySelectorAll('.t').length > 5;
            const selectableImgs = Array.from(clone.querySelectorAll('img')).filter(img => {
                return !(typeof img.closest === 'function' && img.closest('[data-dc-hidden="1"]'));
            });
            let imgEl = selectableImgs.find(img => typeof img.matches === 'function' && img.matches('img.bi')) || selectableImgs[0];
            if (!imgEl) {
                imgEl = document.createElement('img');
                imgEl.className = 'bi x0 y0 w1 h1';
                const pcEl = clone.querySelector('.pc') || clone;
                pcEl.insertBefore(imgEl, pcEl.firstChild);
            }

            const targetImgUrl = resolveStudocuPageImageUrl({
                clone,
                imgEl,
                pageNum,
                hasText,
                pattern
            });

            imgEl.setAttribute('data-dc-page-num', String(pageNum));

            if (targetImgUrl) {
                imgEl.setAttribute('src', targetImgUrl);
                imgEl.src = targetImgUrl;
                imgEl.removeAttribute('srcset');
                imgEl.removeAttribute('data-src');
                imgEl.setAttribute('loading', 'eager');
                imgEl.loading = 'eager';
            }

            imgEl.style.setProperty('z-index', '1', 'important');
            imgEl.style.setProperty('display', 'block', 'important');
            imgEl.style.setProperty('visibility', 'visible', 'important');
            imgEl.style.setProperty('opacity', '1', 'important');

            // Measure the ORIGINAL live element in DOM (pf or pageNode), NOT disconnected clone
            const pfEl = pageNode.matches('.pf') ? pageNode : (pageNode.querySelector('.pf') || pageNode);
            const pfStyle = window.getComputedStyle(pfEl);
            const pfRect = pfEl.getBoundingClientRect ? pfEl.getBoundingClientRect() : { width: 0, height: 0 };
            
            let origWidth = parseFloat(pfStyle.width) || pfRect.width || (pfEl.offsetWidth > 0 ? pfEl.offsetWidth : 0) || parseFloat(pfEl.style.width) || 0;
            let origHeight = parseFloat(pfStyle.height) || pfRect.height || (pfEl.offsetHeight > 0 ? pfEl.offsetHeight : 0) || parseFloat(pfEl.style.height) || 0;

            if (!origWidth || origWidth <= 0) {
                const pcChild = pfEl.querySelector('.pc');
                if (pcChild) {
                    const pcStyle = window.getComputedStyle(pcChild);
                    origWidth = parseFloat(pcStyle.width) || pcChild.offsetWidth || 0;
                }
            }
            if (!origHeight || origHeight <= 0) {
                const pcChild = pfEl.querySelector('.pc');
                if (pcChild) {
                    const pcStyle = window.getComputedStyle(pcChild);
                    origHeight = parseFloat(pcStyle.height) || pcChild.offsetHeight || 0;
                }
            }

            if (!origWidth || origWidth <= 0) origWidth = 892.5;
            if (!origHeight || origHeight <= 0) origHeight = 1262.25;

            clone.style.width = origWidth + 'px';
            clone.style.height = origHeight + 'px';
            clone.style.position = 'relative';
            clone.style.margin = '0 auto';

            const a4Wrapper = wrapInA4Page(clone, origWidth, origHeight, pageNum, a4WidthPx, a4HeightPx);
            capturedPages.push(a4Wrapper);

            const progress = 5 + Math.floor(((i + 1) / totalPages) * 65);
            overlayUI.update(
                progress,
                i + 1,
                totalPages,
                isVi ? `Đang nạp & bắt trọn trang ${i + 1}/${totalPages}...` : `Capturing page ${i + 1}/${totalPages}...`
            );
        }

        // Restore initial scroll position
        if (container) container.scrollTop = savedScrollTop;
        window.scrollTo({ top: savedScrollTop, behavior: 'instant' });

        // 6. Embed All Images as Transient Blob Object URLs to Guarantee 100% Print Preview Reliability
        overlayUI.update(72, totalPages, totalPages, isVi ? 'Đang chuyển đổi & nhúng ảnh HD vào RAM...' : 'Embedding HD images into RAM...');

        async function embedImagesAsDataUris(pagesList, onProgress) {
            // Revoke any previous Blob URLs before starting new embedding pass
            revokeStudocuObjectUrls();

            const urlEntries = [];
            const seenUrls = new Set();
            const urlMap = {};

            pagesList.forEach(p => {
                const wrapperPageIdx = parseInt(p.dataset && p.dataset.pageIndex ? p.dataset.pageIndex : '', 10);
                p.querySelectorAll('img').forEach(img => {
                    if (typeof img.closest === 'function' && img.closest('[data-dc-hidden="1"]')) return;
                    const src = img.getAttribute('src');
                    if (src && src.startsWith('http') && !seenUrls.has(src)) {
                        seenUrls.add(src);
                        const imgPageNum = parseInt(img.getAttribute('data-dc-page-num') || '', 10);
                        const hasDcPageNum = !isNaN(imgPageNum) && imgPageNum > 0;
                        const resolvedNum = hasDcPageNum
                            ? imgPageNum
                            : (!isNaN(wrapperPageIdx) && wrapperPageIdx > 0 ? wrapperPageIdx : null);
                        const isStudocuAsset = src.includes('doc-assets.studocu.com') || hasDcPageNum;
                        urlEntries.push({ url: src, pageNum: resolvedNum, isStudocuAsset });
                    }
                });
            });

            if (urlEntries.length === 0) return;

            let completed = 0;
            const CONCURRENCY = 6;
            let nextIdx = 0;

            async function worker() {
                while (nextIdx < urlEntries.length) {
                    const { url, pageNum, isStudocuAsset } = urlEntries[nextIdx++];
                    try {
                        const res = await fetch(url, { credentials: 'omit' });
                        if (res.ok) {
                            const blob = await res.blob();
                            if (blob && blob.size > 0) {
                                const objectUrl = URL.createObjectURL(blob);
                                urlMap[url] = objectUrl;
                                studocuObjectUrls.push(objectUrl);
                            }
                        } else if ((res.status === 403 || res.status === 404) && isStudocuAsset) {
                            const fallbacks = getStudocuFallbackImageUrls(url, pageNum, pattern);
                            for (const fallbackUrl of fallbacks) {
                                try {
                                    const fbRes = await fetch(fallbackUrl, { credentials: 'omit' });
                                    if (fbRes.ok) {
                                        const fbBlob = await fbRes.blob();
                                        if (fbBlob && fbBlob.size > 0) {
                                            const fbObjectUrl = URL.createObjectURL(fbBlob);
                                            urlMap[url] = fbObjectUrl;
                                            studocuObjectUrls.push(fbObjectUrl);
                                            break;
                                        }
                                    }
                                } catch (e) {}
                            }
                        }
                    } catch (err) {}
                    completed++;
                    if (typeof onProgress === 'function') {
                        onProgress(completed, urlEntries.length);
                    }
                }
            }

            const workers = [];
            for (let c = 0; c < Math.min(CONCURRENCY, urlEntries.length); c++) {
                workers.push(worker());
            }
            await Promise.all(workers);

            // Replace img src attributes with transient Blob Object URLs
            pagesList.forEach(p => {
                p.querySelectorAll('img').forEach(img => {
                    if (typeof img.closest === 'function' && img.closest('[data-dc-hidden="1"]')) return;
                    const s = img.getAttribute('src');
                    if (urlMap[s]) {
                        img.setAttribute('src', urlMap[s]);
                        img.src = urlMap[s];
                    }
                });
            });
        }

        await embedImagesAsDataUris(capturedPages, (done, total) => {
            const pct = 72 + Math.floor((done / total) * 23);
            overlayUI.update(
                pct,
                totalPages,
                totalPages,
                isVi ? `Đang nhúng ảnh HD (${done}/${total})...` : `Embedding HD images (${done}/${total})...`
            );
        });

        overlayUI.update(98, totalPages, totalPages, isVi ? 'Đang chuẩn bị hộp thoại in...' : 'Opening print dialog...');
        await sleep(150);

        // 7. Assemble Clean Viewer Container with strict .p2hv CSS scope
        const viewerContainer = document.createElement('div');
        viewerContainer.id = 'clean-viewer-container';
        viewerContainer.className = 'p2hv'; // Retains pdf2htmlEX style scope

        capturedPages.forEach(p => {
            viewerContainer.appendChild(p);
        });

        const oldStyle = document.getElementById('clean-viewer-styles');
        if (oldStyle) oldStyle.remove();

        const viewerStyle = document.createElement('style');
        viewerStyle.id = 'clean-viewer-styles';
        viewerStyle.textContent = `
            /* On-Screen Reader Mode */
            body { 
                background-color: #f6f7fb !important; 
                margin: 0 !important; 
                overflow-x: auto !important; 
                overflow-y: auto !important; 
            }
            body > *:not(#clean-viewer-container):not(#doccleaner-reader-bar) { 
                display: none !important; 
            }

            /* Fixed Top Reader Bar */
            #doccleaner-reader-bar {
                position: fixed !important;
                top: 0 !important;
                left: 0 !important;
                width: 100% !important;
                height: 54px !important;
                background: #091b42 !important;
                border-bottom: 1.5px solid #091b42 !important;
                box-shadow: none !important;
                filter: none !important;
                backdrop-filter: none !important;
                z-index: 2147483647 !important;
                display: flex !important;
                align-items: center !important;
                justify-content: space-between !important;
                padding: 0 20px !important;
                box-sizing: border-box !important;
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
                user-select: none !important;
            }

            #doccleaner-reader-bar .dc-bar-brand {
                display: flex !important;
                align-items: center !important;
                gap: 10px !important;
            }
            #doccleaner-reader-bar .dc-logo {
                font-size: 15.5px !important;
                font-weight: 800 !important;
                color: #ffffff !important;
                letter-spacing: -0.2px !important;
            }
            #doccleaner-reader-bar .dc-badge {
                font-size: 10.5px !important;
                font-weight: 900 !important;
                padding: 3px 8px !important;
                border-radius: 6px !important;
                letter-spacing: 0.3px !important;
                text-transform: uppercase !important;
                border: 1.5px solid #091b42 !important;
                box-shadow: none !important;
                filter: none !important;
            }
            #doccleaner-reader-bar .dc-badge.studocu {
                background-color: #c6eb34 !important;
                color: #091b42 !important;
            }
            #doccleaner-reader-bar .dc-badge.scribd {
                background-color: #58c474 !important;
                color: #091b42 !important;
            }

            #doccleaner-reader-bar .dc-bar-meta {
                display: flex !important;
                align-items: center !important;
            }
            #doccleaner-reader-bar #dc-page-counter {
                font-size: 13px !important;
                font-weight: 600 !important;
                color: #f6f7ef !important;
                background: #193582 !important;
                border: 1.5px solid #091b42 !important;
                padding: 4px 14px !important;
                border-radius: 999px !important;
                box-shadow: none !important;
                filter: none !important;
            }

            #doccleaner-reader-bar .dc-bar-actions {
                display: flex !important;
                align-items: center !important;
                gap: 10px !important;
            }
            #doccleaner-reader-bar .dc-btn-primary {
                border: 1.5px solid #091b42 !important;
                font-size: 13px !important;
                font-weight: 800 !important;
                padding: 7px 16px !important;
                border-radius: 10px !important;
                cursor: pointer !important;
                display: flex !important;
                align-items: center !important;
                gap: 6px !important;
                box-shadow: none !important;
                filter: none !important;
                backdrop-filter: none !important;
                transition: transform 0.15s ease !important;
                outline: none !important;
            }
            #doccleaner-reader-bar .dc-btn-primary.studocu {
                background-color: #c6eb34 !important;
                color: #091b42 !important;
            }
            #doccleaner-reader-bar .dc-btn-primary.scribd {
                background-color: #58c474 !important;
                color: #091b42 !important;
            }
            #doccleaner-reader-bar .dc-btn-primary:hover {
                transform: translateY(-1.5px) !important;
                box-shadow: none !important;
            }
            #doccleaner-reader-bar .dc-btn-primary:active {
                transform: translateY(0) scale(0.98) !important;
                box-shadow: none !important;
            }

            #doccleaner-reader-bar .dc-btn-secondary {
                background: #193582 !important;
                color: #f6f7ef !important;
                border: 1.5px solid #091b42 !important;
                font-size: 13px !important;
                font-weight: 600 !important;
                padding: 7px 14px !important;
                border-radius: 10px !important;
                cursor: pointer !important;
                display: flex !important;
                align-items: center !important;
                gap: 6px !important;
                box-shadow: none !important;
                filter: none !important;
                backdrop-filter: none !important;
                transition: background 0.15s ease !important;
                outline: none !important;
            }
            #doccleaner-reader-bar .dc-btn-secondary:hover {
                background: #2546a3 !important;
                box-shadow: none !important;
            }

            #doccleaner-reader-bar .dc-btn-report {
                background: #293856 !important;
                color: #f6f7ef !important;
                border: 1.5px solid #091b42 !important;
                font-size: 13px !important;
                font-weight: 700 !important;
                padding: 7px 12px !important;
                border-radius: 10px !important;
                cursor: pointer !important;
                display: flex !important;
                align-items: center !important;
                gap: 6px !important;
                box-shadow: none !important;
                filter: none !important;
                backdrop-filter: none !important;
                transition: background 0.15s ease !important;
                outline: none !important;
            }
            #doccleaner-reader-bar .dc-btn-report:hover {
                background: #36496e !important;
                box-shadow: none !important;
            }
            #doccleaner-reader-bar .dc-btn-report:focus-visible {
                outline: 2px solid #c6eb34 !important;
                outline-offset: 2px !important;
            }

            /* Clean Viewer Container & Centered A4 Pages */
            #clean-viewer-container {
                position: absolute !important; 
                top: 0 !important; 
                left: 0 !important; 
                width: 100% !important; 
                display: flex !important; 
                flex-direction: column !important; 
                align-items: center !important; 
                padding: 74px 0 40px 0 !important; /* 54px bar + 20px top padding */
                z-index: 99999 !important; 
                opacity: 1 !important; 
                visibility: visible !important; 
                background-color: #f6f7fb !important; 
                box-sizing: border-box !important;
                box-shadow: none !important;
                filter: none !important;
                backdrop-filter: none !important;
            }

            /* Outer A4 Page Wrapper */
            .clean-page-wrapper {
                width: 210mm !important;
                height: 296mm !important;
                max-height: 296mm !important;
                background: #ffffff !important;
                border: 1.5px solid #091b42 !important;
                box-shadow: none !important;
                filter: none !important;
                backdrop-filter: none !important;
                margin: 0 auto 24px auto !important;
                position: relative !important;
                overflow: hidden !important;
                box-sizing: border-box !important;
            }

            /* Scaled Inner Content */
            .clean-page-wrapper .scaled-content {
                transform-origin: top left !important;
                position: absolute !important;
                top: 0 !important;
                left: 0 !important;
                overflow: hidden !important;
            }

            /* Studocu element overrides inside clean viewer */
            #clean-viewer-container .pf {
                position: relative !important; 
                background: #ffffff !important; 
                box-shadow: none !important; 
                margin: 0 auto !important; 
                display: block !important; 
                visibility: visible !important; 
                opacity: 1 !important; 
                filter: none !important; 
                -webkit-filter: none !important; 
                overflow: hidden !important; 
            }
            #clean-viewer-container .page-content,
            #clean-viewer-container .pc {
                display: block !important; 
                visibility: visible !important; 
                opacity: 1 !important; 
                filter: none !important; 
                -webkit-filter: none !important; 
            }
            #clean-viewer-container .t {
                visibility: visible !important; 
                opacity: 1 !important; 
                filter: none !important; 
                -webkit-filter: none !important; 
                z-index: 5 !important; 
            }
            #clean-viewer-container img.bi,
            #clean-viewer-container .pf img {
                z-index: 1 !important; 
                display: block !important; 
                visibility: visible !important; 
                opacity: 1 !important; 
                filter: none !important; 
                -webkit-filter: none !important; 
            }

            /* ==========================================================================
               PRINT ENGINE NORMALIZATION (Zero Blank Pages)
               ========================================================================== */
            @media print {
                @page { 
                    size: A4 portrait;
                    margin: 0; 
                }
                html, body { 
                    width: 210mm !important; 
                    height: 100% !important; 
                    background: #ffffff !important; 
                    margin: 0 auto !important; 
                    padding: 0 !important; 
                    overflow: visible !important; 
                    position: static !important; 
                    -webkit-print-color-adjust: exact !important; 
                    print-color-adjust: exact !important; 
                }
                
                /* Strictly hide Reader Bar and all other website nodes */
                #doccleaner-reader-bar {
                    display: none !important; 
                }
                body > *:not(#clean-viewer-container) { 
                    display: none !important; 
                }
                
                #clean-viewer-container { 
                    position: static !important; 
                    display: block !important; 
                    width: 210mm !important; 
                    height: auto !important; 
                    max-height: none !important; 
                    padding: 0 !important; 
                    margin: 0 auto !important; 
                    opacity: 1 !important; 
                    visibility: visible !important; 
                    overflow: visible !important; 
                    background: #ffffff !important; 
                }
                
                .clean-page-wrapper { 
                    width: 210mm !important; 
                    height: 296mm !important; 
                    max-height: 296mm !important; 
                    margin: 0 auto !important; 
                    padding: 0 !important; 
                    box-shadow: none !important; 
                    page-break-after: always !important; 
                    break-after: page !important; 
                    page-break-inside: avoid !important; 
                    break-inside: avoid !important; 
                    overflow: hidden !important; 
                    position: relative !important; 
                    box-sizing: border-box !important; 
                    background: #ffffff !important; 
                }
                
                .clean-page-wrapper:last-child { 
                    page-break-after: avoid !important; 
                    break-after: avoid !important; 
                }
                
                .clean-page-wrapper .scaled-content { 
                    transform-origin: top left !important; 
                    position: absolute !important; 
                    top: 0 !important; 
                    left: 0 !important; 
                }
            }
        `;
        document.head.appendChild(viewerStyle);
        document.body.appendChild(viewerContainer);

        // Inject Reader Bar
        const oldBar = document.getElementById('doccleaner-reader-bar');
        if (oldBar) oldBar.remove();

        const readerReportLabel = (typeof window !== 'undefined' && typeof window.t === 'function')
            ? window.t(activeLang, 'reportBugLabel')
            : (isVi ? 'Báo lỗi' : 'Report Bug');
        const readerReportTooltip = (typeof window !== 'undefined' && typeof window.t === 'function')
            ? window.t(activeLang, 'reportBugTooltip')
            : (isVi ? 'Báo lỗi trang tài liệu này' : 'Report an issue on this page');

        const readerBar = document.createElement('div');
        readerBar.id = 'doccleaner-reader-bar';
        readerBar.innerHTML = `
            <div class="dc-bar-brand">
                <span class="dc-logo">DocCleaner</span>
                <span class="dc-badge studocu">${isVi ? 'Chế độ đọc' : 'Reader Mode'}</span>
            </div>
            <div class="dc-bar-meta">
                <span id="dc-page-counter">${isVi ? `Trang 1 / ${totalPages}` : `Page 1 of ${totalPages}`}</span>
            </div>
            <div class="dc-bar-actions">
                <button id="dc-print-btn" class="dc-btn-primary studocu" title="${isVi ? 'In hoặc lưu PDF (Ctrl/Cmd + P)' : 'Print or save document (Ctrl/Cmd + P)'}">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="6 9 6 2 18 2 18 9"></polyline>
                        <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
                        <rect x="6" y="14" width="12" height="8"></rect>
                    </svg>
                    <span>${isVi ? 'In / Lưu PDF (A4)' : 'Print / Save PDF (A4)'}</span>
                </button>
                <button id="dc-report-bar-btn" class="dc-btn-report" type="button" title="${readerReportTooltip}" aria-label="${readerReportTooltip}">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ff8a65" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="m8 2 1.88 1.88"></path>
                        <path d="M14.12 3.88 16 2"></path>
                        <path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"></path>
                        <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"></path>
                        <path d="M12 20v-9"></path>
                        <path d="M6.53 9C4.6 8.8 3 7.1 3 5"></path>
                        <path d="M6 13H2"></path>
                        <path d="M3 21c0-2.1 1.7-3.9 3.8-4"></path>
                        <path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"></path>
                        <path d="M22 13h-4"></path>
                        <path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"></path>
                    </svg>
                    <span>${readerReportLabel}</span>
                </button>
                <button id="dc-close-btn" class="dc-btn-secondary" title="${isVi ? 'Thoát chế độ đọc (Esc)' : 'Exit reader mode and return to original page (Esc)'}">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                    <span>${isVi ? 'Thoát' : 'Exit Clean View'}</span>
                </button>
            </div>
        `;
        document.body.appendChild(readerBar);

        // Setup interaction events
        document.getElementById('dc-print-btn').addEventListener('click', () => {
            if (typeof window.__dcShowPrintToast === 'function') {
                window.__dcShowPrintToast();
            }
            window.print();
        });
        document.getElementById('dc-report-bar-btn').addEventListener('click', () => {
            openReportBugPage('reader_bar', { site: 'studocu', lang: activeLang });
        });
        document.getElementById('dc-close-btn').addEventListener('click', () => {
            cleanupStudocuReaderMode();
        });

        // Escape key listener
        const keyHandler = (e) => {
            if (e.key === 'Escape' || e.keyCode === 27) {
                cleanupStudocuReaderMode();
            }
        };
        window.addEventListener('keydown', keyHandler);
        window.__dcStudocuKeyHandler = keyHandler;

        // Dynamic Page Counter via IntersectionObserver
        const counterEl = document.getElementById('dc-page-counter');
        if (counterEl && 'IntersectionObserver' in window) {
            const observer = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        const idx = entry.target.dataset.pageIndex;
                        if (idx) {
                            counterEl.textContent = isVi 
                                ? `Trang ${idx} / ${totalPages}`
                                : `Page ${idx} of ${totalPages}`;
                        }
                    }
                }
            }, {
                threshold: 0.2
            });
            document.querySelectorAll('.clean-page-wrapper').forEach(el => observer.observe(el));
            window.__dcStudocuCounterObserver = observer;
        }

        if (overlayUI) {
            overlayUI.remove();
        }

        setTimeout(() => {
            window.print();
        }, 350);

    } catch (err) {
        console.error('DocCleaner Studocu error:', err);
        if (overlayUI) overlayUI.remove();
        cleanupStudocuReaderMode();
        alert('Error: ' + (err && err.message ? err.message : err));
    }
}

/**
 * Removes the clean viewer container, reader bar, styles, and preload overlay
 * to restore the original page UI after reading or printing.
 */
function cleanupStudocuReaderMode() {
    if (window.__dcStudocuCounterObserver) {
        window.__dcStudocuCounterObserver.disconnect();
        window.__dcStudocuCounterObserver = null;
    }
    if (window.__dcStudocuKeyHandler) {
        window.removeEventListener('keydown', window.__dcStudocuKeyHandler);
        window.__dcStudocuKeyHandler = null;
    }
    const bar = document.getElementById('doccleaner-reader-bar');
    const viewer = document.getElementById('clean-viewer-container');
    const styles = document.getElementById('clean-viewer-styles');
    const overlay = document.getElementById('studocu-preload-overlay');
    if (bar) bar.remove();
    if (viewer) viewer.remove();
    if (styles) styles.remove();
    if (overlay) overlay.remove();
    revokeStudocuObjectUrls();
}

// Export functions to window scope so popup.js and router can call it
window.runStudocuCleanViewer = runStudocuCleanViewer;
window.cleanupStudocuAfterPrint = cleanupStudocuReaderMode;
window.cleanupStudocuReaderMode = cleanupStudocuReaderMode;

