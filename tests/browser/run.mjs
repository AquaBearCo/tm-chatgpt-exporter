/* oxlint-disable no-console */
// Acceptance tests of dist/ChatGPT-Exporter-AB-Fork.user.js in a real Firefox with
// the real Tampermonkey, against a synthetic chatgpt.com. Run setup.sh first.
//
//   node tests/browser/run.mjs            headless
//   HEADED=1 node tests/browser/run.mjs   with a window
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { DIR, createProfile, importPackage, installScript, startFirefox } from './firefox.mjs'
import { FILES, PLAIN_ID, RICH_ID, bulkId } from './fixtures.mjs'
import { startServer } from './server.mjs'

// 10 - Setup
const SCRIPT = readFileSync('dist/ChatGPT-Exporter-AB-Fork.user.js', 'utf8')
const { title: NAME, version: VERSION } = JSON.parse(readFileSync('package.json', 'utf8'))
const PACKAGE = `dist/ChatGPT-Exporter-AB-Fork-${VERSION}-tampermonkey.zip`
const HOST = '#chatgpt-exporter-local'
const chatUrl = id => `https://chatgpt.com/c/${id}`
const shots = join(DIR, 'screenshots')
mkdirSync(shots, { recursive: true })

const server = await startServer({ dir: DIR })
const { state } = server
// The next release, to test an upgrade in place
state.scripts['next.user.js'] = SCRIPT.replace(/(@version\s+)\S+/, '$199.0.0')
// The original under its own name, and this fork saved over it in Tampermonkey's editor
state.scripts['original.user.js'] = readFileSync('tm.js', 'utf8').split('\n').filter(line => !/@(?:require|updateURL|downloadURL)/.test(line)).join('\n')
state.scripts['over-original.user.js'] = SCRIPT
    .replace(/(@name\s+).+/, '$1ChatGPT Exporter')
    .replace(/(@namespace\s+).+/, '$1pionxzh')
    .replace(/(@version\s+)\S+/, '$199.0.0')

const profile = createProfile()
let driver = await startFirefox(profile, server.proxyPort)

// 20 - Page helpers
const run = (code, ...args) => driver.executeScript(code, ...args)
const until = (check, what, ms = 15_000) => driver.wait(async () => {
    try {
        return await check()
    }
    catch {
        return false
    }
}, ms, `Timed out: ${what}`)

const FIND = `
const root = [...document.querySelectorAll('${HOST} dialog[open]')].at(-1) ?? document.querySelector('${HOST}')
const find = label => [...(root?.querySelectorAll('button, [role="switch"], select, input') ?? [])].find(e => (e.getAttribute('aria-label') ?? e.textContent.trim()) === label)
`
const click = async (label) => {
    await until(() => run(`${FIND} const b = find(arguments[0]); return !!b && !b.disabled`, label), `button "${label}"`)
    await run(`${FIND} find(arguments[0]).click()`, label)
}
const setValue = (label, value) => run(`${FIND}
    const el = find(arguments[0])
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, arguments[1])
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))`, label, value)
const controls = () => run(`return document.querySelectorAll('${HOST}').length`)
const open = async (url) => {
    await driver.get(url)
    await until(controls, 'the export control')
}
const status = () => run(`return document.querySelector('${HOST} .ce-status')?.innerText ?? ''`)
const expand = async () => {
    if (await run(`return !!document.querySelector('${HOST} [data-state="collapsed"]')`)) await click('Open ChatGPT exporter')
}
const readSettings = async () => {
    await expand()
    await click('Settings')
    const values = await run(`${FIND} return {
        text: root.innerText,
        file: find('File Name').value,
        preview: root.querySelector('.ce-preview').textContent,
        destination: find('Save Exports To').value,
        format: find('Primary Export Format').value,
        images: find('Images').value,
        position: find('Export Control Position').value,
        batch: find('Bulk Export Batch Size').value,
        fields: [...root.querySelectorAll('.ce-meta-row input')].map(e => e.value),
        on: Object.fromEntries([...root.querySelectorAll('[role="switch"]')].map(e => [e.getAttribute('aria-label'), e.getAttribute('aria-checked') === 'true'])),
    }`)
    await click('Done')
    return values
}
const change = async (action) => {
    await expand()
    await click('Settings')
    await action()
    await click('Done')
}

