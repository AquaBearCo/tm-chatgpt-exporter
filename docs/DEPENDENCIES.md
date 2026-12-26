# Dependencies

Runtime versions are pinned in `package.json`, and everything below them in `pnpm-lock.yaml`. The build writes `sbom.cdx.json` (CycloneDX) and `THIRD-PARTY-NOTICES.md` from the modules that are really in the script: 56 packages, with their transitive ones.

| Package | Version | Used for |
|---|---|---|
| `preact` | 10.17.1 | Interface |
| `sentinel-js` | 0.0.7 | Noticing new messages, for the times on the page |
| `mitt` | 3.0.1 | Events of the bulk queue |
| `jszip` | 3.9.1 | ZIP files |
| `sanitize-filename` | 1.6.3 | File names |
| `urlcat` | 2.0.4 | API addresses |
| `mdast-util-*`, `micromark*` | See `package.json` | Markdown and HTML |
| `@zumer/snapdom` | 2.24.10 | Screenshot |

- Keep `jszip` at 3.9.1. From 3.10.0 it waits for an event that never comes in a userscript sandbox.
- Removed from the original: the i18n code, the CDN copies of `jszip` and `@zumer/snapdom`, and packages that no code uses any more.
- `pnpm audit --prod` reported no known vulnerabilities on 2026-12-26.
- Some icons in `src/ui/Icons.tsx` come from the original with a Font Awesome Pro 6.2.1 notice, which names a commercial license. Check that before you distribute the script.

## Network

The script talks to ChatGPT and to the folder helper on this computer. With ChatGPT it uses the session the page already has: the API, and the download addresses that API returns for files. A screenshot also loads images that are already on the page. There is no telemetry.

The helper uses Python's standard library only. It listens on `127.0.0.1:47615`, so other computers cannot reach it, and makes no connections itself. It accepts files and tells which chat ids are saved, but never sends a conversation or a title from the folder. Web pages are kept out by a header they cannot send. Other programs on this computer, also those of other users, can reach it: they could add files, but not read, replace or delete any. The folder is readable for its owner only.
