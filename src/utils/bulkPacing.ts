// 10 - Additive pacing, never applied to API retries or Retry-After
export function batchPauseMs(baseSeconds: number, jitterSeconds: number): number {
    return baseSeconds * 1000 + (jitterSeconds > 0 ? Math.random() * jitterSeconds * 1000 : 0)
}

// 20 - Cancellable pause, independent of the API queue and Retry-After
/** Resolves false on cancellation, clearing the timer and abort listener. */
export function waitBetweenBatches(ms: number, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false)
    if (ms <= 0) return Promise.resolve(true)
    return new Promise((resolve) => {
        let timer: ReturnType<typeof setTimeout>
        const onAbort = () => {
            clearTimeout(timer)
            signal.removeEventListener('abort', onAbort)
            resolve(false)
        }
        timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort)
            resolve(true)
        }, ms)
        signal.addEventListener('abort', onAbort, { once: true })
    })
}
