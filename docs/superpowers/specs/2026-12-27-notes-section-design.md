# Notes: docs, drawings and sheets inside Vault

**Date:** 2026-12-27
**Status:** Approved, including the points marked **(new)**, which were decided while writing and are listed together in §14.
**UI mockup:** `notes-ui-mockup.html` (kept outside the repo, 9 numbered screens)

---

## 1. Goal

Notes is a third app inside Vault, beside Task and Hisab. It holds three kinds of page:

- **Doc:** formatted text, readable and exportable as Markdown.
- **Drawing:** a free-form Excalidraw canvas.
- **Sheet:** an Excel-style spreadsheet with formulas.

It follows Vault's two core rules: the server stores only ciphertext, and everything works offline from a copy on the device.

## 2. Scope

### First version
| Area | What |
|---|---|
| Pages | Doc, Drawing and Sheet. One type per page. |
| Organising | Folders (one level), Task's tags, pinning, recent pages |
| Finding | Search inside every page, on the device |
| Safety | Autosave, trash with restore (30 days), both versions kept when two devices disagree |
| Files | Import and export `.md`, `.excalidraw`, `.xlsx`, `.csv`; export drawings as PNG and SVG |
| Offline | Full read and write, including images |

### Later
Embedding drawings and sheets in docs, `[[links]]` and "linked from", turning a line into a task, version history, templates, daily note.

### Out of scope
Live collaboration, Notion-style databases, AI features, sharing pages with other people, moving notes from Task (existing plain notes stay in Task, with no move action).

## 3. Names and placement

- The app switcher lists **Task, Notes, Hisab**. Today's "Notes" entry is relabelled "Task". Nothing else in Task changes.
- The header shows the open app's own name. **(new)** This turns "Task Hisab" into "Hisab".
- **Purple accent:** light `#7c3aed` (hover `#6d28d9`, soft `#f5f3ff`, line `#ddd6fe`), dark `#a78bfa` (hover `#c4b5fd`, soft `rgba(167,139,250,.14)`, line `rgba(167,139,250,.38)`). Applied through `data-app` on `<html>`, the way Hisab does it.
- **In code the new section is called "pages".** `notes` already means Task: it is the table, the API route and the saved value of `localStorage['vault-app']`. Reusing it would open the wrong app for existing users. So: `AppName = 'notes' | 'pages' | 'hisab'`, `data-app="pages"`, `components/Pages/`, `lib/pages/`, table `pages`.

## 4. Data model

### 4.1 Server table

```
pages
  id            VARCHAR  PK      client-generated UUID
  user_id       VARCHAR  FK → users.id ON DELETE CASCADE
  meta          TEXT             'v1:…' ciphertext; '' once deleted
  meta_version  INTEGER          1 on create, +1 on every meta write or delete
  meta_writer   VARCHAR          sync client_id of the last meta write
  body          TEXT NULL        'v1z:…' ciphertext; NULL for folders, empty pages and deleted rows
  body_version  INTEGER          0 until the first body write, then +1 each time
  body_writer   VARCHAR NULL
  edited_at     TIMESTAMPTZ      when the content last changed; set by the device
  deleted       BOOLEAN          tombstone
  seq           BIGINT           from sequence pages_seq, set on every write
  updated_at    TIMESTAMPTZ
  INDEX (user_id, seq)
```

- `Base.metadata.create_all` creates the table and sequence, so `run_schema_migrations` needs no entry.
- `meta` and `body` have separate versions, so renaming a page never conflicts with, or resends, its content.
- **What the server can see:** the number of rows, their sizes, when they changed, and which images belong to which row. It can't see titles, folders, tags, page types, or whether a row is a page or a folder.

### 4.2 Inside `meta` (encrypted JSON)

**Page**
| Field | Type | Notes |
|---|---|---|
| kind | `page` | |
| type | `doc`·`drawing`·`sheet` | never changes |
| title | string | "Untitled doc", "Untitled drawing" or "Untitled sheet" by default |
| folder_id | id \| null | an id with no live folder counts as null |
| tag_ids | id[] | Task's tags; ids with no live tag are ignored |
| pinned | boolean | |
| trashed_at | ISO time \| null | |
| created_at | ISO time | |
| conflict_of | page id \| null | on a conflicted copy: the page it is the other version of. It syncs, so every device shows the banner until one settles it. |

**Folder:** `kind: 'folder'`, `name`, `created_at`. Folders are sorted by name and can't contain folders.

