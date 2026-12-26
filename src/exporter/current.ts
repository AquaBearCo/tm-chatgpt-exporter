import { fetchConversation, getCurrentChatId, getKnownTitle, isCurrentChatGuessed } from '../api'
import { t } from '../messages'
import { checkIfConversationStarted } from '../page'
import { checkIfTemporaryChatIsExportable } from '../temporaryChat'
import { retryRateLimited } from '../utils/retry'
import type { ApiConversationWithId, SkippedFile } from '../api'

// 10 - What the caller passes in and gets back
export interface ExportControl {
    signal?: AbortSignal
    onStatus?: (text: string) => void
}

export interface ExportOutcome {
    /** Null when nothing is downloaded, as for the clipboard */
    fileName: string | null
    /** What is missing from the export. Empty means it is complete. */
    warnings: string[]
}

/** An error whose message is written for the user */
export class ExportError extends Error {}

// 20 - Load the conversation on screen
export interface CurrentConversation {
    chatId: string
    conversation: ApiConversationWithId
    /** One moment for the file name and the metadata */
    exportedAt: Date
    warnings: string[]
}

export function assertConversationStarted() {
    if (!checkIfConversationStarted()) throw new ExportError(t('Please start a conversation first'))
}

export function waitStatus({ signal, onStatus }: ExportControl) {
    return { signal, onWait: (n: number) => onStatus?.(t('Status Waiting', { n })) }
}

export async function loadCurrentConversation(control: ExportControl): Promise<CurrentConversation> {
    assertConversationStarted()
    if (!checkIfTemporaryChatIsExportable()) throw new ExportError(t('Temporary chat could not be captured'))

    control.onStatus?.(t('Status Loading'))
    const exportedAt = new Date()
    const guessed = isCurrentChatGuessed()
    const chatId = await getCurrentChatId()
    const conversation = await retryRateLimited(() => fetchConversation(chatId, control.signal), waitStatus(control))
    control.signal?.throwIfAborted()
    return { chatId, conversation, exportedAt, warnings: guessed ? [t('Guessed Chat')] : [] }
}

/** The title for exports that do not load the conversation, and for the file name preview */
export function getCurrentTitle(chatId: string): string {
    return getKnownTitle(chatId) ?? document.title.replace(/^ChatGPT\s*[-–|]\s*|\s*[-–|]\s*ChatGPT$/g, '')
}

// 30 - Warnings
export function fileWarnings(skipped: SkippedFile[]): string[] {
    return skipped.map(({ fileName, reason }) => t('File Not Saved', { name: fileName, reason }))
}
