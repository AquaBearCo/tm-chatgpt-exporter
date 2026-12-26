import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('vite-plugin-monkey/dist/client', () => ({ unsafeWindow: {} }))
vi.stubGlobal('location', { href: 'https://chatgpt.com/' })
const sleeps = vi.hoisted(() => [] as number[])
vi.mock('../src/utils/utils', async importOriginal => ({
    ...await importOriginal<typeof import('../src/utils/utils')>(),
    sleep: async (ms: number) => { sleeps.push(ms) },
}))

const { RateLimitError } = await import('../src/api')
const { abortableSleep, retryRateLimited } = await import('../src/utils/retry')
const { memorizeAsync } = await import('../src/utils/memorize')

beforeEach(() => {
    sleeps.length = 0
})

describe('retryRateLimited', () => {
    it('honors Retry-After and reports the wait', async () => {
        const waits: number[] = []
        const task = vi.fn().mockRejectedValueOnce(new RateLimitError('400')).mockResolvedValue('ok')
        expect(await retryRateLimited(task, { onWait: seconds => waits.push(seconds) })).toBe('ok')
        expect(sleeps).toEqual([400_000])
        expect(waits).toEqual([400])
    })

    it('waits longer each time without Retry-After, then gives up', async () => {
        const task = vi.fn().mockRejectedValue(new RateLimitError(null))
        await expect(retryRateLimited(task)).rejects.toThrow('429')
        expect(sleeps).toEqual([30_000, 60_000, 120_000, 240_000, 300_000])
    })

    it('passes other errors through', async () => {
        const task = vi.fn().mockRejectedValue(new Error('gone'))
        await expect(retryRateLimited(task)).rejects.toThrow('gone')
        expect(task).toHaveBeenCalledOnce()
    })
})

it('abortableSleep ends with a cancel', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    await expect(abortableSleep(1000, controller.signal)).rejects.toThrow('cancelled')
})

it('memorizeAsync shares a request but not a failure', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('token')
    const get = memorizeAsync(load)
    await expect(Promise.all([get(), get()])).rejects.toThrow('offline')
    expect(load).toHaveBeenCalledOnce()
    expect(await get()).toBe('token')
    expect(await get()).toBe('token')
    expect(load).toHaveBeenCalledTimes(2)
})

it('finishes a sleep in full when the page blocks the worker', async () => {
    vi.useFakeTimers()
    const { sleep } = await vi.importActual<typeof import('../src/utils/utils')>('../src/utils/utils')
    let worker!: { onerror: () => void }
    vi.stubGlobal('Worker', class {
        onerror = () => {}
        constructor() {
            // oxlint-disable-next-line typescript/no-this-alias
            worker = this
        }

        postMessage() {}
    })
    const done = vi.fn()
    void sleep(60_000).then(done)
    worker.onerror()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(done).toHaveBeenCalled()
    vi.useRealTimers()
})