Deleting a folder writes only its tombstone. Its pages stay and show under All pages with no folder. Deleting a tag in Task needs no write here, for the same reason.

### 4.3 Inside `body` (compressed, then encrypted JSON)

`{ v: 1, type, content, thumb? }`

| Type | `content` |
|---|---|
| doc | TipTap HTML, the format Task's notes use |
| drawing | `{ elements, appState, files }`: no deleted elements, only the background colour and grid from `appState`, and `files` maps an Excalidraw file id to `{ path, mimeType }` of an encrypted upload |
| sheet | FortuneSheet sheets with sparse `celldata`; the full `data` grid is dropped before saving |

`thumb` is a small SVG for drawings (at most 40 KB, fonts left out), so Home doesn't have to load Excalidraw. A larger drawing gets no `thumb` and shows its icon.

**Format `v1z:`** is gzip (`CompressionStream`), then AES-GCM with a random 12-byte IV, then base64. It uses the existing note key. New helpers `encryptCompressed` and `decryptCompressed` sit beside `encryptText` in `crypto.ts`.

Measured on made-up data, using the cell shape from the phone test:

| Page | Without compression | With compression |
|---|---|---|
| Sheet, 1,000 × 8 | 819 KB | 113 KB |
| Sheet, 10,000 × 8 | 8,321 KB | 1,123 KB |
| Drawing, 1,000 pen strokes | 4,604 KB | 2,036 KB |

### 4.4 Limits
- `body`: 10 MB of ciphertext. `meta`: 32 KB. The server rejects anything larger.
- Images don't count towards the limit.
- The editor warns from 8 MB. Above 10 MB it stops saving and shows a banner that stays until the page is smaller. The last saved version is safe, export still works, and leaving the page asks first.

### 4.5 Images
They use today's encrypted uploads at `/api/uploads/<page id>/<uuid>.enc`. The existing endpoints, the snapshot's `uploads` list and the offline image cache work on the user's whole upload folder, so they need no change.

- A body write carries `referenced_uploads`, and the server prunes that page's folder with the existing `prune_note_uploads`.
- **Undo must survive autosave.** While an editor is open, the list includes every image seen since the page was opened. The exact list is sent once, when the page closes. Otherwise removing an image and pressing Undo could bring back an image whose file is already gone.
- Trashed pages keep their images. Deleting a page for good removes them.
- Sheets have no images in the first version: FortuneSheet would store them inside the cell data.

## 5. Server API

### 5.1 New operations on `POST /api/sync/push`

They go through `crud._apply_sync_op` and keep its `applied_sync_ops` duplicate protection. Every write takes the per-user advisory lock Hisab uses (`_lock_hisab`, renamed `_lock_user_writes`), so `seq` order is commit order.

A write is **stale** when the row's version differs from the base version sent **and** the last writer isn't this client. This is Hisab's rule.

**`page_meta`** `{id, meta, base_version}`
- No row: insert with `meta_version = 1`, `body_version = 0`. → `applied`
- Row belongs to another user: → `error "id in use"`
- Row deleted, or stale: → `conflict`, nothing written
- Otherwise update `meta`, its version and writer, and `seq`. → `applied`

**`page_body`** `{id, body, base_version, edited_at, referenced_uploads}`
- No row: → `not_found`
- Row deleted, or stale: → `conflict`, nothing written
- Otherwise update `body`, its version and writer, `edited_at` and `seq`, then prune images. → `applied`

**`page_delete`** `{id, base_meta_version, base_body_version}`
- No row, or already deleted: → `applied`
- Either version stale: → `conflict`, so a page changed elsewhere is never purged
- Otherwise set `deleted`, empty `meta` and `body`, raise `meta_version`, set `seq`, and remove the page's upload folder. → `applied`

`SyncOpResult` gains an optional `page`: `{id, meta, meta_version, body_version, edited_at, deleted, seq}`. It is returned on `applied` and `conflict`, never with the body.

### 5.2 `GET /api/pages/changes?since=<seq>&limit=<n>`
Returns `{ pages: [{id, meta, meta_version, body_version, edited_at, deleted, seq}], next_since, more }` for rows with `seq > since`, in `seq` order. Default and maximum limit 500. Tombstones are included and kept.

**Bodies are never in this feed.** A device compares `body_version` with what it holds and downloads the difference. This keeps Home fast on a new device. It also avoids a gap: if the feed left out bodies it assumed were already sent, a page whose title changed during a first sync could stay without its content.

