# PDF Profile Editor — Project Spec

## 1. Overview

A browser-based tool that lets a user upload a filled PDF form (e.g. a visa
application form), correct a handful of profile fields, preview the result,
and download an updated PDF — all without the data ever leaving the browser.

This spec is based on reviewing a live reference app (`editor.slotboss.live`,
branded "PDF Editor") and captures its feature set and architecture so a
similar app can be built from scratch.

## 2. What the reference app does

Findings from checking the live app directly (UI walkthrough + inspecting
`localStorage` and the DOM):

| Area | Behavior observed |
|---|---|
| **Upload** | Step 1 screen: drag-and-drop or click-to-browse zone, accepts `.pdf` only. Copy states "your data is protected, nothing is sent to a server." |
| **Parse/Preview** | After upload, moves to "Step 2 · Preview." Renders the PDF pages as an image/canvas preview with zoom controls (`−` / `120%` / `+`). |
| **Update (edit fields)** | A side panel ("প্রোফাইল তথ্য" / Profile Info, marked *Optional*) exposes a *subset* of fields pulled from the form — given name, surname, passport number, NID number, date of birth, contact number, email — each as an editable text input pre-filled with the value extracted from the uploaded PDF. Copy clarifies: "only fill in what you want to change; anything left blank stays unchanged." An **"Update preview"** button re-renders the PDF preview with edited values overlaid/stamped in place. |
| **Delete** | A **"Delete saved info"** button clears the persisted profile data. |
| **Save/Export** | A **"Save & Download"** button regenerates the final PDF (with edits applied) and downloads it to the user's device. |
| **Persistence** | Entirely client-side. Two `localStorage` keys observed: `pdfstudio.lastfile` (the uploaded PDF, base64-encoded) and `pdfstudio.profile.fields` (a small JSON object of the edited field overrides). No network calls to a backend were observed for the core flow — confirms the "no data sent to a server" claim. |
| **Navigation** | Top bar: app name/home link, a "Profiles" label, and a home button. In the current build, "Profiles" is a static label (not yet a working link) — likely a placeholder for a future multi-profile switcher. |
| **i18n** | UI copy is in Bengali with some English (e.g. "Save & Download", field labels), suggesting a bilingual audience. |

**Implication for the new build:** this is a lightweight, privacy-first,
single-purpose utility — not a multi-user SaaS product. There's no
authentication, no server-side storage, and no accounts. The "everything
local" design is a feature, not a limitation, and should be preserved unless
there's a specific reason to add a backend (e.g. syncing profiles across
devices).

## 3. Goals for the new app

- Let a user upload a PDF form and correct a small set of known fields
  without re-doing the entire form by hand.
- Keep all personal data client-side by default (no server round-trip)
  unless the user explicitly opts into cloud sync.
- Make "Profiles" a real feature: support saving/switching between multiple
  named profiles (the reference app only stubs this today).
- Support upload → preview → edit → save/download → delete as first-class,
  reliable actions with clear feedback (loading states, success/error
  toasts).

## 4. Core features (v1)

1. **Upload**
   - Drag-and-drop + click-to-browse, `.pdf` only, with basic validation
     (file type, size limit, corrupt-file handling).
   - Show upload progress/parsing state.

2. **Extract & Preview**
   - Render PDF pages to canvas/image for preview (e.g. via `pdf.js`).
   - Attempt to auto-detect known fields from the PDF text layer (name,
     passport/ID number, DOB, phone, email) to pre-fill the edit panel;
     fall back to blank fields if extraction fails.
   - Zoom in/out controls; page navigation for multi-page PDFs.

3. **Edit fields**
   - Side panel listing editable fields, each showing the extracted value
     as a placeholder.
   - "Leave blank = unchanged" semantics, exactly like the reference app.
   - "Update preview" action re-renders the PDF with edits applied (client
     side, e.g. via `pdf-lib`).

4. **Save & Download**
   - Regenerate the final PDF with all edits burned in and trigger a
     browser download.
   - Optionally also offer "Save as image/PNG" of a page.

5. **Delete / Reset**
   - "Delete saved info" clears the locally stored file + field overrides
     and returns to the upload step.
   - Confirm destructive delete with a short inline confirmation (the
     reference app does not appear to confirm before deleting — worth
     improving on).

