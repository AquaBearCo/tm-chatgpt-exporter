import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { version } from '../package.json'
import type { ApiConversationWithId } from '../src/api'
import type { ArchiveInfo, ArchiveManifest } from '../src/archive/schema'
import type { Settings } from '../src/settings/schema'
import { FILES, PLAIN_ID, RICH_ID, plainConversation, richConversation } from './browser/fixtures.mjs'

const downloadFile = vi.hoisted(() => vi.fn())
const settings = vi.hoisted(() => ({} as Partial<Settings>))
const page = vi.hoisted(() => ({ chatId: '' }))
const sleeps = vi.hoisted(() => [] as number[])

vi.mock('vite-plugin-monkey/dist/client', () => ({ unsafeWindow: {}, GM_getValue: undefined, GM_setValue: undefined, GM_deleteValue: undefined, GM_download: undefined }))
vi.stubGlobal('location', { href: 'https://chatgpt.com/' })
vi.stubGlobal('document', { cookie: '', title: '', documentElement: { lang: 'en' } })
vi.mock('../src/page', () => ({
    checkIfConversationStarted: () => true,
    getChatIdFromUrl: () => page.chatId || null,
    isDotPage: () => false,
    isSharePage: () => false,
    isTemporaryChat: () => false,
}))
vi.mock('../src/temporaryChat', () => ({ checkIfTemporaryChatIsExportable: () => true }))
vi.mock('../src/settings/store', async () => {
    const { DEFAULT_SETTINGS } = await import('../src/settings/schema')
    return { getSettings: () => ({ ...DEFAULT_SETTINGS, destination: 'browser', ...settings }) }
})
vi.mock('../src/utils/utils', async importOriginal => ({
    ...await importOriginal<typeof import('../src/utils/utils')>(),
    sleep: async (ms: number) => { sleeps.push(ms) },
}))
vi.mock('../src/utils/download', async importOriginal => ({
    ...await importOriginal<typeof import('../src/utils/download')>(),
    downloadFile,
}))

// ---------------------------------------------------------------------------
// Mock server
// ---------------------------------------------------------------------------

const conversations = new Map<string, unknown>()
let intercept: ((path: string) => Response | undefined) | null = null
const requests: string[] = []
vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    init?.signal?.throwIfAborted()
    const { pathname: path, searchParams } = new URL(input)
    requests.push(path)
    const override = intercept?.(path)
    if (override) return override
    if (path === '/api/auth/session') return Response.json({ accessToken: 'SECRET-TOKEN' })
    if (path.includes('/accounts/check')) return Response.json({ accounts: {} })
    if (path === '/content') {
        const file = FILES[searchParams.get('id') as keyof typeof FILES]
        return new Response(new Uint8Array(file.data), { headers: { 'content-type': file.mime } })
    }
    const id = path.endsWith('/interpreter/download') ? 'file_gen1' : /\/files\/download\/(.+)$/.exec(path)?.[1]
    if (id) {
        return id in FILES
            ? Response.json({ status: 'success', download_url: `https://chatgpt.com/content?id=${id}&sig=SECRET-SIGNATURE`, file_name: FILES[id as keyof typeof FILES].name })
            : Response.json({ status: 'error', error_code: 'file_not_found', error_message: null })
    }
    const found = conversations.get(path.split('/').pop()!)
    return found ? Response.json(found) : new Response('', { status: 404 })
})

const { exportToJson } = await import('../src/exporter/json')
const { exportAllToArchive } = await import('../src/archive/batch')
const { collectConversations } = await import('../src/utils/importFiles')

const rich = () => richConversation() as any
const plain = (id = PLAIN_ID, title = 'Plain') => plainConversation(id, title) as any
const withId = (conversation: any) => ({ id: conversation.conversation_id, ...conversation }) as ApiConversationWithId
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

async function exportOne(conversation: any) {
    page.chatId = conversation.conversation_id
    conversations.set(page.chatId, conversation)
    const outcome = await exportToJson()
    const [fileName, type, content] = downloadFile.mock.calls.at(-1)!
    if (typeof content === 'string') return { outcome, fileName, type, zip: null, json: JSON.parse(content), manifest: null }
    const zip = await JSZip.loadAsync(await (content as Blob).arrayBuffer())
    const read = async (path: string) => JSON.parse(await zip.file(path)!.async('string'))
    return { outcome, fileName, type, zip, json: await read('conversation.json'), manifest: await read('manifest.json') as ArchiveManifest }
}

