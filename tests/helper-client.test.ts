import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startHelper } from './helperProgram'

const gm = vi.hoisted(() => ({ request: undefined as unknown }))
vi.mock('vite-plugin-monkey/dist/client', () => ({
    get GM_xmlhttpRequest() { return gm.request },
    GM_getValue: undefined,
    GM_setValue: undefined,
    GM_deleteValue: undefined,
}))
vi.stubGlobal('location', { href: 'https://chatgpt.com/' })
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
const downloadFile = vi.hoisted(() => vi.fn())
vi.mock('../src/utils/download', () => ({ downloadFile }))

const { HelperError, getHelperStatus, getSavedIndex, sendToHelper } = await import('../src/helper/client')
const { filterBySavedState, needsSync, savedStateOf } = await import('../src/helper/saved')
const { assertCanSave, saveFile } = await import('../src/utils/save')

let helper: Awaited<ReturnType<typeof startHelper>>
beforeAll(async () => {
    helper = await startHelper()
})
beforeEach(() => {
    gm.request = helper.gmRequest
    helper.setReachable(true)
})
afterAll(() => helper.stop())

describe('the helper program', () => {
    it('stores the exact bytes under the exact name', async () => {
        const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 7) % 256)
        const name = 'ChatGPT_1_日本語-🚀 & 100%.zip'
        expect(await sendToHelper(name, new Blob([bytes]))).toMatch(/exports\/ChatGPT_1_日本語-🚀 & 100%\.zip$/)
        const saved = readFileSync(join(helper.folder, name))
        expect(createHash('sha256').update(saved).digest('hex')).toBe(createHash('sha256').update(bytes).digest('hex'))
        expect((await getHelperStatus()).folder).toMatch(/exports$/)
    })

    it('is where every export goes by default, not the downloads', async () => {
        await assertCanSave()
        expect(await saveFile('note.md', 'text/markdown', 'Neutral text')).toMatch(/exports\/note\.md$/)
        expect(readFileSync(join(helper.folder, 'note.md'), 'utf8')).toBe('Neutral text')
        expect(downloadFile).not.toHaveBeenCalled()
    })

    it('passes on why a file is refused, without giving up on the others', async () => {
        const error = await sendToHelper('../out.md', new Blob(['x'])).catch(e => e)
        expect(error).toBeInstanceOf(HelperError)
        expect(error).toMatchObject({ message: 'The file name is not allowed.', fatal: false })
        expect(existsSync(join(helper.folder, '..', 'out.md'))).toBe(false)
    })

    it('gives up at once when it is not running or Tampermonkey cannot reach it', async () => {
        helper.setReachable(false)
        await expect(assertCanSave()).rejects.toMatchObject({ fatal: true, message: expect.stringContaining('does not answer') })
        gm.request = undefined
        await expect(getSavedIndex()).rejects.toMatchObject({ fatal: true })
    })

    it('sends nothing after a cancel', async () => {
        const controller = new AbortController()
        controller.abort(new Error('cancelled'))
        await expect(sendToHelper('late.md', new Blob(['x']), controller.signal)).rejects.toThrow('cancelled')
        expect(readdirSync(helper.folder)).not.toContain('late.md')
    })
})

describe('comparison with the folder', () => {
    const second = Date.parse('2026-01-01T00:00:00Z')
    const copy = (status: string) => ({ updated: second, status, exported: second })
    const index = { version: '1', folder: 'f', conversations: { same: copy('complete'), excluded: copy('complete_with_exclusions'), partial: copy('partial'), old: copy('complete'), oldPartial: copy('partial') } }
    const item = (id: string, time: string | number = '2026-01-01T00:00:00.400Z') => ({ id, title: id, create_time: time, update_time: time }) as any
    const items = [item('same'), item('excluded', second / 1000), item('partial'), item('old', '2026-01-02T00:00:00Z'), item('oldPartial', '2026-01-02T00:00:00Z'), item('unknown'), item('constructor')]

    it('tells the four states apart', () => {
        expect(items.map(i => savedStateOf(i, index))).toEqual(['saved', 'saved', 'incomplete', 'changed', 'changed', 'new', 'new'])
    })

    it('syncs what is new or changed, but does not ask for lost files again', () => {
        expect(needsSync(items, index).map(i => i.id)).toEqual(['old', 'oldPartial', 'unknown', 'constructor'])
        expect(filterBySavedState(items, 'failed', index, 'JSON (ZIP)').map(i => i.id)).toEqual(['partial'])
        expect(filterBySavedState(items, 'updated', index, 'JSON (ZIP)').map(i => i.id)).toEqual(['old', 'oldPartial'])
    })
})
