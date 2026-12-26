import { GM_setClipboard } from 'vite-plugin-monkey/dist/client'

/** Rejects when the browser refuses, so the caller does not report a copy that never happened */
export async function copyToClipboard(text: string): Promise<void> {
    // Long exports can finish after the browser's click activation expires.
    if (typeof GM_setClipboard === 'function') {
        GM_setClipboard(text, 'text')
        return
    }
    await navigator.clipboard.writeText(text)
}
