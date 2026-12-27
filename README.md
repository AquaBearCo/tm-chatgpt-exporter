# ChatGPT Exporter - AB Fork

A Tampermonkey userscript that archives ChatGPT conversations as complete JSON with their files.
It is the AB fork, English only, of [ChatGPT Exporter](https://github.com/pionxzh/chatgpt-exporter) 2.44.0 by pionxzh, under the same MIT license.

**Install or update:** open this link in the browser that has Tampermonkey, and press Install:

https://raw.githubusercontent.com/AquaBearCo/tm-chatgpt-exporter/master/dist/ChatGPT-Exporter-AB-Fork.user.js

## Install

1. Disable any other ChatGPT Exporter in Tampermonkey or Violentmonkey. Disable rather than delete while you still need that copy's settings or export history.
2. Open the link above and press **Install**.
3. Reload ChatGPT. Choose Export in the expanded sidebar just above the account row. If that row is not available, use Tampermonkey → Open exporter. The bottom of the settings shows which version is running.

Without the link: Tampermonkey > Dashboard > Utilities > Import from file, and choose `dist/ChatGPT-Exporter-AB-Fork-3.3.1-tampermonkey.zip` without unpacking it. Use one way or the other, or Tampermonkey may list the script twice.

### Where the exports go

Into the folder `chatgpt-export-ab` in your browser's download folder. Nothing else has to be installed.

Tampermonkey cannot save outside the download folder. To keep the exports in another place, make the folder a link to it before the first export:

    mkdir -p ~/Downloads/.chatgpt-export-ab
    ln -s .chatgpt-export-ab ~/Downloads/chatgpt-export-ab

**Save Exports To** in the settings switches to normal browser downloads.

### Upgrade

Tampermonkey checks the link for a higher `@version` by itself. To update at once, open the link again.
The settings and the export history stay. They do not carry over from builds with another name.
To stop the checks, turn off "Check for updates" in the script's settings in Tampermonkey.

To release: raise `version` in `package.json`, run the tests and the build, commit with `dist/`, and push to `master`.

### Keep the settings and export history of the original

Tampermonkey stores data per script, so a normal install starts with the defaults and an empty export history.
To take over the original's data:

1. Open the original in Tampermonkey's editor and note its `@name` and `@namespace` lines.
2. Replace the whole text with this script, put those two lines back, set `@updateURL` and `@downloadURL` to `none`, and save.

The settings are imported on the next page load. The original's own values are not changed or deleted.

### Roll back

- To the original: disable this script and enable the original. If you replaced it, paste `tm.js` back. Its settings are still there.
- To 2.44.1: `git show v2.44.1-local:dist/ChatGPT-Exporter-Local.user.js > old.user.js`, and install the result.
- The supplied file is `tm.js`. The tag `upstream-2.44.0` has the matching source.

## Use

- **Export JSON** saves the open conversation.
- **Bulk export** > **Sync all chats** lists your chats and saves those that are new, changed, or incomplete. Bulk always uses the same per-chat archive format and export folder. Set **Max chats per run** separately from **Chats per batch**, and set the wait and optional jitter between saved batches. Rerun sync to pick up eligible chats left by a limit or cancellation.
- **Go back to** in the bulk export sets the day where the list and the sync stop, instead of a number of chats. Set it to the day before your last official ChatGPT export if you keep that for the older chats. A chat counts by its last change, so an old one that you continued is included.
- The list marks each chat as New, Changed, Saved or Incomplete. You can also select chats yourself and press **Export**.
- **More formats** has Markdown, HTML, text, screenshot, OpenAI, TavernAI and Ooba formats.
- **Settings** apply at once, in all open tabs. **Reset Defaults** restores every setting and keeps the export history.
- If you hide the control, bring it back from the Tampermonkey menu.

### What is in the folder

One file per chat. When a chat has changed, the sync saves it again as a new file and leaves the older one next to it. The date in the name tells them apart. Nothing is ever replaced or deleted.

Tampermonkey remembers which chats are saved, once the browser has finished writing them. It does not notice when you delete or add files. Press **Read folder** in the bulk export and pick the folder to bring the two in line: it counts the archives that are there, also bulk ZIPs from earlier versions. Firefox asks if you want to "upload" the files. They are only read on your computer.

"Incomplete" chats are up to date, but a file could not be saved, often because ChatGPT no longer has it. A sync does not try them again. To do that, choose **Select Failed or Partial** in the list and export.

### Files

A conversation without files is one `.json`. With files it is a `.zip`:

    ChatGPT_20261226_001247_75ac93e1-1234-4567-8901-123456789abc_Hermes-Configuration.zip
        conversation.json
        manifest.json
        images/
        files/

Names are `ChatGPT_YYYYMMDD_HHMMSS_CHATID_NAME.ext`, with the UTC time of the export.
The result message, and `status` in the archive, tell a complete export from a partial one.

## Documentation

- [Archive format](docs/ARCHIVE-SCHEMA.md)
- [Settings](docs/CONFIGURATION.md)
- [Differences from the original](docs/DEVIATIONS.md)
- [Test results](docs/TEST-RESULTS.md)
- [Known limitations](docs/LIMITATIONS.md)
- [Dependencies](docs/DEPENDENCIES.md), [SBOM](sbom.cdx.json) and [license notices](THIRD-PARTY-NOTICES.md)

## Develop

Needs Node 22 or later.

    npx pnpm@8.14.1 install
    npx pnpm@8.14.1 test                 # types and unit tests
    npx pnpm@8.14.1 lint
    npx pnpm@8.14.1 build                # script, package, SBOM and license notices
    npx pnpm@8.14.1 test:browser:setup   # once: private Firefox, geckodriver, Tampermonkey
    npx pnpm@8.14.1 test:browser         # the built script in Firefox, against a mock ChatGPT
