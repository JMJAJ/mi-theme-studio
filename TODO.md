# Mi Theme Studio TODO

## Done in the Tauri rewrite

- [x] Tauri v2 + React + TypeScript shell (menus, navigator, explorer, tabs, inspector, dock, status bar, command palette, shortcuts).
- [x] Safe `.mtz`/`.zip` import with limits and unsafe-path reporting; nested component archives expanded.
- [x] Byte-preserving export with verification, atomic writes and backups; package report.
- [x] `description.xml` form editor that preserves unknown fields and comments; XML/text editor; image, font and audio previews.
- [x] Rename/duplicate/move/delete/replace, multi-select, drag to move, drop files from Windows.
- [x] Undo/redo with history; unsaved indicators; recovery copy of unsaved work.
- [x] Validation: XML syntax, image headers, MAML image references, component layout, metadata.
- [x] Local reference packages with copy-to-project and attribution.
- [x] ADB: discovery, device states, details, screenshots (timeout/cancel), confirmed + verified copy to device.
- [x] Browse Theme Manager's cached theme names, authors, component lists and local previews over ADB (read-only).
- [x] Open supported modules from an already cached phone theme as a read-only reference, with title/author metadata and existing copy attribution.
- [x] Theme store: shelves, categories, search, theme details, verified free downloads, apply all or selected parts.

## Online themes and remixing

- [x] Product lists for shelves/subjects (needs Theme Manager's client parameters; see docs/online-catalog.md).
- [x] Theme details with screenshots, description, designer and stats.
- [x] Downloads of free themes, SHA-1 verified; paid themes refused, rights/DRM never bypassed.
- [x] Open supported modules from an already cached Theme Manager theme as a read-only reference with attribution.
- [x] Open a downloaded store theme as a reference, apply selected parts, or open it whole as a new project.
- [x] Fonts, wallpapers and ringtones from the store: browse, search, preview ringtones, download, apply as theme parts.
- [ ] Extend `.mrc` to MTZ component mapping for more regional resource types and verify licensing terms for reuse/export. The cache reference reads already-present files only; it does not call store download or rights endpoints.
- [x] Search (`/thm/search/v2/npage`, `category=Compound`).

## Device

- [x] Live screen mirroring with bundled scrcpy 3.3.1 (pinned, checksum-verified, Apache-2.0); its adb is also used when no other adb is found.
- [x] Theme Manager intents investigated (docs/device-integration.md): editor apply entry point (absent in global builds), deep links to store items and settings.
- [x] Apply on phone where Theme Manager supports it: confirmation, verified push, screenshot afterwards; previous theme stays in My themes. Not yet exercised on a supporting (China) build.
- [x] Experimental non-root permanent apply (AOD): sticky boot-animation validation blocker; Theme Manager/AOD and AOD-full modes; MAML lockscreen install (`lockstyle` + `lock.xml type=maml`, reboot), wallpaper and theme files. On `.19`, AOD does not reliably prepare the customized icon cache or launcher home-clock cache. The verified all-three route is apply through Theme Manager 3.0.5.16, then update to `.19` without reapplying; the update preserves `.16`-built state. Clean factory `.19` all-three support remains unsolved; old Settings/SystemUI vector resources remain incompatible.
- [x] Remove AOD blocker / restore the normal AOD category from the Phone page.
- [ ] Device-resolution preview of individual resources (e.g. icon masks at the device's density).

## Editor and package quality

- [x] Theme Mixer vertical slice: compose lock-screen and icon parts from the open reference package as one undoable, attributed change.
- [x] Theme Mixer: multiple simultaneous sources, picked visually, with single icons and lock-screen files included or left out.
- [x] System screens preview (notifications, control center, volume, home, recents, Settings, Phone, Messages, chat) in light and dark mode, with click-to-edit colours. Which colour paints what comes from resource names, HyperOS's own values and screenshots; not yet compared on a phone.
- [x] Colour pairs: light and dark values side by side, palette changes, suggested dark values, and checks for missing dark values and hard-to-read text. In dark mode the phone reads only `nightmode/` (`ThemeResources`), and `miuix_…_light` names become `miuix_…_dark` there.
- [x] System screens editor: control center and volume panel edited in place (colour, picture, icon, states, sizes by dragging, ready-made tile styles). Sizes and picture names come from the HyperOS 3 plugin's own layouts and code; not yet tried on a phone.
- [x] Pictures by what they are: catalogue of app, Settings, status bar, dial pad, tab and button pictures per screen, sorted in by name or dropped on their spot, with every version made from one picture.
- [x] Icon sets drawn in the app, colour schemes from one accent, page backgrounds from one picture, lock screen and clock widget starters, motion presets and falling pictures.
- [x] Previews drawn from the theme's own system screens.
- [x] Built a whole theme through the app's own pages (about 1,400 files) and fixed what got in the way. Not yet applied on a phone.
- [ ] Try the control center and volume sizes on phones with HyperOS 2 and 3, and note which ones older versions ignore.
- [ ] Sizes and ready-made styles for notifications.
- [ ] Power menu in the system screens preview.
- [ ] MAML runtime preview for lock screens, clocks and widgets.
- [x] Nine-patch editor: stretch/padding overlay, ruler editing, stretched preview; compiled (npTc) and source (border) formats.
- [ ] Template-based "new component" scaffolds (with user-supplied templates; vendor templates are not bundled).
- [x] Round-trip checks against real packages (`MTS_SAMPLES`): byte-identical untouched export, reopen, edit locality, validation. Current `<theme>` root and localized `<titles>` handled.
- [x] Icon pack import (`.apk`): appfilter mapping, bitmap/vector/adaptive icons, recolour and background, source recorded. Not yet checked on a phone.
- [ ] Icon packs: `iconback`/`iconmask`/`iconupon` as the theme's mask for uncovered apps.
- [x] Multi-file find-and-replace across text and XML files (inside component archives too), one undoable change, XML kept well-formed.

## Research notes

- Local reverse-engineering inputs live in the ignored `source/research-inputs/` folder and stay private.
- Catalog findings are summarized in docs/online-catalog.md; device findings in docs/device-integration.md.
