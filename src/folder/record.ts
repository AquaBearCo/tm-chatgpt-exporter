import { ARCHIVE_SCHEMA, BULK_SCHEMA } from '../archive/schema'
import { KEY_FOLDER_RECORD } from '../constants'
import { toMs } from '../utils/exportHistory'
import { ScriptStorage } from '../utils/storage'

// 10 - What is saved
/** The best copy of a conversation in the folder. Times are Unix ms. */
export interface SavedConversation {
    /** The conversation's last change when it was saved, 0 if ChatGPT gave none */
    updated: number
    status: string
    exported: number
}

/** By conversation id */
export type SavedRecord = Record<string, SavedConversation>

function isBetter(a: SavedConversation, b: SavedConversation): boolean {
    if (a.updated !== b.updated) return a.updated > b.updated
    if ((a.status === 'partial') !== (b.status === 'partial')) return b.status === 'partial'
    return a.exported >= b.exported
}

function merge(record: SavedRecord, entries: SavedRecord): SavedRecord {
    const merged = { ...record }
    for (const [id, entry] of Object.entries(entries)) {
        if (!Object.hasOwn(merged, id) || isBetter(entry, merged[id])) merged[id] = entry
    }
    return merged
}

// 20 - From the archives
/** Unix ms, 0 for a missing or broken time */
const time = (value: unknown) => toMs(value as string | undefined) || 0

/** The conversations that an `_archive` object or a manifest says are in its file */
export function entriesOf(info: any): SavedRecord {
    const entries: SavedRecord = {}
    const add = (id: unknown, updated: number, status: unknown) => {
        if (typeof id === 'string' && id && typeof status === 'string') entries[id] = { updated, status, exported: time(info.exported_at) }
    }
    if (info?.schema === ARCHIVE_SCHEMA) {
        const { conversation, list_entry, status } = info
        // A shared copy is not the chat in the list
        if (conversation && !['share', 'dot'].includes(conversation.source_kind)) {
            // The list and the conversation can disagree on the last change. The later one counts.
            add(conversation.id, Math.max(time(conversation.updated_at), time(list_entry?.update_time)), status)
        }
    }
    else if (info?.schema === BULK_SCHEMA && Array.isArray(info.conversations)) {
        for (const item of info.conversations) add(item?.id, time(item?.updated_at), item?.status)
    }
    return entries
}

// 30 - Stored by Tampermonkey
export function getSavedRecord(): SavedRecord {
    const record = ScriptStorage.get<SavedRecord>(KEY_FOLDER_RECORD)
    return record && typeof record === 'object' ? record : {}
}

/** Call only after the file is written */
export function addToSavedRecord(entries: SavedRecord): void {
    ScriptStorage.set(KEY_FOLDER_RECORD, merge(getSavedRecord(), entries))
}

/** Makes the record match the archives found in the folder */
export function replaceSavedRecord(all: SavedRecord[]): SavedRecord {
    const record = all.reduce(merge, {})
    ScriptStorage.set(KEY_FOLDER_RECORD, record)
    return record
}
