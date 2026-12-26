export function noop() {}

export function nonNullable<T>(x: T): x is NonNullable<T> {
    return x != null
}

export function onloadSafe(fn: () => void) {
    if (document.readyState === 'complete') {
        fn()
    }
    else {
        window.addEventListener('load', fn)
    }
}

/**
 * Background-tab-safe sleep.
 *
 * Chrome throttles setTimeout in non-focused tabs to ≥1 s, which stalls
 * the export queue when the user switches away. Running the timer inside a
 * Web Worker bypasses that throttle. We create one persistent worker and
 * reuse it for all sleeps. If Worker creation fails (CSP, etc.) we fall
 * back to a regular setTimeout so nothing breaks.
 */

// Inline worker source — keeps us dependency-free and avoids extra bundle chunks
const _WORKER_SRC = 'onmessage=function(e){setTimeout(function(){postMessage(e.data)},e.data.ms)}'

let _sleepWorker: Worker | null = null
let _sleepWorkerFailed = false
const _pendingSleeps = new Map<number, { resolve: () => void, until: number }>()
let _sleepIdCounter = 0

function _getSleepWorker(): Worker | null {
    if (_sleepWorkerFailed) return null
    if (_sleepWorker) return _sleepWorker
    try {
        const blob = new Blob([_WORKER_SRC], { type: 'application/javascript' })
        const url = URL.createObjectURL(blob)
        const w = new Worker(url)
        URL.revokeObjectURL(url)
        w.onmessage = (e: MessageEvent<{ id: number }>) => {
            _pendingSleeps.get(e.data.id)?.resolve()
            _pendingSleeps.delete(e.data.id)
        }
        w.onerror = () => {
            // The page's CSP can block the worker, which only shows here. Wait out
            // the rest of each sleep: ending it early would break into a
            // rate-limit pause the server asked for.
            _sleepWorkerFailed = true
            _sleepWorker = null
            for (const { resolve, until } of _pendingSleeps.values()) setTimeout(resolve, until - Date.now())
            _pendingSleeps.clear()
        }
        _sleepWorker = w
        return w
    }
    catch {
        _sleepWorkerFailed = true
        return null
    }
}

export function sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve()
    const worker = _getSleepWorker()
    if (!worker) return new Promise(resolve => setTimeout(resolve, ms))
    return new Promise((resolve) => {
        const id = _sleepIdCounter++
        _pendingSleeps.set(id, { resolve, until: Date.now() + ms })
        worker.postMessage({ id, ms })
    })
}

/** UTC, like every other time in a file name or in metadata */
export function dateStr(date: Date = new Date()) {
    return date.toISOString().slice(0, 10)
}

export function timestamp(date: Date = new Date()) {
    return date.toISOString().replace(/:/g, '-').replace(/\..+/, '')
}

/** `20:12` or `08:12 PM`, in local time */
export function clockTime(date: Date, use24Hours: boolean) {
    // `hour12: false` shows midnight as 24:05
    return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: use24Hours ? 'h23' : 'h12' })
}

export function getColorScheme(): 'light' | 'dark' {
    const root = document.documentElement
    const theme = root.getAttribute('data-theme')
    if (theme === 'light' || theme === 'dark') return theme
    if (root.classList.contains('dark')) return 'dark'
    if (root.classList.contains('light')) return 'light'

    const scheme = getComputedStyle(root).colorScheme
    if (scheme === 'light' || scheme === 'dark') return scheme
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function unixTimestampToISOString(timestamp: number) {
    if (!timestamp) return ''
    return (new Date(timestamp * 1000)).toISOString()
}

export function jsonlStringify(list: any[]): string {
    // This _has_ to be stringified without adding any indentation
    return list.map((msg: any) => JSON.stringify(msg)).join('\n')
}