// 30 - Download helpers
const downloads = () => readdirSync(profile.downloads).filter(name => !name.endsWith('.part'))
async function nextDownload(action, count = 1, ms = 60_000) {
    const before = new Set(downloads())
    await action()
    const fresh = () => downloads().filter(name => !before.has(name) && !existsSync(join(profile.downloads, `${name}.part`)))
    await until(() => fresh().length >= count, `${count} download(s)`, ms)
    await driver.sleep(300)
    return fresh().sort()
}
const readDownload = name => readFileSync(join(profile.downloads, name))
const openZip = name => JSZip.loadAsync(readDownload(name))
const zipJson = async (zip, path) => JSON.parse(await zip.file(path).async('string'))

// 40 - Test list
const tests = []
const test = (name, body) => tests.push({ name, body })

/** For the tests of normal downloads. The folder helper has its own test. */
const useDownloads = () => change(() => setValue('Save Exports To', 'browser'))

const DEFAULTS = {
    destination: 'helper',
    file: 'ChatGPT_{export_date}_{export_time}_{chat_id}_{title}',
    format: 'json',
    images: 'files',
    position: 'bottom-left',
    batch: '100',
    fields: ['title', '{title}', 'conversation_id', '{chat_id}', 'source', '{source}', 'model', '{model}', 'model_name', '{model_name}', 'create_time', '{create_time}', 'update_time', '{update_time}', 'export_time', '{timestamp}'],
    on: {
        'Save Attachments': true,
        'Save Generated Files': true,
        'Export Reasoning Summaries': true,
        'Export Sources': true,
        'Export Metadata': true,
        'Conversation Timestamp': true,
        'Use 24-hour format (eg. 23:59)': true,
        'Enable on HTML files': true,
        'Enable on Markdown files': true,
        'Prompt Headings': false,
        'Show Export Control': true,
    },
}
const only = ({ text: _text, preview: _preview, ...values }) => values
const CHANGED = { ...DEFAULTS, destination: 'browser', file: '{title}-{chat_id}', batch: '20', on: { ...DEFAULTS.on, 'Export Sources': false, 'Use 24-hour format (eg. 23:59)': false } }

test('the package imports into Tampermonkey and gets the specified defaults, in English', async () => {
    const zip = await JSZip.loadAsync(readFileSync(PACKAGE))
    assert.equal(await zip.file(`${NAME}.user.js`).async('string'), SCRIPT)
    const page = await importPackage(driver, PACKAGE)
    assert.ok(page.includes(NAME) && page.includes(VERSION), page)
    await open(chatUrl(RICH_ID))
    const settings = await readSettings()
    assert.deepEqual(only(settings), DEFAULTS)
    assert.ok(!/Language|🌐/.test(settings.text))
    assert.ok(settings.text.includes(`${NAME} ${VERSION}`))
    await useDownloads()
})

test('message times show on the page in 24-hour form', async () => {
    await until(() => run('return document.querySelectorAll(\'time[data-ce-timestamp]\').length === 2'), 'two message times')
    const shown = await run('return document.querySelector(\'time[data-ce-timestamp]\').innerText')
    assert.match(shown, /^\d\d:\d\d$/)
})

test('there is one control, at the bottom left, clear of native controls', async () => {
    await run('document.querySelectorAll("[aria-label=Collapse]").forEach(b => b.click())')
    await driver.sleep(1200)
    const place = await run(`const r = document.querySelector('${HOST} .ce-control-toggle').getBoundingClientRect()
        const p = document.getElementById('profile').getBoundingClientRect()
        return { left: r.left, gap: innerHeight - r.bottom, overlaps: !(r.bottom <= p.top || r.left >= p.right) }`)
    assert.ok(place.left < 40 && place.gap < 180, JSON.stringify(place))
    assert.equal(place.overlaps, false)
    await run('document.getElementById("profile").click()')
    assert.equal(await run('return window.profileClicks'), 1)
    assert.equal(await controls(), 1)
    writeFileSync(join(shots, 'collapsed-light.png'), await driver.takeScreenshot(), 'base64')
    await expand()
    writeFileSync(join(shots, 'expanded-light.png'), await driver.takeScreenshot(), 'base64')
})

