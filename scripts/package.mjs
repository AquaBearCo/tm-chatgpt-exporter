// Packs the built script into a ZIP that Tampermonkey imports as it is:
// Dashboard > Utilities > Import from file. Runs as part of `pnpm build`.
import { readFileSync, writeFileSync } from 'node:fs'
import JSZip from 'jszip'

// 10 - Input
const { title, version } = JSON.parse(readFileSync('package.json', 'utf8'))
const FILE_NAME = 'ChatGPT-Exporter-AB-Fork'
/** Tampermonkey's id of the script. Never change it: importing a later package then updates this one. */
const UUID = 'b7d1c0de-3f0a-4c55-9e21-5a7c2f4e8d30'
/** The same input gives the same ZIP */
const DATE = new Date('2026-12-26T00:00:00Z')

// 20 - Tampermonkey's own export format: <name>.user.js and <name>.options.json
const options = {
    options: { check_for_updates: true },
    settings: { enabled: true, position: 1 },
    meta: { name: title, uuid: UUID, modified: DATE.getTime() },
}

// No <name>.storage.json: an import would replace the settings and history with it.
// Tampermonkey ignores the text files.
const readme = `${title} ${version}

Install or update in Tampermonkey
1. Turn off or delete every other ChatGPT Exporter in Tampermonkey.
2. Tampermonkey > Dashboard > Utilities > Import from file: choose this ZIP. Do not unpack it.
3. Press Import.
4. Reload ChatGPT. The Export button is at the bottom left.

Exports go to ~/.chatgpt-export-ab and need the folder helper from the repository
(helper/install.sh). Without it, choose browser downloads in the settings.

Settings shows the name and version at the bottom.
Importing a later package keeps your settings and export history.

Based on ChatGPT Exporter by pionxzh, MIT license.
`
const files = {
    [`${title}.user.js`]: readFileSync(`dist/${FILE_NAME}.user.js`),
    [`${title}.options.json`]: JSON.stringify(options),
    'README.txt': readme,
    'LICENSE.txt': readFileSync('LICENSE'),
    'THIRD-PARTY-NOTICES.txt': readFileSync('THIRD-PARTY-NOTICES.md'),
}

// 30 - Write
const zip = new JSZip()
for (const [name, data] of Object.entries(files)) zip.file(name, data, { date: DATE })
const target = `dist/${FILE_NAME}-${version}-tampermonkey.zip`
writeFileSync(target, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } }))
// oxlint-disable-next-line no-console
console.log(`packed ${target}`)
