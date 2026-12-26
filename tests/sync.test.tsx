// @vitest-environment happy-dom
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createDownloads } from './downloadFolder'

/** The bulk dialog, the real API code and files on the disk. ChatGPT and `GM_download` are stand-ins. */
const gm = vi.hoisted(() => ({ download: undefined as unknown }))
vi.mock('vite-plugin-monkey/dist/client', () => ({
    unsafeWindow: globalThis,
    GM_getValue: undefined,
    GM_setValue: undefined,
    GM_deleteValue: undefined,
    GM_addValueChangeListener: undefined,
    get GM_download() { return gm.download },
}))
vi.mock('../src/utils/utils', async importOriginal => ({
    ...await importOriginal<typeof import('../src/utils/utils')>(),
    sleep: () => new Promise(resolve => setTimeout(resolve, 0)),
}))

let downloads: ReturnType<typeof createDownloads>
let host: HTMLDivElement
/** Id → update time. `p…` chats are in a project that the main list leaves out. */
let chats: Map<string, string>
let intercept: (path: string, params: URLSearchParams) => Response | Promise<Response> | undefined
let fetched: string[]
let listed: string[]

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
const files = () => downloads.names()

function stubChatGPT() {
    vi.stubGlobal('fetch', async (input: string | URL) => {
        const { pathname: path, searchParams } = new URL(String(input), 'https://chatgpt.com')
        const special = await intercept(path, searchParams)
        if (special) return special
        if (path.endsWith('/auth/session')) return json({ accessToken: 'token' })
        if (path.includes('/accounts/check/')) return json({ accounts: {} })
        if (path.includes('/snorlax/sidebar')) return json({ cursor: null, items: [{ gizmo: { gizmo: { id: 'proj', display: { name: 'Project' } } } }] })
        const list = (inProject: boolean) => [...chats].filter(([id]) => id.startsWith('p') === inProject).map(([id, time]) => ({ id, title: `Chat ${id}`, create_time: time, update_time: time }))
        if (path.includes('/gizmos/proj/')) return json({ items: list(true), cursor: null })
        if (path.endsWith('/conversations')) {
            listed.push(searchParams.get('offset')!)
            const offset = Number(searchParams.get('offset'))
            const items = list(false)
            return json({ items: items.slice(offset, offset + 100), total: items.length })
        }
        const id = path.split('/').pop()!
        fetched.push(id)
        return json({
            conversation_id: id,
            title: `Chat ${id}`,
            create_time: Date.parse(chats.get(id)!) / 1000,
            update_time: Date.parse(chats.get(id)!) / 1000,
            current_node: 'm',
            mapping: { m: { id: 'm', parent: null, children: [], message: { id: 'm', author: { role: 'user' }, content: { content_type: 'text', parts: ['Neutral'] }, metadata: {} } } },
        })
    })
}

