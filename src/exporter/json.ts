import JSZip from 'jszip'
import { processConversation } from '../api'
import { t } from '../messages'
import { getSettings } from '../settings/store'
import { convertToOoba, convertToTavern } from '../utils/conversion'
import { buildBulkFileName, downloadFile, getFileNameWithFormat } from '../utils/download'
import { runBatchExport } from '../utils/exportTarget'
import { retryRateLimited } from '../utils/retry'
import { addToZip, generateZip } from '../utils/zip'
import { buildArchive, listProblems, packArchive, serializeConversation } from '../archive/build'
import type { DownloadCache } from '../archive/assets'
import type { ApiConversationWithId } from '../api'
import type { BatchContext, BatchExportResult } from '../utils/exportTarget'
import type { ExportControl, ExportOutcome } from './current'
import { fileWarnings, loadCurrentConversation, waitStatus } from './current'

// 10 - JSON archive of the open conversation
/**
 * A plain .json file, or a .zip with the JSON, a manifest and the files when
 * the conversation has any.
 */
export async function exportToJson(control: ExportControl = {}): Promise<ExportOutcome> {
    const settings = getSettings()
    const { chatId, conversation, exportedAt, warnings } = await loadCurrentConversation(control)
    const cache: DownloadCache = new Map()
    const archive = await retryRateLimited(() => buildArchive(conversation, {
        chatId,
        exportedAt,
        settings,
        cache,
        signal: control.signal,
        onProgress: (done, total) => {
            if (total > 0) control.onStatus?.(t('Status Saving Files', { done, total }))
        },
    }), waitStatus(control))

    const nameFor = (ext: string) => getFileNameWithFormat(settings.filenameFormat, ext, {
        title: conversation.title,
        chatId,
        createTime: conversation.create_time,
        updateTime: conversation.update_time,
        exportedAt,
    })
    let fileName: string
    if (archive.files.size === 0) {
        fileName = nameFor('json')
        downloadFile(fileName, 'application/json', serializeConversation(archive))
    }
    else {
        fileName = nameFor('zip')
        control.onStatus?.(t('Status Packing'))
        const zip = new JSZip()
        for (const [path, bytes] of await packArchive(archive)) addToZip(zip, path, bytes)
        const blob = await generateZip(zip)
        control.signal?.throwIfAborted()
        downloadFile(fileName, 'application/zip', blob)
    }
    return { fileName, warnings: [...warnings, ...fileWarnings(listProblems(archive))] }
}

// 20 - The array OpenAI's own data export uses, without files or extra keys
export async function exportToOfficialJson(control: ExportControl = {}): Promise<ExportOutcome> {
    const { chatId, conversation, exportedAt, warnings } = await loadCurrentConversation(control)
    return saveText(`${getSettings().filenameFormat}.openai`, 'json', JSON.stringify([conversation]), conversation, chatId, exportedAt, warnings)
}

// One file holds the whole batch, so it cannot go into a folder: a partial batch would replace a full one.
export async function exportAllToOfficialJson({ conversations, projectName, partInfo, exportedAt }: BatchContext): Promise<BatchExportResult> {
    const fileName = buildBulkFileName({ kind: 'openai-json', ext: 'json', projectName, partInfo, exportedAt })
    downloadFile(fileName, 'application/json', JSON.stringify(conversations))
    return { succeeded: conversations, failed: [] }
}

// 30 - Chat front ends
export async function exportToTavern(control: ExportControl = {}): Promise<ExportOutcome> {
    const { chatId, conversation, exportedAt, warnings } = await loadCurrentConversation(control)
    return saveText(`${getSettings().filenameFormat}.tavern`, 'jsonl', convertToTavern(processConversation(conversation)), conversation, chatId, exportedAt, warnings)
}

export async function exportAllToTavern(context: BatchContext): Promise<BatchExportResult> {
    return runBatchExport({
        ...context,
        extWithDot: '.tavern.jsonl',
        kind: 'tavern',
        buildConversation: (rawConversation) => {
            const conversation = processConversation(rawConversation)
            return {
                fileName: getFileNameWithFormat(`${context.format}.tavern`, 'jsonl', {
                    title: rawConversation.title,
                    chatId: conversation.id,
                    createTime: conversation.createTime,
                    updateTime: conversation.updateTime,
                    exportedAt: context.exportedAt,
                }),
                content: convertToTavern(conversation),
            }
        },
    })
}

export async function exportToOoba(control: ExportControl = {}): Promise<ExportOutcome> {
    const { chatId, conversation, exportedAt, warnings } = await loadCurrentConversation(control)
    return saveText(`${getSettings().filenameFormat}.ooba`, 'json', convertToOoba(processConversation(conversation)), conversation, chatId, exportedAt, warnings)
}

function saveText(format: string, ext: string, content: string, conversation: ApiConversationWithId, chatId: string, exportedAt: Date, warnings: string[]): ExportOutcome {
    const fileName = getFileNameWithFormat(format, ext, {
        title: conversation.title,
        chatId,
        createTime: conversation.create_time,
        updateTime: conversation.update_time,
        exportedAt,
    })
    downloadFile(fileName, ext === 'jsonl' ? 'application/json-lines' : 'application/json', content)
    return { fileName, warnings }
}
