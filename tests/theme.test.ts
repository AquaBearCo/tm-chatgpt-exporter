// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { getColorScheme } from '../src/utils/utils'

beforeAll(() => {
    const style = document.createElement('style')
    style.textContent = ['../src/ui/theme.css', '../src/style.css', '../src/ui/Dialog.css', '../src/ui/ExportControl.css']
        .map(path => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
    document.head.append(style)
})

afterEach(() => {
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('class')
    document.documentElement.removeAttribute('style')
    document.body.innerHTML = ''
    vi.restoreAllMocks()
})

describe.each(['class', 'data-theme'])('ui colors with %s themes', (attribute) => {
    it.each(['light', 'dark'])('renders the %s menu and dialogs', (theme) => {
        document.documentElement.setAttribute(attribute, theme)
        document.body.innerHTML = `
            <div class="ce-root ce-sidebar-entry"><button class="ce-sidebar-button">Export</button></div>
            <div class="ce-control"><div class="ce-panel"></div></div>
            <div class="ce-root ce-dialog ce-dialog-plain">
                <input class="ce-input">
            </div>
        `
        const color = (selector: string, property: 'color' | 'backgroundColor') =>
            getComputedStyle(document.querySelector(selector)!)[property]

        const dark = theme === 'dark'
        const rowStyle = getComputedStyle(document.querySelector('.ce-sidebar-button')!)
        expect(rowStyle.minHeight).toBe('40px')
        expect(rowStyle.width).toBe('100%')
        expect(rowStyle.color).toBe(dark ? '#ededed' : '#0d0d0d')
        expect(color('.ce-panel', 'backgroundColor')).toBe(dark ? '#2a2a2a' : '#ffffff')
        expect(color('.ce-control', 'color')).toBe(dark ? '#ededed' : '#0d0d0d')
        expect(color('.ce-dialog', 'backgroundColor')).toBe(dark ? '#2a2a2a' : '#ffffff')
        expect(color('.ce-dialog', 'color')).toBe(dark ? '#ededed' : '#0d0d0d')
        expect(color('.ce-input', 'backgroundColor')).toBe(dark ? '#2f2f2f' : '#fafafa')
    })
})

describe('getColorScheme', () => {
    it.each(['light', 'dark'] as const)('reads the redesigned %s theme', (theme) => {
        document.documentElement.setAttribute('data-theme', theme)
        expect(getColorScheme()).toBe(theme)
    })

    it.each(['light', 'dark'] as const)('retains the legacy %s class', (theme) => {
        document.documentElement.className = theme
        expect(getColorScheme()).toBe(theme)
    })

    it.each(['light', 'dark'] as const)('retains the legacy inline %s scheme', (theme) => {
        document.documentElement.style.colorScheme = theme
        expect(getColorScheme()).toBe(theme)
    })

    it('follows theme changes without caching the previous value', () => {
        document.documentElement.dataset.theme = 'dark'
        expect(getColorScheme()).toBe('dark')
        document.documentElement.dataset.theme = 'light'
        expect(getColorScheme()).toBe('light')
    })

    it('prefers the explicit site theme over the system preference', () => {
        vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
        document.documentElement.dataset.theme = 'light'
        expect(getColorScheme()).toBe('light')
    })

    it.each([false, true])('uses the system preference when no site theme is set (%s)', (matches) => {
        vi.spyOn(window, 'matchMedia').mockReturnValue({ matches } as MediaQueryList)
        expect(getColorScheme()).toBe(matches ? 'dark' : 'light')
    })
})
