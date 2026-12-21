/**
 * DocCleaner Phase 3 - Report Bug Privacy & Diagnostic Telemetry
 * Zero-dependency, dual-compatible (browser global + CommonJS) pure helpers.
 * No raw URL secrets, cookies, tokens, or full user-agent strings ever leave here.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DocCleanerReportTelemetry = api;
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var SENSITIVE_KEYS = {
    sid: 1, token: 1, access_token: 1, id_token: 1, refresh_token: 1, auth: 1, code: 1,
    session: 1, session_id: 1, sessionid: 1, cookie: 1, key: 1, api_key: 1, apikey: 1,
    sig: 1, signature: 1, jwt: 1, password: 1, passwd: 1, secret: 1
  };
  var NAV_TYPES = ['navigate', 'reload', 'back_forward', 'prerender'];
  var BROWSER_TYPES = ['edge', 'opera', 'brave', 'electron', 'chrome', 'firefox', 'safari', 'other'];
  var FLAG_ALLOWLIST = [
    'cookie_shield_off', 'has_blurred_access', 'blurred_assets_detected',
    'residual_overlay', 'clean_reader_open', 'sid_reload_cooldown'
  ];
  var VERSION_RE = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/;
  var DEFAULT_REPORT_URL = 'https://khanhnkq.github.io/DocCleaner/report.html';

  function isSensitiveKey(name) {
    if (typeof name !== 'string') return false;
    var lower = name.trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(SENSITIVE_KEYS, lower);
  }

  function isDocHost(hostname) {
    var host = (hostname || '').toLowerCase();
    return (
      host === 'studocu.com' || host.endsWith('.studocu.com') ||
      host === 'studocu.vn' || host.endsWith('.studocu.vn') ||
      host === 'scribd.com' || host.endsWith('.scribd.com')
    );
  }

  function isSensitiveHash(hashBody) {
    if (!hashBody) return false;
    if (hashBody.indexOf('=') !== -1) return true;
    var segments = hashBody.split(/[&/?]/);
    for (var i = 0; i < segments.length; i++) {
      if (isSensitiveKey(segments[i])) return true;
    }
    return false;
  }

  function sanitizeReportUrl(rawUrl) {
    var result = { cleanUrl: '', hadSid: false, redactedCount: 0 };
    if (typeof rawUrl !== 'string') return result;
    var trimmed = rawUrl.trim();
    if (!trimmed) return result;

    var parsed;
    try {
      parsed = new URL(trimmed);
    } catch (e) {
      return result;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return result;

    if (parsed.username) {
      parsed.username = '';
      result.redactedCount++;
    }
    if (parsed.password) {
      parsed.password = '';
      result.redactedCount++;
    }

    var keys = [];
    var seen = {};
    parsed.searchParams.forEach(function (value, key) {
      var lower = key.toLowerCase();
      if (!seen[lower]) {
        seen[lower] = true;
        keys.push(key);
      }
    });
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (isSensitiveKey(key)) {
        if (key.toLowerCase() === 'sid') result.hadSid = true;
        parsed.searchParams.delete(key);
        result.redactedCount++;
      }
    }

    if (parsed.hash) {
      var hashBody = parsed.hash.slice(1);
      if (isDocHost(parsed.hostname) || isSensitiveHash(hashBody)) {
        parsed.hash = '';
        result.redactedCount++;
      }
    }

    result.cleanUrl = parsed.toString().slice(0, 500);
    return result;
  }

  function detectBrowserFamily(userAgent) {
    if (typeof userAgent !== 'string' || !userAgent.trim()) return 'other';
    var ua = userAgent;
    if (/electron/i.test(ua)) return 'electron';
    if (/edg(e)?\/|edge\//i.test(ua)) return 'edge';
    if (/opr\/|opera/i.test(ua)) return 'opera';
    if (/brave/i.test(ua)) return 'brave';
    if (/firefox\/|fxios/i.test(ua)) return 'firefox';
    if (/chrome\/|crios/i.test(ua)) return 'chrome';
    if (/safari\//i.test(ua)) return 'safari';
    return 'other';
  }

  function normalizeVersion(value) {
    if (typeof value !== 'string') return 'unknown';
    var v = value.trim();
    return VERSION_RE.test(v) ? v : 'unknown';
  }

  function normalizeHasSid(value) {
    if (value === true || value === 1 || value === '1') return '1';
    if (value === false || value === 0 || value === '0') return '0';
    return 'unknown';
  }

  function normalizePageCount(value) {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
    if (typeof value === 'string' && !value.trim()) return null;
    var num = typeof value === 'number' ? value : Number(value);
    if (!isFinite(num)) return null;
    var intVal = Math.trunc(num);
    if (intVal < 0) return 0;
    if (intVal > 9999) return 9999;
    return intVal;
  }

  function normalizeDiagnostics(raw) {
    var input = raw && typeof raw === 'object' ? raw : {};
    var navType = typeof input.navType === 'string' ? input.navType.trim().toLowerCase() : '';
    if (NAV_TYPES.indexOf(navType) === -1) navType = 'unknown';
    var browser = typeof input.browser === 'string' ? input.browser.trim().toLowerCase() : '';
    if (BROWSER_TYPES.indexOf(browser) === -1) browser = 'other';

    var flags = [];
    if (Array.isArray(input.flags)) {
      for (var i = 0; i < input.flags.length && flags.length < 8; i++) {
        var token = typeof input.flags[i] === 'string' ? input.flags[i].trim().toLowerCase() : '';
        if (FLAG_ALLOWLIST.indexOf(token) !== -1 && flags.indexOf(token) === -1) {
          flags.push(token);
        }
      }
    }

    return {
      extVersion: normalizeVersion(input.extVersion),
      hasSid: normalizeHasSid(input.hasSid),
      totalPages: normalizePageCount(input.totalPages),
      blurredPages: normalizePageCount(input.blurredPages),
      navType: navType,
      browser: browser,
      flags: flags
    };
  }

  function normalizeBaseUrl(base) {
    if (typeof base === 'string' && base.trim()) {
      try {
        var parsed = new URL(base.trim());
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed;
      } catch (e) {}
    }
    return new URL(DEFAULT_REPORT_URL);
  }

  function buildReportPageUrl(opts) {
    var input = opts && typeof opts === 'object' ? opts : {};
    var target = normalizeBaseUrl(input.baseReportUrl);
    var params = new URLSearchParams();
    var sanitized = sanitizeReportUrl(input.pageUrl);
    if (sanitized.cleanUrl) params.set('url', sanitized.cleanUrl);

    var diag = normalizeDiagnostics(input.diagnostics);
    var version = normalizeVersion(input.extVersion);
    if (version === 'unknown') version = diag.extVersion;
    if (version !== 'unknown') params.set('v', version);

    var hasSid = diag.hasSid;
    if (hasSid === 'unknown' && sanitized.cleanUrl) {
      hasSid = sanitized.hadSid ? '1' : '0';
    }
    if (hasSid !== 'unknown') params.set('hasSid', hasSid);
    if (diag.totalPages !== null) params.set('totalPages', String(diag.totalPages));
    if (diag.blurredPages !== null) params.set('blurredPages', String(diag.blurredPages));
    if (diag.navType !== 'unknown') params.set('navType', diag.navType);
    if (diag.browser !== 'other') params.set('browser', diag.browser);
    if (diag.flags.length) params.set('flags', diag.flags.join(','));

    var query = params.toString();
    return target.origin + target.pathname + (query ? '?' + query : '');
  }

  function formatDiagnosticsSummary(raw) {
    var diag = normalizeDiagnostics(raw);
    var pages;
    if (diag.totalPages === null && diag.blurredPages === null) {
      pages = 'unknown';
    } else {
      pages = (diag.blurredPages === null ? '?' : diag.blurredPages) + '/' +
        (diag.totalPages === null ? '?' : diag.totalPages) + ' blurred';
    }
    var flags = diag.flags.length ? diag.flags.join(',') : 'none';
    return 'v=' + diag.extVersion +
      ' | browser=' + diag.browser +
      ' | nav=' + diag.navType +
      ' | hasSid=' + diag.hasSid +
      ' | pages=' + pages +
      ' | flags=' + flags;
  }

  return {
    sanitizeReportUrl: sanitizeReportUrl,
    detectBrowserFamily: detectBrowserFamily,
    normalizeDiagnostics: normalizeDiagnostics,
    buildReportPageUrl: buildReportPageUrl,
    formatDiagnosticsSummary: formatDiagnosticsSummary
  };
});
