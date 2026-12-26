import { GM_addValueChangeListener, GM_deleteValue, GM_getValue, GM_setValue } from 'vite-plugin-monkey/dist/client'

/**
 * Values are stored as JSON strings, the format the original script uses, so
 * its data stays readable here and the other way round.
 */
interface StorageBackend {
    read: (key: string) => string | null
    write: (key: string, value: string) => void
    remove: (key: string) => void
    /** Calls `onChange` when another tab changes `key` */
    watch: (key: string, onChange: () => void) => void
}

// 10 - Tampermonkey storage, shared by all tabs and kept when ChatGPT clears site data
const gmBackend: StorageBackend = {
    read: key => GM_getValue<string | null>(key, null),
    write: (key, value) => GM_setValue(key, value),
    remove: key => GM_deleteValue(key),
    watch: (key, onChange) => {
        if (typeof GM_addValueChangeListener !== 'function') return
        GM_addValueChangeListener(key, (_name, _oldValue, _newValue, remote) => {
            if (remote) onChange()
        })
    },
}

// 20 - Without a userscript manager, as in development
const localBackend: StorageBackend = {
    read: key => localStorage.getItem(key),
    write: (key, value) => localStorage.setItem(key, value),
    remove: key => localStorage.removeItem(key),
    watch: (key, onChange) => {
        window.addEventListener('storage', (e) => {
            if (e.key === key) onChange()
        })
    },
}

// 30 - One backend per page
/**
 * Picked once. The original chose again on every call and moved on to the next
 * store when one threw, so a value could be written to one store and read from
 * another, and a change was lost without a word.
 */
const backend = typeof GM_getValue === 'function' && typeof GM_setValue === 'function' && typeof GM_deleteValue === 'function'
    ? gmBackend
    : localBackend

// 40 - Access
export class ScriptStorage {
    /** Returns null when the value is missing or is not valid JSON */
    static get<T>(key: string): T | null {
        const item = backend.read(key)
        if (typeof item !== 'string' || item === '') return null
        try {
            return JSON.parse(item) as T
        }
        catch {
            console.warn(`[Exporter] Ignoring malformed stored value "${key}"`)
            return null
        }
    }

    /** Throws when the value could not be stored */
    static set<T>(key: string, value: T): void {
        const item = JSON.stringify(value)
        backend.write(key, item)
        if (backend.read(key) !== item) throw new Error(`"${key}" was not stored`)
    }

    static delete(key: string): void {
        backend.remove(key)
    }

    static watch(key: string, onChange: () => void): void {
        backend.watch(key, onChange)
    }
}