6. **Profiles (new, not just a stub)**
   - Save the current file + edits as a named profile.
   - List/select/rename/delete saved profiles.
   - Each profile stores its own PDF + field overrides in local storage
     (or IndexedDB, since PDFs as base64 strings can be large — see §6).

## 5. Suggested tech stack

- **Framework:** React or Svelte for the UI; plain HTML/JS is also viable
  given the app's small surface area (the reference app appears to be a
  lightweight vanilla/bundled JS app).
- **PDF rendering:** `pdf.js` for preview rendering.
- **PDF editing/generation:** `pdf-lib` for filling form fields / drawing
  text onto pages and re-exporting.
- **Storage:** IndexedDB (via a thin wrapper like `idb`) instead of
  `localStorage` for anything beyond trivial size — `localStorage` has a
  ~5–10MB quota and stores strings only, which is a poor fit for base64 PDF
  blobs once multiple profiles are supported.
- **Styling:** Tailwind CSS for a fast, consistent UI; supports the
  bilingual layout needs (RTL not required for Bengali, but font stack
  should include a Bengali-script webfont).
- **i18n:** a simple key-based translation layer (e.g. `i18next`) so
  Bengali/English (or more) can be toggled rather than hard-coded.

## 6. Data model

```
Profile {
  id: string (uuid)
  name: string                // user-facing label, e.g. "Anita's Visa Form"
  createdAt: ISODate
  updatedAt: ISODate
  sourcePdf: Blob              // original uploaded PDF (IndexedDB, not base64-in-localStorage)
  fieldOverrides: {
    givenName?: string
    surname?: string
    passportNumber?: string
    nidNumber?: string
    dateOfBirth?: string
    phoneNumber?: string
    email?: string
    [key: string]: string      // extensible for other form types
  }
}
```

Storage key convention: `app.profiles` (index/list of profile metadata) +
one IndexedDB record per profile for the PDF blob, to avoid loading every
PDF into memory just to render a profile list.

## 7. UI flow

1. **Home / Upload** — empty state with the upload dropzone (mirrors the
   reference app's Step 1).
2. **Preview & Edit** — two-pane layout: PDF preview (left, zoomable) +
   field-edit panel (right, scrollable, grouped by section if the form is
   long).
3. **Profiles list** — grid/list of saved profiles with open/rename/delete
   actions, and a "New profile" button that goes back to Upload.
4. Persistent top bar: app name, Profiles (functional), Home.

## 8. Non-functional requirements

- **Privacy:** all processing client-side by default; any future
  server-side sync must be opt-in and clearly disclosed, given the kind of
  data involved (names, ID numbers, DOB, contact info).
- **Performance:** PDF parsing/rendering should not block the UI thread for
  large files — use a Web Worker for `pdf.js`/`pdf-lib` operations where
  practical.
- **Browser support:** modern evergreen browsers (Chrome, Edge, Firefox,
  Safari); no IE11.
- **Accessibility:** form fields need proper labels (the reference app's
  icon+label pattern should map to real `<label for>` associations);
  sufficient color contrast for status badges.
- **i18n:** Bengali + English at minimum, structured so more locales can be
  added without code changes to components.

## 9. Suggested file/folder structure

```
/src
  /components
    UploadDropzone.tsx
    PdfPreview.tsx
    FieldEditPanel.tsx
    ProfileList.tsx
    TopNav.tsx
  /lib
    pdfParse.ts       // pdf.js extraction helpers
    pdfExport.ts       // pdf-lib fill/export helpers
    storage.ts         // IndexedDB wrapper for profiles
  /i18n
    en.json
    bn.json
  App.tsx
  main.tsx
/public
index.html
```

## 10. Phased plan

- **Phase 1:** Upload → preview (read-only) → download unchanged PDF.
  Validates the rendering pipeline end to end.
- **Phase 2:** Field extraction + edit panel + "Update preview" +
  "Save & Download" with edits applied.
- **Phase 3:** Real Profiles feature (save/list/switch/delete/rename),
  backed by IndexedDB.
- **Phase 4:** Polish — delete confirmation dialogs, loading/error states,
  multi-page navigation, i18n toggle, accessibility pass.

## 11. Open questions

- Should the new app support form templates beyond visa applications
  (e.g. generic "detect text fields in any PDF")?
- Is offline/PWA support desired (service worker + installable app)?
- Should profile export/import (as a JSON/zip bundle) be supported, so a
  user can back up or move profiles between devices without a server?
