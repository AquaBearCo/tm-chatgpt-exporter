import { afterEach, expect, it, vi } from 'vitest'
import { batchPauseMs, waitBetweenBatches } from '../src/utils/bulkPacing'
import { DEFAULT_SETTINGS, pickValidSettings } from '../src/settings/schema'

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

it('adds bounded jitter without reducing the base pause; zero disables randomness', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    expect(batchPauseMs(0.4, 5)).toBe(400)
    random.mockReturnValue(0.5)
    expect(batchPauseMs(0.4, 5)).toBe(2900)
    random.mockReturnValue(0.999999)
    expect(batchPauseMs(0.4, 5)).toBeGreaterThanOrEqual(400)
    expect(batchPauseMs(0.4, 5)).toBeLessThanOrEqual(5400)
    random.mockClear()
    expect(batchPauseMs(0.4, 0)).toBe(400)
    expect(random).not.toHaveBeenCalled()
})

it('validates independent pacing and run-limit preferences with safe defaults', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ batchSize: 20, maxChats: 0, batchWaitSeconds: 0.4, batchJitterSeconds: 0 })
    expect(pickValidSettings({ batchWaitSeconds: 0, batchJitterSeconds: 60, maxChats: 50 })).toEqual({ batchWaitSeconds: 0, batchJitterSeconds: 60, maxChats: 50 })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(pickValidSettings({ batchWaitSeconds: -1, batchJitterSeconds: Infinity, maxChats: 21 })).toEqual({})
    expect(pickValidSettings({ batchWaitSeconds: Number.NaN, batchJitterSeconds: 3601, maxChats: '20' })).toEqual({})
})

it('waits the full duration and cleans up the timer', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    let done = false
    const waiting = waitBetweenBatches(400, controller.signal).then((value) => {
        done = value
    })
    await vi.advanceTimersByTimeAsync(399)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await waiting
    expect(done).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
})

it('cancels immediately and removes the timer and abort listener', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const remove = vi.spyOn(controller.signal, 'removeEventListener')
    const waiting = waitBetweenBatches(60_000, controller.signal)
    controller.abort()
    expect(await waiting).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(await waitBetweenBatches(60_000, controller.signal)).toBe(false)
    expect(await waitBetweenBatches(0, new AbortController().signal)).toBe(true)
})
