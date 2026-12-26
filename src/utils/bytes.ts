// 10 - Copy into this script's own realm
/**
 * In Firefox a userscript runs in a sandbox, and a buffer the browser returns
 * can belong to the page. A `Uint8Array` on such a buffer then does too, and
 * `slice`, `subarray` or a library's type check on it can fail with
 * "Permission denied to access property "constructor"". A copy in a buffer
 * made here has no such limits. Every buffer from a Web API, `TextEncoder`
 * included, goes through the functions of this file. Only the browser tests can
 * notice when one does not.
 */
function ownBytes(source: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(source.byteLength)
    bytes.set(new Uint8Array(source))
    return bytes
}

export async function readBytes(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
    return ownBytes(await blob.arrayBuffer())
}

export function encodeText(text: string): Uint8Array<ArrayBuffer> {
    return ownBytes(new TextEncoder().encode(text))
}

// 20 - Encode
export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const digest = ownBytes(await crypto.subtle.digest('SHA-256', bytes))
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
}

export function toBase64(bytes: Uint8Array): string {
    let binary = ''
    // In pieces, since the arguments of a call are limited
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(binary)
}