test('light and dark follow the page', async () => {
    const color = () => run(`return getComputedStyle(document.querySelector('${HOST} .ce-panel')).backgroundColor`)
    assert.equal(await color(), 'rgb(255, 255, 255)')
    await run('document.documentElement.className = "dark"')
    assert.equal(await color(), 'rgb(42, 42, 42)')
    writeFileSync(join(shots, 'expanded-dark.png'), await driver.takeScreenshot(), 'base64')
    await click('Settings')
    writeFileSync(join(shots, 'settings-dark.png'), await driver.takeScreenshot(), 'base64')
    await click('Done')
    await run('document.documentElement.className = "light"')
})

test('the control survives navigation, sidebar changes and a replaced body', async () => {
    await expand()
    for (const step of [
        'document.querySelector(\'#shell a[href="/library"]\').click()',
        `document.querySelector('#shell a[href="/c/${PLAIN_ID}"]').click()`,
        'history.back()',
        'window.mock.toggleSidebar()',
        'window.mock.rerender()',
        'window.mock.replaceBody()',
        `document.querySelector('${HOST}').remove()`,
    ]) {
        await run(step)
        await driver.sleep(1200)
        assert.equal(await controls(), 1, step)
        assert.ok(await run(`return !!document.querySelector('${HOST} .ce-panel')?.offsetHeight`), `still expanded after: ${step}`)
    }
})

test('a tab that starts on another page has the control in every chat', async () => {
    await open('https://chatgpt.com/library')
    await run(`document.querySelector('#shell a[href="/c/${RICH_ID}"]').click()`)
    await driver.sleep(500)
    assert.equal(await controls(), 1)
})

test('JSON export: complete archive with files, name as previewed', async () => {
    await open(chatUrl(RICH_ID))
    const { preview } = await readSettings()
    const [name] = await nextDownload(() => click('Export JSON'))
    const withoutTime = text => text.replace(/_\d{8}_\d{6}_/, '_').replace(/\.\w+$/, '')
    assert.equal(withoutTime(name), withoutTime(preview))
    assert.match(name, new RegExp(`^ChatGPT_\\d{8}_\\d{6}_${RICH_ID}_Hermes-Configuration\\.zip$`))
    await until(async () => (await status()).includes(`Export complete: ${name}`), 'the success message')

    const zip = await openZip(name)
    const conversation = await zipJson(zip, 'conversation.json')
    const manifest = await zipJson(zip, 'manifest.json')
    const { _archive, id, ...rest } = conversation
    assert.equal(id, RICH_ID)
    assert.deepEqual(rest, JSON.parse(JSON.stringify(state.account.get(RICH_ID))))
    assert.equal(manifest.status, 'complete')
    assert.equal(manifest.conversation.branch_points, 1)
    assert.deepEqual(manifest.assets.map(asset => [asset.kind, asset.status]), [['image', 'saved'], ['attachment', 'saved'], ['generated_file', 'saved']])
    for (const file of manifest.files) {
        const data = await zip.file(file.path).async('nodebuffer')
        assert.equal(createHash('sha256').update(data).digest('hex'), file.sha256, file.path)
    }
    assert.deepEqual(await zip.file(manifest.assets[0].path).async('nodebuffer'), FILES.file_img1.data)
    assert.ok(!readDownload(name).includes('SECRET'))
    assert.ok(!JSON.stringify([conversation, manifest]).includes('SECRET'))
})

test('JSON export without files is one .json', async () => {
    await open(chatUrl(PLAIN_ID))
    const [name] = await nextDownload(() => click('Export JSON'))
    assert.match(name, new RegExp(`${PLAIN_ID}_Plain-chat-ab\\.json$`))
    assert.equal(JSON.parse(readDownload(name))._archive.status, 'complete')
})