### 5.3 `GET /api/pages/{id}/body`
Returns `{ body, body_version }`, or 404 if the page isn't the user's or is deleted.

## 6. Client architecture

```
components/Pages/     PagesApp, Sidebar, Library, PageCard, PageBar, SearchPalette, TrashView, ConflictBanner
  editors/            DocEditor, DrawingEditor, SheetEditor   (each its own lazy chunk)
lib/pages/
  types.ts            meta and body shapes + validation
  store.ts            decrypted metas in memory, usePages(), create/rename/move/trash/delete
  body.ts             load, save and size-check one page's body
  merge.ts            field-level meta merge, conflicted copies
  text.ts             searchable text and previews from each body type
  convert/            markdown.ts, drawing.ts, sheet.ts, xlsx.ts, csv.ts
lib/replica.ts        shared outbox and sync(): push → notes snapshot → Hisab → pages → page bodies
lib/localDb.ts        IndexedDB version 5 → 6
```

### 6.1 On the device
Three additions to IndexedDB, all holding ciphertext only:

- `pages`: rows from the change feed.
- `pageBodies`: `{ id, body, body_version, pending, rev }`.
- `meta.pages_cursor`: where the next pull starts.

As with Hisab's upgrade, an old Vault tab left open can block the new version until it is closed.

### 6.2 Saving
1. The editor saves 1.5 seconds after the last change, and when the page closes or the app goes to the background.
2. The body is encrypted and written to `pageBodies` as `pending` with a new `rev`. In the same transaction, one `page_body` op holding only `{id, base_version, rev, edited_at, referenced_uploads}` goes into the outbox.
3. The push reads the body from `pageBodies` when it sends the op.

Keeping bodies out of the outbox means a long offline session holds **one** copy of a large page, not one per save. It matters because today's `coalesce` merges an op only with the one directly before it.

Rules:
- A page has at most one queued `page_body` that isn't being sent. A newer save replaces it, with a fresh `op_id` and the older `base_version`.
- When a push is applied, `pending` is cleared only if `rev` still matches. The returned `body_version` is stored, so a device doesn't download its own upload again.
- **`base_version` is the version the editor loaded, not the newest one known.** Otherwise a pull during editing would hide a conflict and overwrite the other device's work.
- `page_meta` ops coalesce per page and keep, outside the payload, the names of the fields changed. Those names stay on the device.

### 6.3 Pushing safely
`pushOutbox` takes at most 100 operations today, with no size check. Several large pages could pass nginx's 25 MB limit, and the same batch would then fail forever. Batches will also stop at **8 MB**; a larger single operation goes alone. This covers Task and Hisab operations too.

### 6.4 Pulling
After the Hisab pull, `pullPageChanges` reads the feed from the cursor. Then up to three downloads at a time fetch bodies that are missing or have a different version, most recently edited first. Bodies marked `pending` are skipped. An interrupted download carries on at the next sync.

If another device changes a page that is open here:
- no unsaved changes: the editor loads the new version;
- unsaved changes: nothing moves, and the conflict rules below apply on push.

### 6.5 Conflicts

| Conflict | What happens |
|---|---|
| `page_meta` stale | The changed fields are applied on top of the server's copy and sent again. A rename and a pin both survive. If both devices changed the same field, the later sync wins. |
| `page_body` stale | As in Task: this device's content stays on the page, and the other version becomes a new page "<title> (conflicted copy <date>)" in the same folder, with its own image files. A banner offers **Open both** and **Keep this one**, which moves the copy to trash. |
| `page_body`, page deleted elsewhere | The content is saved as a new page with the same title, and its images are uploaded again. |
| `page_meta`, page deleted elsewhere | Dropped, unless a body edit is also waiting. |
| `page_delete` stale | Dropped. The page stays. |

If the vault is locked, conflicts stay queued, as they do for Task. Two tabs on one device share a client id, so they don't conflict: an idle tab loads the other tab's save, and if both are being edited the last save wins.

### 6.6 Trash
Moving to trash sets `trashed_at`. Trashed pages disappear from lists and search but stay readable in Trash, which has **Restore**, **Delete forever** and **Empty trash**.

Only a device can read `trashed_at`, so a device does the cleaning. When Notes opens, after a successful pull, pages trashed more than 30 days ago are deleted. A page restored on another device in the meantime makes the delete stale, so it survives.

