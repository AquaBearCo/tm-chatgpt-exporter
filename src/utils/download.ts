import { DEFAULT_FILENAME_FORMAT } from '../settings/schema'
import { MAX_NAME_BYTES, MAX_NAME_LENGTH, nameSize, sanitizeFileName, sanitizeTitle, truncateName } from './filename'
import { dateStr, timestamp, unixTimestampToISOString } from './utils'

// 10 - Download
const REVOKE_DELAY_MS = 5 * 60_000

export function downloadFile(filename: string, type: string, content: string | Blob) {
    const blob = content instanceof Blob ? content : new Blob([content], { type })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    // The browser reads the blob after the click returns. A large archive, or a
    // "Save as" prompt, takes longer than the second upstream waited.
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS)
}

export function normalizeProjectName(projectName: string) {
    return projectName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
}

export interface PartInfo {
    part: number
    total: number
}

function partSuffix(partInfo?: PartInfo): string {
    if (!partInfo || partInfo.total <= 1) return ''
    const pad = (n: number) => String(n).padStart(2, '0')
    return `-part-${pad(partInfo.part)}-of-${pad(partInfo.total)}`
}

// 20 - Bulk file names
interface BulkFileName {
    /** Such as `json` or `markdown` */
    kind: string
    ext: string
    projectName?: string
    partInfo?: PartInfo
    exportedAt?: Date
}

/** `ChatGPT_YYYYMMDD_HHMMSS_BULK-json[-project-name][-part-01-of-03].zip` */
export function buildBulkFileName({ kind, ext, projectName, partInfo, exportedAt = new Date() }: BulkFileName) {
    const { exportDate, exportTime } = exportStamp(exportedAt)
    const project = projectName ? `-project-${normalizeProjectName(projectName)}` : ''
    return `ChatGPT_${exportDate}_${exportTime}_BULK-${kind}${project}${partSuffix(partInfo)}.${ext}`
}

// 30 - Conversation file names
/** UTC date and time of the export, as `YYYYMMDD` and `HHMMSS` */
function exportStamp(date: Date) {
    const digits = date.toISOString().replace(/\D/g, '')
    return { exportDate: digits.slice(0, 8), exportTime: digits.slice(8, 14) }
}

/** The conversation id without the markers this script adds to tell sources apart */
export function plainChatId(chatId: string): string {
    return chatId.replace(/^__(?:share|dot)__/, '')
}

interface FileNameValues {
    /** ChatGPT sends null for a conversation it has not named yet */
    title?: string | null
    chatId?: string
    /** Unix seconds */
    createTime?: number
    updateTime?: number
    /** The moment the export started, the same one its metadata records */
    exportedAt?: Date
    /** Shorter than the default for a folder that holds more long names */
    maxLength?: number
}

export function getFileNameWithFormat(format: string, ext: string, {
    title,
    chatId = '',
    createTime,
    updateTime,
    exportedAt = new Date(),
    maxLength = MAX_NAME_LENGTH,
}: FileNameValues = {}) {
    // ISO timestamps contain `:`, which Windows and Chromium's folder export reject
    const isoTime = (time?: number) => (time ? unixTimestampToISOString(time) : 'unknown-time').replace(/:/g, '-')
    const { exportDate, exportTime } = exportStamp(exportedAt)
    const variables: Record<string, string> = {
        date: dateStr(exportedAt),
        timestamp: timestamp(exportedAt),
        export_date: exportDate,
        export_time: exportTime,
        chat_id: sanitizeFileName(plainChatId(chatId)) || 'no-id',
        create_time: isoTime(createTime),
        update_time: isoTime(updateTime),
    }
    const template = format.trim() || DEFAULT_FILENAME_FORMAT
    const fill = (_title: string) => template.replace(/\{(\w+)\}/g, (match, name: string) => {
        if (name === 'title') return _title
        return Object.hasOwn(variables, name) ? variables[name] : match
    })

    // Shorten the title rather than the whole name, so `{chat_id}` and the extension stay
    const extension = `.${ext}`
    const titleCount = template.split('{title}').length - 1
    const rest = nameSize(fill('') + extension)
    let _title = sanitizeTitle(title ?? '') || 'Untitled'
    if (titleCount > 0) {
        const titleLength = Math.floor((maxLength - rest.length) / titleCount)
        const titleBytes = Math.floor((MAX_NAME_BYTES - rest.bytes) / titleCount)
        _title = truncateName(_title, Math.max(16, titleLength), Math.max(16, titleBytes)).replace(/-$/, '')
    }

    const stem = truncateName(
        sanitizeFileName(fill(_title)),
        maxLength - extension.length,
        MAX_NAME_BYTES - nameSize(extension).bytes,
    )
    // Cutting can leave a trailing dot or space, which Windows drops
    return `${sanitizeFileName(stem) || 'Untitled'}${extension}`
}
