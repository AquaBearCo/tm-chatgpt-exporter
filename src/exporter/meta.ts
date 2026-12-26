import { DOT_CHAT_ID_PREFIX } from '../dot'
import { plainChatId } from '../utils/download'
import { dateStr, unixTimestampToISOString } from '../utils/utils'
import type { ConversationResult } from '../api'
import type { ExportMeta } from '../settings/schema'

export function getConversationSource(baseUrl: string, id: string) {
    return id.startsWith(DOT_CHAT_ID_PREFIX)
        ? `${baseUrl}/dots/${id.slice(DOT_CHAT_ID_PREFIX.length)}`
        : `${baseUrl}/c/${id}`
}

export function getMetaVariables(
    { id, title, model, modelSlug, createTime, updateTime }: ConversationResult,
    source: string,
    exportedAt = new Date(),
): Record<string, string> {
    return {
        title,
        chat_id: plainChatId(id),
        date: dateStr(exportedAt),
        // ISO 8601 here. In a file name the colons have to go.
        timestamp: exportedAt.toISOString(),
        source,
        model,
        model_name: modelSlug,
        create_time: unixTimestampToISOString(createTime),
        update_time: unixTimestampToISOString(updateTime),
    }
}

/**
 * Replace every `{name}` in each meta value in a single pass, so values
 * containing `$&` or another `{name}` are inserted verbatim.
 * Unknown variables are left untouched.
 */
export function resolveMetaList(metaList: ExportMeta[] | undefined, variables: Record<string, string>) {
    return metaList
        ?.filter(x => !!x.name)
        .map(({ name, value }) => {
            const val = value.replace(/\{(\w+)\}/g, (match, key: string) => {
                return Object.hasOwn(variables, key) ? variables[key] : match
            })
            return [name, val] as const
        })
        ?? []
}