test('the other formats still work', async () => {
    await open(chatUrl(RICH_ID))
    await expand()
    await click('More formats')
    const [markdown] = await nextDownload(() => click('Markdown'))
    const zip = await openZip(markdown)
    const text = await zip.file(/\.md$/)[0].async('string')
    assert.match(text, /^---\ntitle: Hermes Configuration\nconversation_id: 75ac/)
    assert.match(text, /!\[image\]\(assets\/image-/)
    assert.match(text, /<time datetime=/)
    assert.match(text, /example\.com/)
    await until(async () => (await status()).includes('complete'), 'Markdown done')
    const [html] = await nextDownload(() => click('HTML'))
    assert.match(readDownload(html).toString(), /data:image\/png;base64/)
    await until(async () => (await status()).includes('.html'), 'HTML done')
    const [official] = await nextDownload(() => click('OpenAI Official Format'))
    assert.deepEqual(Object.keys(JSON.parse(readDownload(official))[0]).includes('_archive'), false)
    await until(async () => (await status()).includes('.openai.json'), 'official done')
    const [tavern] = await nextDownload(() => click('JSONL (TavernAI, SillyTavern)'))
    assert.match(tavern, /\.tavern\.jsonl$/)
    await until(async () => (await status()).includes('.tavern'), 'Tavern done')
    const [ooba] = await nextDownload(() => click('Ooba (text-generation-webui)'))
    assert.ok(JSON.parse(readDownload(ooba)).internal)
    await until(async () => (await status()).includes('.ooba'), 'Ooba done')
    await click('Copy Text')
    await until(async () => (await status()).includes('Copied'), 'copied')
    const [png] = await nextDownload(() => click('Screenshot'))
    assert.deepEqual(readDownload(png).subarray(0, 4), Buffer.from([0x89, 0x50, 0x4E, 0x47]))
})

test('a failed file makes the export partial and says which', async () => {
    state.intercept = path => path.includes('/files/download/file-doc1') ? [200, {}, { status: 'error', error_code: 'file_not_found' }] : null
    await open(chatUrl(RICH_ID))
    await expand()
    const [name] = await nextDownload(() => click('Export JSON'))
    await until(async () => (await status()).includes('Partial export'), 'the partial message')
    assert.match(await status(), /notes été\.txt: file_not_found/)
    assert.equal((await zipJson(await openZip(name), 'manifest.json')).status, 'partial')
    writeFileSync(join(shots, 'partial.png'), await driver.takeScreenshot(), 'base64')
})

test('a server error is shown and nothing is saved', async () => {
    const before = downloads().length
    state.intercept = path => /\/conversation\/[^/]+$/.test(path) ? [500] : null
    await open(chatUrl(RICH_ID))
    await expand()
    await click('Export JSON')
    await until(async () => (await status()).includes('The server answered 500'), 'the error message')
    assert.equal(downloads().length, before)
})

test('a rate limit on a file is waited out as the server asks', async () => {
    let limited = false
    let retriedAt = 0
    let limitedAt = 0
    state.intercept = (path) => {
        if (!path.includes('/files/download/file_img1')) return null
        if (limited) {
            retriedAt = Date.now()
            return null
        }
        limited = true
        limitedAt = Date.now()
        return [429, { 'Retry-After': '3' }]
    }
    await open(chatUrl(RICH_ID))
    await expand()
    const [name] = await nextDownload(() => click('Export JSON'))
    assert.ok(retriedAt - limitedAt >= 2900, `${retriedAt - limitedAt} ms`)
    assert.equal((await zipJson(await openZip(name), 'manifest.json')).status, 'complete')
})

test('a changed setting reaches the export at once', async () => {
    state.intercept = null
    await open(chatUrl(RICH_ID))
    await change(async () => {
        await setValue('Images', 'omit')
        await setValue('File Name', '{title}-{chat_id}')
        await click('Save Generated Files')
    })
    const [name] = await nextDownload(() => click('Export JSON'))
    assert.equal(name, `Hermes-Configuration-${RICH_ID}.zip`)
    const manifest = await zipJson(await openZip(name), 'manifest.json')
    assert.deepEqual(manifest.assets.map(asset => asset.status), ['excluded', 'saved', 'excluded'])
    assert.equal(manifest.status, 'complete_with_exclusions')
    await change(async () => {
        await setValue('Images', 'files')
        await click('Save Generated Files')
        await setValue('Bulk Export Batch Size', '20')
        await click('Export Sources')
        await click('Use 24-hour format (eg. 23:59)')
    })
    assert.deepEqual(only(await readSettings()), CHANGED)
})

test('settings survive a reload', async () => {
    await driver.navigate().refresh()
    await until(controls, 'the control')
    assert.deepEqual(only(await readSettings()), CHANGED)
})

test('another open tab follows a change, and does not undo it', async () => {
    const [first] = await driver.getAllWindowHandles()
    await driver.switchTo().newWindow('tab')
    await open(chatUrl(PLAIN_ID))
    await change(() => setValue('Bulk Export Batch Size', '50'))
    const second = await driver.getWindowHandle()
    await driver.switchTo().window(first)
    await until(async () => (await readSettings()).batch === '50', 'the change in the first tab', 8000)
    await change(() => click('Prompt Headings'))
    await driver.switchTo().window(second)
    await until(async () => (await readSettings()).on['Prompt Headings'], 'the change in the second tab', 8000)
    assert.equal((await readSettings()).batch, '50')
    await change(async () => {
        await setValue('Bulk Export Batch Size', '20')
        await click('Prompt Headings')
    })
    await driver.close()
    await driver.switchTo().window(first)
})

test('importing the package again keeps the settings and adds no second copy', async () => {
    await importPackage(driver, PACKAGE)
    await open(chatUrl(RICH_ID))
    assert.deepEqual(only(await readSettings()), CHANGED)
    await driver.sleep(1500)
    assert.equal(await controls(), 1)
})

test('settings survive a script upgrade', async () => {
    assert.match(await installScript(driver, 'next.user.js'), /Upgrade|Update/)
    await open(chatUrl(RICH_ID))
    assert.deepEqual(only(await readSettings()), CHANGED)
})

test('settings and the expanded state survive a browser restart', async () => {
    await expand()
    await driver.quit()
    driver = await startFirefox(profile, server.proxyPort)
    await open(chatUrl(RICH_ID))
    assert.ok(await run(`return !!document.querySelector('${HOST} .ce-panel')`))
    assert.deepEqual(only(await readSettings()), CHANGED)
})

test('Reset Defaults restores every value, also after a reload', async () => {
    await click('Settings')
    await click('Reset Defaults')
    await driver.switchTo().alert().accept()
    await click('Done')
    assert.deepEqual(only(await readSettings()), DEFAULTS)
    await driver.navigate().refresh()
    await until(controls, 'the control')
    assert.deepEqual(only(await readSettings()), DEFAULTS)
    await useDownloads()
})

const report = () => run(`return document.querySelector('${HOST} .ce-export-report')?.innerText ?? ''`)
const listed = () => run(`return document.querySelectorAll('${HOST} .ce-select-list input').length`)
async function openBulk() {
    await expand()
    await click('Bulk export…')
    await until(async () => await listed() >= 200, 'the conversation list')
    await until(() => run(`${FIND} return !!find('Load 100 more')`), 'the rest of the list')
}
const select = query => run(`${FIND}
    const search = root.querySelector('input[type="search"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, arguments[0])
    search.dispatchEvent(new Event('input', { bubbles: true }))`, query).then(async () => {
    await driver.sleep(300)
    await run(`${FIND} root.querySelector('.ce-select-toolbar input[type="checkbox"]').click()`)
    await driver.sleep(300)
})

test('bulk export: batches of 100, JSON first, all accounted for', async () => {
    await open(chatUrl(PLAIN_ID))
    await openBulk()
    assert.equal(await run(`${FIND} return root.querySelector('.ce-action-bar select').value`), 'JSON (ZIP)')
    writeFileSync(join(shots, 'bulk.png'), await driver.takeScreenshot(), 'base64')
    await select('')
    const names = await nextDownload(() => click('Export'), 2, 240_000)
    await until(async () => (await report()).includes('All 200 conversations'), 'the report', 60_000)
    assert.match(names[0], /^ChatGPT_\d{8}_\d{6}_BULK-json-part-01-of-02\.zip$/)
    const manifests = await Promise.all(names.map(async name => zipJson(await openZip(name), 'manifest.json')))
    assert.deepEqual(manifests.map(m => [m.status, m.conversations.length, m.requested]), [['complete', 100, 100], ['complete', 100, 100]])
    const ids = manifests.flatMap(m => m.conversations.map(c => c.id))
    assert.equal(new Set(ids).size, 200)
    const entry = manifests[0].conversations.find(c => c.id === RICH_ID)
    assert.ok((await openZip(names[0])).file(`${entry.path}/images/file_img1_diagram.png`))
})

const statusSelect = value => run(`${FIND}
    const el = root.querySelector('.ce-toolbar-status')
    el.value = arguments[0]
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return new Promise(resolve => setTimeout(() => resolve(root.querySelector('.ce-toolbar-count').textContent), 300))`, value)

test('failed and partial conversations are kept apart, not marked as exported, and can be retried', async () => {
    // Both change on the server, so their earlier export does not count any more
    state.account.get(RICH_ID).update_time += 1000
    state.account.get(bulkId(1)).update_time += 1000
    state.intercept = (path) => {
        if (path.endsWith(`/conversation/${bulkId(1)}`)) return [500]
        if (path.includes('/files/download/file-doc1')) return [200, {}, { status: 'error', error_code: 'file_not_found' }]
        return null
    }
    await open(chatUrl(PLAIN_ID))
    await openBulk()
    assert.match(await statusSelect('updated'), /^2 \//)
    const [name] = await nextDownload(() => click('Export'))
    await until(async () => (await report()).includes('Total conversations: 2'), 'the report', 60_000)
    const text = await report()
    assert.match(text, /Exported completely: 0/)
    assert.match(text, /parts missing: 1/)
    assert.match(text, /Failed: 1/)
    assert.match(text, /The server answered 500/)
    const manifest = await zipJson(await openZip(name), 'manifest.json')
    assert.equal(manifest.status, 'partial')
    assert.deepEqual(manifest.failures.map(f => f.id), [bulkId(1)])
    assert.match(await statusSelect('updated'), /^2 \//)
    assert.match(await statusSelect('failed'), /^2 \//)

    state.intercept = null
    await nextDownload(() => click('Retry failed and partial (2)'))
    await until(async () => (await report()).includes('All 2 conversations'), 'the retry')
    assert.match(await statusSelect('updated'), /^0 \//)
    assert.match(await statusSelect('failed'), /^0 \//)
})

test('cancel saves what was fetched and counts the rest', async () => {
    await open(chatUrl(PLAIN_ID))
    state.delayMs = 150
    await openBulk()
    await select('Bulk chat')
    const [name] = await nextDownload(async () => {
        await click('Export')
        await until(async () => Number((await run(`return document.querySelector('${HOST} .ce-progress-count')?.textContent ?? ''`)).match(/(\d+)\//g)?.at(-1)?.slice(0, -1)) >= 5, 'five conversations', 30_000)
        await click('Cancel')
    })
    state.delayMs = 0
    await until(async () => (await report()).includes('Export cancelled'), 'the report')
    const text = await report()
    const done = Number(/completely: (\d+)/.exec(text)[1])
    const left = Number(/Not exported: (\d+)/.exec(text)[1])
    assert.ok(done >= 5 && done < 100, text)
    assert.equal(done + left, Number(/Total conversations: (\d+)/.exec(text)[1]))
    const manifest = await zipJson(await openZip(name), 'manifest.json')
    assert.equal(manifest.conversations.length, done)
    assert.equal(manifest.status, 'partial')
    assert.equal(manifest.not_exported.length, manifest.requested - done)
})

test('a rate limit pauses the bulk export as the server asks, and the batch size setting applies', async () => {
    const times = []
    state.intercept = (path) => {
        if (!path.endsWith(`/conversation/${bulkId(2)}`)) return null
        times.push(Date.now())
        return times.length === 1 ? [429, { 'Retry-After': '65' }] : null
    }
    await open(chatUrl(PLAIN_ID))
    await change(() => setValue('Bulk Export Batch Size', '10'))
    const before = new Set(downloads())
    await openBulk()
    await select('Bulk chat 2')
    await click('Export')
    await until(async () => (await run(`return document.querySelector('${HOST} .ce-progress-name')?.textContent ?? ''`)).includes('Rate limited'), 'the pause')
    await until(async () => (await report()).includes('were exported completely'), 'the report', 150_000)
    assert.ok(times[1] - times[0] >= 64_000, `${times[1] - times[0]} ms`)
    // Bulk chat 2 and 20 to 29
    const names = downloads().filter(name => !before.has(name)).sort()
    const manifests = await Promise.all(names.map(async name => zipJson(await openZip(name), 'manifest.json')))
    assert.deepEqual(manifests.map(m => m.conversations.length), [10, 1])
    state.intercept = null
})

test('the folder helper: one file per chat, and a second sync fetches nothing', async () => {
    const folder = join(profile.root, 'exports')
    const saved = () => readdirSync(folder).filter(name => /\.(?:json|zip)$/.test(name) && !name.startsWith('.'))
    const note = () => run(`return document.querySelector('${HOST} .ce-sync-text')?.textContent ?? ''`)
    await open(chatUrl(RICH_ID))
    await change(() => setValue('Save Exports To', 'helper'))
    await click('Export JSON')
    await until(async () => (await status()).includes('folder helper does not answer'), 'the message without a helper')

    const helper = spawn('python3', ['helper/chatgpt_export_helper.py', '--folder', folder, '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] })
    try {
        state.helperPort = await new Promise(resolve => helper.stdout.once('data', data => resolve(Number(/port (\d+)/.exec(String(data))[1]))))
        const before = downloads().length
        await click('Export JSON')
        await until(async () => (await status()).includes('Export complete'), 'the export into the folder')
        assert.equal(saved().length, 1)
        const zip = await JSZip.loadAsync(readFileSync(join(folder, saved()[0])))
        const manifest = await zipJson(zip, 'manifest.json')
        for (const file of manifest.files) {
            assert.equal(createHash('sha256').update(await zip.file(file.path).async('nodebuffer')).digest('hex'), file.sha256, file.path)
        }

        const total = state.account.size
        await click('Bulk export…')
        await click('Sync all chats')
        await until(async () => (await report()).includes('were exported completely'), 'the sync', 240_000)
        assert.equal(saved().length, total)
        await until(async () => (await note()).includes('0 new, 0 changed'), 'the new state of the folder')
        writeFileSync(join(shots, 'synced.png'), await driver.takeScreenshot(), 'base64')

        await open(chatUrl(RICH_ID))
        const from = state.requests.length
        await click('Bulk export…')
        await click('Sync all chats')
        await until(async () => (await note()).includes(`${total} chats checked`), 'the second sync')
        assert.deepEqual(state.requests.slice(from).filter(({ path }) => /\/conversation\//.test(path)), [])
        assert.equal(downloads().length, before)
    }
    finally {
        helper.kill()
        state.helperPort = null
    }
    await open(chatUrl(RICH_ID))
    await useDownloads()
})

test('a second copy on the page does not add a second control', async () => {
    const copy = SCRIPT.replace(/(@name\s+).+/, '$1Second copy')
    state.scripts['copy.user.js'] = copy
    await installScript(driver, 'copy.user.js')
    await open(chatUrl(RICH_ID))
    await driver.sleep(2000)
    assert.equal(await controls(), 1)
})

test('saved over the original script, it takes over its settings and history', async () => {
    await driver.quit()
    const upgraded = createProfile()
    Object.assign(profile, upgraded)
    driver = await startFirefox(profile, server.proxyPort)
    await installScript(driver, 'original.user.js')
    await driver.get(chatUrl(RICH_ID))
    await until(() => run('return !!document.querySelector(".ce-nav-trigger")'), 'the original menu')
    await run('document.querySelector(".ce-nav-trigger").click()')
    await driver.sleep(500)
    await run('[...document.querySelectorAll(".ce-card .ce-menu-item")].find(e => e.textContent.trim() === "Setting").click()')
    await driver.sleep(500)
    await run(`const input = document.querySelector('dialog #filename')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Mine-{title}')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        document.querySelectorAll('dialog [role="switch"]')[1].click()`)
    await driver.sleep(500)
    // Export one chat with the original, so that it has a history
    await run(`document.querySelector('dialog[open]')?.querySelector('.ce-close-button, [aria-label="Close"]')?.click()`)
    await driver.navigate().refresh()
    await until(() => run('return !!document.querySelector(".ce-nav-trigger")'), 'the original menu')
    await run('document.querySelector(".ce-nav-trigger").click()')
    await driver.sleep(500)
    await run('[...document.querySelectorAll(".ce-card .ce-menu-item")].find(e => e.textContent.trim() === "Export All").click()')
    await until(() => run('return document.querySelectorAll("dialog .ce-select-list input").length > 2'), 'the original list')
    await run('document.querySelectorAll("dialog .ce-select-list input")[1].click()')
    await driver.sleep(300)
    // The one format of the original that works without its CDN libraries
    const format = 'JSON'
    await run(`const el = document.querySelector('dialog .ce-action-bar select')
        el.value = arguments[0]
        el.dispatchEvent(new Event('change', { bubbles: true }))`, format)
    await driver.sleep(300)
    await nextDownload(() => run('[...document.querySelectorAll("dialog .ce-action-bar button")].find(e => e.textContent.trim() === "Export").click()'))
    await driver.sleep(500)

    await installScript(driver, 'over-original.user.js')
    await open(chatUrl(RICH_ID))
    const settings = only(await readSettings())
    await useDownloads()
    assert.deepEqual(settings, { ...DEFAULTS, file: 'Mine-{title}', on: { ...DEFAULTS.on, 'Export Sources': false } })

    await openBulk()
    await run(`${FIND}
        const el = root.querySelector('.ce-action-bar select')
        el.value = arguments[0]
        el.dispatchEvent(new Event('change', { bubbles: true }))`, format)
    // All but the one the original exported
    const count = /^(\d+) \/ (\d+)/.exec(await statusSelect('not_exported'))
    assert.equal(Number(count[2]) - Number(count[1]), 1, `${format}: ${count[0]}`)
})

// 50 - Run
const filter = process.argv[2]
const results = []
for (const { name, body } of tests) {
    if (filter && !name.includes(filter) && name !== tests[0].name) continue
    const started = Date.now()
    try {
        await body()
        results.push({ name, ok: true, ms: Date.now() - started })
        console.log(`ok   ${name} (${Date.now() - started} ms)`)
    }
    catch (error) {
        results.push({ name, ok: false, ms: Date.now() - started, error: String(error.stack ?? error).slice(0, 2000) })
        console.log(`FAIL ${name}\n${error.stack ?? error}`)
        await driver.takeScreenshot().then(png => writeFileSync(join(shots, `fail-${results.length}.png`), png, 'base64'), () => {})
        state.intercept = null
        state.delayMs = 0
    }
}
const capabilities = await driver.getCapabilities()
const summary = {
    date: new Date().toISOString(),
    firefox: capabilities.getBrowserVersion(),
    tampermonkey: JSON.parse(await (await JSZip.loadAsync(readFileSync(join(DIR, 'tampermonkey.xpi')))).file('manifest.json').async('string')).version,
    script_sha256: createHash('sha256').update(SCRIPT).digest('hex'),
    package_sha256: createHash('sha256').update(readFileSync(PACKAGE)).digest('hex'),
    passed: results.filter(r => r.ok).length,
    failed: results.filter(r => !r.ok).length,
    hosts_refused_by_the_proxy: [...server.refused],
    results,
}
writeFileSync(join(DIR, 'results.json'), JSON.stringify(summary, null, 2))
console.log(`\n${summary.passed} passed, ${summary.failed} failed`)
await driver.quit().catch(() => {})
server.close()
for (const name of readdirSync(DIR)) if (name.startsWith('run-')) rmSync(join(DIR, name), { recursive: true, force: true })
process.exit(summary.failed > 0 ? 1 : 0)
