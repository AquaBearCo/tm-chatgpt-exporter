import { describe, expect, it, vi } from 'vitest'

vi.mock('vite-plugin-monkey/dist/client', () => ({}))
const { buildBulkFileName, getFileNameWithFormat } = await import('../src/utils/download')
const { DEFAULT_FILENAME_FORMAT } = await import('../src/settings/schema')

const exportedAt = new Date('2026-12-26T00:12:47.900Z')
const chatId = '75ac93e1-1234-4567-8901-123456789abc'
const nameOf = (title: string, id = chatId, ext = 'json') => getFileNameWithFormat(DEFAULT_FILENAME_FORMAT, ext, { title, chatId: id, exportedAt })

describe('file name standard', () => {
    it('uses the UTC time of the export', () => {
        expect(nameOf('Hermes Configuration')).toBe(`ChatGPT_20261226_001247_${chatId}_Hermes-Configuration.json`)
        // Late in the day west of UTC, it is the next day already
        expect(getFileNameWithFormat(DEFAULT_FILENAME_FORMAT, 'zip', { title: 'x', chatId, exportedAt: new Date('2026-12-25T23:59:59-07:00') })).toBe(`ChatGPT_20261226_065959_${chatId}_x.zip`)
    })

    it.each([
        ['a  b\tc\n d', 'a-b-c-d'],
        ['Plan: a/b\\c?*"<>|', 'Plan-abc'],
        ['Fix - the - bug', 'Fix-the-bug'],
        ['Cafe\u0301', 'Caf\u00E9'],
        ['日本語 テスト 🚀', '日本語-テスト-🚀'],
        ['', 'Untitled'],
        ['///', 'Untitled'],
        ['..', 'Untitled'],
    ])('turns the title %j into %j', (title, expected) => {
        expect(nameOf(title)).toBe(`ChatGPT_20261226_001247_${chatId}_${expected}.json`)
    })

    it('says so when there is no conversation id', () => {
        expect(nameOf('Title', '')).toBe('ChatGPT_20261226_001247_no-id_Title.json')
    })

    it('leaves out the markers of share and Dot ids', () => {
        expect(nameOf('Title', `__share__${chatId}`)).toBe(nameOf('Title'))
    })

    it('shortens the title only', () => {
        for (const title of ['word '.repeat(200), '漢'.repeat(500), '🚀'.repeat(300)]) {
            const name = nameOf(title)
            expect(name.length).toBeLessThanOrEqual(150)
            expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255)
            expect(name.startsWith(`ChatGPT_20261226_001247_${chatId}_`)).toBe(true)
            expect(name.endsWith('.json')).toBe(true)
            expect(name.isWellFormed()).toBe(true)
        }
    })

    it('uses the default for a blank format and keeps text that is no variable', () => {
        expect(getFileNameWithFormat('  ', 'json', { title: 'T', chatId, exportedAt })).toBe(nameOf('T'))
        expect(getFileNameWithFormat('{nope}-{title}', 'json', { title: '{chat_id}', chatId })).toBe('{nope}-{chat_id}.json')
    })

    it('dates bulk files the same way', () => {
        expect(buildBulkFileName({ kind: 'json', ext: 'zip', exportedAt })).toBe('ChatGPT_20261226_001247_BULK-json.zip')
        expect(buildBulkFileName({ kind: 'json', ext: 'zip', projectName: 'My Project!', partInfo: { part: 1, total: 12 }, exportedAt })).toBe('ChatGPT_20261226_001247_BULK-json-project-my-project-part-01-of-12.zip')
    })
})