### 6.7 Search and previews
- Metas are decrypted when Notes first opens. Bodies are then decrypted one at a time in idle moments.
- What stays in memory is each page's plain text and a small preview, keyed by `body_version`. Nothing decrypted is written to disk.
- Search covers titles, doc text, drawing labels and sheet cells. Title matches come first. Sheet results name the cell, such as "Cell A2".
- Until indexing finishes, the search box says "Still reading N pages".

## 7. Editors

### 7.1 Doc
- Reuses `TipTapEditor`, adding tables and the full-page layout. Task's editor keeps its current buttons.
- **Text / Markdown switch (new):** Markdown view is an editable text box. Going back to Text converts it only if it was changed, because the conversion library is an early release and may not keep everything.
- Toggles are written as `<details><summary>`, through `parseMarkdown` and `renderMarkdown` on the existing Toggle extension.
- Imported Markdown is parsed through TipTap's schema, which drops scripts and unknown HTML. Remote images become links, so opening a page never contacts another site.

### 7.2 Drawing
- `@excalidraw/excalidraw` with the `theme` prop following Vault.
- Its own open and save-to-file actions are hidden, since Vault's page menu has them. Web embeds, the online shape library and Mermaid (text to diagram, about 2 MB more) are turned off, so drawings never contact another site. A web page in an imported or pasted drawing becomes a box with its link.
- **Fonts are served by Vault.** By default Excalidraw loads them from a CDN, which breaks offline use. The build copies them and sets `EXCALIDRAW_ASSET_PATH`. The Xiaolai font (12 of 13 MB, Chinese characters) is left out, so Chinese text uses the device's font.
- Pasted images are encrypted and queued with `queueImageUpload`.
- On phones a drawing opens with the Hand tool.

### 7.3 Sheet
FortuneSheet, which passed the phone test. What the test showed carries over:

- **Sheet list:** no row of tabs. The four-box button opens the list, the open sheet's name stays beside it, and the list closes after a pick.
- **Pull-to-refresh:** dragging down at the top reloaded the page. The fix is a non-passive `touchmove` listener on the grid, `touch-action: none`, and `overscroll-behavior: none`.
- **Toolbar:** undo, redo, bold, italic, strike, fill, alignment, rupee and percent formats, borders, links, quick formula. No images.
- Fonts, colours and selection are restyled to match Vault. The amount format uses Indian grouping.
- **Safety:** FortuneSheet writes the text of cells, and anything pasted, to the page as unchecked HTML, so a shared `.xlsx` or a copied web page could run code in Vault. `vite.fortune.ts` sends all of that through an allow-list (`lib/pages/safeHtml.ts`) when the app is built. The same file holds the small behaviour changes: Indian grouping, numbers on the right, a filter that covers the whole table, English only. The build fails if an update of FortuneSheet no longer fits them.
- **Typing:** the grid only takes a cell over on Enter. What is typed until then is saved too, so closing the page loses nothing.

## 8. Import and export

| File | Import | Export |
|---|---|---|
| `.md` | New doc, titled from the first heading or the file name | `.md`; with images, a `.zip` holding the `.md` and an `images` folder **(new)** |
| `.excalidraw` | New drawing, its images encrypted and uploaded | `.excalidraw`, PNG, SVG |
| `.xlsx` | New sheet with all its tabs | `.xlsx` |
| `.csv` | New sheet | The open tab |

- Excel files use ExcelJS directly. `@corbe30/fortune-excel` was tested first and fell short: exported numbers became text, and frozen rows, links and column widths were lost.
- **Kept:** values, formulas, dates, number formats, fonts, colours, borders, alignment, merged cells, column and row sizes, hidden and frozen rows and columns, links. **Left out:** charts, pictures, comments, drop-down lists, conditional colours, and protection. The old `.xls` format isn't read; the message says to save it as `.xlsx` first.
- A `.csv` never turns text into a formula, and codes such as `007` stay text.
- Everything runs in the browser. A file that can't be read creates no page and says why.

## 9. Screens

Numbers match the mockup.

1. **Home:** sidebar with All pages, Pinned, Recent, folders with counts, tags and Trash. Filter by type; sort by last edited, name or created; grid or list. Recent is the last 20 pages opened on this device.
2. **Menus:** app switcher, and New page with Doc, Drawing, Sheet and Import a file. A new page goes into the open folder and opens with its title selected.
3. **Doc**, 4. **Drawing**, 5. **Sheet:** page bar with folder, title (click to rename), saved state, pin and page menu. Drawing and Sheet hide the folders by default.
6. **Search:** opens with Cmd/Ctrl+K. In a doc with text selected, that shortcut stays with the editor.
7. **Phone:** folders become chips, New page is the floating button, formatting tools sit at the bottom. The phone's Back button closes the page instead of leaving Vault. **(new)**
8. **Page menu:** Move to folder, Edit tags, Duplicate, Export, Move to trash. Also Trash and the two-versions banner.

