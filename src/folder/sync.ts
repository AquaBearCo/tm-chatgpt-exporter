import { fetchConversationListPage, fetchHiddenProjectConversations, fetchProjects } from '../api'
import { LIST_PAGE_SIZE } from '../constants'
import { retryRateLimited } from '../utils/retry'
import type { ApiConversationItem, HiddenProjectScan } from '../api'
import { isPastSince, isSince } from './since'

// 10 - The whole conversation list
interface ListOptions {
    signal: AbortSignal
    /** Unix ms. Leaves out what was last changed before. 0 for everything. */
    since?: number
    onProgress?: (count: number) => void
    /** Seconds until the next try after a rate limit */
    onWait?: (seconds: number) => void
}

export interface AllConversations {
    main: ApiConversationItem[]
    /** Project chats that the main list leaves out */
    hidden: ApiConversationItem[]
    /** Why project chats may be missing, if they could not all be listed */
    projectError: unknown
}

/**
 * Walks the list from its start to its end or to `since`, so nothing that
 * changed since the dialog opened is missed. Fails if the main list stops
 * loading before that: a sync must not call a part of the list everything.
 */
export async function listAllConversations({ signal, since = 0, onProgress, onWait }: ListOptions): Promise<AllConversations> {
    const retry = { signal, onWait }
    const main: ApiConversationItem[] = []
    const loadedIds = new Set<string>()
    for (let hasMore = true; hasMore;) {
        const page = await retryRateLimited(() => fetchConversationListPage(null, loadedIds, LIST_PAGE_SIZE, signal), retry)
        if (page.error) throw page.error
        main.push(...page.items.filter(item => isSince(item, since)))
        hasMore = page.hasMore && !isPastSince(page.items, since)
        onProgress?.(main.length)
    }

    const hidden: ApiConversationItem[] = []
    let projectError: unknown = null
    try {
        const projects = await retryRateLimited(() => fetchProjects(signal), retry)
        const scan: HiddenProjectScan = {
            pending: projects.map(({ id }) => ({ id, cursor: null, seenCursors: new Set<string>() })),
            loadedIds: new Set<string>(),
        }
        // The scan remembers its place, so another try goes on from there
        await retryRateLimited(() => fetchHiddenProjectConversations(scan, loadedIds, Infinity, (batch) => {
            hidden.push(...batch.filter(item => isSince(item, since)))
            onProgress?.(main.length + hidden.length)
        }, signal, page => isPastSince(page, since)), retry)
    }
    catch (error) {
        signal.throwIfAborted()
        projectError = error
    }
    return { main, hidden, projectError }
}
