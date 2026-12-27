/**
 * The exporter UI and portals live in one element, next to <body>.
 * Only the small SidebarEntry launcher has a separate owned in-flow root.
 * ChatGPT owns <body>: it rebuilds parts of it while navigating, and its
 * dialogs turn off pointer events there.
 */

// 10 - One host per page
export const HOST_ID = 'chatgpt-exporter-local'

export function getHost(): HTMLElement | null {
    return document.getElementById(HOST_ID)
}

/** Where dialogs go. <body> only without a host, as in component tests. */
export function getPortalRoot(): HTMLElement {
    return getHost() ?? document.body
}

/** Returns null when this page already has an export control */
export function createHost(): HTMLElement | null {
    if (getHost()) return null
    const host = document.createElement('div')
    host.id = HOST_ID
    host.className = 'ce-root'
    host.lang = 'en'
    host.dir = 'ltr'
    return host
}

// 20 - Keep it on the page
const CHECK_INTERVAL_MS = 1000

/**
 * Puts the same element back whenever ChatGPT drops it, so the interface
 * keeps its state, including a running export. `onCheck` runs about once a
 * second as well as after changes. Returns a function that stops all that.
 */
export function keepMounted(host: HTMLElement, onCheck: () => void): () => void {
    let watched: Element | null = null
    // oxlint-disable-next-line no-use-before-define
    const observer = new MutationObserver(() => check())
    const check = () => {
        const root = document.documentElement
        if (!root) return
        if (host.parentNode !== root) root.append(host)
        if (watched !== root) {
            watched = root
            observer.disconnect()
            observer.observe(document, { childList: true })
            // Direct children only. A subtree observer would run for every streamed word.
            observer.observe(root, { childList: true })
        }
        onCheck()
    }
    check()
    const timer = setInterval(check, CHECK_INTERVAL_MS)
    return () => {
        clearInterval(timer)
        observer.disconnect()
    }
}