Not drawn in the mockup, in the same style: rename and delete folder, empty Home, empty folder, no search results, and "This page is still downloading".

## 10. Loading and offline app size

- Notes, Excalidraw, FortuneSheet and the Excel code are separate chunks, loaded on first use. Task and Hisab don't get slower to open.
- FortuneSheet built to 2.9 MB (651 KB gzipped) in the phone test. The service worker skips files over 2 MB by default, which would leave sheets broken offline, so `maximumFileSizeToCacheInBytes` rises to 5 MB.
- The service worker downloads these chunks in the background on every device. The total is to be measured and reported in each pull request.

## 11. Dependencies

`@excalidraw/excalidraw` 0.18.1, `@fortune-sheet/react` 1.0.4, `@tiptap/extension-table` and `@tiptap/markdown` 3.22.5 (matching the installed TipTap), `exceljs` 4.4.0, `jszip`. All are MIT licensed except JSZip, which is offered under MIT or GPL.

- The lockfile must be regenerated inside `node:24-alpine`, never on the host.
- `fake-indexeddb` (development only) lets the sync tests run two devices in one process.
- `npm audit` on the phone test reported 3 moderate issues through FortuneSheet's `uuid`, with no fix available. The advisory (GHSA-w5hq-g745-h8pq) covers uuid's v3, v5 and v6 functions; FortuneSheet imports only v4, so it doesn't affect us. With ExcelJS added, the audit also lists `unzipper` (Zip Slip) and a second `uuid`. ExcelJS uses `unzipper` only for its Node.js streaming reader, which isn't in Vault's build.

## 12. When something goes wrong

| Situation | Behaviour |
|---|---|
| Offline | Everything works. The existing "Offline, N to sync" pill counts page changes. |
| Page not downloaded yet, offline | "This page hasn't reached this device yet. It will open once you're online." |
| Page can't be decrypted | Listed as "Unreadable page". It is never overwritten or cleaned from trash. |
| Editor chunk fails to load | A message with **Try again**; the page's content is untouched. |
| Device storage full | The save fails visibly: a banner with **Export this page**. |
| Server rejects an operation | Logged. A rejected body stays on the device, marked "Not synced". Unlike Hisab, it isn't dropped silently. |
| Logout | `deleteDB` already removes the new stores, after the existing warning about unsynced changes. |
| Account deleted | Rows go by cascade; uploads by the existing folder removal. |

## 13. Testing and delivery

### Automated (Vitest)
- `v1z:` round trip, wrong key, damaged data.
- Metadata merge: different fields, same field, deleted page.
- Outbox: one queued body per page, `rev` handling, base version from the editor, 8 MB batches.
- Search text and previews for each type.
- Conversions: Markdown with tables, checklists and toggles; CSV; Excalidraw with images.

- Two simulated devices for every row in §6.5 (`lib/pages/sync.test.ts`), against an in-memory server or, with `VITE_TEST_USERS`, the real local one.

### Server
A check script (`backend/scripts/check_pages.py`): create, update, stale, deleted, another user's id, oversize, repeated operation, paging, image pruning, and two concurrent writers.

### By hand
Two browser contexts as two devices, offline and online, for each row in §6.5; light and dark; 1280 and 390 px. On the user's phone: typing, drawing with a finger, sheet scrolling, pull-to-refresh, and opening each page type offline.

### Delivery
| Pull request | Contents |
|---|---|
| 1 | Server, sync, Home, folders, tags, search, trash, Docs, `.md` import and export |
| 2 | Drawings, with import and export |
| 3 | Sheets, with `.xlsx` and `.csv` |

Each can be used on its own. New page offers only the types that have shipped. After each deploy, close other Vault tabs so the device database can upgrade.

## 14. Decided while writing (approved 2026-12-27)

1. The header shows only the open app's name, so "Task Hisab" becomes "Hisab" (§3).
2. The Markdown view can be edited, not just read (§7.1).
3. A doc with images exports as a `.zip` (§8).
4. The phone's Back button closes the open page (§9).
5. Delivery in three pull requests, Docs first (§13).
