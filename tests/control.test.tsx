// @vitest-environment happy-dom
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('vite-plugin-monkey/dist/client', () => ({ unsafeWindow: globalThis, GM_getValue: undefined, GM_setValue: undefined, GM_deleteValue: undefined, GM_addValueChangeListener: undefined, GM_setClipboard: undefined, GM_download: undefined }))
const exportToJson = vi.hoisted(() => vi.fn())
vi.mock('../src/exporter/json', async importOriginal => ({ ...await importOriginal<typeof import('../src/exporter/json')>(), exportToJson }))
vi.mock('../src/exporter/image', () => ({ exportToPng: vi.fn() }))

const { HOST_ID, createHost, keepMounted } = await import('../src/ui/host')
const { ExportControl } = await import('../src/ui/ExportControl')
const { findPlacement } = await import('../src/ui/placement')
const { getSettings, initSettings, resetSettings, updateSettings } = await import('../src/settings/store')

const flush = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(`#${HOST_ID} button`)].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label)!
let host: HTMLElement
const handle = { openSettings: () => {}, openExport: () => {} }

beforeEach(async () => {
    localStorage.clear()
    initSettings()
    resetSettings()
    updateSettings({ destination: 'browser' })
    exportToJson.mockReset()
    host = createHost()!
    document.documentElement.append(host)
    await act(async () => render(<ExportControl handle={handle} />, host))
})
afterEach(() => {
    render(null, host)
    host.remove()
    vi.useRealTimers()
})

describe('host', () => {
    it('is created once per page', () => {
        expect(createHost()).toBeNull()
        expect(document.querySelectorAll(`#${HOST_ID}`)).toHaveLength(1)
    })

    it('comes back with its state after the page drops it', async () => {
        vi.useFakeTimers()
        const stop = keepMounted(host, () => {})
        await act(async () => handle.openExport())
        document.documentElement.replaceChild(document.createElement('body'), document.body)
        host.remove()
        await vi.advanceTimersByTimeAsync(1000)
        expect(host.parentNode).toBe(document.documentElement)
        expect(document.querySelectorAll(`#${HOST_ID}`)).toHaveLength(1)
        expect(button('Export JSON')).toBeDefined()
        stop()
    })
})

describe('control', () => {
    it('opens on demand and closes without changing stored expansion preferences', async () => {
        const expanded = getSettings().controlExpanded
        await act(async () => handle.openExport())
        expect(host.querySelector('dialog')).not.toBeNull()
        await act(async () => button('Close').click())
        expect(host.querySelector('dialog')).toBeNull()
        expect(getSettings().controlExpanded).toBe(expanded)
    })

    it('exports JSON by default and says when the export is partial', async () => {
        await act(async () => handle.openExport())
        exportToJson.mockResolvedValue({ fileName: 'a.zip', warnings: ['b.txt: gone'] })
        await act(async () => button('Export JSON').click())
        await flush()
        const status = host.querySelector('.ce-status')!
        expect(status.className).toContain('ce-status-partial')
        expect(status.textContent).toContain('Partial export: a.zip')
        expect(status.textContent).toContain('b.txt: gone')
    })

    it('shows errors, which the original only logged', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        await act(async () => handle.openExport())
        exportToJson.mockRejectedValue(new Error('The server answered 500'))
        await act(async () => button('Export JSON').click())
        await flush()
        expect(host.querySelector('[role="alert"]')!.textContent).toContain('Export failed: The server answered 500')
    })

    it('says that the folder is not available before it loads anything', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        await act(async () => {
            updateSettings({ destination: 'folder' })
            handle.openExport()
        })
        await act(async () => button('Export JSON').click())
        await flush()
        expect(host.querySelector('[role="alert"]')!.textContent).toContain('could not save into the folder')
        expect(exportToJson).not.toHaveBeenCalled()
    })

    it('cancels a running export', async () => {
        await act(async () => handle.openExport())
        exportToJson.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
        await act(async () => button('Export JSON').click())
        expect(button('Export JSON').disabled).toBe(true)
        expect(host.querySelector('dialog .ce-status')).not.toBeNull()
        await act(async () => button('Cancel').click())
        await flush()
        expect(host.querySelector('.ce-status')!.textContent).toContain('Export cancelled')
    })

    it('hides, and comes back when the setting changes', async () => {
        await act(async () => updateSettings({ controlVisible: false }))
        expect(host.querySelector('.ce-control')).toBeNull()
        await act(async () => updateSettings({ controlVisible: true }))
        await act(async () => handle.openExport())
        expect(button('Export JSON')).toBeDefined()
        expect(host.querySelector('.ce-control-toggle')).toBeNull()
    })
})

describe('placement', () => {
    const size = { width: 100, height: 36 }
    /** Native buttons as rectangles measured from the bottom left corner */
    function layout(...rects: { left: number, right: number, bottom: number, top: number }[]) {
        const buttons = rects.map((rect) => {
            const el = document.createElement('button')
            el.getBoundingClientRect = () => new DOMRect(rect.left, innerHeight - rect.top, rect.right - rect.left, rect.top - rect.bottom)
            return { el, rect }
        })
        Object.assign(document, {
            elementsFromPoint: (x: number, y: number) => {
                const up = innerHeight - y
                return buttons.filter(({ rect }) => x >= rect.left && x <= rect.right && up >= rect.bottom && up <= rect.top).map(({ el }) => el)
            },
        })
    }
    afterEach(() => {
        Reflect.deleteProperty(document, 'elementsFromPoint')
    })

    it('takes the corner when it is free', () => {
        layout()
        expect(findPlacement(host, size, 'bottom-left', null)).toEqual({ side: 12, bottom: 12 })
    })

    it('goes above the profile button', () => {
        layout({ left: 0, right: 260, bottom: 0, top: 56 })
        expect(findPlacement(host, size, 'bottom-left', null)).toEqual({ side: 12, bottom: 60 })
    })

    it('goes beside a sidebar that is full of chats', () => {
        layout({ left: 0, right: 260, bottom: 0, top: 700 })
        expect(findPlacement(host, size, 'bottom-left', null)).toEqual({ side: 284, bottom: 12 })
    })

    it('stays where it is while that is free', () => {
        layout({ left: 0, right: 260, bottom: 0, top: 56 })
        expect(findPlacement(host, size, 'bottom-left', { side: 284, bottom: 12 })).toEqual({ side: 284, bottom: 12 })
    })
})
