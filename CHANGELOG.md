# DocCleaner - Changelog

All notable changes to DocCleaner are documented in this file.

## [2.1.2] - 2026-12-21

### Fixed
- Studocu AI floating bar (Ask a question / Mock exam / Summary / Quiz): suppressed via hash-agnostic CSS selectors `[class*="_aiToolbarWrapper"]`, `[class*="_aiToolbar"]`, `[class*="_toolbarWithToggleListWrapper"]` and matching MutationObserver-backed adSelectors; the outer sticky nav container is intentionally preserved
- Survicate survey/feedback widget (lazy-loaded bottom-right popup): suppressed via `#survicate-box`, `[class*="survicate-"]` (covers multi-class elements), and `iframe[src*="survicate.com"]` in both CSS and JS; MutationObserver catches delayed injection

### Changed
- CSS overlay selectors are now hash-agnostic (match any Studocu CSS-module build hash, not just the hash current at time of writing)
- Survicate selector changed from `[class^="survicate-"]` to `[class*="survicate-"]` to match elements where `survicate-` is not the first class token

## [2.1.1] - 2026-12-21

### Added
- Report Bug privacy redaction system: automatically sanitizes URLs before submission, removing credentials, tokens (sid, access_token, session, etc.), and sensitive hash fragments
- Safe diagnostic telemetry: collects only allowlisted, normalized technical context (version, coarse browser family, navigation type, page counts, feature flags) with strict integer bounds and zero raw user-agent or cookie data
- Privacy-safe diagnostics preview in report.html: displays only the sanitized summary that will be sent, using textContent only (no innerHTML)
- Manual URL paste re-sanitization: re-sanitizes user-pasted document links on submit to prevent accidental token leakage
- report-telemetry.js: dual-compatible (browser global + CommonJS) pure helper module for all report privacy logic
- sid-guard.js: session ID detection, DNR Rule 1002 for ?sid= stripping, and sid-aware reload cooldown system
- Scribd page and blur counting: Report Bug diagnostics now count Scribd pages (.outer_page, .document_page) and blur overlays (.blurred_page, .page_missing_explanation) accurately without double-counting nested elements

### Changed
- content.js, popup.js, scribd_handler.js: integrated report-telemetry.js for safe report URL generation
- report.html: loads report-telemetry.js before feedback-config.js and inline script; sanitizes incoming ?url= and manual input before rendering or submitting
- Recovery notice copy: updated troubleshooting tip phrasing
- content.js collectReportDiagnostics: sets residualOverlay flag only when matched overlays lack data-dc-hidden="1" attribute and are actually visible (non-none display, non-hidden visibility, opacity > 0, non-zero bounding box)

### Fixed
- Next.js/React SSR hydration mismatch error (React #418): caused by destructive .remove() calls on SSR banner nodes inside #__next / #main-wrapper, fixed by switching to non-destructive CSS hiding (data-dc-hidden="1")
- Scribd blur detection: added .blurred_page and .page_missing_explanation selectors for proper blur state detection in Report Bug diagnostics
- URL sanitization: deduplicates mixed-case sensitive query keys (e.g., ?sid=1&SID=LEAKED) using exact case-sensitive key comparison with Object.create(null)
- Fallback URL sanitization in scribd_handler.js and report.html: fails closed (parses via new URL, allows only http:/https:, strips credentials/query/hash to origin + pathname, returns empty string on invalid/non-HTTP)

### Infrastructure
- manifest.json: wired report-telemetry.js into both Studocu and Scribd content_scripts blocks
- popup.html: loads report-telemetry.js before popup.js
- scripts/package-extension.sh: verifies report-telemetry.js presence in final ZIP
- .github/workflows/test.yml: added report-telemetry.js syntax validation
- tests/unit/test-report-telemetry.js: comprehensive unit and integration tests for all privacy redaction paths, mixed-case duplicate key stripping, Apps Script payload compatibility, and v2.1.1 version sync

## [2.1.0] - 2026-12-18

### Added
- sid-guard.js: session ID detection and sid-aware reload cooldown system
- Phase 2 session ID privacy protections

### Changed
- Improved Studocu and Scribd document cleaning workflows

## [2.0.0] - 2026-12-18

### Added
- Manifest V3 migration
- Instant Clean Session (Cookie Shield) feature for auto-resetting tracking cookies
- Study Shelf: saved document history panel with star/unstar functionality
- 4-language support: English, Vietnamese, Spanish, French
- Graphic Poster Pure Flat design system: crisp borders, zero shadows, zero filters
- Clean View & Clutter Cleaner: one-click banner and overlay removal
- Format for Print (1-Click): optimized print dialog with clean layout
- Welcome page: first-install onboarding flow
- Report Bug: quick 2-click issue reporting system

### Changed
- Complete UI redesign with navy (#091b42), lime (#c6eb34), and coral (#d94826) palette
- Popup: segmented Quick Actions / Study Shelf tab bar
- Extension icon and branding refresh

## [1.x] - Legacy

Earlier versions used Manifest V2 and provided basic Studocu/Scribd document cleaning functionality.

---

**Note:** This changelog follows factual, concise reporting. No promotional language is used.
