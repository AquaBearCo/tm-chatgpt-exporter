# ChatGPT Exporter Local

A Tampermonkey userscript that archives ChatGPT conversations as complete JSON with their files.
It is a local, English-only fork of [ChatGPT Exporter](https://github.com/pionxzh/chatgpt-exporter) 2.44.0 by pionxzh, under the same MIT license.

Installable file: `dist/ChatGPT-Exporter-Local.user.js`

## Install

1. In Tampermonkey, disable the original ChatGPT Exporter, or both controls show.
2. Open `dist/ChatGPT-Exporter-Local.user.js` in Firefox, or use Tampermonkey > Utilities > Import from file.
3. Confirm the installation and reload ChatGPT. The control is at the bottom left.

The script never updates itself. `@updateURL` and `@downloadURL` are `none`.

### Upgrade this script

Install the newer file the same way. The settings and the export history stay, as long as `@name` and `@namespace` do.

### Keep the settings and export history of the original

Tampermonkey stores data per script, so a normal install starts with the defaults and an empty export history.
To take over the original's data:

1. Open the original in Tampermonkey's editor and note its `@name` and `@namespace` lines.
2. Replace the whole text with this script, put those two lines back, and save.

The settings are imported on the next page load. The original's own values are not changed or deleted.

### Roll back

- To the original: disable this script and enable the original. If you replaced it, paste `tm.js` back. Its settings are still there.
- To an earlier version of this fork: `git show <commit>:dist/ChatGPT-Exporter-Local.user.js`, and install the result.
- The supplied file is `tm.js`. The tag `upstream-2.44.0` has the matching source.

## Use

- **Export JSON** saves the open conversation.
- **Bulk export** lists your conversations and saves the selected ones, 100 per ZIP by default.
- **More formats** has Markdown, HTML, text, screenshot, OpenAI, TavernAI and Ooba formats.
- **Settings** apply at once, in all open tabs. **Reset Defaults** restores every setting and keeps the export history.
- If you hide the control, bring it back from the Tampermonkey menu.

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
    npx pnpm@8.14.1 build                # dist/, SBOM and license notices
    npx pnpm@8.14.1 test:browser:setup   # once: private Firefox, geckodriver, Tampermonkey
    npx pnpm@8.14.1 test:browser         # the built script in Firefox, against a mock ChatGPT
