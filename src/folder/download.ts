import { GM_download } from 'vite-plugin-monkey/dist/client'
import { t } from '../messages'

// 10 - The folder
/**
 * In the browser's download folder, since Tampermonkey cannot save anywhere
 * else. To keep the files in another place, make this folder a link to it.
 * The name has no dot in front: Firefox may refuse a hidden one.
 */
export const FOLDER = 'chatgpt-export-ab'
export const FOLDER_LABEL = `Downloads/${FOLDER}`
/** A download without any progress for this long has failed */
const STALL_MS = 5 * 60_000

/** `fatal` errors, such as downloads that are turned off, fail every file after them too */
export class FolderError extends Error {
    constructor(message: string, readonly fatal: boolean) {
        super(message)
    }
}

const unavailable = (error: string) => new FolderError(t('Folder Unavailable', { error }), true)

export function assertFolderAvailable(): void {
    if (typeof GM_download !== 'function') throw unavailable('GM_download is missing')
}

// 20 - One download
interface DownloadError {
    error?: string
    details?: string
}

/** Resolves when the browser has finished writing the file, and rejects with a `DownloadError` */
function download(name: string, content: Blob, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason)
            return
        }
        let running: { abort?: () => void } | undefined
        let stall: ReturnType<typeof setTimeout>
        const ended = new AbortController()
        const settle = (finish: () => void) => {
            clearTimeout(stall)
            ended.abort()
            finish()
        }
        const fail = (reason: unknown) => settle(() => reject(reason))
        const stop = (reason: unknown) => {
            running?.abort?.()
            fail(reason)
        }
        const watch = () => {
            clearTimeout(stall)
            if (!ended.signal.aborted) stall = setTimeout(stop, STALL_MS, { error: 'timeout' })
        }
        signal?.addEventListener('abort', () => stop(signal.reason), { signal: ended.signal })
        const details = {
            url: content,
            name: `${FOLDER}/${name}`,
            // The only mode that keeps the folder in the name. Tampermonkey reports an
            // error if it is turned off, instead of saving somewhere else.
            mode: 'browser',
            // Never a dialog for each file, and never replace an older copy
            saveAs: false,
            conflictAction: 'uniquify',
            onload: () => settle(resolve),
            onprogress: watch,
            onerror: fail,
            ontimeout: () => fail({ error: 'timeout' }),
        }
        watch()
        // The types do not know `mode` and a Blob as `url`
        running = GM_download(details as unknown as Parameters<typeof GM_download>[0]) as unknown as typeof running
    })
}

// 30 - Save
/** Only what every browser accepts in a file name. The date and the chat id stay as they are. */
function plainName(name: string): string {
    return name.normalize('NFKD').replace(/[^\w.()-]+/g, '-').replace(/-{2,}/g, '-')
}

/**
 * Saves a file in the folder and returns where it is, or null when
 * Tampermonkey does not allow this type of file there.
 */
export async function saveToFolder(name: string, content: Blob, signal?: AbortSignal): Promise<string | null> {
    assertFolderAvailable()
    for (const candidate of new Set([name, plainName(name)])) {
        try {
            await download(candidate, content, signal)
            return `${FOLDER_LABEL}/${candidate}`
        }
        catch (reason) {
            signal?.throwIfAborted()
            const { error, details } = (reason ?? {}) as DownloadError
            if (error === 'not_whitelisted') return null
            // Firefox is stricter than the file system, for example with some emoji
            if (/illegal characters/i.test(error ?? '') && candidate !== plainName(name)) continue
            throw unavailable([error || 'unknown', details].filter(Boolean).join(', '))
        }
    }
    throw unavailable('unknown')
}
