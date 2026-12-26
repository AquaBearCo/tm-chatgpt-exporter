import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { fetchConversation, getKnownTitle } from '../api'
import { baseUrl } from '../constants'
import { getCurrentTitle } from '../exporter/current'
import { DEFAULT_FOLDER, getHelperStatus } from '../helper/client'
import { t } from '../messages'
import { getChatIdFromUrl, isSharePage } from '../page'
import { BATCH_SIZE, LIST_LIMIT } from '../settings/schema'
import { resetSettings, updateSettings } from '../settings/store'
import { useSettings, useSettingsSaveError } from '../settings/useSettings'
import { getFileNameWithFormat } from '../utils/download'
import { EXPORTER_NAME, EXPORTER_VERSION } from '../version'
import type { MessageKey } from '../messages'
import type { HelperStatus } from '../helper/client'
import type { ControlPosition, Destination, ExportMeta, ImageMode, PrimaryFormat, Settings } from '../settings/schema'
import { Dialog } from './Dialog'
import { IconCross, IconTrash } from './Icons'
import { Toggle } from './Toggle'
import './SettingDialog.css'

// 10 - Building blocks
type BooleanSetting = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]

function Card({ title, description, control, children }: { title: MessageKey, description?: MessageKey, control?: ComponentChildren, children?: ComponentChildren }) {
    return (
        <div className="ce-setting-card">
            <div className="ce-setting-main">
                <dt className="ce-setting-title">{t(title)}</dt>
                {description && <dd className="ce-setting-desc">{t(description)}</dd>}
                {children && <dd className="ce-setting-desc">{children}</dd>}
            </div>
            {control && <div className="ce-setting-control">{control}</div>}
        </div>
    )
}

function SettingToggle({ name, label, showLabel = false }: { name: BooleanSetting, label: MessageKey, showLabel?: boolean }) {
    const settings = useSettings()
    return <Toggle label={t(label)} showLabel={showLabel} checked={settings[name]} onCheckedUpdate={checked => updateSettings({ [name]: checked })} />
}

