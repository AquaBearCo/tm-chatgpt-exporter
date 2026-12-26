import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ChangeEvent } from 'preact/compat'
import { t } from '../messages'
import { PROJECT_CONVERSATION_PAGE_SIZE, RateLimitError, archiveConversation, deleteConversation, fetchConversation, fetchConversationListPage, fetchConversationsPage, fetchHiddenProjectConversations, fetchProjects, probeApi, withImageAssets } from '../api'
import { exportAllToArchive } from '../archive/batch'
import { buildArchive } from '../archive/build'
import { LIST_PAGE_SIZE } from '../constants'
import { exportAllToHtml } from '../exporter/html'
import { exportAllToOfficialJson, exportAllToTavern } from '../exporter/json'
import { exportAllToMarkdown } from '../exporter/markdown'
import { refreshConversationList } from '../utils/conversationList'
import { getSettings, updateSettings } from '../settings/store'
import { useSettings } from '../settings/useSettings'
import { filterByExportStatus, markExported, toMs, updateFailedExports } from '../utils/exportHistory'
import { canSaveToFolder, createFolderExportSession, formatExportError, pickExportFolder, withChatId } from '../utils/exportTarget'
import { collectConversations } from '../utils/importFiles'
import { RequestQueue } from '../utils/queue'
import { assertCanSave, saveFile } from '../utils/save'
import { FOLDER_LABEL } from '../folder/download'
import { readFolder } from '../folder/read'
import { getSavedRecord, replaceSavedRecord } from '../folder/record'
import { countSavedStates, filterBySavedState, needsSync, savedStateOf } from '../folder/saved'
import { isPastSince, isSince, sinceToMs } from '../folder/since'
import { listAllConversations } from '../folder/sync'
import { sleep, timestamp } from '../utils/utils'
import type { ApiConversationItem, ApiConversationWithId, ApiProjectInfo, ConversationListPage, HiddenProjectScan, ProjectConversationList, SkippedFile } from '../api'
import type { DownloadCache } from '../archive/assets'
import type { ConversationArchive } from '../archive/build'
import type { ArchiveBatchContext } from '../archive/batch'
import type { SavedRecord } from '../folder/record'
import type { PrimaryFormat } from '../settings/schema'
import type { ExportStatus } from '../utils/exportHistory'
import type { BatchExportResult, ExportFailure, ExportTarget } from '../utils/exportTarget'
import type { FC } from '../type'
import { CheckBox } from './CheckBox'
import { Dialog } from './Dialog'
import { IconCross, IconLoading, IconUpload } from './Icons'

/**
 * Module-level flag shared between ExportDialog (parent) and DialogContent (child).
 * Lets the parent gate ESC / outside-click dismissal without lifting state.
 */
const exportingRef = { current: false }

/**
 * Raw conversations fetched by batch exports, kept for the page lifetime so
 * exporting the same selection again (e.g. in another format) skips the API.
 * An entry is reused only while the list's `update_time` still matches.
 */
const conversationCache = new Map<string, { updateTime: ApiConversationItem['update_time'], conversation: ApiConversationWithId }>()

/**
 * The main conversation list from the last load, shown right away when the
 * dialog reopens and then refreshed from the head. Project lists are not
 * cached: they page by cursor, so the head refresh does not apply as is.
 */
let listCache: (ConversationListPage & { limit: number, since: number }) | null = null

function dropFromListCache(ids: Set<string>) {
    if (listCache) listCache = { ...listCache, items: listCache.items.filter(c => !ids.has(c.id)) }
}

interface ExportReport {
    total: number
    /** Exported with nothing missing */
    succeeded: number
    /** Exported, with something missing */
    partial: ExportFailure[]
    failed: ExportFailure[]
    /** Files of exported conversations that could not be downloaded */
    skippedFiles: SkippedFile[]
    abortedReason?: string
    cancelled?: boolean
    format: string
    completedAt: string
}

/** Left out because the export was cancelled or stopped */
function countNotExported({ total, succeeded, partial, failed }: ExportReport): number {
    return Math.max(0, total - succeeded - partial.length - failed.length)
}

function reportTitle(report: ExportReport): string {
    if (report.abortedReason) return t('Export Stopped')
    if (report.cancelled) return t('Export Cancelled')
    return t('Export Complete')
}

function buildFailureReportTxt(report: ExportReport): string {
    const lines = [
        reportTitle(report),
        ...(report.abortedReason ? [t('Export Stopped Reason', { error: report.abortedReason })] : []),
        '',
        t('Export Report Total', { n: report.total }),
        t('Export Report Succeeded', { n: report.succeeded }),
        t('Export Report Partial', { n: report.partial.length }),
        t('Export Report Failed', { n: report.failed.length }),
        t('Export Report Not Exported', { n: countNotExported(report) }),
        ...(report.skippedFiles.length > 0 ? [t('Export Report Files Skipped', { n: report.skippedFiles.length })] : []),
    ]
    if (report.failed.length > 0) {
        lines.push('', t('Export Report Failed Records'))
        for (const item of report.failed) {
            lines.push(
                `- ${t('Export Report Title Label')}: ${item.title}`,
                `  ${t('Export Report Id Label')}: ${item.id || '—'}`,
                `  ${t('Export Report Reason Label')}: ${item.reason}`,
            )
        }
    }
    if (report.skippedFiles.length > 0) {
        lines.push('', t('Export Report Files Skipped Records'))
        for (const item of report.skippedFiles) {
            lines.push(
                `- ${t('Export Report File Label')}: ${item.fileName}`,
                `  ${t('Export Report Title Label')}: ${item.title}`,
                `  ${t('Export Report Id Label')}: ${item.conversationId || '—'}`,
                `  ${t('Export Report Reason Label')}: ${item.reason}`,
            )
        }
    }
    return lines.join('\n')
}

async function saveFailureReport(report: ExportReport, format: 'json' | 'txt') {
    const stamp = timestamp()
    if (format === 'json') {
        const payload = {
            format: report.format,
            completedAt: report.completedAt,
            total: report.total,
            succeeded: report.succeeded,
            partialCount: report.partial.length,
            failedCount: report.failed.length,
            notExportedCount: countNotExported(report),
            ...(report.abortedReason ? { abortedReason: report.abortedReason } : {}),
            ...(report.cancelled ? { cancelled: true } : {}),
            partial: report.partial,
            failures: report.failed,
            ...(report.skippedFiles.length > 0 ? { skippedFiles: report.skippedFiles } : {}),
        }
        await saveFile(`ChatGPT_export-failures_${stamp}.json`, 'application/json', JSON.stringify(payload, null, 2))
        return
    }
    await saveFile(`ChatGPT_export-failures_${stamp}.txt`, 'text/plain;charset=utf-8', buildFailureReportTxt(report))
}

function downloadFailureReport(report: ExportReport, format: 'json' | 'txt') {
    saveFailureReport(report, format).catch(error => alert(t('Export Failed', { error: formatExportError(error) })))
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function chunkArray<T>(arr: T[], size: number): T[][] {
    const result: T[][] = []
    for (let i = 0; i < arr.length; i += size) {
        result.push(arr.slice(i, i + size))
    }
    return result
}

/** Compact date label — always includes year to avoid ambiguity */
function formatConvDate(time: number | string | undefined): string {
    if (!time) return '—'
    const ms = typeof time === 'number' ? time * 1000 : new Date(time).getTime()
    if (Number.isNaN(ms) || ms === 0) return '—'
    const d = new Date(ms)
    const diffDays = Math.floor((Date.now() - ms) / 86_400_000)
    const locale = 'en-US'
    if (diffDays === 0 || diffDays === 1) {
        // "today" and "yesterday", capitalized as a label
        const text = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(diffDays === 0 ? 0 : -1, 'day')
        return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
    }
    // Always show the year so "Jun 17" vs "Jun 17, 2025" confusion is impossible
    return d.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })
}

