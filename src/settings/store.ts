import { KEY_SETTINGS } from '../constants'
import { ScriptStorage } from '../utils/storage'
import type { Settings } from './schema'
import { DEFAULT_SETTINGS, pickValidSettings } from './schema'

/**
 * One store for the page. Upstream kept a copy of the settings in every menu
 * it mounted, so a change in one menu, or in another tab, never reached the
 * others, and a stale copy could write its old values back.
 */

// 10 - Stored form
export const SETTINGS_SCHEMA_VERSION = 1

interface StoredSettings {
    schemaVersion: number
    values: Record<string, unknown>
}

// 20 - Migrations
/** Where the original script keeps each setting. It only writes what the user changed. */
const LEGACY_KEYS: Record<string, (keyof Settings)[]> = {
    'exporter:filename_format': ['filenameFormat'],
    'exporter:enable_timestamp': ['timestamps'],
    'exporter:timestamp_24h': ['timestamps24h'],
    'exporter:timestamp_html': ['timestampsHtml'],
    'exporter:timestamp_markdown': ['timestampsMarkdown'],
    'exporter:enable_meta': ['metadata'],
    'exporter:meta_list': ['metadataFields'],
    'exporter:enable_thinking': ['thinking'],
    'exporter:enable_sources': ['sources'],
    'exporter:enable_prompt_headings': ['promptHeadings'],
    'exporter:image_mode': ['imageMode'],
    // One switch covered both
    'exporter:enable_files': ['attachments', 'generatedFiles'],
    'exporter:export_all_limit': ['listLimit'],
    'exporter:export_to_folder': ['saveToFolder'],
}

/** Reads the original script's settings. Its keys stay in place for a rollback. */
function importLegacySettings(): Record<string, unknown> {
    const values: Record<string, unknown> = {}
    for (const [key, names] of Object.entries(LEGACY_KEYS)) {
        const value = ScriptStorage.get<unknown>(key)
        if (value !== null) for (const name of names) values[name] = value
    }
    return values
}

/** `MIGRATIONS[n]` turns the values of schema version n into version n + 1 */
const MIGRATIONS: Record<number, (values: Record<string, unknown>) => Record<string, unknown>> = {
    0: () => importLegacySettings(),
    // 100 was the default and is stored with every change of another setting
    1: values => values.batchSize === 100 ? { ...values, batchSize: 20 } : values,
}

// 30 - Load
function readStored(): StoredSettings {
    let stored: Partial<StoredSettings> | null = null
    try {
        stored = ScriptStorage.get<Partial<StoredSettings>>(KEY_SETTINGS)
    }
    catch (error) {
        console.error('[Exporter] Could not read the settings', error)
    }
    const usable = stored
        && Number.isInteger(stored.schemaVersion)
        && stored.values !== null && typeof stored.values === 'object' && !Array.isArray(stored.values)
    let { schemaVersion, values } = usable ? stored as StoredSettings : { schemaVersion: 0, values: {} }
    while (MIGRATIONS[schemaVersion]) values = MIGRATIONS[schemaVersion++](values)
    return { schemaVersion, values }
}

const withDefaults = (values: Record<string, unknown>): Settings => ({ ...DEFAULT_SETTINGS, ...pickValidSettings(values) })

// 40 - State
let snapshot: Settings | null = null
let saveError: string | null = null
const listeners = new Set<() => void>()

function publish(next: Settings) {
    if (JSON.stringify(next) === JSON.stringify(snapshot)) return
    snapshot = next
    listeners.forEach(listener => listener())
}

function save({ schemaVersion, values }: StoredSettings) {
    const before = saveError
    try {
        ScriptStorage.set<StoredSettings>(KEY_SETTINGS, { schemaVersion, values })
        saveError = null
    }
    catch (error) {
        console.error('[Exporter] Could not save the settings', error)
        saveError = error instanceof Error ? error.message : String(error)
    }
    if (before !== saveError) listeners.forEach(listener => listener())
}

// 50 - Public API
export function getSettings(): Settings {
    snapshot ??= withDefaults(readStored().values)
    return snapshot
}

/** Why the last change could not be stored, or null */
export function getSaveError(): string | null {
    return saveError
}

/** Applies and stores `patch`. Invalid values are dropped. */
export function updateSettings(patch: Partial<Settings>): void {
    // Start from what is stored now, so a change made in another tab survives.
    // Keys this version does not know are kept for a newer one.
    const stored = readStored()
    // After a failed save this tab is ahead of the storage
    const current = saveError ? getSettings() : withDefaults(stored.values)
    const next = { ...current, ...pickValidSettings(patch) }
    save({ schemaVersion: stored.schemaVersion, values: { ...stored.values, ...next } })
    publish(next)
}

export function resetSettings(): void {
    updateSettings(structuredClone(DEFAULT_SETTINGS))
}

export function subscribeSettings(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

/** Loads the settings, stores the migrated form and follows changes from other tabs */
export function initSettings(): void {
    const stored = readStored()
    const settings = withDefaults(stored.values)
    save({ schemaVersion: stored.schemaVersion, values: { ...stored.values, ...settings } })
    publish(settings)

    const reload = () => {
        if (!saveError) publish(withDefaults(readStored().values))
    }
    ScriptStorage.watch(KEY_SETTINGS, reload)
    // For userscript managers without change events
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) reload()
    })
}
