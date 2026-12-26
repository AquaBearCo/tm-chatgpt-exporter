import JSZip from 'jszip'
import { saveFile } from '../utils/save'
import { addToZip, generateZip } from '../utils/zip'
import type { ConversationArchive } from './build'
import { packArchive, serializeConversation } from './build'

/**
 * Saves one conversation as a file of its own: a plain .json, or a .zip with
 * the JSON, a manifest and the files when it has any. Returns where it is.
 */
export async function saveArchive(archive: ConversationArchive, nameFor: (ext: string) => string, { signal, onPacking }: { signal?: AbortSignal, onPacking?: () => void } = {}): Promise<string> {
    if (archive.files.size === 0) return saveFile(nameFor('json'), 'application/json', serializeConversation(archive), signal)

    onPacking?.()
    const zip = new JSZip()
    for (const [path, bytes] of await packArchive(archive)) addToZip(zip, path, bytes)
    const blob = await generateZip(zip)
    signal?.throwIfAborted()
    return saveFile(nameFor('zip'), 'application/zip', blob, signal)
}
