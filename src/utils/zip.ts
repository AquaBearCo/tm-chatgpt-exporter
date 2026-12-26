import type JSZip from 'jszip'

// 10 - Formats that are compressed already
const COMPRESSED = /\.(?:png|jpe?g|gif|webp|zip|gz|7z|docx|xlsx|pptx|pdf|mp[34]|webm|m4a)$/i

export type ZipContent = string | Uint8Array | Promise<Uint8Array>

export function addToZip(zip: JSZip, path: string, data: ZipContent) {
    // Folder entries would show up as empty files in some tools
    zip.file(path, data, { createFolders: false, ...(COMPRESSED.test(path) ? { compression: 'STORE' as const } : {}) })
}

// 20 - Generate
export function generateZip(zip: JSZip): Promise<Blob> {
    return zip.generateAsync({
        type: 'blob',
        // A DOS-made zip makes macOS `unzip` garble non-ASCII file names
        platform: 'UNIX',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
    })
}
