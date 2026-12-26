import { GM_xmlhttpRequest } from 'vite-plugin-monkey/dist/client'
import { t } from '../messages'
import { readBytes, sha256 } from '../utils/bytes'

// 10 - The program in helper/, which saves files where the browser cannot
const HELPER_URL = 'http://127.0.0.1:47615/v1'
/** Shown until the helper names its folder */
export const DEFAULT_FOLDER = '~/.chatgpt-export-ab'
const TIMEOUT_MS = 10_000
/** An upload ends with the file on the disk, which can take a while */
const UPLOAD_TIMEOUT_MS = 10 * 60_000

/** `fatal` errors, such as a stopped helper or a full disk, fail every file after them too */
export class HelperError extends Error {
    constructor(message: string, readonly fatal: boolean) {
        super(message)
    }
}

// 20 - Request
interface RequestOptions {
    data?: Blob
    headers?: Record<string, string>
    signal?: AbortSignal
}

/**
 * Tampermonkey sends it, since ChatGPT's security policy blocks a request of
 * the page. The helper answers only with this header, which no page can send.
 */
function request<T>(path: string, { data, headers, signal }: RequestOptions = {}): Promise<T> {
    return new Promise((resolve, reject) => {
        if (typeof GM_xmlhttpRequest !== 'function') {
            reject(new HelperError(t('Helper Unreachable'), true))
            return
        }
        if (signal?.aborted) {
            reject(signal.reason)
            return
        }
        const unreachable = () => reject(new HelperError(t('Helper Unreachable'), true))
        const running = GM_xmlhttpRequest({
            method: data ? 'POST' : 'GET',
            url: `${HELPER_URL}${path}`,
            headers: { 'X-ChatGPT-Export': '1', ...headers },
            data,
            binary: !!data,
            // No cookies
            anonymous: true,
            responseType: 'text',
            timeout: data ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS,
            onload: ({ status, responseText }) => {
                let body: { error?: string }
                try {
                    body = JSON.parse(responseText)
                }
                catch {
                    unreachable()
                    return
                }
                if (status === 200) resolve(body as T)
                else reject(new HelperError(body.error || t('Helper Answered', { status }), status >= 500))
            },
            onerror: unreachable,
            ontimeout: unreachable,
            onabort: () => reject(signal?.reason ?? new HelperError(t('Helper Unreachable'), true)),
        })
        signal?.addEventListener('abort', () => running?.abort?.(), { once: true })
    })
}

// 30 - What the helper can do
export interface HelperStatus {
    version: string
    folder: string
}

/** The copy of a conversation in the folder. Times are Unix ms. */
export interface SavedConversation {
    /** The conversation's last change when it was saved, 0 if ChatGPT gave none */
    updated: number
    status: string
    exported: number
}

export interface SavedIndex extends HelperStatus {
    conversations: Record<string, SavedConversation>
}

export function getHelperStatus(): Promise<HelperStatus> {
    return request('/status')
}

export function getSavedIndex(): Promise<SavedIndex> {
    return request('/index')
}

/** Returns where the file is. The helper adds a number to a name that is taken. */
export async function sendToHelper(name: string, content: Blob, signal?: AbortSignal): Promise<string> {
    const headers = {
        'Content-Type': 'application/octet-stream',
        // The helper compares it, so a file that got damaged on the way is never kept
        'X-Content-SHA256': await sha256(await readBytes(content)),
    }
    const { folder, file } = await request<{ folder: string, file: string }>(`/files?name=${encodeURIComponent(name)}`, { data: content, headers, signal })
    return `${folder}/${file}`
}
