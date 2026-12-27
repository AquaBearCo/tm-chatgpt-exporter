import { FolderError, assertFolderAvailable, saveToFolder } from '../folder/download'
import { getSettings } from '../settings/store'
import { downloadFile } from './download'

// 10 - Every export goes through here
export interface SavedFile {
    /** Where the file is */
    path: string
    /** It is in the export folder, and the browser has confirmed it */
    inFolder: boolean
}

export async function save(name: string, type: string, content: string | Blob, signal?: AbortSignal, requireFolder = false): Promise<SavedFile> {
    if (requireFolder || getSettings().destination === 'folder') {
        const path = await saveToFolder(name, content instanceof Blob ? content : new Blob([content], { type }), signal)
        if (path) return { path, inFolder: true }
        if (requireFolder) throw new FolderError('Tampermonkey did not allow this archive type in the export folder.', true)
        // Tampermonkey's list of allowed types lacks .md and .html
    }
    downloadFile(name, type, content)
    return { path: name, inFolder: false }
}

/** Saves in the export folder or as a normal download, and returns where the file is */
export async function saveFile(name: string, type: string, content: string | Blob, signal?: AbortSignal): Promise<string> {
    return (await save(name, type, content, signal)).path
}

/** Fails before an export loads anything that it could not save */
export async function assertCanSave(): Promise<void> {
    if (getSettings().destination === 'folder') assertFolderAvailable()
}
