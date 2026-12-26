import { fetchAttachmentFile, fetchSandboxFile, runConcurrently, sniffImageType } from '../api'
import { readBytes, sha256, toBase64 } from '../utils/bytes'
import { ensureUniqueFileName, sanitizeFileName, truncateName } from '../utils/filename'
import type { ApiConversationWithId, DownloadedFile } from '../api'
import type { Settings } from '../settings/schema'
import type { ArchiveAsset, AssetKind } from './schema'

// 10 - What a conversation refers to
interface AssetReference {
    kind: AssetKind
    source: string
    fileId: string | null
    /** The reply that links a sandbox file. The same path can be another file in a later reply. */
    messageId: string | null
    name: string | null
    mimeType: string | null
    nodeIds: Set<string>
    /** False once a message other than a model-only page render refers to it */
    onlyPageRender: boolean
}

const FILE_POINTER = /^(?:sediment|file-service):\/\/(.+)$/
/** `[label](sandbox:/mnt/data/name)` or `![alt](...)`. The path can hold balanced parentheses. */
const SANDBOX_LINK = /(!?)\[[^\]\n]*\]\((sandbox:\/mnt\/data\/(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g

const isRecord = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null
const textOrNull = (value: unknown) => typeof value === 'string' && value ? value : null

/** Lists every file the conversation refers to, on all branches, once each */
export function collectAssets(conversation: ApiConversationWithId): AssetReference[] {
    const byKey = new Map<string, AssetReference>()
    const add = (nodeId: string, pageRender: boolean, asset: Pick<AssetReference, 'kind' | 'source'> & Partial<AssetReference>) => {
        const key = asset.fileId ?? `${asset.messageId ?? ''}\n${asset.source}`
        const known = byKey.get(key)
        if (!known) {
            byKey.set(key, { fileId: null, messageId: null, name: null, mimeType: null, ...asset, nodeIds: new Set([nodeId]), onlyPageRender: pageRender })
            return
        }
        // An uploaded image shows up as an image part and as an attachment. The attachment has the name.
        known.name ??= asset.name ?? null
        known.mimeType ??= asset.mimeType ?? null
        known.nodeIds.add(nodeId)
        known.onlyPageRender &&= pageRender
    }

    for (const [nodeId, node] of Object.entries(conversation.mapping)) {
        const message = node.message
        if (!message) continue
        // The page images ChatGPT renders from an uploaded PDF, for the model only
        const pageRender = message.author?.role === 'tool' && message.metadata?.command === 'context_stuff'
        const addPointer = (kind: AssetKind, source: unknown) => {
            if (typeof source !== 'string') return
            const fileId = FILE_POINTER.exec(source)?.[1]
            if (fileId) add(nodeId, pageRender, { kind, source, fileId })
        }

        for (const attachment of message.metadata?.attachments ?? []) {
            if (typeof attachment?.id !== 'string') continue
            add(nodeId, false, {
                kind: attachment.mime_type?.startsWith('image/') ? 'image' : 'attachment',
                source: attachment.id,
                fileId: attachment.id,
                name: textOrNull(attachment.name),
                mimeType: textOrNull(attachment.mime_type),
            })
        }

        for (const output of message.metadata?.aggregate_result?.messages ?? []) {
            if (output?.message_type === 'image') addPointer('image', output.image_url)
        }

        const parts: unknown[] = (message.content as { parts?: unknown[] } | null)?.parts ?? []
        if (!Array.isArray(parts)) continue
        for (const part of parts) {
            if (typeof part === 'string') {
                // Only replies link sandbox files. A prompt can quote such a link as text.
                if (message.author?.role !== 'assistant') continue
                for (const [, bang, link] of part.matchAll(SANDBOX_LINK)) {
                    add(nodeId, false, { kind: bang ? 'image' : 'generated_file', source: link, messageId: message.id, name: linkName(link) })
                }
            }
            else if (isRecord(part)) {
                if (part.content_type === 'image_asset_pointer') addPointer('image', part.asset_pointer)
                // Voice chats nest the recording one level deeper
                const audio = isRecord(part.audio_asset_pointer) ? part.audio_asset_pointer.asset_pointer : part.audio_asset_pointer
                if (part.content_type === 'audio_asset_pointer') addPointer('audio', part.asset_pointer ?? audio)
                if (part.content_type === 'real_time_user_audio_video_asset_pointer') addPointer('audio', audio)
            }
        }
    }
    return [...byKey.values()]
}

function linkName(link: string): string | null {
    const name = link.split('/').pop() ?? ''
    try {
        return decodeURIComponent(name) || null
    }
    catch {
        return name || null
    }
}

// 20 - What the settings leave out
function exclusionReason(asset: AssetReference, settings: Settings): string | null {
    if (asset.kind === 'audio') return 'Audio recordings are not downloaded. Their transcript is in the conversation.'
    if (asset.onlyPageRender) return 'A page render of an uploaded file, made for the model. The file itself is listed separately.'
    if (asset.kind === 'image' && settings.imageMode === 'omit') return 'Images are turned off in the exporter settings.'
    if (asset.kind === 'attachment' && !settings.attachments) return 'Attachments are turned off in the exporter settings.'
    if (asset.kind === 'generated_file' && !settings.generatedFiles) return 'Generated files are turned off in the exporter settings.'
    return null
}

// 30 - File names inside the archive
const EXTENSIONS: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
}

/** `images/<file id>_<name>` or `files/<file id>_<name>` */
function assetPath(asset: AssetReference, file: DownloadedFile, mimeType: string | null, usedPaths: Set<string>): string {
    const folder = asset.kind === 'image' ? 'images' : 'files'
    const id = truncateName(sanitizeFileName(file.fileId ?? asset.fileId ?? asset.messageId ?? ''), 60, 60)
    const name = sanitizeFileName(asset.name ?? file.fileName ?? '')
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : mimeType && EXTENSIONS[mimeType] ? `.${EXTENSIONS[mimeType]}` : ''
    const stem = truncateName(dot > 0 && ext === name.slice(dot) ? name.slice(0, dot) : name, 60, 120).trimEnd()
    const fileName = `${[id, stem].filter(Boolean).join('_') || 'file'}${ext}`
    return ensureUniqueFileName(`${folder}/${fileName}`, usedPaths, ext)
}

// 40 - Download
const CONCURRENCY = 4

/** Files already downloaded, so a retry after a rate limit fetches only the rest */
export type DownloadCache = Map<AssetReference['source'], DownloadedFile>

export interface AssetOptions {
    settings: Settings
    signal?: AbortSignal
    cache?: DownloadCache
    onProgress?: (done: number, total: number) => void
}

export interface SavedAssets {
    assets: ArchiveAsset[]
    /** By path */
    files: Map<string, Uint8Array<ArrayBuffer>>
}

/**
 * Downloads the files. One that fails is recorded with its reason and the
 * rest go on. A rate limit or a cancellation stops the run and is thrown.
 */
export async function saveAssets(conversation: ApiConversationWithId, { settings, signal, cache = new Map(), onProgress }: AssetOptions): Promise<SavedAssets> {
    const references = collectAssets(conversation)
    const files: SavedAssets['files'] = new Map()
    const usedPaths = new Set<string>()
    const assets = references.map((asset): ArchiveAsset => ({
        kind: asset.kind,
        status: 'excluded',
        source: asset.source,
        file_id: asset.fileId,
        original_name: asset.name,
        path: null,
        mime_type: asset.mimeType,
        size_bytes: null,
        sha256: null,
        node_ids: [...asset.nodeIds],
    }))

    const wanted: number[] = []
    references.forEach((asset, i) => {
        const reason = exclusionReason(asset, settings)
        if (reason) assets[i].reason = reason
        else wanted.push(i)
    })

    let done = 0
    onProgress?.(done, wanted.length)
    await runConcurrently(wanted, CONCURRENCY, async (i) => {
        const reference = references[i]
        const asset = assets[i]
        signal?.throwIfAborted()
        try {
            const key = `${reference.messageId ?? ''}\n${reference.source}`
            const file = cache.get(key) ?? await download(conversation, reference, signal)
            cache.set(key, file)
            const bytes = await readBytes(file.blob)
            const mimeType = await sniffImageType(file.blob) ?? reference.mimeType ?? textOrNull(file.contentType)
            Object.assign(asset, {
                status: 'saved',
                file_id: asset.file_id ?? file.fileId,
                original_name: asset.original_name ?? file.fileName,
                mime_type: mimeType,
                size_bytes: bytes.length,
                sha256: await sha256(bytes),
            } satisfies Partial<ArchiveAsset>)
            if (reference.kind === 'image' && settings.imageMode === 'embed') {
                asset.data_base64 = toBase64(bytes)
            }
            else {
                asset.path = assetPath(reference, file, mimeType, usedPaths)
                files.set(asset.path, bytes)
            }
        }
        catch (error) {
            signal?.throwIfAborted()
            if (error instanceof Error && error.name === 'RateLimitError') throw error
            console.warn(`[Exporter] Could not save "${reference.name ?? reference.source}"`, error)
            asset.status = 'failed'
            asset.reason = error instanceof Error && error.message ? error.message : String(error)
        }
        onProgress?.(++done, wanted.length)
    })
    return { assets, files }
}

function download(conversation: ApiConversationWithId, asset: AssetReference, signal?: AbortSignal): Promise<DownloadedFile> {
    if (asset.fileId) return fetchAttachmentFile(asset.fileId, conversation.dot_room_id, signal)
    return fetchSandboxFile(conversation.conversation_id ?? conversation.id, asset.messageId!, asset.source, signal)
}
