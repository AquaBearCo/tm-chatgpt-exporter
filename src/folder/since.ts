import type { ApiConversationItem } from '../api'
import { toMs } from '../utils/exportHistory'

// 10 - The date in the settings
/** The start of that day on this computer in Unix ms, 0 for no limit */
export function sinceToMs(date: string): number {
    return date ? new Date(`${date}T00:00:00`).getTime() || 0 : 0
}

// 20 - Conversations compared with it
type Changed = Pick<ApiConversationItem, 'update_time'>

/** Changed on that day or later. One without a time counts, so it is never lost without a word. */
export function isSince({ update_time }: Changed, since: number): boolean {
    const updated = toMs(update_time)
    return !updated || updated >= since
}

/**
 * Whether the pages after this one can only hold older conversations. That is
 * so when all of this page is older and it is sorted by the last change. In
 * any other order the list has to be read to its end.
 */
export function isPastSince(items: Changed[], since: number): boolean {
    if (!since || items.length === 0 || items.some(item => isSince(item, since))) return false
    const times = items.map(({ update_time }) => toMs(update_time))
    return times.every((time, i) => i === 0 || time <= times[i - 1])
}
