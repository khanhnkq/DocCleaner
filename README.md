# 🚀 DocCleaner - Better Studocu & Scribd Reader (Free)

An intelligent, lightweight Chrome Extension designed for a **better, distraction-free reading experience** and **clean print-friendly document formatting** on Studocu and Scribd — **100% Free**.

Think of it as **"Reader Mode" for academic study platforms**, tailored specifically for clean document viewing and distraction-free reading.

> **Version:** `v2.1.2` (Studocu & Scribd Clean Reader · Free & Open Source)  
> 🌐 **Official Website:** [https://khanhnkq.github.io/DocCleaner/](https://khanhnkq.github.io/DocCleaner/)

![DocCleaner v2.1.2 Demo](assets/demo/doccleaner_demo.gif)

---

## ✨ Key Features

### 1. 📖 Interactive Clean Reader Mode (v2.1.2)
- **Top Reader Bar:** Fixed status bar with real-time page counter (`Page X of Y`), direct "Print / Save PDF (A4)" button, and "Exit Clean View".
- **Day-0 Onboarding Tour & First-Mile Guidance:** Automated 3-step welcome guide, first-run FAB pulse, and smart print dialog recommendations (Zero-blank A4 tips).
- **Clean Studocu Viewing:** Automatically cleans the viewing canvas, removes intrusive promotional banners, and provides a focused study environment.
- **Clean Scribd Viewing:** Strips visual clutter, hides cookie popups, and optimizes text clarity for seamless reading.
- Seamless automatic detection for `studocu.com`, `studocu.vn`, and `scribd.com`.

### 2. 📚 Smart Study Shelf & Starred Favorites
- **Auto-Saved Local History:** Automatically remembers up to 25 recently cleaned documents in local browser storage (`chrome.storage.local`) with zero cloud tracking.
- **Starred Favorites (Eviction Immunity):** Pin important exam notes with 1 click so they stay permanently accessible at the top of your Study Shelf.
- **1-Click Launch & Clean Management:** Reopen any saved document directly, remove individual items, or clear the entire shelf with an inline confirmation bar.

### 3. 🛡️ Instant Clean Session Shield & Ultra-Light RAM Engine (New in v2.0)
- **Race-Free Instant Clean Session (`declarativeNetRequestWithHostAccess`):** Automatically strips tracking/session cookies at the network layer on supported study domains so documents load cleanly on first open, with an instant 1-click popup toggle (`Instant Clean Session`) if you want to stay signed in.
- **Smooth Next.js SPA Switching & Scanned-PDF HD Preservation:** Automatically refreshes stale SPA document metadata, resolves true page numbers, and preserves HD `bg{hex}.png` backgrounds for scanned PDFs.
- **Instant Clean at `document_start`:** Minimizes floating overlays, CSS Module inline banners, and cookie consent backdrops (OneTrust, Didomi) before the page finishes loading.
- **Transient Blob URL Engine (>90% RAM Savings):** Employs transient Blob URLs instead of heavy Base64 strings, eliminating tab freezing and browser lag on student laptops.

### 4. 📄 Smart Print Layout & A4 Document Formatter (Zero Blank Pages)
- Pre-renders document pages smoothly to eliminate blank sections and virtual scrolling artifacts.
- Automatically calculates scaling and centers pages into clean, crisp, print-ready A4 dimensions (`210mm × 296mm`) with zero alternating blank pages.

### 5. ⚡ 1-Click Compact Floating Action Button & Reader Toolbar
- Sleek 44px compact floating action button positioned at the bottom-right corner.
- One single click triggers the entire flow: Clean Layout ➔ Preload Pages ➔ A4 Centering ➔ Open Native Print Dialog without DOM destruction race conditions.

### 6. 🌐 4-Language Support & Native Store Locales (EN, VI, ES, FR)
- Instant one-tap language switching between **English**, **Tiếng Việt**, **Español**, and **Français** (`[VN] [EN] [ES] [FR]`) right inside the popup and welcome guide.
- Native Chrome Extension `_locales` metadata (`en`, `vi`, `es`, `es_419`, `fr`) built into the extension package.

---

## 🆕 Release Notes

### v2.1.0
- **1-Click Report Bug Workflow (Zero New Permissions):** Added a visible Report Bug button right next to the floating Download FAB (`#dc-report-fab-btn`), inside the Clean Reader Mode toolbar (`#dc-report-bar-btn` on Studocu & Scribd), and in the 320px Popup footer (`#reportBugBtn`), opening a 2-tap multilingual diagnostic page (`report.html` in EN/VI/ES/FR) pre-filled with page context.
- **Upgraded Diagnostic Offboarding (`uninstall.html`):** Redesigned with 4-language 1-tap diagnostic reason cards plus an optional platform & broken-link bar for faster bug triage.
- **Centralized Feedback Endpoint (`feedback-config.js`):** Single-source endpoint configuration shared by `report.html` and `uninstall.html`, strictly excluded from the Chrome Web Store extension ZIP.

### v2.0.0
- Instant Clean Session Shield (`declarativeNetRequestWithHostAccess`) with 1-click popup toggle, seamless Studocu Next.js SPA switching, HD scanned-PDF background preservation, and native 5-locale `_locales` Chrome Web Store metadata.

---

## 🛠 Installation Guide

### Option 1: Download `.zip` File (Recommended for Users)
1. Download **`DocCleaner-v2.1.2.zip`** from [Releases](https://github.com/khanhnkq/DocCleaner/releases).
2. Extract the ZIP file to a local folder.
3. Open `chrome://extensions/` ➔ Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the extracted folder.

### Option 2: Clone via Git (For Developers)
```bash
git clone https://github.com/khanhnkq/DocCleaner.git
```
Open `chrome://extensions/` ➔ Enable **Developer mode** ➔ Click **Load unpacked** and select the project folder.

---

## 🎯 How to Use

1. Open any study document on **Studocu** or **Scribd**.
2. DocCleaner automatically enables the clean reading view.
3. Click the floating **"Format for Print"** button at the bottom-right (or open the popup).
4. Wait a few seconds while pages are preloaded into a clean print layout.
5. In the Chrome print dialog, choose **"Save as PDF"** to save your clean study notes.

---

## 🔒 Privacy & Safety

DocCleaner runs **100% locally in your browser**:
- ❌ **NO** data collection or user tracking.
- ❌ **NO** external servers or cloud dependencies.
- ❌ **NO** analytics or third-party scripts.
- ✅ **100% Free and Open Source**.

---

## 📚 Development & Plans

- 🗺️ [Long-Term Product Roadmap & Growth Strategy](docs/LONG_TERM_ROADMAP.md)
- 🎨 [Design System & Visual Guidelines](docs/DESIGN_SYSTEM.md)
- 📋 [Uninstall Flow & Feedback Plan](docs/plans/UNINSTALL_FEATURE_PLAN.md)
- 🎨 [Color Palette Fix Plan](docs/plans/color_palette_fix_plan.md)
- 🏪 [Chrome Web Store Listing Copy](docs/CHROMEWEBSTORE.md)
- 🔒 [Privacy Policy](docs/PRIVACY_POLICY.md)

---

## ⚠️ Disclaimer

This project is developed strictly for **educational and personal productivity purposes**. Please respect platform Terms of Service and original authors' copyrights.
