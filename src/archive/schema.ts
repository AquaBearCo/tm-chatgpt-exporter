/** The archive format. docs/ARCHIVE-SCHEMA.md describes it for readers. */

// 10 - Identity
// Names of the format, not of the script. They stay when the script is renamed.
export const ARCHIVE_SCHEMA = 'chatgpt-exporter-local/conversation'
export const BULK_SCHEMA = 'chatgpt-exporter-local/bulk'
export const ARCHIVE_SCHEMA_VERSION = '1.0.0'
/** The one key added to ChatGPT's conversation object */
export const ARCHIVE_KEY = '_archive'

// 20 - Status
/**
 * - `complete`: everything the conversation refers to is in the archive
 * - `complete_with_exclusions`: some files were left out on purpose, each with a reason
 * - `partial`: something could not be exported
 */
export type ArchiveStatus = 'complete' | 'complete_with_exclusions' | 'partial'

// 30 - Assets
export type AssetKind = 'image' | 'attachment' | 'generated_file' | 'audio'

export interface ArchiveAsset {
    kind: AssetKind
    status: 'saved' | 'failed' | 'excluded'
    /** Why the asset is not saved */
    reason?: string
    /** The value in the conversation that refers to the asset, unchanged */
    source: string
    file_id: string | null
    original_name: string | null
    /** Relative to conversation.json */
    path: string | null
    /** Only with the "embed" image setting, instead of `path` */
    data_base64?: string
    mime_type: string | null
    size_bytes: number | null
    sha256: string | null
    /** Mapping keys of the messages that refer to the asset */
    node_ids: string[]
}

// 40 - Conversation summary
export type SourceKind = 'conversation' | 'share' | 'dot' | 'official_export'

export interface ConversationSummary {
    id: string
    title: string | null
    source_kind: SourceKind
    source_url: string
    created_at: string | null
    updated_at: string | null
    default_model: string | null
    /** Model slugs of the assistant messages */
    models: { slug: string, messages: number }[]
    current_node: string | null
    node_count: number
    message_count: number
    messages_by_role: Record<string, number>
    /** Messages with more than one reply or edit after them */
    branch_points: number
    leaf_count: number
}

// 50 - What is stored under ARCHIVE_KEY and in manifest.json
export interface ArchiveInfo {
    schema: typeof ARCHIVE_SCHEMA
    schema_version: string
    exporter: { name: string, version: string, upstream_version: string }
    exported_at: string
    status: ArchiveStatus
    /** Problems other than failed assets, such as messages missing from the server's answer */
    issues: string[]
    conversation: ConversationSummary
    /** The entry of the conversation list, which has fields the conversation lacks. Bulk exports only. */
    list_entry: unknown
    assets: ArchiveAsset[]
}

export interface ManifestFile {
    path: string
    mime_type: string
    size_bytes: number
    sha256: string
}

export interface ArchiveManifest extends ArchiveInfo {
    files: ManifestFile[]
}
