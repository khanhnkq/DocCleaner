# DocCleaner - Changelog

All notable changes to DocCleaner are documented in this file.

## [2.1.1] - 2024

### Added
- Report Bug privacy redaction system: automatically sanitizes URLs before submission, removing credentials, tokens (sid, access_token, session, etc.), and sensitive hash fragments
- Safe diagnostic telemetry: collects only allowlisted, normalized technical context (version, coarse browser family, navigation type, page counts, feature flags) with strict integer bounds and zero raw user-agent or cookie data
- Privacy-safe diagnostics preview in report.html: displays only the sanitized summary that will be sent, using textContent only (no innerHTML)
- Manual URL paste re-sanitization: re-sanitizes user-pasted document links on submit to prevent accidental token leakage
- report-telemetry.js: dual-compatible (browser global + CommonJS) pure helper module for all report privacy logic

### Changed
- content.js, popup.js, scribd_handler.js: integrated report-telemetry.js for safe report URL generation
- report.html: loads report-telemetry.js before feedback-config.js and inline script; sanitizes incoming ?url= and manual input before rendering or submitting
- Instant Clean Session toggle: renamed from "Cookie Shield" for clarity
- Recovery notice copy: updated troubleshooting tip phrasing

### Fixed
- React 418 status code rejection: bypassed via fetch() instead of React Router navigation
- Phase 2 sid-guard.js: session ID detection and removal system (from v2.1.0)
- Scribd fallback report builder: now uses report-telemetry.js sanitization when available

### Infrastructure
- manifest.json: wired report-telemetry.js into both Studocu and Scribd content_scripts blocks
- popup.html: loads report-telemetry.js before popup.js
- scripts/package-extension.sh: verifies report-telemetry.js presence in final ZIP
- .github/workflows/test.yml: added report-telemetry.js syntax validation
- tests/unit/test-report-telemetry.js: comprehensive unit and integration tests for all privacy redaction paths, Apps Script payload compatibility, and v2.1.1 version sync

## [2.1.0] - 2024

### Added
- sid-guard.js: session ID detection and sid-aware reload cooldown system
- Phase 2 session ID privacy protections

### Changed
- Improved Studocu and Scribd document cleaning workflows

## [2.0.0] - 2024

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
