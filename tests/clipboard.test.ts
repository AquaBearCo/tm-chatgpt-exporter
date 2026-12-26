import { afterEach, expect, it, vi } from 'vitest'
import { copyToClipboard } from '../src/utils/clipboard'

const setClipboard = vi.hoisted(() => vi.fn())

vi.mock('vite-plugin-monkey/dist/client', () => ({ GM_setClipboard: setClipboard }))

afterEach(() => {
    vi.unstubAllGlobals()
})

it('uses the userscript clipboard when an export outlasts the click gesture', async () => {
    const writeText = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    await copyToClipboard('Sample transcript')

    expect(setClipboard).toHaveBeenCalledWith('Sample transcript', 'text')
    expect(writeText).not.toHaveBeenCalled()
})
