/**
 * Keeps the promise of an async function without arguments, so callers share
 * one request. A failed one is dropped: keeping it would make every later
 * export fail until the page reloads.
 */
export function memorizeAsync<T>(fn: () => Promise<T>) {
    let pending: Promise<T> | null = null
    const memorized = () => {
        if (!pending) {
            const current = fn()
            pending = current
            current.catch(() => {
                if (pending === current) pending = null
            })
        }
        return pending
    }
    memorized.clear = () => {
        pending = null
    }
    return memorized
}
