# Agent notes

Project conventions that the code does not make obvious. See `README.md` for setup. This is a local fork: `tm.js` and `upstream/` are the original and stay unchanged.

## Testing

- `pnpm test` runs `tsc` and vitest. `vitest.config.ts` is standalone and does not load vite-plugin-monkey.
- `node --test` does not work here. Use vitest, mock browser-only modules with `vi.mock` and stub `location` with `vi.stubGlobal`.
- `pnpm test:browser` runs the built script in Firefox with Tampermonkey, against the mock site in `tests/browser/`. Build first. Run it after every change to exports, storage or mounting: the unit tests cannot see Firefox's sandbox.
- Tampermonkey updates installed copies from `dist/` on `master`, when `@version` is higher. Push only tested builds there.
- Never change `UUID` in `scripts/package.mjs`. Tampermonkey uses it to update the installed script.
- `dist/`, `sbom.cdx.json` and `THIRD-PARTY-NOTICES.md` are build output and are committed. Rebuild before a commit that changes `src/`.

## Firefox sandbox

Buffers from Web APIs, `TextEncoder` included, can belong to the page and then fail in JSZip or on `slice` with "Permission denied". Read and encode bytes only through `src/utils/bytes.ts`.

## Lint

- `pnpm lint` runs oxlint for the rules, then ESLint for formatting only. Add rules to `.oxlintrc.json`. `eslint.config.js` holds style, import grouping and JSON rules, and no rules that oxlint has.
- Silence an oxlint rule with `oxlint-disable`, not `eslint-disable`. ESLint reports an `eslint-disable` for a rule it does not load as unused.

## Real conversations

Never commit a real conversation, and do not quote one in docs, tests, comments or commit messages. Write neutral text of your own instead.

- Keep raw exports outside the repository root, or `pnpm lint` reports thousands of errors on them.
- Turn one into a fixture with `scripts/sanitize-conversation.mjs`. Before committing, read the strings it reports as unknown and check that no CJK or non-placeholder text is left.
- Derive expected values from the raw data, not from what the new code outputs.

## Data comes from the API

Exports read the conversation API or data the page already holds, such as React Router `loaderData` in `src/page.ts`. Do not scrape the DOM for content. The project started DOM-based and kept breaking whenever ChatGPT changed its UI. When structured data is missing, fail with a clear error instead of falling back to DOM heuristics.

## Text export stays light

"Copy Text" is for quick sharing in chat apps, so it leaves out thinking and the source list on purpose. Do not wire the `thinking` or `sources` setting into `src/exporter/text.ts`.

## ChatGPT layout variants

ChatGPT A/B tests its layout, so different users see different variants at the same time. Fixing only the variant in front of you breaks everyone else.

- Note `Added YYYY-MM-DD` on every new selector or mount point and keep it for at least 30 days.
- Remove an old one only while already working nearby, and only after checking that no variant still renders it.
- The control lives in its own element next to `<body>` (`src/ui/host.ts`). Do not mount anything inside ChatGPT's own elements.

## UI styles

The exporter owns its styles and does not use ChatGPT's classes. Tailwind classes that ChatGPT stops using drop out of its build without notice.

- Use `ce-` kebab-case class names. No Tailwind utilities and no generic names like `Button`.
- Map ChatGPT tokens to `--ce-*` only in `src/ui/theme.css`, each with a fallback. Components use `--ce-*` only.
- Add `ce-root` to every root we render, such as the host and dialogs, so the reset applies.
- Wrap the whole reset selector in `:where()`. A bare `:is()` brings its highest specificity along and overrides component classes.
- `.ce-range` needs `appearance: auto`, and the reset must not set its background, or the range input loses its native look.
- Prefix keyframes with `ce-` so they do not collide with the page's.
- `tests/browser/run.mjs` finds controls by their accessible name and a few `ce-` classes. Rename both together.

## Folder helper

- `helper/chatgpt_export_helper.py` runs from a copy. Run `helper/install.sh` after a change to it.
- The folder is the only record of what is saved. Do not add a second one in Tampermonkey's storage for the helper's files.
- The helper never deletes or replaces an export, and never returns titles or text.
- Tests must not reach the real helper: unit tests start their own (`tests/helperProgram.ts`), and the browser tests send its port through the mock proxy.
- Save through `saveFile` in `src/utils/save.ts`, not `downloadFile`.

## Honest results

- An export that lacks anything must say so: in the outcome's `warnings`, the archive's `status` and the history. A `console.warn` alone is not enough.
- A new setting needs a default, a validator and a line in `docs/CONFIGURATION.md`. A change to the archive needs a new schema version and `docs/ARCHIVE-SCHEMA.md`.
