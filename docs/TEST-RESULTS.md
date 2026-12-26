# Test results

## 3.3.0

| Check | Result |
|---|---|
| Types, lint | Pass |
| Unit tests | 395 of 395, in 45 files |
| Saving from Firefox through Tampermonkey into the folder | **Not tested** |
| Browser tests | **Not run** |
| Order of the chat list on the live site | **Not tested**. The stop at a day relies on it only to save time. |

## 3.2.0

| Check | Result |
|---|---|
| Types, lint | Pass |
| Unit tests | 391 of 391, in 45 files. They include whole syncs that write real files, with a stand-in for ChatGPT and for Tampermonkey's `GM_download`. |
| Read folder on a real folder of 200 archives | Pass, all 200 found |
| Saving from Firefox through Tampermonkey into the folder | **Not tested** |
| Browser tests | **Not run.** They have a new test for the folder, which has never run. |
| Export of a real conversation | **Not tested** |

## 3.1.0

| Check | Result |
|---|---|
| Types, lint | Pass |
| Unit tests | 388 of 388, in 45 files. They include whole syncs against the real helper program, with a stand-in for ChatGPT and for Tampermonkey. |
| Helper tests | 12 of 12 |
| Helper installed with `helper/install.sh` on Kubuntu | Pass. It runs, starts at login and refuses requests without its header. |
| Sending files from Firefox through Tampermonkey to the helper | **Not tested** |
| Browser tests | **Not run.** They have a new test for the helper, which has never run. |
| Export of a real conversation | **Not tested** |

## 3.0.0

The import and the live check were done on the same code under its earlier name, Patrick Fork. Installing and updating from GitHub was not tried in Tampermonkey.

3.0.0 changes the name, the update address, the version, the package and one line in the settings. The export code is the same as in 2.44.1.

| Check | Result |
|---|---|
| Types, lint | Pass |
| Unit tests | 374 of 374, in 43 files |
| Import of the package in Tampermonkey 5.5.1 on Firefox 162.0.2 | Pass |
| Loads on the live chatgpt.com after that import, without an account | Pass. The control shows, and an export without a conversation gives the right error. |
| Browser tests | **Not run for 3.0.0.** The results below are for 2.44.1. |
| Export of a real conversation | **Not tested** |

## 2.44.1

Script: `dist/ChatGPT-Exporter-Local.user.js`, SHA-256 `6afbc6ed3f07fb6ece11349d7001bdf8434e7020ce38b94e91b8109484930cfb`

| Check | Result |
|---|---|
| Types (`tsc`) | Pass |
| Lint (oxlint, ESLint) | Pass |
| Unit tests | 374 of 374, in 43 files |
| Browser tests | 24 of 24 |
| Build from a clean clone | Same file, byte for byte |

### Browser tests

2026-12-26, Firefox 162.0.2 and Tampermonkey 5.5.1 on Linux, headless, against the mock site in `tests/browser/` with made-up conversations. This is not the live chatgpt.com. See [known limitations](LIMITATIONS.md).

| Test | Result | Time |
|---|---|---|
| Fresh install gets the specified defaults, in English | Pass | 5.0 s |
| Message times show on the page in 24-hour form | Pass | 0.0 s |
| There is one control, at the bottom left, clear of native controls | Pass | 1.3 s |
| Light and dark follow the page | Pass | 0.1 s |
| The control survives navigation, sidebar changes and a replaced body | Pass | 8.5 s |
| A tab that starts on another page has the control in every chat | Pass | 0.8 s |
| JSON export: complete archive with files, name as previewed | Pass | 0.9 s |
| JSON export without files is one .json | Pass | 0.7 s |
| The other formats still work | Pass | 3.9 s |
| A failed file makes the export partial and says which | Pass | 0.7 s |
| A server error is shown and nothing is saved | Pass | 0.4 s |
| A rate limit on a file is waited out as the server asks | Pass | 3.7 s |
| A changed setting reaches the export at once | Pass | 1.1 s |
| Settings survive a reload | Pass | 0.4 s |
| Another open tab follows a change, and does not undo it | Pass | 0.8 s |
| Settings survive a script upgrade | Pass | 4.8 s |
| Settings and the expanded state survive a browser restart | Pass | 2.2 s |
| Reset Defaults restores every value, also after a reload | Pass | 0.6 s |
| Bulk export: batches of 100, JSON first, all accounted for | Pass | 52.5 s |
| Failed and partial conversations are kept apart, not marked as exported, and can be retried | Pass | 10.2 s |
| Cancel saves what was fetched and counts the rest | Pass | 3.8 s |
| A rate limit pauses the bulk export as the server asks, and the batch size setting applies | Pass | 69.1 s |
| A second copy on the page does not add a second control | Pass | 6.9 s |
| Saved over the original script, it takes over its settings and history | Pass | 21.7 s |

The mock site only answers for chatgpt.com. Its proxy refused every other host, and all of those belong to Firefox or Tampermonkey, not to this script.

The browser tests found defects that the unit tests could not, such as images missing from Markdown exports because of Firefox's userscript sandbox.