beforeEach(() => {
    downloadFile.mockClear()
    conversations.clear()
    requests.length = 0
    sleeps.length = 0
    intercept = null
    for (const key of Object.keys(settings)) delete settings[key as keyof Settings]
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('archive of one conversation', () => {
    it('keeps every value the API sent and adds one key', async () => {
        const source = rich()
        const { json } = await exportOne(source)
        const { _archive, id, ...rest } = json
        expect(rest).toEqual(source)
        expect(id).toBe(RICH_ID)
        // Fields this script knows nothing about, and the branch that is not on screen
        expect(rest.unknown_future_field).toEqual({ kept: true })
        expect(Object.keys(rest.mapping)).toContain('a1')
        expect(rest.mapping.u1.children).toEqual(['a1', 'a2'])
    })

    it('describes the conversation without making anything up', async () => {
        const { _archive: info } = (await exportOne(rich())).json as { _archive: ArchiveInfo }
        expect(info).toMatchObject({ schema: 'chatgpt-exporter-local/conversation', schema_version: '1.0.0', status: 'complete', issues: [], list_entry: null })
        expect(info.exporter).toEqual({ name: 'ChatGPT Exporter - AB Fork', version, upstream_version: '2.44.0' })
        expect(info.conversation).toEqual({
            id: RICH_ID,
            title: 'Hermes Configuration',
            source_kind: 'conversation',
            source_url: `https://chatgpt.com/c/${RICH_ID}`,
            created_at: '2025-12-17T19:33:20.250Z',
            updated_at: '2025-12-17T19:35:00.000Z',
            default_model: 'gpt-test',
            models: [{ slug: 'gpt-old', messages: 1 }, { slug: 'gpt-test', messages: 2 }],
            current_node: 't1',
            node_count: 5,
            message_count: 4,
            messages_by_role: { user: 1, assistant: 3 },
            branch_points: 1,
            leaf_count: 2,
        })
        const bare = plain()
        delete bare.default_model_slug
        delete bare.update_time
        bare.title = null
        expect((await exportOne(bare)).json._archive.conversation).toMatchObject({ title: null, updated_at: null, default_model: null })
    })

    it('packs the files with a manifest that matches them', async () => {
        const { outcome, fileName, type, zip, json, manifest } = await exportOne(rich())
        expect(outcome).toEqual({ fileName, warnings: [] })
        expect(type).toBe('application/zip')
        expect(fileName).toMatch(new RegExp(`^ChatGPT_\\d{8}_\\d{6}_${RICH_ID}_Hermes-Configuration\\.zip$`))
        const stamp = manifest!.exported_at.replace(/\D/g, '')
        expect(fileName).toContain(`ChatGPT_${stamp.slice(0, 8)}_${stamp.slice(8, 14)}_`)

        expect(Object.keys(zip!.files).sort()).toEqual([
            'conversation.json',
            'files/file-doc1_notes été.txt',
            'files/file_gen1_report.csv',
            'images/file_img1_diagram.png',
            'manifest.json',
        ])
        // Every file but the manifest itself is listed, with its real size and hash
        expect(manifest!.files.map(file => file.path).sort()).toEqual(Object.keys(zip!.files).filter(path => path !== 'manifest.json').sort())
        for (const file of manifest!.files) {
            const data = await zip!.file(file.path)!.async('uint8array')
            expect([file.path, data.length, sha256(data)]).toEqual([file.path, file.size_bytes, file.sha256])
        }
        expect(Buffer.from(await zip!.file('images/file_img1_diagram.png')!.async('uint8array'))).toEqual(FILES.file_img1.data)

        const { files: _files, ...info } = manifest!
        expect(json._archive).toEqual(info)
        expect(info.assets).toEqual([
            expect.objectContaining({ kind: 'image', status: 'saved', source: 'file_img1', file_id: 'file_img1', original_name: 'diagram.png', mime_type: 'image/png', node_ids: ['u1'] }),
            expect.objectContaining({ kind: 'attachment', status: 'saved', original_name: 'notes été.txt', path: 'files/file-doc1_notes été.txt' }),
            expect.objectContaining({ kind: 'generated_file', status: 'saved', source: 'sandbox:/mnt/data/report.csv', original_name: 'report.csv', node_ids: ['t1'] }),
        ])
    })

    it('is a plain .json file without files', async () => {
        const { fileName, zip, json } = await exportOne(plain())
        expect(zip).toBeNull()
        expect(fileName).toMatch(/_Plain\.json$/)
        expect(json._archive.assets).toEqual([])
    })

    it('never holds the token or a signed url', async () => {
        const { zip } = await exportOne(rich())
        for (const file of Object.values(zip!.files)) expect(await file.async('string')).not.toContain('SECRET')
    })

    it('does not shorten a long conversation', async () => {
        const long = plain()
        for (let i = 0; i < 5000; i++) {
            const parent = i === 0 ? 'a1' : `n${i - 1}`
            long.mapping[parent].children = [`n${i}`]
            long.mapping[`n${i}`] = { id: `n${i}`, parent, children: [], message: { ...long.mapping.a1.message, id: `n${i}` } }
        }
        long.current_node = 'n4999'
        const { json } = await exportOne(long)
        expect(Object.keys(json.mapping)).toHaveLength(5003)
        expect(json._archive).toMatchObject({ status: 'complete', conversation: { message_count: 5002 } })
    })

    it('can be loaded into the bulk export again', async () => {
        const { json } = await exportOne(plain())
        const [loaded] = collectConversations([json])
        expect(loaded).toEqual({ id: PLAIN_ID, ...plain() })
    })
})

describe('incomplete archives', () => {
    it('marks a failed file, keeps the rest and tells the user', async () => {
        intercept = path => path.includes('/files/download/file-doc1') ? Response.json({ status: 'error', error_code: 'file_not_found', error_message: null }) : undefined
        const { outcome, zip, manifest } = await exportOne(rich())
        expect(manifest!.status).toBe('partial')
        expect(manifest!.assets.find(asset => asset.kind === 'attachment')).toMatchObject({ status: 'failed', reason: 'file_not_found', path: null, sha256: null })
        expect(zip!.file('images/file_img1_diagram.png')).not.toBeNull()
        expect(outcome.warnings).toEqual(['notes été.txt: file_not_found'])
    })

    it('notices messages the server left out', async () => {
        const broken = plain()
        broken.mapping.a1.children = ['gone']
        const { outcome, json } = await exportOne(broken)
        expect(json._archive.status).toBe('partial')
        expect(json._archive.issues[0]).toContain('gone')
        expect(outcome.warnings).toHaveLength(1)
    })

    it('tells what was left out on purpose', async () => {
        Object.assign(settings, { imageMode: 'omit', generatedFiles: false })
        const { outcome, manifest } = await exportOne(rich())
        expect(manifest!.status).toBe('complete_with_exclusions')
        expect(manifest!.assets.map(asset => [asset.kind, asset.status])).toEqual([['image', 'excluded'], ['attachment', 'saved'], ['generated_file', 'excluded']])
        expect(manifest!.assets[0].reason).toContain('turned off')
        expect(outcome.warnings).toEqual([])
    })

    it('leaves out recordings and page renders with a reason', async () => {
        const source = plain()
        source.mapping.u1.message.content = { content_type: 'multimodal_text', parts: [{ content_type: 'real_time_user_audio_video_asset_pointer', audio_asset_pointer: { asset_pointer: 'sediment://file_audio' } }] }
        source.mapping.a1.message.author.role = 'tool'
        source.mapping.a1.message.metadata = { command: 'context_stuff' }
        source.mapping.a1.message.content = { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'sediment://x#file_1#p_0.png' }] }
        const { json } = await exportOne(source)
        expect(json._archive.status).toBe('complete_with_exclusions')
        expect(json._archive.assets.map((asset: any) => [asset.kind, asset.status])).toEqual([['audio', 'excluded'], ['image', 'excluded']])
        expect(requests.some(path => path.includes('/files/download'))).toBe(false)
    })

    it('fails when the answer holds no messages', async () => {
        await expect(exportOne({ conversation_id: PLAIN_ID, title: 'x', mapping: {} })).rejects.toThrow('no messages')
        expect(downloadFile).not.toHaveBeenCalled()
    })

    it('names the HTTP status, which has no text over HTTP/2', async () => {
        intercept = path => path.includes('/conversation/') ? new Response('', { status: 500 }) : undefined
        await expect(exportOne(plain())).rejects.toThrow('The server answered 500')
    })
})

