import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { exportToHtml } from '../exporter/html'
import { exportToPng } from '../exporter/image'
import { exportToJson, exportToOfficialJson, exportToOoba, exportToTavern } from '../exporter/json'
import { exportToMarkdown } from '../exporter/markdown'
import { exportToText } from '../exporter/text'
import { t } from '../messages'
import { isDotPage } from '../page'
import { useSettings } from '../settings/useSettings'
import { assertCanSave } from '../utils/save'
import type { ExportControl as Control, ExportOutcome } from '../exporter/current'
import type { PrimaryFormat } from '../settings/schema'
import { ExportDialog } from './ExportDialog'
import { FileCode, IconArrowRightFromBracket, IconCamera, IconCopy, IconCross, IconJSON, IconLoading, IconMarkdown, IconSetting, IconZip } from './Icons'
import { Dialog } from './Dialog'
import { SidebarEntry } from './SidebarEntry'
import { SettingDialog } from './SettingDialog'

import './theme.css'
import '../style.css'
import './Dialog.css'
import './ExportControl.css'

// 10 - Actions
type Action = (control: Control) => Promise<ExportOutcome>

const PRIMARY: Record<PrimaryFormat, { label: string, action: Action }> = {
    json: { label: 'JSON', action: exportToJson },
    markdown: { label: 'Markdown', action: exportToMarkdown },
    html: { label: 'HTML', action: exportToHtml },
}

const MORE_FORMATS: { label: string, icon: () => preact.JSX.Element, action: Action, needsPage?: boolean }[] = [
    { label: t('JSON Archive'), icon: IconJSON, action: exportToJson },
    { label: t('Markdown'), icon: IconMarkdown, action: exportToMarkdown },
    { label: t('HTML'), icon: FileCode, action: exportToHtml },
    { label: t('Copy Text'), icon: IconCopy, action: exportToText },
    // Dot conversations run to hundreds of messages, too long for a useful image
    { label: t('Screenshot'), icon: IconCamera, action: exportToPng, needsPage: true },
    { label: t('OpenAI Official Format'), icon: IconJSON, action: exportToOfficialJson },
    { label: 'JSONL (TavernAI, SillyTavern)', icon: IconJSON, action: exportToTavern },
    { label: 'Ooba (text-generation-webui)', icon: IconJSON, action: exportToOoba },
]

// 20 - Status
type Status =
    | { kind: 'busy', text: string }
    | { kind: 'success' | 'cancelled' | 'error', text: string }
    | { kind: 'partial', text: string, warnings: string[] }

const SUCCESS_MS = 6000

function useExport() {
    const [status, setStatus] = useState<Status | null>(null)
    const controller = useRef<AbortController | null>(null)

    const run = useCallback(async (action: Action) => {
        if (controller.current) return
        const { signal } = controller.current = new AbortController()
        setStatus({ kind: 'busy', text: t('Status Loading') })
        try {
            // Copied text is not saved anywhere
            if (action !== exportToText) await assertCanSave()
            const { fileName, warnings } = await action({
                signal,
                onStatus: (text) => { if (!signal.aborted) setStatus({ kind: 'busy', text }) },
            })
            const text = fileName ? t(warnings.length > 0 ? 'Status Partial' : 'Status Done', { name: fileName }) : t('Status Copied')
            setStatus(warnings.length > 0 ? { kind: 'partial', text, warnings } : { kind: 'success', text })
        }
        catch (error) {
            if (signal.aborted) {
                setStatus({ kind: 'cancelled', text: t('Status Cancelled') })
                return
            }
            console.error('[Exporter] Export failed', error)
            setStatus({ kind: 'error', text: t('Export Failed', { error: error instanceof Error && error.message ? error.message : String(error) }) })
        }
        finally {
            controller.current = null
        }
    }, [])

    // Good news goes away on its own. Problems stay until they are dismissed.
    useEffect(() => {
        if (status?.kind !== 'success' && status?.kind !== 'cancelled') return
        const timer = setTimeout(() => setStatus(null), SUCCESS_MS)
        return () => clearTimeout(timer)
    }, [status])

    const cancel = useCallback(() => controller.current?.abort(), [])
    const dismiss = useCallback(() => setStatus(null), [])
    return { status, run, cancel, dismiss }
}

