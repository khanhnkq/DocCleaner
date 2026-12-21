/**
 * DocCleaner sid-guard.js
 * URL hygiene, Studocu blur detection, and anti-loop reload recovery.
 * Zero dependencies; works as a browser content script or CommonJS module.
 */
(function () {
    'use strict';

    const RELOAD_COOLDOWN_MS = 30000;
    const RELOAD_KEY_PREFIX = 'dc_sid_reload_v1:';

    function isStudocuDocumentUrl(urlString) {
        if (typeof urlString !== 'string' || !urlString) return false;
        let parsed;
        try { parsed = new URL(urlString); } catch (e) { return false; }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        const hostname = parsed.hostname.toLowerCase();
        const isStudocu = hostname === 'studocu.com' || hostname.endsWith('.studocu.com') ||
            hostname === 'studocu.vn' || hostname.endsWith('.studocu.vn');
        return isStudocu && parsed.pathname.includes('/document/');
    }

    function hasSidParam(urlString) {
        if (typeof urlString !== 'string' || !urlString) return false;
        try {
            for (const key of new URL(urlString).searchParams.keys()) {
                if (String(key).toLowerCase() === 'sid') return true;
            }
        } catch (e) { return false; }
        return false;
    }

    function stripSidFromUrl(urlString) {
        if (typeof urlString !== 'string' || !urlString) return urlString;
        try { new URL(urlString); } catch (e) { return urlString; }
        if (!hasSidParam(urlString)) return urlString;
        const hashIndex = urlString.indexOf('#');
        const hash = hashIndex >= 0 ? urlString.slice(hashIndex) : '';
        const beforeHash = hashIndex >= 0 ? urlString.slice(0, hashIndex) : urlString;
        const queryIndex = beforeHash.indexOf('?');
        if (queryIndex < 0) return urlString;
        const base = beforeHash.slice(0, queryIndex);
        const kept = beforeHash.slice(queryIndex + 1).split('&').filter((part) => {
            if (!part) return false;
            const rawKey = part.split('=')[0];
            let key = rawKey;
            try { key = decodeURIComponent(rawKey); } catch (e) {}
            return key.toLowerCase() !== 'sid';
        });
        return base + (kept.length ? '?' + kept.join('&') : '') + hash;
    }

    function readNextData(doc) {
        if (!doc) return null;
        try {
            let el = typeof doc.getElementById === 'function' ? doc.getElementById('__NEXT_DATA__') : null;
            if (!el && typeof doc.querySelector === 'function') el = doc.querySelector('#__NEXT_DATA__');
            if (!el) return null;
            const raw = typeof el.textContent === 'string' && el.textContent
                ? el.textContent
                : (typeof el.innerText === 'string' ? el.innerText : '');
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : null;
        } catch (e) { return null; }
    }

    function imageHasBlurredAsset(img) {
        if (!img) return false;
        const candidates = [];
        try {
            if (typeof img.getAttribute === 'function') {
                for (const attr of ['src', 'data-src', 'data-original', 'srcset', 'data-srcset']) {
                    const val = img.getAttribute(attr);
                    if (typeof val === 'string' && val) candidates.push(val);
                }
            }
        } catch (e) {}
        try {
            if (typeof img.src === 'string' && img.src) candidates.push(img.src);
            if (typeof img.currentSrc === 'string' && img.currentSrc) candidates.push(img.currentSrc);
        } catch (e) {}
        return candidates.some((value) => value.includes('/html/pages/blurred/'));
    }

    function extractDocIdFromUrl(urlString) {
        if (typeof urlString !== 'string' || !urlString) return null;
        try { const m = new URL(urlString).pathname.match(/\/document\/(?:[^/]+\/)*(\d+)\/?$/i); return m ? m[1] : null; }
        catch (e) { return null; }
    }

    function detectBlurredStudocuState(doc, hrefArg) {
        const spec = doc && typeof doc === 'object' && typeof doc.querySelectorAll !== 'function' &&
            ('nextDataText' in doc || 'imageSrcs' in doc || 'href' in doc) ? doc : null;
        const target = spec ? null : (doc || (typeof document !== 'undefined' ? document : null));
        const href = typeof hrefArg === 'string' ? hrefArg
            : (hrefArg && typeof hrefArg.href === 'string' ? hrefArg.href
                : (spec && typeof spec.href === 'string' ? spec.href : ''));
        let data = null;
        if (spec) {
            if (typeof spec.nextDataText === 'string' && spec.nextDataText) {
                try { const p = JSON.parse(spec.nextDataText); data = p && typeof p === 'object' ? p : null; } catch (e) {}
            }
        } else data = readNextData(target);
        const pageProps = data && data.props && data.props.pageProps;
        const access = pageProps && pageProps.documentAccess;
        const nextId = pageProps && pageProps.document ? pageProps.document.id : null;
        const urlId = extractDocIdFromUrl(href);
        const stale = !!(urlId && nextId !== null && nextId !== undefined && nextId !== '' && String(urlId) !== String(nextId));
        const hasBlurredPages = !stale && !!(access && access.hasBlurredPages === true);
        let blurredAssetCount = 0;
        if (spec) {
            const srcs = Array.isArray(spec.imageSrcs) ? spec.imageSrcs : [];
            blurredAssetCount = srcs.filter((src) => typeof src === 'string' && src.includes('/html/pages/blurred/')).length;
        } else {
            try {
                const imgs = target && typeof target.querySelectorAll === 'function' ? target.querySelectorAll('img') : [];
                for (const img of imgs) if (imageHasBlurredAsset(img)) blurredAssetCount++;
            } catch (e) {}
        }
        return { hasBlurredPages, blurredAssetCount };
    }

    function normalizePathname(pathname) {
        let normalized = typeof pathname === 'string' && pathname ? pathname : '/';
        if (normalized.length > 1) normalized = normalized.replace(/\/+$/, '');
        return normalized || '/';
    }

    function readCooldownStamp(storage, key) {
        if (!storage) return null;
        try {
            if (typeof storage.getItem === 'function') return storage.getItem(key);
            return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null;
        } catch (e) { return null; }
    }

    function writeCooldownStamp(storage, key, value) {
        if (!storage) return false;
        try {
            if (typeof storage.setItem === 'function') { storage.setItem(key, value); return true; }
            storage[key] = value;
            return true;
        } catch (e) { return false; }
    }

    function getDefaultStorage() { try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null; } catch (e) { return null; } }

    function resolveBlurredFlag(opts) {
        if (opts.isBlurred === true || opts.blurred === true || opts.hasBlurredPages === true) return true;
        const state = opts.state || opts.blurredState;
        if (state && typeof state === 'object') {
            if (state.hasBlurredPages === true) return true;
            if (typeof state.blurredAssetCount === 'number' && state.blurredAssetCount > 0) return true;
        }
        return false;
    }

    function evaluateSidRecovery(input, isBlurredArg, storageArg, nowMsArg) {
        const isOptions = input && typeof input === 'object' &&
            ('url' in input || 'isBlurred' in input || 'state' in input || 'storage' in input || 'nowMs' in input);
        const opts = isOptions
            ? input : { url: input, isBlurred: isBlurredArg, storage: storageArg, nowMs: nowMsArg };
        const url = typeof opts.url === 'string' ? opts.url : '';
        if (!isStudocuDocumentUrl(url) || !hasSidParam(url)) return { action: 'none', cleanUrl: null };
        const cleanUrl = stripSidFromUrl(url);
        if (cleanUrl === url) return { action: 'none', cleanUrl: null };
        if (!resolveBlurredFlag(opts)) return { action: 'clean-history', cleanUrl };

        let parsed;
        try { parsed = new URL(url); } catch (e) { return { action: 'none', cleanUrl: null }; }
        const key = RELOAD_KEY_PREFIX + normalizePathname(parsed.pathname);
        const storage = opts.storage !== undefined ? opts.storage : getDefaultStorage();
        const nowMs = typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
        const rawStamp = readCooldownStamp(storage, key);
        const lastMs = typeof rawStamp === 'number' ? rawStamp : Number(rawStamp);
        const hasStamp = (typeof rawStamp === 'number' || (typeof rawStamp === 'string' && rawStamp !== '')) && Number.isFinite(lastMs);
        if (hasStamp && nowMs >= lastMs && (nowMs - lastMs) < RELOAD_COOLDOWN_MS) {
            return { action: 'none', cleanUrl };
        }
        if (!writeCooldownStamp(storage, key, String(nowMs))) {
            return { action: 'none', cleanUrl };
        }
        return { action: 'reload-clean', cleanUrl };
    }

    const api = { isStudocuDocumentUrl, stripSidFromUrl, detectBlurredStudocuState, evaluateSidRecovery };
    if (typeof window !== 'undefined') {
        window.DocCleanerSidGuard = api;
        for (const key of Object.keys(api)) window[key] = api[key];
    }
    if (typeof globalThis !== 'undefined') {
        globalThis.DocCleanerSidGuard = api;
        for (const key of Object.keys(api)) globalThis[key] = api[key];
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