describe('embedded images', () => {
    it('go into the asset entry and the conversation stays as it was', async () => {
        settings.imageMode = 'embed'
        Object.assign(settings, { attachments: false, generatedFiles: false })
        const source = rich()
        const { zip, json } = await exportOne(source)
        expect(zip).toBeNull()
        const image = json._archive.assets[0]
        expect(image).toMatchObject({ status: 'saved', path: null })
        expect(Buffer.from(image.data_base64, 'base64')).toEqual(FILES.file_img1.data)
        expect(json.mapping).toEqual(source.mapping)
    })
})

describe('server trouble', () => {
    it('waits as long as the server asks and downloads only what is missing', async () => {
        let limited = 1
        intercept = path => path.includes('/files/download/file-doc1') && limited-- > 0
            ? new Response('', { status: 429, headers: { 'Retry-After': '7' } })
            : undefined
        const { manifest } = await exportOne(rich())
        expect(manifest!.status).toBe('complete')
        expect(sleeps).toEqual([7000])
        expect(requests.filter(path => path.includes('/files/download/file-doc1'))).toHaveLength(2)
        expect(requests.filter(path => path.includes('/files/download/file_img1'))).toHaveLength(1)
    })

    it('asks for a new token once when the old one expired', async () => {
        await exportOne(plain())
        let expired = true
        requests.length = 0
        intercept = (path) => {
            if (!expired || !path.includes('/conversation/')) return undefined
            expired = false
            return new Response('', { status: 401 })
        }
        await exportOne(plain())
        expect(requests.filter(path => path === '/api/auth/session')).toHaveLength(1)

        intercept = path => path.includes('/conversation/') ? new Response('', { status: 401 }) : undefined
        await expect(exportOne(plain())).rejects.toThrow('401')
    })

    it('downloads nothing after a cancel', async () => {
        conversations.set(RICH_ID, rich())
        page.chatId = RICH_ID
        const controller = new AbortController()
        await expect(exportToJson({ signal: controller.signal, onStatus: text => text.startsWith('Saving files') && controller.abort() })).rejects.toThrow()
        expect(downloadFile).not.toHaveBeenCalled()
    })
})

