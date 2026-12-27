import JSZip from 'jszip'
import { addToSavedRecord, entriesOf } from '../folder/record'
import { save } from '../utils/save'
import { addToZip, generateZip } from '../utils/zip'
import type { ConversationArchive } from './build'
import { packArchive, serializeConversation } from './build'

/**
 * Saves one conversation as a file of its own: a plain .json, or a .zip with
 * the JSON, a manifest and the files when it has any. Returns where it is, and
 * records the conversation as saved once the file is in the export folder.
 */
export async function saveArchive(archive: ConversationArchive, nameFor: (ext: string) => string, { signal, onPacking, requireFolder = false }: { signal?: AbortSignal, onPacking?: () => void, requireFolder?: boolean } = {}): Promise<string> {
    let saved
    if (archive.files.size === 0) {
        saved = await save(nameFor('json'), 'application/json', serializeConversation(archive), signal, requireFolder)
    }
    else {
        onPacking?.()
        const zip = new JSZip()
        for (const [path, bytes] of await packArchive(archive)) addToZip(zip, path, bytes)
        const blob = await generateZip(zip)
        signal?.throwIfAborted()
        saved = await save(nameFor('zip'), 'application/zip', blob, signal, requireFolder)
    }
    if (saved.inFolder) addToSavedRecord(entriesOf(archive.info))
    return saved.path
}
