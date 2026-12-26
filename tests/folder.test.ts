import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDownloads } from './downloadFolder'

const gm = vi.hoisted(() => ({ download: undefined as unknown }))
vi.mock('vite-plugin-monkey/dist/client', () => ({
    get GM_download() { return gm.download },
    GM_getValue: undefined,
    GM_setValue: undefined,
    GM_deleteValue: undefined,
}))
const store = new Map<string, string>()
vi.stubGlobal('location', { href: 'https://chatgpt.com/' })
vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
})
const downloadFile = vi.hoisted(() => vi.fn())
vi.mock('../src/utils/download', () => ({ downloadFile }))

const { FolderError } = await import('../src/folder/download')
const { readFolder } = await import('../src/folder/read')
const { addToSavedRecord, entriesOf, getSavedRecord, replaceSavedRecord } = await import('../src/folder/record')
const { filterBySavedState, needsSync, savedStateOf } = await import('../src/folder/saved')
const { assertCanSave, save, saveFile } = await import('../src/utils/save')

let downloads: ReturnType<typeof createDownloads>
beforeEach(() => {
    downloads = createDownloads()
    gm.download = downloads.gmDownload
    store.clear()
    downloadFile.mockReset()
})
afterEach(() => {
    vi.useRealTimers()
    downloads.remove()
})

const second = Date.parse('2026-01-01T00:00:00Z')
const info = (id: string, updated: string, status = 'complete', extra = {}) => ({
    schema: 'chatgpt-exporter-local/conversation',
    exported_at: '2026-03-01T00:00:00Z',
    status,
    conversation: { id, updated_at: updated, source_kind: 'conversation' },
    ...extra,
})

describe('saving into the folder', () => {
    it('stores the exact bytes in the subfolder, without a dialog or an overwrite', async () => {
        const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 7) % 256)
        await assertCanSave()
        expect(await save('ChatGPT_1_日本語.zip', 'application/zip', new Blob([bytes]))).toEqual({ path: 'Downloads/chatgpt-export-ab/ChatGPT_1_日本語.zip', inFolder: true })
        expect(readFileSync(join(downloads.folder, 'ChatGPT_1_日本語.zip')).equals(bytes)).toBe(true)
        expect(downloads.calls[0]).toMatchObject({ mode: 'browser', saveAs: false, conflictAction: 'uniquify' })
        await saveFile('ChatGPT_1_日本語.zip', 'application/zip', 'other')
        expect(downloads.names()).toHaveLength(2)
        expect(downloadFile).not.toHaveBeenCalled()
    })

    it('uses a plainer name when the browser refuses a character', async () => {
        const path = await saveFile('ChatGPT_20260101_000000_ab-1_Team-👩‍💻-notes.json', 'application/json', '{}')
        expect(path).toBe('Downloads/chatgpt-export-ab/ChatGPT_20260101_000000_ab-1_Team-notes.json')
        expect(downloads.names()).toEqual(['ChatGPT_20260101_000000_ab-1_Team-notes.json'])
    })

    it('saves a type that Tampermonkey does not allow as a normal download', async () => {
        expect(await save('note.md', 'text/markdown', 'Neutral text')).toEqual({ path: 'note.md', inFolder: false })
        expect(downloadFile).toHaveBeenCalledWith('note.md', 'text/markdown', 'Neutral text')
    })

    it('stops with the reason when downloads are off, fail or are missing', async () => {
        downloads.failWith({ error: 'not_enabled' })
        const error = await saveFile('a.json', 'application/json', '{}').catch(e => e)
        expect(error).toBeInstanceOf(FolderError)
        expect(error).toMatchObject({ fatal: true, message: expect.stringContaining('not_enabled') })
        downloads.failWith({ error: 'not_succeeded', details: 'FILE_NO_SPACE' })
        await expect(saveFile('a.json', 'application/json', '{}')).rejects.toThrow('not_succeeded, FILE_NO_SPACE')
        gm.download = undefined
        await expect(assertCanSave()).rejects.toMatchObject({ fatal: true })
        expect(downloadFile).not.toHaveBeenCalled()
    })

    it('does not wait forever, and stops on a cancel', async () => {
        downloads.hang(true)
        vi.useFakeTimers()
        const result = expect(saveFile('a.json', 'application/json', '{}')).rejects.toThrow('timeout')
        await vi.advanceTimersByTimeAsync(5 * 60_000)
        await result
        const controller = new AbortController()
        const cancelled = expect(save('b.json', 'application/json', '{}', controller.signal)).rejects.toThrow('cancelled')
        controller.abort(new Error('cancelled'))
        await cancelled
    })
})

