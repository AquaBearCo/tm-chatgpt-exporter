import JSZip from 'jszip'
import { t } from '../messages'
import { getSettings } from '../settings/store'
import { buildBulkFileName, getFileNameWithFormat } from '../utils/download'
import { formatExportError, isFatalFileSystemError, isRejectedName, writeFileToFolder } from '../utils/exportTarget'
import { ensureUniqueFileName } from '../utils/filename'
import { retryRateLimited } from '../utils/retry'
import { saveFile } from '../utils/save'
import { FolderError } from '../folder/download'
import { addToZip, generateZip } from '../utils/zip'
import type { ApiConversationWithId, SkippedFile } from '../api'
import type { BatchContext, BatchExportResult, ExportFailure } from '../utils/exportTarget'
import type { DownloadCache } from './assets'
import type { ConversationArchive } from './build'
import type { ArchiveStatus, SourceKind } from './schema'
import { EXPORTER, buildArchive, listProblems, packArchive } from './build'
import { saveArchive } from './file'
import { ARCHIVE_SCHEMA_VERSION, BULK_SCHEMA } from './schema'

// 10 - Bulk manifest
interface BulkEntry {
    id: string
    title: string | null
    /** Folder of the conversation, relative to the manifest */
    path: string
    status: ArchiveStatus
    updated_at: string | null
    assets: { saved: number, failed: number, excluded: number }
}

/** Leaves room for the asset names below it within Windows' 260 character paths */
const MAX_FOLDER_NAME = 120

// 20 - Options
export interface ArchiveBatchContext extends BatchContext {
    /** Archives the queue has built already, by conversation id. The others are built here. */
    archives?: Map<string, ConversationArchive>
    sourceKind?: SourceKind
    /** Conversations of this batch that could not be fetched */
    fetchFailures?: ExportFailure[]
    /** Every conversation this batch was meant to hold */
    requested?: { id: string, title: string }[]
}

// 30 - Write one batch
/**
 * One folder per conversation, each a complete archive on its own, and a
 * manifest that also lists what is missing. For `files`, one file per
 * conversation. A conversation that fails does not stop the others.
 */
export async function exportAllToArchive({
    format,
    conversations,
    projectName,
    partInfo,
    target = { kind: 'zip' },
    exportedAt = new Date(),
    signal,
    onStatus,
    archives,
    sourceKind,
    fetchFailures = [],
    requested = conversations,
}: ArchiveBatchContext): Promise<BatchExportResult> {
    const settings = getSettings()
    const zip = target.kind === 'zip' ? new JSZip() : null
    const usedNames = target.kind === 'folder' && target.session ? target.session.usedFileNames : new Set<string>()
    const entries: BulkEntry[] = []
    const succeeded: ApiConversationWithId[] = []
    const failed: ExportFailure[] = []
    const skippedFiles: SkippedFile[] = []
    const partialIds: string[] = []
    let abortedByFatalError: string | undefined

    const write = async (path: string, data: string | Uint8Array<ArrayBuffer>) => {
        if (target.kind === 'folder') await writeFileToFolder(target.directory, path, typeof data === 'string' ? data : new Blob([data]))
        else addToZip(zip!, path, data)
    }

    for (const conversation of conversations) {
        if (signal?.aborted) break
        try {
            const cache: DownloadCache = new Map()
            const archive = archives?.get(conversation.id) ?? await retryRateLimited(
                () => buildArchive(conversation, { settings, exportedAt, sourceKind, signal, cache }),
                { signal, onWait: n => onStatus?.(t('Status Waiting', { n })) },
            )
            const { info } = archive
            const values = {
                title: conversation.title,
                chatId: conversation.id,
                createTime: conversation.create_time,
                updateTime: conversation.update_time,
                exportedAt,
            }
            if (target.kind === 'files') {
                await saveArchive(archive, ext => getFileNameWithFormat(format, ext, values), { signal, requireFolder: true })
            }
            else {
                let folder = ensureUniqueFileName(getFileNameWithFormat(format, 'dir', { ...values, maxLength: MAX_FOLDER_NAME }).replace(/\.dir$/, ''), usedNames, '')
                const files = await packArchive(archive)
                try {
                    for (const [path, bytes] of files) await write(`${folder}/${path}`, bytes)
                }
                catch (error) {
                    if (target.kind !== 'folder' || !isRejectedName(error)) throw error
                    console.warn(`[Exporter] "${folder}" was rejected, saving as "${conversation.id}"`, error)
                    folder = conversation.id
                    for (const [path, bytes] of files) await write(`${folder}/${path}`, bytes)
                }

                const count = (status: string) => info.assets.filter(asset => asset.status === status).length
                entries.push({
                    id: info.conversation.id,
                    title: info.conversation.title,
                    path: folder,
                    status: info.status,
                    updated_at: info.conversation.updated_at,
                    assets: { saved: count('saved'), failed: count('failed'), excluded: count('excluded') },
                })
            }
            succeeded.push(conversation)
            if (info.status === 'partial') {
                partialIds.push(conversation.id)
                skippedFiles.push(...listProblems(archive))
            }
        }
        catch (error) {
            if (signal?.aborted) break
            console.error(`[Exporter] Failed to export conversation ${conversation.id}:`, error)
            const reason = formatExportError(error)
            failed.push({ id: conversation.id, title: conversation.title || 'Untitled', reason })
            if ((target.kind === 'folder' && isFatalFileSystemError(error)) || (error instanceof FolderError && error.fatal)) {
                abortedByFatalError = reason
                break
            }
        }
    }

    if (entries.length > 0 && !abortedByFatalError) {
        const failures = [...fetchFailures, ...failed]
        const accounted = new Set([...succeeded, ...failures].map(({ id }) => id))
        const notExported = requested.filter(({ id }) => !accounted.has(id)).map(({ id, title }) => ({ id, title }))
        const manifest = JSON.stringify({
            schema: BULK_SCHEMA,
            schema_version: ARCHIVE_SCHEMA_VERSION,
            exporter: EXPORTER,
            exported_at: exportedAt.toISOString(),
            status: failures.length + notExported.length + partialIds.length > 0 ? 'partial' : 'complete',
            project: projectName ?? null,
            batch: partInfo ?? { part: 1, total: 1 },
            requested: requested.length,
            conversations: entries,
            failures,
            /** Left out because the export was cancelled */
            not_exported: notExported,
        }, null, 2)
        const name = buildBulkFileName({ kind: 'json', ext: 'zip', projectName, partInfo, exportedAt })
        if (zip) {
            await write('manifest.json', manifest)
            onStatus?.(t('Status Packing'))
            await saveFile(name, 'application/zip', await generateZip(zip))
        }
        else {
            await write(name.replace(/\.zip$/, '.manifest.json'), manifest)
        }
    }

    return { succeeded, failed, abortedByFatalError, skippedFiles, partialIds }
}