function Select<T extends string>({ label, value, options, onChange }: { label: MessageKey, value: T, options: [T, string][], onChange: (value: T) => void }) {
    return (
        <select className="ce-select ce-setting-select" aria-label={t(label)} value={value} onChange={e => onChange(e.currentTarget.value as T)}>
            {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
    )
}

function Range({ label, value, limits, onChange }: { label: MessageKey, value: number, limits: { min: number, max: number, step: number }, onChange: (value: number) => void }) {
    return (
        <div className="ce-range-row">
            <input type="range" className="ce-range" aria-label={t(label)} {...limits} value={value} onChange={e => onChange(Number(e.currentTarget.value))} />
            <span className="ce-range-value">{value}</span>
        </div>
    )
}

function Variables({ names }: { names: Record<string, string> }) {
    return (
        <p>
            {t('Available variables')}:{' '}
            {Object.entries(names).map(([name, example], i) => (
                <span key={name}>{i > 0 && ', '}<strong className="ce-variable" title={example}>{`{${name}}`}</strong></span>
            ))}
        </p>
    )
}

// 20 - File name
const PREVIEW_EXTENSION: Record<PrimaryFormat, string> = { json: 'json', markdown: 'md', html: 'html' }

/** Loads the open conversation once if needed, since the page title need not be its title */
function useConversationForPreview() {
    const chatId = isSharePage() ? null : getChatIdFromUrl()
    const [, setLoaded] = useState(false)
    useEffect(() => {
        if (!chatId || getKnownTitle(chatId) !== undefined) return
        fetchConversation(chatId).then(() => setLoaded(true), () => { /* the page title has to do */ })
    }, [chatId])
    return { chatId: chatId ?? '', title: getCurrentTitle(chatId ?? '') }
}

function FileNameCard() {
    const { filenameFormat, primaryFormat } = useSettings()
    const { chatId, title } = useConversationForPreview()
    const now = Date.now() / 1000
    const preview = getFileNameWithFormat(filenameFormat, PREVIEW_EXTENSION[primaryFormat], { title, chatId, createTime: now, updateTime: now })
    return (
        <Card title="File Name">
            <Variables
                names={{
                    export_date: 'YYYYMMDD, UTC',
                    export_time: 'HHMMSS, UTC',
                    chat_id: chatId || 'Conversation ID',
                    title: title || 'Conversation title',
                    date: 'YYYY-MM-DD, UTC',
                    timestamp: 'YYYY-MM-DDTHH-MM-SS, UTC',
                    create_time: 'When the conversation was created, UTC',
                    update_time: 'When the conversation was last changed, UTC',
                }}
            />
            <input
                className="ce-input ce-setting-filename"
                id="filename"
                aria-label={t('File Name')}
                value={filenameFormat}
                onChange={e => updateSettings({ filenameFormat: e.currentTarget.value })}
            />
            <p className="ce-setting-preview-line">
                {t('Preview')}:{' '}
                <span className="ce-preview">{preview}</span>
            </p>
            <p className="ce-setting-preview-line">{t('Preview Note')}</p>
        </Card>
    )
}

// 30 - Metadata fields
function MetadataCard() {
    const { metadata, metadataFields: fields } = useSettings()
    const setFields = (metadataFields: ExportMeta[]) => updateSettings({ metadataFields })
    const setField = (index: number, change: Partial<ExportMeta>) =>
        setFields(fields.map((field, i) => i === index ? { ...field, ...change } : field))
    return (
        <Card title="Export Metadata" description="Export Metadata Description" control={<SettingToggle name="metadata" label="Export Metadata" />}>
            {metadata && (
                <>
                    <Variables
                        names={{
                            title: 'Conversation title',
                            chat_id: 'Conversation ID',
                            source: `${baseUrl}/c/…`,
                            model: 'Model name',
                            model_name: 'Model identifier',
                            create_time: 'ISO 8601, UTC',
                            update_time: 'ISO 8601, UTC',
                            date: 'Export date, UTC',
                            timestamp: 'Export time, ISO 8601, UTC',
                        }}
                    />
                    {fields.map((field, i) => (
                        // Rows have no stable id; keying by index keeps the input focused while typing.
                        // oxlint-disable-next-line react/no-array-index-key
                        <div className="ce-meta-row" key={i}>
                            <input className="ce-input" aria-label="Name" value={field.name} onChange={e => setField(i, { name: e.currentTarget.value })} />
                            <span className="ce-meta-arrow">→</span>
                            <input className="ce-input" aria-label="Value" value={field.value} onChange={e => setField(i, { value: e.currentTarget.value })} />
                            <button className="ce-meta-remove" aria-label={t('Remove')} onClick={() => setFields(fields.filter((_, j) => j !== i))}>
                                <IconTrash className="ce-icon" />
                            </button>
                        </div>
                    ))}
                    <div className="ce-meta-add-row">
                        <button className="ce-meta-add" aria-label={t('Add Field')} onClick={() => setFields([...fields, { name: '', value: '' }])}>+</button>
                    </div>
                </>
            )}
        </Card>
    )
}

// 40 - Destination, with a check that the helper runs
function DestinationCard() {
    const { destination } = useSettings()
    const [status, setStatus] = useState<HelperStatus | null>(null)
    const [error, setError] = useState('')
    useEffect(() => {
        if (destination !== 'helper') return
        let current = true
        setError('')
        getHelperStatus().then(
            (answer) => { if (current) setStatus(answer) },
            (reason) => { if (current) setError(reason instanceof Error ? reason.message : String(reason)) },
        )
        return () => {
            current = false
        }
    }, [destination])
    return (
        <Card title="Destination" description="Destination Description">
            <Select<Destination>
                label="Destination"
                value={destination}
                options={[['helper', status?.folder ?? DEFAULT_FOLDER], ['browser', t('Destination Browser')]]}
                onChange={value => updateSettings({ destination: value })}
            />
            {destination === 'helper' && (
                <p className="ce-setting-preview-line" role="status">
                    {error || (status ? t('Helper Connected', { version: status.version, folder: status.folder }) : t('Helper Checking'))}
                </p>
            )}
        </Card>
    )
}

// 50 - Dialog
interface SettingDialogProps {
    open: boolean
    onOpenChange: (value: boolean) => void
}

export function SettingDialog(props: SettingDialogProps) {
    return (
        <Dialog {...props} title={t('Exporter Settings')}>
            <SettingContent onClose={() => props.onOpenChange(false)} />
        </Dialog>
    )
}

function SettingContent({ onClose }: { onClose: () => void }) {
    const { primaryFormat, imageMode, timestamps, batchSize, listLimit, controlPosition } = useSettings()
    const saveError = useSettingsSaveError()

    const reset = () => {
        // oxlint-disable-next-line no-alert
        if (confirm(t('Reset Defaults Confirm'))) resetSettings()
    }

    return (
        <>
            {saveError && <p className="ce-setting-error" role="alert">{t('Settings Not Saved', { error: saveError })}</p>}
            <div className="ce-dialog-body">
                <dl className="ce-setting-list">
                    <DestinationCard />
                    <Card title="Primary Format" description="Primary Format Description">
                        <Select<PrimaryFormat>
                            label="Primary Format"
                            value={primaryFormat}
                            options={[['json', 'JSON'], ['markdown', 'Markdown'], ['html', 'HTML']]}
                            onChange={value => updateSettings({ primaryFormat: value })}
                        />
                    </Card>
                    <FileNameCard />
                    <Card title="Images" description="Images Description">
                        <Select<ImageMode>
                            label="Images"
                            value={imageMode}
                            options={[['files', t('Images Files')], ['embed', t('Images Embed')], ['omit', t('Images Omit')]]}
                            onChange={value => updateSettings({ imageMode: value })}
                        />
                    </Card>
                    <Card title="Attachments" description="Attachments Description" control={<SettingToggle name="attachments" label="Attachments" />} />
                    <Card title="Generated Files" description="Generated Files Description" control={<SettingToggle name="generatedFiles" label="Generated Files" />} />
                    <Card title="Export Thinking Process" description="Export Thinking Process Description" control={<SettingToggle name="thinking" label="Export Thinking Process" />} />
                    <Card title="Export Sources" description="Export Sources Description" control={<SettingToggle name="sources" label="Export Sources" />} />
                    <MetadataCard />
                    <Card title="Conversation Timestamp" description="Conversation Timestamp Description" control={<SettingToggle name="timestamps" label="Conversation Timestamp" />}>
                        {timestamps && (
                            <>
                                <div className="ce-mt-2"><SettingToggle showLabel name="timestamps24h" label="Use 24-hour format" /></div>
                                <div className="ce-mt-2"><SettingToggle showLabel name="timestampsHtml" label="Enable on HTML" /></div>
                                <div className="ce-mt-2"><SettingToggle showLabel name="timestampsMarkdown" label="Enable on Markdown" /></div>
                            </>
                        )}
                    </Card>
                    <Card title="Prompt Headings" description="Prompt Headings Description" control={<SettingToggle name="promptHeadings" label="Prompt Headings" />} />
                    <Card title="Batch Size" description="Batch Size Description">
                        <Range label="Batch Size" value={batchSize} limits={BATCH_SIZE} onChange={value => updateSettings({ batchSize: value })} />
                    </Card>
                    <Card title="Export All Limit" description="Export All Limit Description">
                        <Range label="Export All Limit" value={listLimit} limits={LIST_LIMIT} onChange={value => updateSettings({ listLimit: value })} />
                    </Card>
                    <Card title="Control Visible" description="Control Visible Description" control={<SettingToggle name="controlVisible" label="Control Visible" />} />
                    <Card title="Control Position">
                        <Select<ControlPosition>
                            label="Control Position"
                            value={controlPosition}
                            options={[['bottom-left', t('Bottom Left')], ['bottom-right', t('Bottom Right')]]}
                            onChange={value => updateSettings({ controlPosition: value })}
                        />
                    </Card>
                </dl>
            </div>
            {/* Outside the body so it stays pinned while the settings scroll */}
            <div className="ce-dialog-footer ce-setting-footer">
                <span className="ce-setting-desc">
                    {t('Saved Immediately')}
                    <br />
                    {`${EXPORTER_NAME} ${EXPORTER_VERSION}`}
                </span>
                <button className="ce-button ce-button-neutral" onClick={reset}>{t('Reset Defaults')}</button>
                <button className="ce-button ce-button-green ce-button-strong" onClick={onClose}>{t('Done')}</button>
            </div>
            <button className="ce-icon-button ce-close-button" aria-label={t('Close')} onClick={onClose}>
                <IconCross />
            </button>
        </>
    )
}