const button = (label: string) => [...document.body.querySelectorAll('button')].find(b => b.textContent?.trim() === label)
const note = () => document.body.querySelector('.ce-sync-text')?.textContent ?? ''
const report = () => document.body.querySelector('.ce-export-report')?.textContent ?? ''
const until = async (check: () => unknown) => {
    for (let i = 0; i < 400; i++) {
        await act(() => new Promise(resolve => setTimeout(resolve, 10)))
        if (check()) return
    }
    throw new Error(`timed out: ${note()} | ${report()}`)
}
const click = async (label: string) => {
    await until(() => button(label) && !button(label)!.disabled)
    await act(async () => button(label)!.click())
}
/** Picks the export folder for "Read folder" */
async function readFolder(picked: File[]) {
    const input = document.body.querySelector<HTMLInputElement>('.ce-sync input[type="file"]')!
    Object.defineProperty(input, 'files', { value: picked, configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
}
/** Opens the dialog the way a new page does, with nothing left in memory */
async function openDialog() {
    render(null, host)
    vi.resetModules()
    fetched = []
    listed = []
    const { ExportDialog } = await import('../src/ui/ExportDialog')
    await act(async () => render(<ExportDialog open onOpenChange={() => {}} />, host))
}

beforeAll(async () => {
    await import('../src/ui/ExportDialog')
}, 30_000)
beforeEach(() => {
    localStorage.clear()
    downloads = createDownloads()
    gm.download = downloads.gmDownload
    chats = new Map()
    intercept = () => undefined
    stubChatGPT()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    host = document.createElement('div')
    document.body.append(host)
})
afterEach(() => {
    render(null, host)
    host.remove()
    downloads.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it('saves every chat once, and afterwards only what is new or changed', async () => {
    // More than the 200 the dialog lists by itself
    for (let i = 0; i < 230; i++) chats.set(`c${i}`, '2026-01-01T00:00:00.123Z')
    chats.set('p1', '2026-01-01T00:00:00Z')
    await openDialog()
    await until(() => note().includes('new'))
    await click('Sync all chats')
    await until(() => report().includes('All 231 conversations were exported completely'))
    expect(files()).toHaveLength(231)
    expect(files()[0]).toMatch(/^ChatGPT_\d{8}_\d{6}_c0_Chat-c0\.json$/)
    expect(JSON.parse(readFileSync(join(downloads.folder, files()[0]), 'utf8'))._archive.status).toBe('complete')
    await until(() => note().includes('0 new, 0 changed, 231 saved'))

    // A later visit
    await openDialog()
    await until(() => document.body.querySelectorAll('.ce-saved-state-saved').length === 201)
    await click('Sync all chats')
    await until(() => note() === 'Everything is saved. 231 chats checked.')
    expect(fetched).toEqual([])

    // One chat goes on, one is new, and one file is deleted by hand
    chats.set('c5', '2026-02-01T00:00:00Z')
    chats.set('c999', '2026-02-02T00:00:00Z')
    rmSync(join(downloads.folder, files().find(name => name.includes('_c7_'))!))
    await openDialog()
    await until(() => note().includes('saved'))
    await readFolder(downloads.picked())
    await until(() => note() === 'The folder holds 230 chats.')
    await click('Sync all chats')
    await until(() => report().includes('All 3 conversations'))
    expect(fetched.sort()).toEqual(['c5', 'c7', 'c999'])
    // The older copy of the changed chat stays next to the new one
    expect(files()).toHaveLength(233)
    expect(files().filter(name => name.includes('_c5_'))).toHaveLength(2)
}, 60_000)

it('goes on where an interrupted sync stopped', async () => {
    localStorage.setItem('exporter:settings', JSON.stringify({ schemaVersion: 2, values: { batchSize: 10 } }))
    for (let i = 0; i < 25; i++) chats.set(`c${i}`, '2026-01-01T00:00:00Z')
    // The disk is full during the second group of ten
    intercept = (path) => {
        if (path.endsWith('/conversation/c12')) downloads.failWith({ error: 'not_succeeded', details: 'FILE_NO_SPACE' })
        return undefined
    }
    await openDialog()
    await click('Sync all chats')
    await until(() => report().includes('Export stopped'))
    expect(report()).toContain('FILE_NO_SPACE')
    expect(report()).toContain('Exported completely: 10')
    expect(files()).toHaveLength(10)

    intercept = () => undefined
    downloads.failWith(null)
    await openDialog()
    await click('Sync all chats')
    await until(() => report().includes('All 15 conversations'))
    expect(files()).toHaveLength(25)
}, 30_000)

it('counts files that were put into the folder by hand', async () => {
    chats.set('c1', '2026-01-01T00:00:00Z')
    await openDialog()
    await until(() => note().includes('1 new'))
    await click('Read folder')
    await readFolder([new File(['{}'], 'other.json')])
    await until(() => note().includes('nothing was changed'))
    mkdirSync(downloads.folder)
    writeFileSync(join(downloads.folder, 'copied.json'), JSON.stringify({ _archive: {
        schema: 'chatgpt-exporter-local/conversation',
        exported_at: '2026-01-02T00:00:00Z',
        status: 'complete',
        conversation: { id: 'c1', updated_at: '2026-01-01T00:00:00Z' },
    } }))
    await readFolder(downloads.picked())
    await until(() => note() === 'The folder holds 1 chats.')
    await click('Sync all chats')
    await until(() => note() === 'Everything is saved. 1 chats checked.')
})

it('saves nothing when the chat list does not load to its end', async () => {
    for (let i = 0; i < 150; i++) chats.set(`c${i}`, '2026-01-01T00:00:00Z')
    await openDialog()
    await until(() => note().includes('150 new'))
    intercept = (path, params) => path.endsWith('/conversations') && params.get('offset') === '100' ? new Response('', { status: 500 }) : undefined
    await click('Sync all chats')
    await until(() => note().includes('nothing was synced'))
    expect(fetched).toEqual([])
    expect(files()).toEqual([])
})

it('can be cancelled while it goes through the list', async () => {
    chats.set('c1', '2026-01-01T00:00:00Z')
    await openDialog()
    await until(() => note().includes('1 new'))
    intercept = path => path.endsWith('/conversations') ? new Promise<Response>(resolve => setTimeout(() => resolve(json({ items: [], total: 0 })), 200)) : undefined
    await click('Sync all chats')
    await click('Cancel')
    await until(() => button('Sync all chats') && !note().includes('Looking'))
    expect(fetched).toEqual([])
})

it('does not load anything when Tampermonkey cannot save into the folder', async () => {
    chats.set('c1', '2026-01-01T00:00:00Z')
    gm.download = undefined
    await openDialog()
    await until(() => note().includes('1 new'))
    await click('Sync all chats')
    await until(() => note().includes('GM_download is missing'))
    expect(fetched).toEqual([])
    expect(files()).toEqual([])
})

const setSince = (syncSince: string) => localStorage.setItem('exporter:settings', JSON.stringify({ schemaVersion: 2, values: { syncSince } }))
const day = (n: number) => new Date(2026, 11, n, 12).toISOString()

it('goes back to a day instead of a count, in the list and in the sync', async () => {
    // Newest first, as ChatGPT lists them: 250 from December, 400 older ones
    for (let i = 0; i < 250; i++) chats.set(`c${i}`, day(20))
    chats.set('first', new Date(2026, 11, 1, 0, 0, 1).toISOString())
    for (let i = 0; i < 400; i++) chats.set(`old${i}`, new Date(2026, 10, 30, 23, 59).toISOString())
    chats.set('p1', day(5))
    chats.set('pOld', day(-30))
    setSince('2026-12-01')
    await openDialog()
    await until(() => note().includes('252 new'))
    // The page with nothing from December ends it
    expect(listed).toEqual(['0', '100', '200', '300'])
    expect([...document.body.querySelectorAll('button')].some(b => b.textContent?.includes('Load'))).toBe(false)

    await click('Sync from 2026-12-01')
    await until(() => report().includes('All 252 conversations were exported completely'))
    expect(fetched.filter(id => /old/i.test(id))).toEqual([])
    await click('Sync from 2026-12-01')
    await until(() => note() === 'Everything changed since 2026-12-01 is saved. 252 chats checked.')

    // Without the date it goes on to the end
    await click('All chats')
    await until(() => button('Sync all chats'))
    fetched = []
    await click('Sync all chats')
    await until(() => report().includes('All 401 conversations'))
    expect(fetched).toHaveLength(401)
}, 60_000)

it('reads the list to its end when it is not sorted by the last change', async () => {
    // The first page is older, in no order, and the second has a new chat
    for (let i = 0; i < 100; i++) chats.set(`old${i}`, day(-20 - (i * 7) % 30))
    chats.set('new', day(20))
    setSince('2026-12-01')
    await openDialog()
    await click('Sync from 2026-12-01')
    await until(() => report().includes('All 1 conversations'))
    expect(fetched).toEqual(['new'])
})

it('ignores a half typed date', async () => {
    chats.set('c1', day(1))
    await openDialog()
    await until(() => note().includes('1 new'))
    const input = document.body.querySelector<HTMLInputElement>('.ce-date')!
    const type = async (value: string, valid: boolean) => {
        Object.defineProperty(input, 'validity', { value: { valid }, configurable: true })
        input.value = value
        await act(async () => input.dispatchEvent(new Event('input', { bubbles: true })))
    }
    await type('0002-12-10', false)
    expect(button('Sync all chats')).toBeDefined()
    await type('2026-12-10', true)
    await until(() => button('Sync from 2026-12-10') && note().includes('0 new'))
})
