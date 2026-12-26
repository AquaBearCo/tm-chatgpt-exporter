import { useSyncExternalStore } from 'preact/compat'
import type { Settings } from './schema'
import { getSaveError, getSettings, subscribeSettings } from './store'

/** The current settings. Re-renders when any tab changes one. */
export function useSettings(): Settings {
    return useSyncExternalStore(subscribeSettings, getSettings)
}

export function useSettingsSaveError(): string | null {
    return useSyncExternalStore(subscribeSettings, getSaveError)
}