describe('the record', () => {
    it('keeps the best copy and survives broken data', () => {
        addToSavedRecord(entriesOf(info('a', '2026-01-02T00:00:00Z', 'partial')))
        addToSavedRecord(entriesOf(info('a', '2026-01-01T00:00:00Z')))
        expect(getSavedRecord().a).toMatchObject({ status: 'partial', updated: Date.parse('2026-01-02T00:00:00Z') })
        addToSavedRecord(entriesOf(info('a', '2026-01-02T00:00:00Z')))
        expect(getSavedRecord().a.status).toBe('complete')
        for (const broken of [null, 1, {}, { schema: 'other' }, { schema: 'chatgpt-exporter-local/bulk', conversations: [null, {}] }, info('', 'x')]) {
            expect(entriesOf(broken)).toEqual({})
        }
        expect(entriesOf(info('b', 'not a date')).b.updated).toBe(0)
    })

    it('counts the later of the two times, and no shared copies', () => {
        expect(entriesOf(info('a', '2026-01-01T00:00:00Z', 'complete', { list_entry: { update_time: '2026-01-05T00:00:00Z' } })).a.updated).toBe(Date.parse('2026-01-05T00:00:00Z'))
        expect(entriesOf(info('a', '2026-01-01T00:00:00Z', 'complete', { conversation: { id: 'a', source_kind: 'share' } }))).toEqual({})
    })

    it('is made again from the files in the folder', async () => {
        addToSavedRecord(entriesOf(info('deleted', '2026-01-01T00:00:00Z')))
        const zip = async (manifest: unknown) => new Blob([await new JSZip().file('manifest.json', JSON.stringify(manifest)).generateAsync({ type: 'uint8array' })])
        await saveFile('one.json', '', JSON.stringify({ mapping: {}, _archive: info('one', '2026-01-01T00:00:00Z') }))
        await saveFile('two.zip', '', await zip(info('two', '2026-01-01T00:00:00Z', 'partial')))
        await saveFile('bulk.zip', '', await zip({ schema: 'chatgpt-exporter-local/bulk', exported_at: '2026-01-01T00:00:00Z', conversations: [{ id: 'three', status: 'complete', updated_at: '2026-01-01T00:00:00Z' }] }))
        await saveFile('damaged.zip', '', 'no zip')
        await saveFile('other.json', '', '[1]')
        const old = new File([JSON.stringify({ _archive: info('old', '2026-01-01T00:00:00Z') })], 'old.json')
        Object.defineProperty(old, 'webkitRelativePath', { value: 'chatgpt-export-ab/previous/old.json' })
        const progress = vi.fn()
        replaceSavedRecord(await readFolder([...downloads.picked(), old], progress))
        expect(Object.keys(getSavedRecord()).sort()).toEqual(['one', 'three', 'two'])
        expect(progress).toHaveBeenLastCalledWith(5, 5)
    })
})

describe('comparison with the folder', () => {
    const copy = (status: string) => ({ updated: second, status, exported: second })
    const record = { same: copy('complete'), excluded: copy('complete_with_exclusions'), partial: copy('partial'), old: copy('complete'), oldPartial: copy('partial') }
    const item = (id: string, time: string | number = '2026-01-01T00:00:00.400Z') => ({ id, title: id, create_time: time, update_time: time }) as any
    const items = [item('same'), item('excluded', second / 1000), item('partial'), item('old', '2026-01-02T00:00:00Z'), item('oldPartial', '2026-01-02T00:00:00Z'), item('unknown'), item('constructor')]

    it('tells the four states apart', () => {
        expect(items.map(i => savedStateOf(i, record))).toEqual(['saved', 'saved', 'incomplete', 'changed', 'changed', 'new', 'new'])
    })

    it('syncs what is new or changed, but does not ask for lost files again', () => {
        expect(needsSync(items, record).map(i => i.id)).toEqual(['old', 'oldPartial', 'unknown', 'constructor'])
        expect(filterBySavedState(items, 'failed', record, 'JSON (ZIP)').map(i => i.id)).toEqual(['partial'])
        expect(filterBySavedState(items, 'updated', record, 'JSON (ZIP)').map(i => i.id)).toEqual(['old', 'oldPartial'])
    })
})