function StatusBox({ status, onCancel, onDismiss }: { status: Status, onCancel: () => void, onDismiss: () => void }) {
    return (
        <div className={`ce-status ce-status-${status.kind}`} role={status.kind === 'error' ? 'alert' : 'status'}>
            {status.kind === 'busy' && <IconLoading className="ce-icon" />}
            <div className="ce-status-text">
                {status.text}
                {status.kind === 'partial' && (
                    <ul className="ce-status-warnings">
                        {status.warnings.map(warning => <li key={warning}>{warning}</li>)}
                    </ul>
                )}
            </div>
            {status.kind === 'busy'
                ? <button type="button" className="ce-button ce-button-neutral" onClick={onCancel}>{t('Cancel')}</button>
                : <button type="button" className="ce-icon-button" aria-label={t('Dismiss')} onClick={onDismiss}><IconCross /></button>}
        </div>
    )
}

// 40 - The control
export interface ExportControlHandle {
    openSettings: () => void
    openExport: () => void
}

export function ExportControl({ handle }: { handle?: ExportControlHandle }) {
    const { controlVisible, controlPosition, primaryFormat } = useSettings()
    const [panelOpen, setPanelOpen] = useState(false)
    const [moreOpen, setMoreOpen] = useState(false)
    const [bulkOpen, setBulkOpen] = useState(false)
    const [settingsOpen, setSettingsOpen] = useState(false)
    const { status, run, cancel, dismiss } = useExport()

    useEffect(() => {
        if (handle) {
            handle.openSettings = () => setSettingsOpen(true)
            handle.openExport = () => setPanelOpen(true)
        }
    }, [handle])

    const primary = PRIMARY[primaryFormat]
    const busy = status?.kind === 'busy'

    return (
        <>
            {controlVisible && <SidebarEntry onOpen={() => setPanelOpen(true)} />}
            {status && !panelOpen && (
                <div className={`ce-control ce-control-${controlPosition}`} style={{ bottom: 12, [controlPosition === 'bottom-left' ? 'left' : 'right']: 12 }}>
                    <StatusBox status={status} onCancel={cancel} onDismiss={dismiss} />
                </div>
            )}
            <Dialog open={panelOpen} onOpenChange={setPanelOpen} title={t('Export')} className="ce-export-menu">
                {status && <StatusBox status={status} onCancel={cancel} onDismiss={dismiss} />}
                <div className="ce-panel" role="group" aria-label={t('Export')}>
                    <div className="ce-panel-header">
                        <span>ChatGPT Exporter</span>
                        <button type="button" className="ce-icon-button" aria-label={t('Close')} onClick={() => setPanelOpen(false)}><IconCross /></button>
                    </div>
                    <button type="button" className="ce-panel-item ce-panel-primary" disabled={busy} onClick={() => run(primary.action)}>
                        <IconArrowRightFromBracket />
                        {t('Export As', { format: primary.label })}
                    </button>
                    <button
                        type="button"
                        className="ce-panel-item"
                        onClick={() => {
                            setPanelOpen(false)
                            setBulkOpen(true)
                        }}
                    >
                        <IconZip />
                        {t('Bulk Export')}
                    </button>
                    <button type="button" className="ce-panel-item" aria-label={t('More Formats')} aria-expanded={moreOpen} onClick={() => setMoreOpen(open => !open)}>
                        <FileCode />
                        {t('More Formats')}
                        <span className="ce-panel-caret" aria-hidden="true">{moreOpen ? '▴' : '▾'}</span>
                    </button>
                    {moreOpen && (
                        <div className="ce-panel-more">
                            {MORE_FORMATS.map(({ label, icon: Icon, action, needsPage }) => (
                                <button
                                    type="button"
                                    key={label}
                                    className="ce-panel-item"
                                    disabled={busy || (needsPage && isDotPage())}
                                    onClick={() => run(action)}
                                >
                                    <Icon />
                                    {label}
                                </button>
                            ))}
                        </div>
                    )}
                    <button
                        type="button"
                        className="ce-panel-item"
                        onClick={() => {
                            setPanelOpen(false)
                            setSettingsOpen(true)
                        }}
                    >
                        <IconSetting />
                        {t('Settings')}
                    </button>
                </div>
            </Dialog>
            <SettingDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
            <ExportDialog open={bulkOpen} onOpenChange={setBulkOpen} />
        </>
    )
}
