# ChatGPT Exporter - AB Fork

A Tampermonkey userscript that archives ChatGPT conversations as complete JSON with their files.
It is the AB fork, English only, of [ChatGPT Exporter](https://github.com/pionxzh/chatgpt-exporter) 2.44.0 by pionxzh, under the same MIT license.

**Install or update:** open this link in the browser that has Tampermonkey, and press Install:

https://raw.githubusercontent.com/AquaBearCo/chatgpt-exporter/master/dist/ChatGPT-Exporter-AB-Fork.user.js

## Install

1. In Tampermonkey, turn off or delete every other ChatGPT Exporter, including earlier builds of this fork.
2. Open the link above and press **Install**.
3. Reload ChatGPT. The control is at the bottom left. The bottom of the settings shows which version is running.

Without the link: Tampermonkey > Dashboard > Utilities > Import from file, and choose `dist/ChatGPT-Exporter-AB-Fork-3.1.0-tampermonkey.zip` without unpacking it. Use one way or the other, or Tampermonkey may list the script twice.

### The folder helper

A browser script can only save to the browser's download folder. `helper/` has a small program that saves the exports in `~/.chatgpt-export-ab` instead. It needs Linux with systemd and Python 3.9 or later, and nothing else:

    helper/install.sh             # install or update, and start it at every login
    helper/install.sh uninstall   # remove it, the exports stay
    systemctl --user status chatgpt-export-ab

Without it, set **Save Exports To** in the settings to "Browser downloads".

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
- **Bulk export** > **Sync all chats** goes through your whole chat list and saves every chat that is new or has changed since. Run it again whenever you like: what is saved already is not fetched again.
- The list marks each chat as New, Changed, Saved or Incomplete. You can also select chats yourself and press **Export**.
- **More formats** has Markdown, HTML, text, screenshot, OpenAI, TavernAI and Ooba formats.
- **Settings** apply at once, in all open tabs. **Reset Defaults** restores every setting and keeps the export history.
- If you hide the control, bring it back from the Tampermonkey menu.

### What is in the folder

`~/.chatgpt-export-ab` holds the latest copy of each chat, one file per chat. When a chat has changed, its older copy moves to `previous/`. Nothing is ever deleted, so empty `previous/` yourself if it grows too large.

The folder itself is the record of what you have. Delete a file and the next sync fetches that chat again. Copy an archive in, also a bulk ZIP from an earlier version, and its chats count as saved.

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
    npx pnpm@8.14.1 test                 # types, unit tests and helper tests
    npx pnpm@8.14.1 lint
    npx pnpm@8.14.1 build                # script, package, SBOM and license notices
    npx pnpm@8.14.1 test:browser:setup   # once: private Firefox, geckodriver, Tampermonkey
    npx pnpm@8.14.1 test:browser         # the built script in Firefox, against a mock ChatGPT
