// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Tampermonkey's storage: one map for all tabs, change events only for the others */
const gm = vi.hoisted(() => ({
    values: new Map<string, unknown>(),
    listeners: [] as { key: string, callback: (...args: unknown[]) => void }[],
    broken: false,
}))
vi.mock('vite-plugin-monkey/dist/client', () => ({
    GM_getValue: (key: string, fallback: unknown) => gm.values.has(key) ? gm.values.get(key) : fallback,
    GM_setValue: (key: string, value: unknown) => {
        if (gm.broken) throw new Error('storage is full')
        gm.values.set(key, value)
    },
    GM_deleteValue: (key: string) => gm.values.delete(key),
    GM_addValueChangeListener: (key: string, callback: () => void) => gm.listeners.push({ key, callback }),
}))

const KEY = 'exporter:settings'

/** A page load: every module starts from nothing but the storage */
async function openTab() {
    vi.resetModules()
    gm.listeners.length = 0
    const store = await import('../src/settings/store')
    store.initSettings()
    return store
}
const { DEFAULT_SETTINGS } = await import('../src/settings/schema')
const stored = () => JSON.parse(gm.values.get(KEY) as string)

beforeEach(() => {
    gm.values.clear()
    gm.broken = false
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('defaults', () => {
    it('gives a fresh install the specified values', async () => {
        const { getSettings } = await openTab()
        expect(getSettings()).toMatchObject({
            destination: 'folder',
            filenameFormat: 'ChatGPT_{export_date}_{export_time}_{chat_id}_{title}',
            primaryFormat: 'json',
            metadata: true,
            timestamps: true,
            timestamps24h: true,
            timestampsHtml: true,
            timestampsMarkdown: true,
            sources: true,
            attachments: true,
            imageMode: 'files',
            generatedFiles: true,
            batchSize: 20,
            syncSince: '',
            controlPosition: 'bottom-left',
            controlVisible: true,
        })
        expect(getSettings().metadataFields.map(field => field.name)).toEqual(['title', 'conversation_id', 'source', 'model', 'model_name', 'create_time', 'update_time', 'export_time'])
        expect(stored()).toEqual({ schemaVersion: 2, values: DEFAULT_SETTINGS })
    })
})

describe('persistence', () => {
    it('keeps every setting across a page load', async () => {
        const changed = {
            destination: 'browser',
            filenameFormat: '{title}',
            primaryFormat: 'html',
            timestamps: false,
            timestamps24h: false,
            timestampsHtml: false,
            timestampsMarkdown: false,
            metadata: false,
            metadataFields: [{ name: 'a', value: 'b' }],
            thinking: false,
            sources: false,
            promptHeadings: true,
            imageMode: 'omit',
            attachments: false,
            generatedFiles: false,
            listLimit: 500,
            batchSize: 50,
            maxChats: 100,
            batchWaitSeconds: 5,
            batchJitterSeconds: 2,
            syncSince: '2026-11-25',
            saveToFolder: true,
            controlVisible: false,
            controlPosition: 'bottom-right',
            controlExpanded: true,
        } as const
        // Every setting is here, and none has its default value
        expect(Object.keys(changed).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort())
        for (const [key, value] of Object.entries(changed)) expect(value).not.toEqual((DEFAULT_SETTINGS as any)[key])

        const first = await openTab()
        first.updateSettings(structuredClone(changed) as never)
        expect((await openTab()).getSettings()).toEqual(changed)
    })

    it('restores all defaults on reset and keeps the export history', async () => {
        gm.values.set('exporter:exported_update_times_by_format', '{"Markdown":{"a":1}}')
        const store = await openTab()
        store.updateSettings({ timestamps24h: false, timestampsHtml: false, batchSize: 10, metadataFields: [] })
        store.resetSettings()
        expect(store.getSettings()).toEqual(DEFAULT_SETTINGS)
        expect((await openTab()).getSettings()).toEqual(DEFAULT_SETTINGS)
        expect(gm.values.get('exporter:exported_update_times_by_format')).toBe('{"Markdown":{"a":1}}')
    })

    it('reports a failed save and still applies the change in this tab', async () => {
        const store = await openTab()
        gm.broken = true
        store.updateSettings({ batchSize: 10 })
        expect(store.getSaveError()).toBe('storage is full')
        expect(store.getSettings().batchSize).toBe(10)
        gm.broken = false
        store.updateSettings({ sources: false })
        expect(store.getSaveError()).toBeNull()
        expect((await openTab()).getSettings()).toMatchObject({ batchSize: 10, sources: false })
    })
})

describe('tabs', () => {
    it('follows a change made in another tab', async () => {
        const store = await openTab()
        const listener = vi.fn()
        store.subscribeSettings(listener)
        gm.values.set(KEY, JSON.stringify({ schemaVersion: 1, values: { ...DEFAULT_SETTINGS, batchSize: 30 } }))
        gm.listeners.filter(({ key }) => key === KEY).forEach(({ callback }) => callback(KEY, '', '', true))
        expect(store.getSettings().batchSize).toBe(30)
        expect(listener).toHaveBeenCalledOnce()
    })

    it('does not undo a change it has not heard of yet', async () => {
        const store = await openTab()
        gm.values.set(KEY, JSON.stringify({ schemaVersion: 1, values: { ...DEFAULT_SETTINGS, batchSize: 30 } }))
        store.updateSettings({ sources: false })
        expect(stored().values).toMatchObject({ batchSize: 30, sources: false })
    })
})

describe('upgrade', () => {
    it('replaces the old default batch size, but no other choice', async () => {
        gm.values.set(KEY, JSON.stringify({ schemaVersion: 1, values: { batchSize: 100, sources: false } }))
        expect((await openTab()).getSettings()).toMatchObject({ batchSize: 20, sources: false })
        gm.values.set(KEY, JSON.stringify({ schemaVersion: 1, values: { batchSize: 90 } }))
        expect((await openTab()).getSettings().batchSize).toBe(90)
        gm.values.set(KEY, JSON.stringify({ schemaVersion: 2, values: { batchSize: 100, syncSince: '2026-13-01' } }))
        expect((await openTab()).getSettings()).toMatchObject({ batchSize: 100, syncSince: '' })
    })

    it('takes over the settings of the original script and leaves them in place', async () => {
        gm.values.set('exporter:filename_format', '"{title}-mine"')
        gm.values.set('exporter:enable_meta', 'false')
        gm.values.set('exporter:enable_files', 'false')
        gm.values.set('exporter:image_mode', '"embed"')
        gm.values.set('exporter:language', '"fr"')
        const { getSettings } = await openTab()
        expect(getSettings()).toEqual({
            ...DEFAULT_SETTINGS,
            filenameFormat: '{title}-mine',
            metadata: false,
            attachments: false,
            generatedFiles: false,
            imageMode: 'embed',
        })
        expect(gm.values.get('exporter:enable_meta')).toBe('false')
    })

    it('imports them once', async () => {
        gm.values.set('exporter:enable_meta', 'false')
        const store = await openTab()
        store.updateSettings({ metadata: true })
        expect((await openTab()).getSettings().metadata).toBe(true)
    })

    it('adds settings a stored version lacks and keeps ones it does not know', async () => {
        gm.values.set(KEY, JSON.stringify({ schemaVersion: 1, values: { batchSize: 40, fromTheFuture: 1 } }))
        const { getSettings } = await openTab()
        expect(getSettings()).toEqual({ ...DEFAULT_SETTINGS, batchSize: 40 })
        expect(stored().values.fromTheFuture).toBe(1)
    })
})

describe('malformed values', () => {
    it.each(['{', 'null', '[]', '"text"', '{"schemaVersion":"x"}', '{"schemaVersion":1,"values":[]}'])('falls back to the defaults for %s', async (value) => {
        gm.values.set(KEY, value)
        expect((await openTab()).getSettings()).toEqual(DEFAULT_SETTINGS)
    })

    it('replaces only the invalid settings', async () => {
        gm.values.set(KEY, JSON.stringify({ schemaVersion: 1, values: { batchSize: 1000, imageMode: 'x', sources: 'yes', metadataFields: [null], thinking: false } }))
        expect((await openTab()).getSettings()).toEqual({ ...DEFAULT_SETTINGS, thinking: false })
    })
})