/** Text search supporting * and ? wildcards. Falls back to substring. */
function textSearch(title: string, query: string): boolean {
    const q = query.trim()
    if (!q) return true
    const lower = q.toLowerCase()
    if (!lower.includes('*') && !lower.includes('?')) {
        return title.toLowerCase().includes(lower)
    }
    const regexStr = lower
        .replace(/[\\\^$.|+()[\]{}]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.')
    try {
        return new RegExp(regexStr).test(title.toLowerCase())
    }
    catch {
        return title.toLowerCase().includes(lower)
    }
}

/** Name a wait only when the server sent `Retry-After`, not our own fallback. */
function describeListLoadError(error: unknown): string {
    if (error instanceof RateLimitError) {
        return error.retryAfterFromServer
            ? t('List Rate Limited Wait', { n: Math.ceil(error.retryAfterMs / 1000) })
            : t('List Rate Limited')
    }
    return t('List Load Failed')
}

// ---------------------------------------------------------------------------
// ProjectSelect component
// ---------------------------------------------------------------------------

interface ProjectSelectProps {
    projects: ApiProjectInfo[]
    selected: string | null
    setSelected: (projectId: string | null) => void
    disabled: boolean
    loading: boolean
}

const ProjectSelect: FC<ProjectSelectProps> = ({ projects, selected, setSelected, disabled, loading }) => {
    return (
        <div className="ce-project-select">
            {t('Select Project')}
            <div className="ce-hstack">
                {loading && <IconLoading className="ce-icon-sm" />}
                <select
                    disabled={disabled}
                    className="ce-select"
                    value={selected ?? ''}
                    onChange={(e) => {
                        const val = e.currentTarget.value
                        setSelected(val || null)
                    }}
                >
                    <option value="">{t('All conversations')}</option>
                    {projects.map(project => (
                        <option key={project.id} value={project.id}>{project.display.name}</option>
                    ))}
                </select>
            </div>
        </div>
    )
}

// ---------------------------------------------------------------------------
// ConversationSelect component
// ---------------------------------------------------------------------------

interface ConversationSelectProps {
    conversations: ApiConversationItem[]
    selected: ApiConversationItem[]
    setSelected: (selected: ApiConversationItem[]) => void
    disabled: boolean
    loading: boolean
    error: string
    /** The chosen export format. Export status is tracked per format. */
    exportType: string
    /** What the export folder holds, when this format is tracked there */
    savedRecord: SavedRecord | null
}

const ConversationSelect: FC<ConversationSelectProps> = ({
    conversations,
    selected,
    setSelected,
    disabled,
    loading,
    error,
    exportType,
    savedRecord,
}) => {
    const [query, setQuery] = useState('')
    const lastClickedIndex = useRef<number>(-1)
    const [sortField, setSortField] = useState<'title' | 'create_time' | 'update_time'>('create_time')
    const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc')

    // ── Filtering ──

    const filtered = useMemo(() => {
        let result = conversations
        const q = query.trim()
        if (q) result = result.filter(c => textSearch(c.title, q))
        const dir = sortDir === 'asc' ? 1 : -1
        return [...result].sort((a, b) => {
            if (sortField === 'title') {
                return dir * (a.title ?? '').localeCompare(b.title ?? '')
            }
            const aMs = toMs(sortField === 'update_time' ? a.update_time : a.create_time)
            const bMs = toMs(sortField === 'update_time' ? b.update_time : b.create_time)
            return dir * (aMs - bMs)
        })
    }, [conversations, query, sortField, sortDir])

    const allFilteredSelected = filtered.length > 0 && filtered.every(c => selected.some(x => x.id === c.id))

    const selectByExportStatus = useCallback((status: ExportStatus) => {
        lastClickedIndex.current = -1
        setSelected(savedRecord
            ? filterBySavedState(filtered, status, savedRecord, exportType)
            : filterByExportStatus(filtered, status, exportType))
    }, [filtered, setSelected, exportType, savedRecord])

    return (
        <>
            {/* ── Search input ── */}
            <input
                type="search"
                className="ce-select-search"
                placeholder={t('Search')}
                value={query}
                disabled={disabled}
                onInput={(e) => {
                    const val = (e.currentTarget as HTMLInputElement).value
                    lastClickedIndex.current = -1
                    setQuery(val)
                }}
            />

            {/* ── Toolbar: select-all + status select + hint + counter ── */}
            <div className="ce-select-toolbar">
                <CheckBox
                    label={t('Select All')}
                    disabled={disabled}
                    checked={allFilteredSelected}
                    onCheckedChange={(checked) => {
                        lastClickedIndex.current = -1
                        setSelected(checked ? filtered : [])
                    }}
                />
                {/* min-width: 0 lets the shrinkable items (hint first, then the
                    loading indicator) truncate instead of the whole row wrapping */}
                <div className="ce-select-toolbar-end">
                    {loading && conversations.length > 0 && (
                        <span className="ce-toolbar-loading">
                            <IconLoading className="ce-icon-sm" />
                            {t('Loading')}... ({conversations.length})
                        </span>
                    )}
                    <select
                        // Fixed width: only the placeholder is ever shown collapsed, and
                        // without it the control sizes itself to the longest option,
                        // which overflows the toolbar in verbose locales. The 2rem right
                        // padding keeps the placeholder off the dropdown chevron.
                        className="ce-select ce-toolbar-status"
                        disabled={disabled || filtered.length === 0}
                        value=""
                        title={t('Select by Export Status')}
                        onChange={(e) => {
                            const val = e.currentTarget.value
                            if (val) selectByExportStatus(val as ExportStatus)
                        }}
                    >
                        <option value="" disabled>{t('Select...')}</option>
                        <option value="all">{t('Select All')}</option>
                        <option value="not_exported">{t('Select Not Exported')}</option>
                        <option value="updated">{t('Select Updated')}</option>
                        <option value="not_exported_or_updated">{t('Select Not Exported or Updated')}</option>
                        <option value="failed">{t('Select Failed')}</option>
                    </select>
                    <span className="ce-toolbar-hint">
                        {t('Shift Select Hint')}
                    </span>
                    <span className="ce-toolbar-count">
                        {selected.length} / {filtered.length}
                    </span>
                </div>
            </div>

            {/* ── Column headers with sort controls ── */}
            <div className="ce-list-header">
                <button
                    className={`ce-list-header-cell ce-list-header-cell-title${sortField === 'title' ? ' ce-list-header-cell-active' : ''}`}
                    onClick={() => {
                        if (sortField === 'title') {
                            setSortDir(d => d === 'asc' ? 'desc' : 'asc')
                        }
                        else {
                            setSortField('title')
                            setSortDir('asc')
                        }
                    }}
                >
                    {t('List Column Title')} {sortField === 'title' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
                </button>
                <button
                    className={`ce-list-header-cell${sortField === 'create_time' ? ' ce-list-header-cell-active' : ''}`}
                    onClick={() => {
                        if (sortField === 'create_time') {
                            setSortDir(d => d === 'asc' ? 'desc' : 'asc')
                        }
                        else {
                            setSortField('create_time')
                            setSortDir('desc')
                        }
                    }}
                >
                    {t('List Column Created')} {sortField === 'create_time' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
                </button>
                <button
                    className={`ce-list-header-cell${sortField === 'update_time' ? ' ce-list-header-cell-active' : ''}`}
                    onClick={() => {
                        if (sortField === 'update_time') {
                            setSortDir(d => d === 'asc' ? 'desc' : 'asc')
                        }
                        else {
                            setSortField('update_time')
                            setSortDir('desc')
                        }
                    }}
                >
                    {t('List Column Updated')} {sortField === 'update_time' ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
                </button>
            </div>

            {/* ── Conversation list ── */}
            <ul className="ce-select-list">
                {loading && conversations.length === 0 && <li className="ce-select-item">{t('Loading')}...</li>}
                {error && <li className="ce-select-item">{t('Error')}: {error}</li>}
                {filtered.map((c, index) => {
                    const isSelected = selected.some(x => x.id === c.id)
                    const state = savedRecord && savedStateOf(c, savedRecord)
                    return (
                        <li
                            className="ce-select-item"
                            key={c.id}
                            onClickCapture={(e: MouseEvent) => {
                                if (disabled) return
                                if (e.shiftKey && lastClickedIndex.current !== -1) {
                                    e.preventDefault()
                                    const start = Math.min(lastClickedIndex.current, index)
                                    const end = Math.max(lastClickedIndex.current, index)
                                    const rangeItems = filtered.slice(start, end + 1)
                                    const newSelected = [...selected]
                                    for (const item of rangeItems) {
                                        if (!newSelected.some(x => x.id === item.id)) newSelected.push(item)
                                    }
                                    setSelected(newSelected)
                                    return
                                }
                                lastClickedIndex.current = index
                            }}
                        >
                            <CheckBox
                                label={c.title}
                                // A title can be in another script than the UI. Without this a
                                // Latin title in the Arabic UI loses its start to the ellipsis.
                                labelDir="auto"
                                disabled={disabled}
                                checked={isSelected}
                                onCheckedChange={(checked) => {
                                    setSelected(checked ? [...selected, c] : selected.filter(x => x.id !== c.id))
                                }}
                            />
                            {state && <span className={`ce-saved-state ce-saved-state-${state}`}>{t(`State ${state}`)}</span>}
                            {c.is_starred && <span className="ce-starred" title={t('Starred')}>★</span>}
                            <span
                                className={`ce-select-item-meta${sortField === 'create_time' ? ' ce-select-item-meta-active' : ''}`}
                                title={t('Created Time', { time: c.create_time ?? '—' })}
                            >
                                {formatConvDate(c.create_time)}
                            </span>
                            <span
                                className={`ce-select-item-meta${sortField === 'update_time' ? ' ce-select-item-meta-active' : ''}`}
                                title={t('Updated Time', { time: c.update_time ?? '—' })}
                            >
                                {formatConvDate(c.update_time)}
                            </span>
                        </li>
                    )
                })}
                {!loading && !error && filtered.length === 0 && conversations.length > 0 && (
                    <li className="ce-select-item ce-select-item-empty">{t('No results')}</li>
                )}
            </ul>
        </>
    )
}

// ---------------------------------------------------------------------------
// DialogContent component
// ---------------------------------------------------------------------------

type ExportSource = 'API' | 'Local'

/** What the queue hands to the exporters */
interface FetchedConversation {
    conversation: ApiConversationWithId
    /** Built while fetching, so a rate limit on a file pauses the queue like any other */
    archive?: ConversationArchive
}

interface BulkFormat {
    /** Also the key of the export history. Do not rename: it keeps the original script's records. */
    key: string
    label: string
    export: (context: ArchiveBatchContext) => Promise<BatchExportResult>
    /** Can write into a folder */
    folder: boolean
    /** Needs the images inside the conversation */
    images: boolean
}

const JSON_ARCHIVE = 'JSON (ZIP)'

/** ChatGPT opened on this day, so no chat is older */
const FIRST_DAY = '2022-11-30'

/** Why a request was stopped, when the dialog was closed */
const CLOSED = new Error('The dialog was closed')

const BULK_FORMATS: BulkFormat[] = [
    { key: JSON_ARCHIVE, label: 'JSON archive (ZIP)', export: exportAllToArchive, folder: true, images: false },
    { key: 'Markdown', label: 'Markdown', export: exportAllToMarkdown, folder: true, images: true },
    { key: 'HTML', label: 'HTML', export: exportAllToHtml, folder: true, images: true },
    { key: 'JSON', label: 'OpenAI official JSON', export: exportAllToOfficialJson, folder: false, images: false },
    { key: 'TavernAI JSONL (ZIP)', label: 'TavernAI JSONL (ZIP)', export: exportAllToTavern, folder: true, images: false },
]

const PRIMARY_KEYS: Record<PrimaryFormat, string> = { json: JSON_ARCHIVE, markdown: 'Markdown', html: 'HTML' }

interface ExportStats {
    total: number
    succeeded: number
    partial: ExportFailure[]
    failed: ExportFailure[]
    skippedFiles: SkippedFile[]
    abortedReason?: string
}

const emptyStats = (total: number): ExportStats => ({ total, succeeded: 0, partial: [], failed: [], skippedFiles: [] })

function dedupeById<T extends { id: string }>(items: T[]): T[] {
    return [...new Map(items.map(item => [item.id, item])).values()]
}

interface DialogContentProps {
    onClose: () => void
}

const DialogContent: FC<DialogContentProps> = ({ onClose }) => {
    const { listLimit: exportAllLimit, batchSize, saveToFolder, destination, syncSince } = useSettings()

    const fileInputRef = useRef<HTMLInputElement>(null)
    const [exportSource, setExportSource] = useState<ExportSource>('API')
    const [apiConversations, setApiConversations] = useState<ApiConversationItem[]>([])
    const [localConversations, setLocalConversations] = useState<ApiConversationWithId[]>([])
    // Project chats the main list leaves out, such as those of pinned projects
    const [hiddenConversations, setHiddenConversations] = useState<ApiConversationItem[]>([])
    const allApiConversations = useMemo(() => {
        if (hiddenConversations.length === 0) return apiConversations
        const ids = new Set(apiConversations.map(c => c.id))
        return [...apiConversations, ...hiddenConversations.filter(c => !ids.has(c.id))]
    }, [apiConversations, hiddenConversations])
    const conversations = exportSource === 'API' ? allApiConversations : localConversations

    const [projects, setProjects] = useState<ApiProjectInfo[]>([])
    const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
    const [projectsLoading, setProjectsLoading] = useState(false)
    const projectsRequestRef = useRef<Promise<ApiProjectInfo[]> | null>(null)
    const selectedProject = projects.find(p => p.id === selectedProjectId) ?? null

    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [processing, setProcessing] = useState(false)
    /** While a sync goes through the chat list */
    const [syncing, setSyncing] = useState(false)
    /** While it reads the export folder */
    const [reading, setReading] = useState(false)

    const [selected, setSelected] = useState<ApiConversationItem[]>([])
    const [exportType, setExportType] = useState(() => PRIMARY_KEYS[getSettings().primaryFormat])
    const folderSupported = useMemo(() => canSaveToFolder(), [])
    const toExportFolder = destination === 'folder'
    const since = sinceToMs(syncSince)
    /** JSON archives in the export folder are compared with the list */
    const tracked = toExportFolder && exportType === JSON_ARCHIVE
    const folderAvailable = !toExportFolder && folderSupported && !!BULK_FORMATS.find(o => o.key === exportType)?.folder
    const toFolder = folderAvailable && saveToFolder
    // Picked when Export is clicked, read by every batch of that export
    const targetRef = useRef<ExportTarget>({ kind: 'zip' })
    // A list error leaves the loaded part exportable.
    const disabled = processing || syncing || reading || selected.length === 0

    // "Load more" state
    const [hasMore, setHasMore] = useState(false)
    const [hasMoreHidden, setHasMoreHidden] = useState(false)
    const [loadingMore, setLoadingMore] = useState(false)
    const loadMoreRequestRef = useRef<AbortSignal | null>(null)
    const projectListRef = useRef<ProjectConversationList | null>(null)
    const hiddenProjectScanRef = useRef<HiddenProjectScan | null>(null)
    const listAbortRef = useRef<AbortController | null>(null)
    const [listRevision, setListRevision] = useState(0)

    const requestQueue = useMemo(() => new RequestQueue<FetchedConversation>(200, 1600), [])
    const archiveQueue = useMemo(() => new RequestQueue<string | null>(200, 1600), [])
    const deleteQueue = useMemo(() => new RequestQueue<string | null>(200, 1600), [])

    const [progress, setProgress] = useState({
        total: 0,
        completed: 0,
        currentName: '',
        currentStatus: '' as '' | 'processing' | 'retrying' | 'rate_limited',
        rateLimitWaitSecs: undefined as number | undefined,
        batchIndex: 0,
        totalBatches: 0,
        /** What the export is doing when it is not fetching */
        note: '',
    })

    const pendingBatchesRef = useRef<ApiConversationItem[][]>([])
    const batchIndexRef = useRef(0)
    const totalBatchesRef = useRef(0)
    /** Set to true when the user clicks Cancel — prevents the 'done' handler from starting the next batch */
    const cancelledRef = useRef(false)
    /** Images that Markdown and HTML could not load, by conversation */
    const imageFailuresRef = useRef(new Map<string, SkippedFile[]>())
    /** The start of the export, in every file name and manifest of it */
    const exportedAtRef = useRef(new Date())
    /** Stops the requests of the queue on Cancel */
    const fetchControllerRef = useRef(new AbortController())
    /** Set while a batch is being saved. Cancel then stops after the conversation at hand. */
    const saveControllerRef = useRef<AbortController | null>(null)
    /** Counters and details accumulated across every batch of the current export */
    const exportStatsRef = useRef<ExportStats>(emptyStats(0))
    const [exportReport, setExportReport] = useState<ExportReport | null>(null)
    /** Between a click on Export and the start of the export */
    const startingRef = useRef(false)

    const [savedRecord, setSavedRecord] = useState<SavedRecord>(getSavedRecord)
    const [folderError, setFolderError] = useState('')
    const folderInputRef = useRef<HTMLInputElement>(null)
    const [syncNote, setSyncNote] = useState('')
    const syncControllerRef = useRef<AbortController | null>(null)
    /** Incremented on each new fetch; callbacks check this to discard stale results after remount */
    const fetchGenRef = useRef(0)

    /** Replaces the record with what is really in the folder the user picked */
    const onFolderPicked = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
        const input = e.target as HTMLInputElement
        const files = Array.from(input.files ?? [])
        input.value = ''
        if (!files.length) return
        setReading(true)
        setFolderError('')
        try {
            const found = await readFolder(files, (done, total) => setSyncNote(t('Read Folder Progress', { done, total })))
            if (found.length === 0) {
                setSyncNote('')
                setFolderError(t('Read Folder Empty'))
                return
            }
            const record = replaceSavedRecord(found)
            setSavedRecord(record)
            setSyncNote(t('Read Folder Done', { n: Object.keys(record).length }))
        }
        catch (err) {
            setSyncNote('')
            setFolderError(formatExportError(err))
        }
        finally {
            setReading(false)
        }
    }, [])

    const onUpload = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
        const input = e.target as HTMLInputElement
        const files = Array.from(input.files ?? []).sort((a, b) => a.name.localeCompare(b.name))
        // Let the same files be picked again.
        input.value = ''
        if (!files.length) return

        const parsed = await Promise.all(files.map(async (file) => {
            try {
                return JSON.parse(await file.text()) as unknown
            }
            catch {
                return null
            }
        }))
        const conversations = collectConversations(parsed)
        if (!conversations.length) {
            alert(t('Invalid File Format'))
            return
        }
        setSelected([])
        setExportSource('Local')
        setLocalConversations(conversations)
    }, [])

    const startApiBatch = useCallback((chunk: ApiConversationItem[]) => {
        requestQueue.clear()
        fetchControllerRef.current = new AbortController()
        const { signal } = fetchControllerRef.current
        const settings = getSettings()
        const bulkFormat = BULK_FORMATS.find(o => o.key === exportType)
        chunk.forEach((item) => {
            const { id, title, update_time } = item
            const entry = conversationCache.get(id)
            const cached = entry && entry.updateTime === update_time ? entry.conversation : undefined
            // Both outlive a retry, so it continues where a rate limit stopped it
            let conversation = cached
            const files: DownloadCache = new Map()
            requestQueue.add({
                id,
                name: title,
                cached: !!cached,
                request: async () => {
                    if (!conversation) {
                        conversation = await fetchConversation(id, signal)
                        // A sync can go through thousands, too many to keep
                        if (targetRef.current.kind !== 'files') conversationCache.set(id, { updateTime: update_time, conversation })
                    }
                    if (exportType === JSON_ARCHIVE) {
                        const archive = await buildArchive(conversation, { settings, signal, cache: files, exportedAt: exportedAtRef.current, listEntry: item })
                        return { conversation, archive }
                    }
                    if (!bulkFormat?.images || (settings.imageMode === 'omit' && exportType === 'Markdown')) return { conversation }
                    const skipped: SkippedFile[] = []
                    const prepared = await withImageAssets(conversation, skipped)
                    if (skipped.length > 0) imageFailuresRef.current.set(id, skipped)
                    return { conversation: prepared }
                },
            })
        })
        requestQueue.start()
    }, [requestQueue, exportType])

    useEffect(() => {
        const off = requestQueue.on('progress', (prog) => {
            setProcessing(true)
            setProgress({
                ...prog,
                rateLimitWaitSecs: prog.rateLimitWaitSecs,
                batchIndex: batchIndexRef.current,
                totalBatches: totalBatchesRef.current,
                completed: pendingBatchesRef.current.slice(0, batchIndexRef.current).reduce((n, batch) => n + batch.length, 0) + prog.completed,
                total: exportStatsRef.current.total,
                note: '',
            })
        })
        return () => off()
    }, [requestQueue])

    useEffect(() => {
        const off = archiveQueue.on('progress', (prog) => {
            setProcessing(true)
            setProgress({ ...prog, rateLimitWaitSecs: prog.rateLimitWaitSecs, batchIndex: 0, totalBatches: 0, note: '' })
        })
        return () => off()
    }, [archiveQueue])

    useEffect(() => {
        const off = deleteQueue.on('progress', (prog) => {
            setProcessing(true)
            setProgress({ ...prog, rateLimitWaitSecs: prog.rateLimitWaitSecs, batchIndex: 0, totalBatches: 0, note: '' })
        })
        return () => off()
    }, [deleteQueue])

    /** Saves one batch and adds it up. Returns false when the rest of the export cannot go on. */
    const saveBatch = useCallback(async (results: FetchedConversation[], partIndex: number, totalParts: number, requested: ApiConversationItem[], fetchFailures: ExportFailure[] = []): Promise<boolean> => {
        const stats = exportStatsRef.current
        stats.failed.push(...fetchFailures)
        const conversations = results.map(({ conversation }) => conversation)
        const bulkFormat = BULK_FORMATS.find(o => o.key === exportType)
        let result: BatchExportResult = { succeeded: [], failed: [] }
        if (bulkFormat && conversations.length > 0) {
            const target = targetRef.current
            const { filenameFormat, metadata, metadataFields } = getSettings()
            const controller = saveControllerRef.current = new AbortController()
            const onStatus = (note: string) => setProgress(previous => ({ ...previous, note }))
            onStatus(t('Status Writing Batch', { n: conversations.length }))
            try {
                result = await bulkFormat.export({
                    format: target.kind === 'folder' ? withChatId(filenameFormat) : filenameFormat,
                    conversations,
                    metaList: metadata ? metadataFields : [],
                    projectName: selectedProject?.display.name,
                    partInfo: { part: partIndex, total: totalParts },
                    target,
                    exportedAt: exportedAtRef.current,
                    signal: controller.signal,
                    onStatus,
                    archives: new Map(results.flatMap(({ conversation, archive }) => archive ? [[conversation.id, archive] as const] : [])),
                    sourceKind: exportSource === 'Local' ? 'official_export' : undefined,
                    fetchFailures,
                    requested,
                })
            }
            catch (err) {
                const reason = formatExportError(err)
                console.error('[Exporter] Export batch failed:', err)
                result = {
                    succeeded: [],
                    failed: conversations.map(c => ({ id: c.id || '', title: c.title || 'Untitled', reason })),
                    abortedByFatalError: reason,
                }
            }
            finally {
                saveControllerRef.current = null
            }
        }

        // An export with something missing counts as partial, and stays "not exported" in the history
        const skippedFiles = [...result.skippedFiles ?? []]
        const partialIds = new Set(result.partialIds)
        for (const { id } of result.succeeded) {
            const failures = imageFailuresRef.current.get(id)
            if (!failures) continue
            skippedFiles.push(...failures)
            partialIds.add(id)
        }
        const complete = result.succeeded.filter(({ id }) => !partialIds.has(id))
        const partial = result.succeeded.filter(({ id }) => partialIds.has(id))
        stats.succeeded += complete.length
        stats.partial.push(...partial.map(({ id, title }) => ({ id, title: title || 'Untitled', reason: '' })))
        stats.failed.push(...result.failed)
        stats.skippedFiles.push(...skippedFiles)

        try {
            // The list and the conversation can disagree on the time of the last change. Keep the later one.
            const listed = new Map(requested.map(item => [item.id, item.update_time]))
            markExported(exportType, complete)
            markExported(exportType, complete.map(({ id }) => ({ id, update_time: listed.get(id) })))
            updateFailedExports(exportType, [...partial, ...result.failed, ...fetchFailures].map(({ id }) => id), complete.map(({ id }) => id))
        }
        catch (err) {
            console.error('[Exporter] Could not update the export history:', err)
        }

        if (result.abortedByFatalError) stats.abortedReason = result.abortedByFatalError
        return !result.abortedByFatalError
    }, [exportType, exportSource, selectedProject])

    /** Ends the export, whether it finished, stopped on an error or was cancelled, and shows the report */
    const finishExport = useCallback((cancelled = false) => {
        cancelledRef.current = false
        setProcessing(false)
        exportingRef.current = false
        const report: ExportReport = {
            ...structuredClone(exportStatsRef.current),
            cancelled,
            format: exportType,
            completedAt: new Date().toISOString(),
        }
        setExportReport(report)
        setSavedRecord(getSavedRecord())
        if (report.failed.length > 0 || report.partial.length > 0 || report.abortedReason) {
            console.warn('[Exporter] Export finished with issues:', report)
        }
    }, [exportType])

    useEffect(() => {
        const off = requestQueue.on('done', async (results) => {
            const batchIdx = batchIndexRef.current
            const totalBatches = totalBatchesRef.current
            const fetchFailures = requestQueue.getSkipped().map(({ id, name, reason }) => ({ id: id ?? '', title: name || 'Untitled', reason }))

            // After a cancel this saves what was fetched before it
            const canGoOn = await saveBatch(results, batchIdx + 1, totalBatches, pendingBatchesRef.current[batchIdx] ?? [], fetchFailures)
            if (!canGoOn || cancelledRef.current || batchIdx + 1 >= totalBatches) {
                finishExport(cancelledRef.current)
                return
            }

            await sleep(400)
            if (cancelledRef.current) {
                finishExport(true)
                return
            }
            batchIndexRef.current++
            startApiBatch(pendingBatchesRef.current[batchIndexRef.current])
        })
        return () => off()
    }, [requestQueue, saveBatch, startApiBatch, finishExport])

    // The request running at cancel time can still go through, so the list
    // on screen may be out of date. Load it again.
    const reloadAfterCancelledRemoval = useCallback(() => {
        setListRevision(revision => revision + 1)
    }, [])

    const removeConversations = useCallback((results: (string | null)[]) => {
        const ids = new Set(results.filter(id => id !== null))
        setApiConversations(prev => prev.filter(c => !ids.has(c.id)))
        setHiddenConversations(prev => prev.filter(c => !ids.has(c.id)))
        dropFromListCache(ids)
        setSelected([])
    }, [])

    useEffect(() => {
        const off = archiveQueue.on('done', (results) => {
            setProcessing(false)
            if (cancelledRef.current) {
                reloadAfterCancelledRemoval()
                return
            }
            removeConversations(results)
            alert(results.length === selected.length && results.every(id => id !== null)
                ? t('Conversation Archived Message')
                : t('Error'))
        })
        return () => off()
    }, [archiveQueue, reloadAfterCancelledRemoval, removeConversations, selected])

    useEffect(() => {
        const off = deleteQueue.on('done', (results) => {
            setProcessing(false)
            if (cancelledRef.current) {
                reloadAfterCancelledRemoval()
                return
            }
            removeConversations(results)
            alert(results.length === selected.length && results.every(id => id !== null)
                ? t('Conversation Deleted Message')
                : t('Error'))
        })
        return () => off()
    }, [deleteQueue, reloadAfterCancelledRemoval, removeConversations, selected])

    const cancelExport = useCallback(() => {
        cancelledRef.current = true
        saveControllerRef.current?.abort()
        fetchControllerRef.current.abort()
        requestQueue.stop()
        archiveQueue.stop()
        deleteQueue.stop()
    }, [requestQueue, archiveQueue, deleteQueue])

    /** Resets everything that belongs to one export and splits it into batches */
    const beginExport = useCallback(<T extends ApiConversationItem>(items: T[]): T[][] => {
        cancelledRef.current = false
        exportedAtRef.current = new Date()
        imageFailuresRef.current.clear()
        exportStatsRef.current = emptyStats(items.length)
        const chunks = chunkArray(items, batchSize)
        pendingBatchesRef.current = chunks
        batchIndexRef.current = 0
        totalBatchesRef.current = chunks.length
        setExportReport(null)
        setProcessing(true)
        setProgress({
            total: items.length,
            completed: 0,
            currentName: '',
            currentStatus: 'processing',
            rateLimitWaitSecs: undefined,
            batchIndex: 0,
            totalBatches: chunks.length,
            note: '',
        })
        return chunks
    }, [batchSize])

    const exportAllFromApi = useCallback((items: ApiConversationItem[]) => {
        startApiBatch(beginExport(items)[0])
    }, [beginExport, startApiBatch])

    const exportAllFromLocal = useCallback(async (items: ApiConversationItem[]) => {
        const ids = new Set(items.map(({ id }) => id))
        const chunks = beginExport(localConversations.filter(({ id }) => ids.has(id)))
        let completed = 0
        for (let i = 0; i < chunks.length && !cancelledRef.current; i++) {
            const canGoOn = await saveBatch(chunks[i].map(conversation => ({ conversation })), i + 1, chunks.length, chunks[i])
            completed += chunks[i].length
            const done = completed
            setProgress(previous => ({ ...previous, completed: done, batchIndex: i, currentName: '', note: '' }))
            if (!canGoOn) break
            if (i < chunks.length - 1) await sleep(400)
        }
        finishExport(cancelledRef.current)
    }, [localConversations, beginExport, saveBatch, finishExport])

    const exportAll = useCallback(async (list: ApiConversationItem[]) => {
        const items = dedupeById(list)
        if (processing || startingRef.current || items.length === 0) return
        startingRef.current = true
        try {
            await assertCanSave()
        }
        catch (err) {
            setFolderError(formatExportError(err))
            return
        }
        finally {
            startingRef.current = false
        }
        setFolderError('')
        targetRef.current = { kind: tracked ? 'files' : 'zip' }
        if (toFolder) {
            // The picker needs the click, so it opens before anything is fetched
            let directory: FileSystemDirectoryHandle | null
            try {
                directory = await pickExportFolder()
            }
            catch (err) {
                console.error('Folder picker failed:', err)
                alert(t('Export Failed', { error: err instanceof Error ? err.message : String(err) }))
                return
            }
            if (!directory) return
            targetRef.current = { kind: 'folder', directory, session: createFolderExportSession() }
        }
        if (exportSource === 'API') exportAllFromApi(items)
        else await exportAllFromLocal(items)
    }, [processing, tracked, toFolder, exportSource, exportAllFromApi, exportAllFromLocal])

    /** Lists every chat, compares the list with the folder and exports the difference */
    const sync = useCallback(async () => {
        if (processing || syncControllerRef.current) return
        const controller = syncControllerRef.current = new AbortController()
        const { signal } = controller
        // It lists everything again, so a list that is still loading is not needed
        listAbortRef.current?.abort()
        listAbortRef.current = controller
        fetchGenRef.current++
        setLoading(false)
        setLoadingMore(false)
        setSyncing(true)
        setSyncNote(t('Sync Listing', { n: 0 }))
        setExportReport(null)
        try {
            const { main, hidden, projectError } = await listAllConversations({
                signal,
                since,
                onProgress: n => setSyncNote(t('Sync Listing', { n })),
                onWait: n => setSyncNote(t('Sync Waiting', { n })),
            })
            const record = getSavedRecord()
            setSavedRecord(record)
            setError('')
            setSelected([])
            setApiConversations(main)
            setHiddenConversations(hidden)
            setHasMore(false)
            setHasMoreHidden(false)
            listCache = { limit: exportAllLimit, since, items: main, hasMore: false }
            setSyncNote(projectError ? t('Sync Projects Failed', { error: formatExportError(projectError) }) : '')
            const all = dedupeById([...main, ...hidden])
            const items = needsSync(all, record)
            if (items.length > 0) await exportAll(items)
            else if (!projectError) setSyncNote(since ? t('Sync Nothing Since', { date: syncSince, n: all.length }) : t('Sync Nothing', { n: all.length }))
        }
        catch (err) {
            if (signal.reason === CLOSED) return
            setSyncNote(signal.aborted ? '' : t('Sync Failed', { error: formatExportError(err) }))
            // Cancelled or failed: the list that was on screen before may be half loaded
            setListRevision(revision => revision + 1)
        }
        finally {
            syncControllerRef.current = null
            setSyncing(false)
        }
    }, [processing, exportAllLimit, exportAll, since, syncSince])

    /** What the last export did not get completely, for another try */
    const retryItems = useMemo(() => {
        if (!exportReport) return []
        const ids = new Set([...exportReport.failed, ...exportReport.partial].map(({ id }) => id))
        return conversations.filter(({ id }) => ids.has(id))
    }, [exportReport, conversations])

    const deleteAll = useCallback(() => {
        if (disabled || loading || loadingMore) return
        if (!confirm(t('Conversation Delete Alert'))) return
        cancelledRef.current = false
        // A cancelled run or a closed dialog can leave the cached list out
        // of date, so the next open loads the list from the start.
        listCache = null
        deleteQueue.clear()
        selected.forEach(({ id, title }) => {
            deleteQueue.add({ name: title, request: () => deleteConversation(id).then(success => success ? id : null) })
        })
        deleteQueue.start()
    }, [disabled, loading, loadingMore, selected, deleteQueue])

    const archiveAll = useCallback(() => {
        if (disabled || loading || loadingMore) return
        if (!confirm(t('Conversation Archive Alert'))) return
        cancelledRef.current = false
        // A cancelled run or a closed dialog can leave the cached list out
        // of date, so the next open loads the list from the start.
        listCache = null
        archiveQueue.clear()
        selected.forEach(({ id, title }) => {
            archiveQueue.add({ name: title, request: () => archiveConversation(id).then(success => success ? id : null) })
        })
        archiveQueue.start()
    }, [disabled, loading, loadingMore, selected, archiveQueue])

    // Cancel any in-flight work when the dialog unmounts to avoid stale-state errors
    useEffect(() => {
        const genRef = fetchGenRef
        return () => {
            exportingRef.current = false
            genRef.current++
            listAbortRef.current?.abort(CLOSED)
            fetchControllerRef.current.abort()
            requestQueue.clear()
            archiveQueue.clear()
            deleteQueue.clear()
        }
    }, [requestQueue, archiveQueue, deleteQueue])

    // Sync processing flag so ExportDialog can gate ESC / outside-click
    useEffect(() => {
        exportingRef.current = processing
    }, [processing])

    // Fetch projects on mount
    useEffect(() => {
        const controller = new AbortController()
        setProjectsLoading(true)
        const request = fetchProjects(controller.signal)
        projectsRequestRef.current = request
        void request
            .then((items) => {
                if (!controller.signal.aborted) setProjects(items)
            })
            .catch((err) => {
                if (!controller.signal.aborted) console.error('Error fetching projects:', err)
            })
            .finally(() => {
                if (!controller.signal.aborted) setProjectsLoading(false)
            })
        return () => controller.abort()
    }, [])

    const loadHiddenProjects = useCallback(async (mainItems: ApiConversationItem[], limit: number, signal: AbortSignal) => {
        if (!hiddenProjectScanRef.current) {
            const projects = await projectsRequestRef.current
            if (!projects || signal.aborted) return
            hiddenProjectScanRef.current = {
                pending: projects.map(({ id }) => ({ id, cursor: null, seenCursors: new Set<string>() })),
                loadedIds: new Set<string>(),
            }
        }

        const scan = hiddenProjectScanRef.current
        const mainIds = new Set(mainItems.map(({ id }) => id))
        try {
            await fetchHiddenProjectConversations(scan, mainIds, limit, (batch) => {
                if (!signal.aborted) setHiddenConversations(previous => [...previous, ...batch.filter(item => isSince(item, since))])
            }, signal, page => isPastSince(page, since))
        }
        finally {
            if (!signal.aborted) setHasMoreHidden(scan.pending.length > 0)
        }
    }, [since])

    // Auto-load conversations on dialog open (or when project changes)
    useEffect(() => {
        const gen = ++fetchGenRef.current
        const controller = new AbortController()
        listAbortRef.current = controller
        const { signal } = controller
        const alive = () => gen === fetchGenRef.current && !signal.aborted
        const project = selectedProjectId === null
            ? null
            : { id: selectedProjectId, cursor: null, seenCursors: new Set<string>() }
        projectListRef.current = project
        hiddenProjectScanRef.current = null
        // A date replaces the count. It does not apply to the list of one project.
        const listSince = project === null ? since : 0
        const limit = listSince ? Infinity : exportAllLimit
        const cache = project === null && listCache?.limit === exportAllLimit && listCache.since === since && listCache.items.length > 0 ? listCache : null
        setSelected([])
        setHiddenConversations([])
        setLoadingMore(false)
        setApiConversations(cache?.items ?? [])
        setHasMore(cache?.hasMore ?? false)
        setHasMoreHidden(false)
        setError('')
        setLoading(true)

        const load = async () => {
            let items: ApiConversationItem[] = []
            let hasMore = false
            if (cache) {
                const refreshed = await refreshConversationList(
                    cache,
                    (offset, limit) => fetchConversationsPage(offset, limit, signal),
                    LIST_PAGE_SIZE,
                    limit,
                )
                if (!alive()) return
                items = refreshed.items.filter(item => isSince(item, listSince))
                hasMore = refreshed.hasMore
                setApiConversations(items)
                setHasMore(hasMore)
                // Selections made while the refresh was in flight use the refreshed metadata.
                const byId = new Map(items.map(item => [item.id, item]))
                setSelected(previous => previous.flatMap(({ id }) => {
                    const refreshedItem = byId.get(id)
                    return refreshedItem ? [refreshedItem] : []
                }))
            }
            else {
                const loadedIds = new Set<string>()
                while (items.length < limit) {
                    const page = await fetchConversationListPage(project, loadedIds, limit - items.length, signal)
                    if (!alive()) return
                    const found = page.items.filter(item => isSince(item, listSince))
                    items.push(...found)
                    hasMore = page.hasMore && !isPastSince(page.items, listSince)
                    if (found.length > 0) setApiConversations(prev => [...prev, ...found])
                    setHasMore(hasMore)
                    if (page.error) throw page.error
                    if (!hasMore) break
                }
            }

            if (project !== null) return
            if (!cache || listCache === cache) listCache = { limit: exportAllLimit, since, items, hasMore }
            await loadHiddenProjects(items, limit, signal)
        }

        void load()
            .catch((err) => {
                if (!alive()) return
                console.error('Error loading conversation list:', err)
                setError(describeListLoadError(err))
            })
            .finally(() => { if (alive()) setLoading(false) })
        return () => controller.abort()
    }, [exportAllLimit, since, selectedProjectId, listRevision, loadHiddenProjects])

    const loadMore = useCallback(async () => {
        const signal = listAbortRef.current?.signal
        if (!signal || signal.aborted || loadMoreRequestRef.current === signal || (!hasMore && !hasMoreHidden)) return
        loadMoreRequestRef.current = signal
        const gen = fetchGenRef.current
        const alive = () => gen === fetchGenRef.current && !signal.aborted
        const project = projectListRef.current
        setLoadingMore(true)
        setError('')
        try {
            if (!hasMore) {
                await loadHiddenProjects(apiConversations, LIST_PAGE_SIZE, signal)
                return
            }

            const loadedIds = new Set(apiConversations.map(c => c.id))
            const page = await fetchConversationListPage(project, loadedIds, LIST_PAGE_SIZE, signal)
            if (!alive()) return
            const items = [...apiConversations, ...page.items]
            setApiConversations(items)
            setHasMore(page.hasMore)
            if (page.error) throw page.error
            if (project !== null) return
            listCache = { limit: exportAllLimit, since, items, hasMore: page.hasMore }
            // A failed initial main page may have prevented the first project scan.
            if (!hiddenProjectScanRef.current) await loadHiddenProjects(items, exportAllLimit, signal)
        }
        catch (err) {
            if (alive()) {
                console.error('Error loading more conversations:', err)
                setError(describeListLoadError(err))
            }
        }
        finally {
            if (loadMoreRequestRef.current === signal) loadMoreRequestRef.current = null
            if (alive()) setLoadingMore(false)
        }
    }, [apiConversations, exportAllLimit, since, hasMore, hasMoreHidden, loadHiddenProjects])

    const totalBatches = Math.ceil(selected.length / batchSize) || 1

    // ── API health probe ──────────────────────────────────────────────────────
    type ProbeStatus = null | 'testing' | 'ok' | 'rate_limited' | 'error'
    const [probeStatus, setProbeStatus] = useState<ProbeStatus>(null)
    const [probeRetryAfterSecs, setProbeRetryAfterSecs] = useState<number | undefined>()
    const [probeHeaders, setProbeHeaders] = useState<Record<string, string>>({})

    const runProbe = useCallback(async () => {
        setProbeStatus('testing')
        setProbeHeaders({})
        try {
            const result = await probeApi()
            setProbeHeaders(result.rateLimitHeaders)
            setProbeRetryAfterSecs(result.retryAfterMs != null ? Math.ceil(result.retryAfterMs / 1000) : undefined)
            setProbeStatus(result.status)
        }
        catch {
            setProbeStatus('error')
        }
    }, [])

    const probeLabel = probeStatus === 'testing'
        ? `⏳ ${t('Test API Testing')}`
        : probeStatus === 'ok'
            ? `✅ ${t('Test API Ready')}`
            : probeStatus === 'rate_limited'
                ? `🚫 ${probeRetryAfterSecs != null ? t('Test API Rate Limited Wait', { n: probeRetryAfterSecs }) : t('Test API Rate Limited')}`
                : probeStatus === 'error'
                    ? `⚠️ ${t('Error')}`
                    : null

    return (
        <>
            <div className="ce-export-source">
                {t('Export from official export file')} (conversations*.json)&nbsp;
                <div className="ce-hstack">
                    {exportSource === 'API' && (
                        <button
                            className="ce-button ce-button-neutral"
                            style={{ fontSize: '0.72rem', padding: '2px 8px', whiteSpace: 'nowrap' }}
                            disabled={probeStatus === 'testing' || processing}
                            title={Object.keys(probeHeaders).length > 0
                                ? t('Test API Headers', { headers: JSON.stringify(probeHeaders) })
                                : t('Test API Description')}
                            onClick={runProbe}
                        >
                            {probeLabel ?? t('Test API')}
                        </button>
                    )}
                    {exportSource === 'API' && (
                        <button className="ce-icon-button" aria-label={t('Export from official export file')} disabled={processing || syncing} onClick={() => fileInputRef.current?.click()}>
                            <IconUpload className="ce-icon" />
                        </button>
                    )}
                </div>
            </div>
            <input
                type="file"
                accept="application/json"
                multiple
                hidden
                ref={fileInputRef}
                onChange={onUpload}
            />
            {exportSource === 'API' && (
                <ProjectSelect
                    projects={projects}
                    selected={selectedProjectId}
                    setSelected={setSelectedProjectId}
                    disabled={processing || syncing}
                    loading={projectsLoading}
                />
            )}
            {exportSource === 'API' && selectedProjectId === null && (
                <div className="ce-since" title={t('Since Description')}>
                    <label className="ce-hstack">
                        {t('Since')}
                        <input
                            type="date"
                            className="ce-date"
                            value={syncSince}
                            disabled={processing || syncing}
                            // While a year is typed, the field has values such as 0002-12-01
                            min={FIRST_DAY}
                            onInput={({ currentTarget: { value, validity } }) => {
                                if (validity.valid) updateSettings({ syncSince: value })
                            }}
                        />
                    </label>
                    {since > 0 && (
                        <button className="ce-button ce-button-neutral" disabled={processing || syncing} onClick={() => updateSettings({ syncSince: '' })}>{t('Since All')}</button>
                    )}
                </div>
            )}
            {toExportFolder && (
                <div className="ce-sync">
                    <span className={`ce-sync-text${folderError ? ' ce-sync-error' : ''}`} role={folderError ? 'alert' : 'status'}>
                        {folderError || syncNote || (tracked
                            ? t('Sync Summary', { folder: FOLDER_LABEL, ...countSavedStates(conversations, savedRecord) })
                            : FOLDER_LABEL)}
                    </span>
                    {syncing && !processing && (
                        <button className="ce-button ce-button-red" onClick={() => syncControllerRef.current?.abort()}>{t('Cancel')}</button>
                    )}
                    {tracked && !syncing && (
                        <div className="ce-hstack">
                            <button className="ce-button ce-button-neutral" disabled={processing || reading} title={t('Read Folder Description')} onClick={() => folderInputRef.current?.click()}>{t('Read Folder')}</button>
                            {exportSource === 'API' && selectedProjectId === null && (
                                <button className="ce-button ce-button-green" disabled={processing || reading} title={t('Sync Description')} onClick={sync}>{since ? t('Sync From', { date: syncSince }) : t('Sync')}</button>
                            )}
                        </div>
                    )}
                    {/* The types do not know this attribute, which every browser supports */}
                    <input type="file" {...{ webkitdirectory: true }} multiple hidden ref={folderInputRef} onChange={onFolderPicked} />
                </div>
            )}
            <ConversationSelect
                conversations={conversations}
                selected={selected}
                setSelected={setSelected}
                disabled={processing || syncing || reading}
                loading={loading}
                error={error}
                exportType={exportType}
                savedRecord={tracked ? savedRecord : null}
            />

            {exportSource === 'API' && !loading && !processing && !syncing && (hasMore || hasMoreHidden) && (
                <div className="ce-load-more">
                    <button
                        className="ce-button ce-button-neutral"
                        style={{ fontSize: '0.8rem', padding: '4px 14px' }}
                        disabled={loadingMore}
                        onClick={loadMore}
                    >
                        {loadingMore
                            ? `${t('Loading')}...`
                            : t('Load more conversations', { n: selectedProjectId === null ? LIST_PAGE_SIZE : PROJECT_CONVERSATION_PAGE_SIZE })}
                    </button>
                </div>
            )}

            <div className="ce-action-bar">
                <select
                    className="ce-select"
                    disabled={processing || syncing}
                    value={exportType}
                    onChange={e => setExportType(e.currentTarget.value)}
                >
                    {BULK_FORMATS.map(({ key, label }) => (
                        <option key={key} value={key}>{label}</option>
                    ))}
                </select>
                <div className="ce-action-buttons">
                    <button className="ce-button ce-button-red" disabled={disabled || loading || loadingMore || exportSource === 'Local'} onClick={archiveAll}>
                        {t('Archive')}
                    </button>
                    <button className="ce-button ce-button-red" disabled={disabled || loading || loadingMore || exportSource === 'Local'} onClick={deleteAll}>
                        {t('Delete')}
                    </button>
                    <button className="ce-button ce-button-green" disabled={disabled} onClick={() => exportAll(selected)}>
                        {t('Export')}
                    </button>
                </div>
            </div>
            {folderAvailable && (
                <div className="ce-folder-option">
                    <CheckBox
                        label={t('Save to Folder')}
                        checked={saveToFolder}
                        disabled={processing}
                        onCheckedChange={checked => updateSettings({ saveToFolder: checked })}
                    />
                    {/* Shown on hover and on focus, so a tap on touch screens opens it too */}
                    <span className="ce-help">
                        <button
                            type="button"
                            className="ce-help-trigger"
                            aria-label={t('Save to Folder')}
                            aria-describedby="ce-folder-option-help"
                        >
                            ?
                        </button>
                        <span id="ce-folder-option-help" role="tooltip" className="ce-help-tooltip">
                            {t('Save to Folder Description')}
                        </span>
                    </span>
                </div>
            )}
            {totalBatches > 1 && !processing && !toFolder && !tracked && (
                <p className="ce-batch-note">
                    {t('Batch Note', { n: totalBatches, size: batchSize })}
                </p>
            )}
            {processing && (
                <>
                    <div className="ce-progress-header">
                        <span className="ce-progress-name">
                            {progress.currentStatus === 'rate_limited'
                                ? `⏳ ${t('Export Rate Limited Wait', { n: progress.rateLimitWaitSecs ?? '…' })}`
                                : progress.note || progress.currentName}
                        </span>
                        <span className="ce-progress-count">
                            {progress.totalBatches > 1 && targetRef.current.kind !== 'files'
                                ? `${t('Batch progress', { current: progress.batchIndex + 1, total: progress.totalBatches })} \u00B7 ${progress.completed}/${progress.total}`
                                : `${progress.completed}/${progress.total}`}
                        </span>
                        <button
                            className="ce-button ce-button-red"
                            style={{ fontSize: '0.75rem', padding: '3px 10px', height: 'auto' }}
                            title={t('Stop Export Hint')}
                            onClick={cancelExport}
                        >
                            {t('Cancel')}
                        </button>
                    </div>
                    <div className="ce-progress">
                        <div
                            className={`ce-progress-bar${progress.currentStatus === 'rate_limited' ? ' ce-progress-bar-waiting' : ''}`}
                            style={{ width: `${progress.total > 0 ? (progress.completed / progress.total) * 100 : 0}%` }}
                        />
                    </div>
                </>
            )}
            {!processing && exportReport && (
                <div className="ce-export-report" role="status">
                    <div className="ce-export-report-header">
                        <span className="ce-export-report-title">{reportTitle(exportReport)}</span>
                        <button
                            className="ce-icon-button"
                            aria-label={t('Close')}
                            onClick={() => setExportReport(null)}
                        >
                            <IconCross />
                        </button>
                    </div>
                    {exportReport.abortedReason && (
                        <div className="ce-export-report-warning">
                            {t('Export Stopped Reason', { error: exportReport.abortedReason })}
                        </div>
                    )}
                    <div className="ce-export-report-stats">
                        <span>{t('Export Report Total', { n: exportReport.total })}</span>
                        <span>{t('Export Report Succeeded', { n: exportReport.succeeded })}</span>
                        <span>{t('Export Report Partial', { n: exportReport.partial.length })}</span>
                        <span>{t('Export Report Failed', { n: exportReport.failed.length })}</span>
                        {countNotExported(exportReport) > 0 && (
                            <span>{t('Export Report Not Exported', { n: countNotExported(exportReport) })}</span>
                        )}
                        {exportReport.skippedFiles.length > 0 && (
                            <span>{t('Export Report Files Skipped', { n: exportReport.skippedFiles.length })}</span>
                        )}
                    </div>
                    {exportReport.succeeded === exportReport.total && !exportReport.abortedReason && (
                        <div className="ce-export-report-ok">
                            {t('Export Report All Succeeded', { n: exportReport.succeeded })}
                        </div>
                    )}
                    {exportReport.failed.length > 0 && (
                        <>
                            <div className="ce-export-report-failures-title">
                                {t('Export Report Failed Records')}
                            </div>
                            <ul className="ce-export-report-list">
                                {exportReport.failed.map(item => (
                                    <li className="ce-export-report-item" key={`${item.id}|${item.title}|${item.reason}`}>
                                        <div>{t('Export Report Title Label')}: {item.title}</div>
                                        <div>{t('Export Report Id Label')}: {item.id || '—'}</div>
                                        <div>{t('Export Report Reason Label')}: {item.reason}</div>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                    {exportReport.skippedFiles.length > 0 && (
                        <>
                            <div className="ce-export-report-failures-title">
                                {t('Export Report Files Skipped Records')}
                            </div>
                            <ul className="ce-export-report-list">
                                {exportReport.skippedFiles.map(item => (
                                    <li className="ce-export-report-item" key={`${item.conversationId}|${item.fileName}|${item.reason}`}>
                                        <div>{t('Export Report File Label')}: {item.fileName}</div>
                                        <div>{t('Export Report Title Label')}: {item.title}</div>
                                        <div>{t('Export Report Reason Label')}: {item.reason}</div>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                    {(exportReport.failed.length > 0 || exportReport.partial.length > 0) && (
                        <div className="ce-export-report-actions">
                            {retryItems.length > 0 && (
                                <button className="ce-button ce-button-neutral" onClick={() => exportAll(retryItems)}>
                                    {t('Retry Failed', { n: retryItems.length })}
                                </button>
                            )}
                            <button
                                className="ce-button ce-button-neutral"
                                onClick={() => downloadFailureReport(exportReport, 'json')}
                            >
                                {t('Download Failures JSON')}
                            </button>
                            <button
                                className="ce-button ce-button-neutral"
                                onClick={() => downloadFailureReport(exportReport, 'txt')}
                            >
                                {t('Download Failures TXT')}
                            </button>
                        </div>
                    )}
                </div>
            )}
            {processing
                ? (
                        <button
                            className="ce-icon-button ce-close-button"
                            aria-label={t('Export In Progress')}
                            title={t('Close During Export Hint')}
                            style={{ cursor: 'not-allowed', opacity: 0.25 }}
                        >
                            <IconCross />
                        </button>
                    )
                : (
                        <button className="ce-icon-button ce-close-button" aria-label={t('Close')} onClick={onClose}>
                            <IconCross />
                        </button>
                    )}
        </>
    )
}

// ---------------------------------------------------------------------------
// ExportDialog (root)
// ---------------------------------------------------------------------------

interface ExportDialogProps {
    open: boolean
    onOpenChange: (value: boolean) => void
}

export function ExportDialog({ open, onOpenChange }: ExportDialogProps) {
    const onChange = (value: boolean) => {
        if (!value && exportingRef.current) return // block close while exporting
        onOpenChange(value)
    }

    return (
        <Dialog
            open={open}
            onOpenChange={onChange}
            title={t('Export Dialog Title')}
            className="ce-dialog-plain"
        >
            <DialogContent onClose={() => onChange(false)} />
        </Dialog>
    )
}
