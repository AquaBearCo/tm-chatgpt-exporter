import type { ApiConversationItem } from '../api'
import { getFailedExports, toMs } from '../utils/exportHistory'
import type { ExportStatus } from '../utils/exportHistory'
import type { SavedRecord } from './record'

// 10 - One conversation compared with the folder
/**
 * - `new`: not in the folder
 * - `changed`: has messages newer than the copy
 * - `incomplete`: up to date, but some files could not be saved
 * - `saved`: up to date and complete
 */
export type SavedState = 'new' | 'changed' | 'incomplete' | 'saved'

/** The list and the conversation round the same moment differently */
const TOLERANCE_MS = 1000

export function savedStateOf({ id, update_time }: Pick<ApiConversationItem, 'id' | 'update_time'>, record: SavedRecord): SavedState {
    if (!Object.hasOwn(record, id)) return 'new'
    const { updated, status } = record[id]
    if (toMs(update_time) > updated + TOLERANCE_MS) return 'changed'
    return status === 'partial' ? 'incomplete' : 'saved'
}

// 20 - Selection
/**
 * What a sync has to fetch. Incomplete copies are not in it: a file that
 * ChatGPT has deleted would be asked for again on every sync.
 */
export function needsSync<T extends ApiConversationItem>(items: T[], record: SavedRecord): T[] {
    return items.filter(item => ['new', 'changed'].includes(savedStateOf(item, record)))
}

export function filterBySavedState<T extends ApiConversationItem>(items: T[], status: ExportStatus, record: SavedRecord, format: string): T[] {
    if (status === 'all') return items
    if (status === 'not_exported_or_updated') return needsSync(items, record)
    const failed = getFailedExports(format)
    return items.filter((item) => {
        const state = savedStateOf(item, record)
        if (status === 'failed') return state === 'incomplete' || (state !== 'saved' && Object.hasOwn(failed, item.id))
        return state === (status === 'updated' ? 'changed' : 'new')
    })
}

export function countSavedStates(items: ApiConversationItem[], record: SavedRecord): Record<SavedState, number> {
    const counts = { new: 0, changed: 0, incomplete: 0, saved: 0 }
    for (const item of items) counts[savedStateOf(item, record)]++
    return counts
}
