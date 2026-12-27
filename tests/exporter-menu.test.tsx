// @vitest-environment happy-dom
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'

const menus = vi.hoisted(() => new Map<string, () => void>())
const ready = vi.hoisted(() => ({ callback: () => {} }))
vi.mock('vite-plugin-monkey/dist/client', () => ({ unsafeWindow: globalThis, GM_registerMenuCommand: (name: string, callback: () => void) => menus.set(name, callback), GM_getValue: undefined, GM_setValue: undefined, GM_deleteValue: undefined, GM_addValueChangeListener: undefined, GM_setClipboard: undefined, GM_download: undefined }))
vi.mock('../src/exporter/image', () => ({ exportToPng: vi.fn() }))
vi.mock('../src/temporaryChat', () => ({ watchTemporaryChatId: () => {} }))
vi.mock('sentinel-js', () => ({ default: { on: () => {} } }))
vi.mock('../src/utils/utils', async importOriginal => ({
    ...await importOriginal<typeof import('../src/utils/utils')>(),
    onloadSafe: (callback: () => void) => { ready.callback = callback },
}))

it('offers all export actions through Tampermonkey when the sidebar is absent', async () => {
    vi.useFakeTimers()
    await import('../src/main')
    await act(async () => ready.callback())
    expect(menus.has('Open exporter')).toBe(true)
    await act(async () => menus.get('Open exporter')!())
    const host = document.getElementById('chatgpt-exporter-local')!
    expect(host.querySelector('dialog')?.textContent).toContain('Export JSON')
    expect(host.querySelector('dialog')?.textContent).toContain('Bulk export')
    expect(host.querySelector('dialog')?.textContent).toContain('More formats')
    expect(host.querySelector('dialog')?.textContent).toContain('Settings')
    expect(document.querySelector('.ce-control-toggle')).toBeNull()
    render(null, host)
    host.remove()
    vi.clearAllTimers()
    vi.useRealTimers()
})
