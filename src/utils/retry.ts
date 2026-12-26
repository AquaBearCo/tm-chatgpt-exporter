import { RateLimitError } from '../api'
import { sleep } from './utils'

// 10 - Cancellation
/** Rejects as soon as `signal` aborts, without waiting for the sleep to end */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return sleep(ms)
    return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason)
        const onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        sleep(ms).then(() => {
            signal.removeEventListener('abort', onAbort)
            resolve()
        })
    })
}

// 20 - Rate limits outside the bulk queue, which has its own pause
const MAX_RATE_LIMIT_RETRIES = 5
const MAX_PAUSE_MS = 5 * 60_000

interface RetryOptions {
    signal?: AbortSignal
    onWait?: (seconds: number) => void
}

/**
 * Runs `task` again after a 429, once the wait the server asked for is over.
 * Without `Retry-After` the wait doubles each time. Other errors pass through.
 */
export async function retryRateLimited<T>(task: () => Promise<T>, { signal, onWait }: RetryOptions = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await task()
        }
        catch (error) {
            if (!(error instanceof RateLimitError) || attempt >= MAX_RATE_LIMIT_RETRIES) throw error
            const waitMs = error.retryAfterFromServer
                ? error.retryAfterMs
                : Math.min(MAX_PAUSE_MS, error.retryAfterMs * 2 ** attempt)
            onWait?.(Math.ceil(waitMs / 1000))
            await abortableSleep(waitMs, signal)
        }
    }
}
