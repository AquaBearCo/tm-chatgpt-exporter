import { SHARE_CHAT_ID_PREFIX } from '../api'
import { baseUrl } from '../constants'
import { DOT_CHAT_ID_PREFIX } from '../dot'
import { encodeText, sha256 } from '../utils/bytes'
import { EXPORTER_NAME, EXPORTER_VERSION, UPSTREAM_VERSION } from '../version'
import type { ApiConversationWithId, SkippedFile } from '../api'
import type { AssetOptions, SavedAssets } from './assets'
import type { ArchiveInfo, ArchiveManifest, ArchiveStatus, ConversationSummary, ManifestFile, SourceKind } from './schema'
import { saveAssets } from './assets'
import { ARCHIVE_KEY, ARCHIVE_SCHEMA, ARCHIVE_SCHEMA_VERSION } from './schema'

export const EXPORTER = { name: EXPORTER_NAME, version: EXPORTER_VERSION, upstream_version: UPSTREAM_VERSION }

// 10 - Summary, derived from the conversation and never guessed
/** ISO 8601 UTC, from the Unix seconds or ISO text the API uses */
export function toIsoTime(time: unknown): string | null {
    if (typeof time !== 'number' && typeof time !== 'string') return null
    const date = new Date(typeof time === 'number' ? time * 1000 : time)
    return time && !Number.isNaN(date.getTime()) ? date.toISOString() : null
}

function sourceUrl(kind: SourceKind, id: string): string {
    if (kind === 'share') return `${baseUrl}/share/${id}`
    if (kind === 'dot') return `${baseUrl}/dots/${id}`
    return `${baseUrl}/c/${id}`
}

export function summarize(conversation: ApiConversationWithId, kind: SourceKind, id: string): ConversationSummary {
    const nodes = Object.values(conversation.mapping)
    const byRole: Record<string, number> = {}
    const models = new Map<string, number>()
    let messages = 0
    for (const { message } of nodes) {
        if (!message) continue
        messages++
        const role = message.author?.role ?? 'unknown'
        byRole[role] = (byRole[role] ?? 0) + 1
        const slug = message.metadata?.model_slug
        if (role === 'assistant' && slug) models.set(slug, (models.get(slug) ?? 0) + 1)
    }
    const { default_model_slug: defaultModel } = conversation as { default_model_slug?: unknown }
    return {
        id,
        title: conversation.title || null,
        source_kind: kind,
        source_url: sourceUrl(kind, id),
        created_at: toIsoTime(conversation.create_time),
        updated_at: toIsoTime(conversation.update_time),
        default_model: typeof defaultModel === 'string' ? defaultModel : null,
        models: Array.from(models, ([slug, count]) => ({ slug, messages: count })),
        current_node: conversation.current_node ?? null,
        node_count: nodes.length,
        message_count: messages,
        messages_by_role: byRole,
        branch_points: nodes.filter(node => (node.children?.length ?? 0) > 1).length,
        leaf_count: nodes.filter(node => !node.children?.length).length,
    }
}

// 20 - Integrity of the message tree
/** The tree names every message it should have, so a gap in the server's answer shows */
export function findIssues({ mapping, current_node: currentNode }: ApiConversationWithId): string[] {
    const missing = new Set<string>()
    const need = (id: string | null | undefined) => {
        if (id && !Object.hasOwn(mapping, id)) missing.add(id)
    }
    need(currentNode)
    for (const node of Object.values(mapping)) {
        need(node.parent)
        node.children?.forEach(need)
    }
    return missing.size > 0
        ? [`${missing.size} referenced message(s) are missing from the conversation: ${[...missing].slice(0, 10).join(', ')}`]
        : []
}

// 30 - Build
export interface BuildOptions extends AssetOptions {
    exportedAt: Date
    /** `__share__` and `__dot__` ids tell where the conversation comes from */
    chatId?: string
    sourceKind?: SourceKind
    listEntry?: unknown
}

export interface ConversationArchive {
    conversation: ApiConversationWithId
    info: ArchiveInfo
    files: SavedAssets['files']
}

function statusOf(info: Pick<ArchiveInfo, 'assets' | 'issues'>): ArchiveStatus {
    if (info.issues.length > 0 || info.assets.some(asset => asset.status === 'failed')) return 'partial'
    return info.assets.some(asset => asset.status === 'excluded') ? 'complete_with_exclusions' : 'complete'
}

export async function buildArchive(conversation: ApiConversationWithId, options: BuildOptions): Promise<ConversationArchive> {
    const { exportedAt, chatId = conversation.id, listEntry = null } = options
    const kind = options.sourceKind
        ?? (chatId.startsWith(SHARE_CHAT_ID_PREFIX) ? 'share' : chatId.startsWith(DOT_CHAT_ID_PREFIX) ? 'dot' : 'conversation')
    const id = chatId.replace(/^__(?:share|dot)__/, '')
    const { assets, files } = await saveAssets(conversation, options)
    const issues = findIssues(conversation)
    return {
        conversation,
        files,
        info: {
            schema: ARCHIVE_SCHEMA,
            schema_version: ARCHIVE_SCHEMA_VERSION,
            exporter: EXPORTER,
            exported_at: exportedAt.toISOString(),
            status: statusOf({ assets, issues }),
            issues,
            conversation: summarize(conversation, kind, id),
            list_entry: listEntry,
            assets,
        },
    }
}

// 40 - Serialize
/** ChatGPT's object as it came, plus one key. No value in it is changed. */
export function serializeConversation({ conversation, info }: ConversationArchive): string {
    return JSON.stringify({ ...conversation, [ARCHIVE_KEY]: info })
}

/** All files of an archive by path, with `manifest.json` last */
export async function packArchive(archive: ConversationArchive): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
    const entries: SavedAssets['files'] = new Map()
    entries.set('conversation.json', encodeText(serializeConversation(archive)))
    archive.files.forEach((bytes, path) => entries.set(path, bytes))

    const types = new Map(archive.info.assets.map(asset => [asset.path, asset]))
    const files: ManifestFile[] = []
    for (const [path, bytes] of entries) {
        const asset = types.get(path)
        files.push({
            path,
            mime_type: path === 'conversation.json' ? 'application/json' : asset?.mime_type ?? 'application/octet-stream',
            size_bytes: bytes.length,
            sha256: asset?.sha256 ?? await sha256(bytes),
        })
    }
    const manifest: ArchiveManifest = { ...archive.info, files }
    entries.set('manifest.json', encodeText(JSON.stringify(manifest, null, 2)))
    return entries
}

// 50 - Problems, for the user
export function listProblems({ info }: ConversationArchive): SkippedFile[] {
    const base = { conversationId: info.conversation.id, title: info.conversation.title ?? 'Untitled' }
    return [
        ...info.issues.map(reason => ({ ...base, fileName: 'conversation.json', reason })),
        ...info.assets
            .filter(asset => asset.status === 'failed')
            .map(asset => ({ ...base, fileName: asset.original_name ?? asset.source, reason: asset.reason ?? '' })),
    ]
}
