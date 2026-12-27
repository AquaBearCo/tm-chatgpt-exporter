# Changelog

The history of the original is in `upstream/CHANGELOG.md`.

## 3.4.0

- Export appears in the expanded ChatGPT sidebar above the account row. Tampermonkey's Open exporter command is available as a fallback.
- Bulk Export always writes one archive per chat, with attachments bundled when present. Read folder remains visible without choosing an output format.
- The date filter stays. The dialog shows selected, eligible and saved counts, and offers separate controls for run limit, batch size, pause and optional jitter.

## 3.3.1

- The repository is now `AquaBearCo/tm-chatgpt-exporter`, and updates come from there. Nothing else changed. The script keeps its name in Tampermonkey, so settings and the record of saved chats stay.

## 3.3.0

- **Go back to** a day: the bulk list and the sync read back to that day instead of a number of chats, and leave out what was last changed before it.
- Chats are fetched and saved 20 at a time by default. The batch size setting now applies to the export folder too. A stored value of 100, the old default, becomes 20.

## 3.2.0

- No helper program any more. Tampermonkey saves into `chatgpt-export-ab` in the download folder, which can be a link to another place.
- What is saved is remembered in Tampermonkey. **Read folder** in the bulk export brings that in line with the files that are really there.
- The older copy of a changed chat stays in the folder, next to the new one.
- Markdown and HTML files go to the downloads themselves, since Tampermonkey does not allow these types by default.
- The script asks for `GM_download` instead of `GM_xmlhttpRequest`, and no longer for access to `127.0.0.1`.

## 3.1.0

- Exports go to `~/.chatgpt-export-ab` instead of the download folder, through a small helper program in `helper/`. Browser downloads remain as a setting.
- **Sync all chats** saves every chat that is new or has changed, and nothing else.
- The bulk list shows which chats are saved. It reads that from the folder, so files you delete or add by hand count.
- With the helper, a bulk export saves one file per chat, every ten chats. An interrupted sync goes on where it stopped.
- The script now asks Tampermonkey for `GM_xmlhttpRequest` and access to `127.0.0.1`, to reach the helper.

## 3.0.0

- Renamed to ChatGPT Exporter - AB Fork, with its own version numbers. Tampermonkey treats it as a new script.
- Installs and updates from this fork's GitHub repository, never from the original's.
- A package that Tampermonkey imports directly, made by every build.
- The settings show the name and version.
- The archive format, its schema names and version 1.0.0 stay the same.

## 2.44.1

First local release, based on ChatGPT Exporter 2.44.0.

### Fixed

- Settings differed between menus and tabs. Every menu held its own copy, and a stale copy could write old values back. There is now one store, and tabs follow each other.
- A setting could be written to one storage and read from another when a write failed. The storage is now chosen once, and a failed save is shown.
- The menu was missing in every chat opened from a page such as `/library`, because the script was not loaded there.
- The menu disappeared when ChatGPT rebuilt the part of the page that held it.
- Errors during an export were only logged. They are now shown.
- Files, images, messages or screenshot parts that could not be saved did not show. Such an export is now marked as partial.
- Bulk export recorded conversations with missing files as exported.
- In Firefox, "separate files" for images in Markdown could fail with a permission error.
- Large downloads could break because their data was released after one second.
- Midnight could show as 24:00.

### Added

- JSON archive with a manifest, checksums, and a record of every file, including missing ones.
- Floating export control with progress and cancellation.
- Retry for failed and partial conversations, and an adjustable batch size.
- Settings for the primary format, attachments, generated files, and the position and visibility of the control.
- Browser tests with Firefox and Tampermonkey.

### Changed

- File names, defaults, name and namespace. See `docs/DEVIATIONS.md`.
- Libraries are part of the script instead of being loaded from a CDN.

### Removed

- All languages but English, and language detection.
- Automatic updates.
