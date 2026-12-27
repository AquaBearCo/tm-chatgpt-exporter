// 10 - Types
export type ImageMode = 'embed' | 'omit' | 'files'
export type PrimaryFormat = 'json' | 'markdown' | 'html'
/** `folder`: a subfolder of the downloads, with a record of what is in it. `browser`: normal downloads. */
export type Destination = 'folder' | 'browser'
export type ControlPosition = 'bottom-left' | 'bottom-right'

export interface ExportMeta {
    name: string
    value: string
}

export interface Settings {
    destination: Destination
    filenameFormat: string
    primaryFormat: PrimaryFormat
    /** Message times on the page. Also the master switch for the two below. */
    timestamps: boolean
    timestamps24h: boolean
    timestampsHtml: boolean
    timestampsMarkdown: boolean
    metadata: boolean
    metadataFields: ExportMeta[]
    thinking: boolean
    sources: boolean
    promptHeadings: boolean
    imageMode: ImageMode
    attachments: boolean
    generatedFiles: boolean
    /** Conversations the bulk export lists before "Load more" */
    listLimit: number
    /** Conversations that are fetched and then saved together */
    batchSize: number
    /** Maximum eligible/selected chats per export; 0 means All. */
    maxChats: number
    /** Base pause after saving a batch, before starting the next. */
    batchWaitSeconds: number
    /** Uniform additive pause from 0 to this many seconds; 0 disables jitter. */
    batchJitterSeconds: number
    /** `YYYY-MM-DD`: the bulk list and the sync go back to this day. Empty for no limit. */
    syncSince: string
    saveToFolder: boolean
    controlVisible: boolean
    controlPosition: ControlPosition
    controlExpanded: boolean
}

// 20 - Defaults, for a new install and for Reset Defaults
export const DEFAULT_FILENAME_FORMAT = 'ChatGPT_{export_date}_{export_time}_{chat_id}_{title}'

export const DEFAULT_SETTINGS: Readonly<Settings> = {
    destination: 'folder',
    filenameFormat: DEFAULT_FILENAME_FORMAT,
    primaryFormat: 'json',
    timestamps: true,
    timestamps24h: true,
    timestampsHtml: true,
    timestampsMarkdown: true,
    metadata: true,
    metadataFields: [
        { name: 'title', value: '{title}' },
        { name: 'conversation_id', value: '{chat_id}' },
        { name: 'source', value: '{source}' },
        { name: 'model', value: '{model}' },
        { name: 'model_name', value: '{model_name}' },
        { name: 'create_time', value: '{create_time}' },
        { name: 'update_time', value: '{update_time}' },
        { name: 'export_time', value: '{timestamp}' },
    ],
    thinking: true,
    sources: true,
    promptHeadings: false,
    imageMode: 'files',
    attachments: true,
    generatedFiles: true,
    listLimit: 200,
    batchSize: 20,
    maxChats: 0,
    batchWaitSeconds: 0.4,
    batchJitterSeconds: 0,
    syncSince: '',
    saveToFolder: false,
    controlVisible: true,
    controlPosition: 'bottom-left',
    controlExpanded: false,
}

// 30 - Limits the settings dialog shares
export const LIST_LIMIT = { min: 100, max: 20_000, step: 100 }
export const BATCH_SIZE = { min: 10, max: 100, step: 10 }

// 40 - Validators, each returns undefined for a value it rejects
type Validator<T> = (value: unknown) => T | undefined

const isBoolean: Validator<boolean> = value => typeof value === 'boolean' ? value : undefined
const isText = (maxLength: number): Validator<string> => value =>
    typeof value === 'string' && value.length <= maxLength ? value : undefined
const isOneOf = <T extends string>(...allowed: T[]): Validator<T> => value =>
    allowed.includes(value as T) ? value as T : undefined
const isInteger = ({ min, max }: { min: number, max: number }): Validator<number> => value =>
    Number.isInteger(value) && value as number >= min && value as number <= max ? value as number : undefined
const isSeconds: Validator<number> = value =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3600 ? value : undefined
const isDay: Validator<string> = value =>
    value === '' || (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value))) ? value : undefined
const isMetaList: Validator<ExportMeta[]> = (value) => {
    if (!Array.isArray(value) || value.length > 100) return undefined
    const valid = value.every(item => typeof item?.name === 'string' && typeof item?.value === 'string')
    return valid ? value.map(({ name, value }) => ({ name, value })) : undefined
}

const VALIDATORS: { [K in keyof Settings]: Validator<Settings[K]> } = {
    destination: isOneOf('folder', 'browser'),
    filenameFormat: isText(300),
    primaryFormat: isOneOf('json', 'markdown', 'html'),
    timestamps: isBoolean,
    timestamps24h: isBoolean,
    timestampsHtml: isBoolean,
    timestampsMarkdown: isBoolean,
    metadata: isBoolean,
    metadataFields: isMetaList,
    thinking: isBoolean,
    sources: isBoolean,
    promptHeadings: isBoolean,
    imageMode: isOneOf('embed', 'omit', 'files'),
    attachments: isBoolean,
    generatedFiles: isBoolean,
    listLimit: isInteger(LIST_LIMIT),
    batchSize: isInteger(BATCH_SIZE),
    maxChats: value => [0, 20, 50, 100].includes(value as number) ? value as number : undefined,
    batchWaitSeconds: isSeconds,
    batchJitterSeconds: isSeconds,
    syncSince: isDay,
    saveToFolder: isBoolean,
    controlVisible: isBoolean,
    controlPosition: isOneOf('bottom-left', 'bottom-right'),
    controlExpanded: isBoolean,
}

/** The settings in `values` that are known and valid */
export function pickValidSettings(values: unknown): Partial<Settings> {
    if (!values || typeof values !== 'object') return {}
    const valid: Record<string, unknown> = {}
    for (const key of Object.keys(VALIDATORS) as (keyof Settings)[]) {
        if (!Object.hasOwn(values, key)) continue
        const value = VALIDATORS[key]((values as Record<string, unknown>)[key])
        if (value !== undefined) valid[key] = value
        else console.warn(`[Exporter] Ignoring invalid setting "${key}"`)
    }
    return valid as Partial<Settings>
}
