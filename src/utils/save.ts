import { getHelperStatus, sendToHelper } from '../helper/client'
import { getSettings } from '../settings/store'
import { downloadFile } from './download'

// 10 - Every export goes through here
/** Saves in the folder of the helper or as a download, and returns where the file is */
export async function saveFile(name: string, type: string, content: string | Blob, signal?: AbortSignal): Promise<string> {
    if (getSettings().destination === 'browser') {
        downloadFile(name, type, content)
        return name
    }
    return sendToHelper(name, content instanceof Blob ? content : new Blob([content], { type }), signal)
}

/** Fails before an export loads anything that it could not save */
export async function assertCanSave(): Promise<void> {
    if (getSettings().destination === 'helper') await getHelperStatus()
}
