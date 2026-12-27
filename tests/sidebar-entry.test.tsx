// @vitest-environment happy-dom
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('vite-plugin-monkey/dist/client', () => ({ unsafeWindow: globalThis, GM_getValue: undefined, GM_setValue: undefined, GM_deleteValue: undefined, GM_addValueChangeListener: undefined, GM_setClipboard: undefined, GM_download: undefined }))
vi.mock('../src/exporter/image', () => ({ exportToPng: vi.fn() }))
const { ExportControl } = await import('../src/ui/ExportControl')
const { createHost } = await import('../src/ui/host')
const { initSettings, resetSettings } = await import('../src/settings/store')
let host: HTMLElement

beforeEach(() => {
    localStorage.clear()
    initSettings()
    resetSettings()
    document.body.innerHTML = '<div id="sidebar"><div data-app-action-sidebar-scroll><nav>Chats</nav></div><div id="footer"><button aria-haspopup="menu">Profile</button></div></div>'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return this.closest('#sidebar') ? new DOMRect(0, 0, 260, 50) : new DOMRect()
    })
    host = createHost()!
    document.documentElement.append(host)
})
afterEach(() => {
    render(null, host)
    host.remove()
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.useRealTimers()
})

it('places one quiet Export row immediately above the sidebar account footer, with no floating launcher', async () => {
    await act(async () => render(<ExportControl />, host))
    const entry = document.querySelector('.ce-sidebar-entry')
    expect(entry).not.toBeNull()
    expect(entry?.nextElementSibling?.id).toBe('footer')
    expect(entry?.querySelector('button')?.textContent).toBe('Export')
    expect(host.querySelector('.ce-control-toggle')).toBeNull()
    expect(host.parentElement).toBe(document.documentElement)
})

it('keeps the same row through repeated reconciliation and restores it after sidebar replacement', async () => {
    vi.useFakeTimers()
    await act(async () => render(<ExportControl />, host))
    const entry = document.querySelector('.ce-sidebar-entry')!
    await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
    })
    expect(document.querySelector('.ce-sidebar-entry')).toBe(entry)
    document.getElementById('sidebar')!.innerHTML = '<div data-app-action-sidebar-scroll>Chats</div><div id="footer"><button aria-haspopup="menu">Profile</button></div>'
    await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
    })
    expect(document.querySelector('.ce-sidebar-entry')).toBe(entry)
    expect(document.querySelectorAll('.ce-sidebar-entry')).toHaveLength(1)
    expect(entry.nextElementSibling?.id).toBe('footer')
})

it('uses the known profile anchor without a scroll region and preserves other extension markup', async () => {
    document.getElementById('sidebar')!.innerHTML = '<div id="other-exporter">Other exporter</div><div id="account"><button data-testid="accounts-profile-button">Profile</button></div>'
    await act(async () => render(<ExportControl />, host))
    expect(document.querySelector('.ce-sidebar-entry')?.nextElementSibling?.id).toBe('account')
    expect(document.getElementById('other-exporter')?.textContent).toBe('Other exporter')
})

it('removes the row while collapsed or hidden and restores it when the expanded sidebar returns', async () => {
    vi.useFakeTimers()
    await act(async () => render(<ExportControl />, host))
    const sidebar = document.getElementById('sidebar')!
    const entry = document.querySelector('.ce-sidebar-entry')
    sidebar.hidden = true
    await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
    })
    expect(document.querySelector('.ce-sidebar-entry')).toBeNull()
    sidebar.hidden = false
    await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
    })
    expect(document.querySelector('.ce-sidebar-entry')).toBe(entry)
    sidebar.setAttribute('data-app-navigation-rail', '')
    await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
    })
    expect(document.querySelector('.ce-sidebar-entry')).toBeNull()
})

it('does not mistake an adjacent main-content menu for a sidebar account footer', async () => {
    document.body.innerHTML = '<div id="sidebar"><div data-app-action-sidebar-scroll>Chats</div></div><main><button aria-haspopup="menu">Page menu</button></main>'
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 260, 50))
    await act(async () => render(<ExportControl />, host))
    expect(document.querySelector('.ce-sidebar-entry')).toBeNull()
})

it('ignores unrelated menu buttons and opens its dialog outside body only on activation', async () => {
    document.body.innerHTML = '<main><button aria-haspopup="menu">Page menu</button></main>'
    await act(async () => render(<ExportControl />, host))
    expect(document.querySelector('.ce-sidebar-entry')).toBeNull()
    expect(host.querySelector('dialog')).toBeNull()
    document.body.innerHTML = '<div id="sidebar"><div data-app-action-sidebar-scroll>Chats</div><div id="footer"><button aria-haspopup="menu">Profile</button></div></div>'
    await act(async () => window.dispatchEvent(new Event('resize')))
    await act(async () => document.querySelector<HTMLButtonElement>('.ce-sidebar-button')!.click())
    expect(host.querySelector('dialog')?.textContent).toContain('Export JSON')
    expect(document.body.querySelector('dialog')).toBeNull()
})
