import JSZip from 'jszip'
import { ARCHIVE_KEY } from '../archive/schema'
import { readBytes } from '../utils/bytes'
import type { SavedRecord } from './record'
import { entriesOf } from './record'

async function readArchive(file: File): Promise<SavedRecord> {
    try {
        if (/\.json$/i.test(file.name)) return entriesOf(JSON.parse(await file.text())?.[ARCHIVE_KEY])
        const manifest = (await JSZip.loadAsync(await readBytes(file))).file('manifest.json')
        return manifest ? entriesOf(JSON.parse(await manifest.async('string'))) : {}
    }
    catch {
        // Another file, or a damaged one. Its chats count as not saved.
        return {}
    }
}

/**
 * What the archives in a folder hold, from the files the user picked with a
 * folder input. Files in its subfolders do not count.
 */
export async function readFolder(files: File[], onProgress?: (done: number, total: number) => void): Promise<SavedRecord[]> {
    const candidates = files.filter(({ name, webkitRelativePath }) =>
        /\.(?:json|zip)$/i.test(name) && !name.startsWith('.') && (webkitRelativePath ?? '').split('/').length <= 2)
    const found: SavedRecord[] = []
    // One at a time, since an archive can be large
    for (const [index, file] of candidates.entries()) {
        const entries = await readArchive(file)
        if (Object.keys(entries).length > 0) found.push(entries)
        onProgress?.(index + 1, candidates.length)
    }
    return found
}