describe('bulk archive', () => {
    const format = 'ChatGPT_{export_date}_{export_time}_{chat_id}_{title}'
    const exportedAt = new Date('2026-12-26T00:12:47Z')

    async function openZip() {
        const [name, , blob] = downloadFile.mock.calls.at(-1)!
        const zip = await JSZip.loadAsync(await (blob as Blob).arrayBuffer())
        return { name, zip, manifest: JSON.parse(await zip.file('manifest.json')!.async('string')) }
    }

    it('gives each conversation its own complete archive', async () => {
        const result = await exportAllToArchive({ format, exportedAt, conversations: [withId(rich()), withId(plain())] })
        expect(result).toMatchObject({ failed: [], partialIds: [], skippedFiles: [] })
        const { name, zip, manifest } = await openZip()
        expect(name).toBe('ChatGPT_20261226_001247_BULK-json.zip')
        expect(manifest).toMatchObject({ schema: 'chatgpt-exporter-local/bulk', status: 'complete', requested: 2, failures: [], not_exported: [] })
        for (const entry of manifest.conversations) {
            const json = JSON.parse(await zip.file(`${entry.path}/conversation.json`)!.async('string'))
            expect(json.id).toBe(entry.id)
            expect(zip.file(`${entry.path}/manifest.json`)).not.toBeNull()
        }
        expect(manifest.conversations[0]).toMatchObject({ status: 'complete', assets: { saved: 3, failed: 0, excluded: 0 } })
        expect(zip.file(`ChatGPT_20261226_001247_${RICH_ID}_Hermes-Configuration/images/file_img1_diagram.png`)).not.toBeNull()
    })

    it('reports partial, failed and unattempted conversations apart', async () => {
        intercept = path => path.includes('/files/download/') ? Response.json({ status: 'error', error_code: 'gone', error_message: null }) : undefined
        const result = await exportAllToArchive({
            format,
            exportedAt,
            conversations: [withId(rich()), withId(plain())],
            fetchFailures: [{ id: 'f', title: 'F', reason: 'The server answered 500' }],
            requested: [{ id: RICH_ID, title: 'R' }, { id: PLAIN_ID, title: 'P' }, { id: 'f', title: 'F' }, { id: 'n', title: 'N' }],
        })
        expect(result.partialIds).toEqual([RICH_ID])
        const { manifest } = await openZip()
        expect(manifest).toMatchObject({
            status: 'partial',
            requested: 4,
            conversations: [{ id: RICH_ID, status: 'partial' }, { id: PLAIN_ID, status: 'complete' }],
            failures: [{ id: 'f', reason: 'The server answered 500' }],
            not_exported: [{ id: 'n', title: 'N' }],
        })
    })

    it('saves what is done when it is cancelled', async () => {
        const controller = new AbortController()
        const conversations = [withId(plain()), withId(plain('22222222-2222-4333-8444-555555555555', 'Second'))]
        const first = conversations[0]
        // Stops while the second one is being read
        Object.defineProperty(conversations[1], 'title', {
            enumerable: true,
            get: () => {
                controller.abort()
                return 'Second'
            },
        })
        const result = await exportAllToArchive({ format, exportedAt, conversations, signal: controller.signal })
        expect(result.succeeded).toContain(first)
        expect(result.failed).toEqual([])
        expect(downloadFile).toHaveBeenCalledOnce()
    })
})
