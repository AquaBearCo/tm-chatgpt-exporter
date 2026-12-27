import { render } from 'preact'
import sentinel from 'sentinel-js'
import { GM_registerMenuCommand } from 'vite-plugin-monkey/dist/client'
import { fetchConversation } from './api'
import { t } from './messages'
import { getChatIdFromUrl, isSharePage } from './page'
import { getSettings, initSettings, resetSettings, subscribeSettings, updateSettings } from './settings/store'
import { watchTemporaryChatId } from './temporaryChat'
import { ExportControl } from './ui/ExportControl'
import { createHost, keepMounted } from './ui/host'
import { clockTime, onloadSafe } from './utils/utils'
import { EXPORTER_NAME, EXPORTER_VERSION } from './version'
import type { ExportControlHandle } from './ui/ExportControl'

// 10 - Selectors
// ChatGPT A/B tests its layout, so users can get different variants at the
// same time. Added 2026-09-24.
const MESSAGE_UNIT_SELECTOR = '[data-chatgpt-conversation-selection-target] [data-chatgpt-search-message-ids]'
const TIME_FORMAT_ATTRIBUTE = 'data-time-format'

main()

// 20 - Start
function main() {
    // Installed before the page is ready so it is in place by the time the
    // user can send the first message of a temporary chat.
    watchTemporaryChatId()

    onloadSafe(() => {
        const host = createHost()
        if (!host) {
            console.warn('[Exporter] Another copy of this script is running on the page. This one stops here.')
            return
        }
        initSettings()

        const styleEl = document.createElement('style')
        styleEl.id = 'sentinel-css'
        document.head.append(styleEl)

        const handle: ExportControlHandle = { openSettings: () => {}, openExport: () => {} }
        keepMounted(host, applyTimeFormat)
        render(<ExportControl handle={handle} />, host)
        subscribeSettings(applyTimeFormat)
        registerMenuCommands(handle)
        watchMessageTimestamps()

        // oxlint-disable-next-line no-console
        console.log(`[Exporter] ${EXPORTER_NAME} ${EXPORTER_VERSION} loaded`)
    })
}

// 30 - Tampermonkey menu, the way back to a hidden control
function registerMenuCommands(handle: ExportControlHandle) {
    if (typeof GM_registerMenuCommand !== 'function') return
    GM_registerMenuCommand('Open exporter', () => handle.openExport())
    GM_registerMenuCommand('Exporter settings', () => handle.openSettings())
    GM_registerMenuCommand('Show or hide the export control', () => {
        updateSettings({ controlVisible: !getSettings().controlVisible })
    })
    GM_registerMenuCommand('Reset exporter settings', () => {
        // oxlint-disable-next-line no-alert
        if (confirm(t('Reset Defaults Confirm'))) resetSettings()
    })
}

// 40 - Message times on the page
/** On <html>, since ChatGPT can replace <body> */
function applyTimeFormat() {
    const { timestamps, timestamps24h } = getSettings()
    const value = timestamps ? (timestamps24h ? '24' : '12') : null
    const root = document.documentElement
    if (root.getAttribute(TIME_FORMAT_ATTRIBUTE) === value) return
    if (value) root.setAttribute(TIME_FORMAT_ATTRIBUTE, value)
    else root.removeAttribute(TIME_FORMAT_ATTRIBUTE)
}

/**
 * The redesigned thread tags each message block with the ids it renders and
 * virtualizes off-screen turns, so stamp every block as it mounts.
 */
function watchMessageTimestamps() {
    let chatId = ''
    let createTimes: Promise<Map<string, number>> = Promise.resolve(new Map())
    // Ids that were missing after a refetch, so they do not refetch again.
    const missingIds = new Set<string>()
    // Blocks that miss the first fetch share one refetch.
    let refetch: Promise<Map<string, number>> | null = null

    const loadCreateTimes = async (id: string) => {
        const conversation = await fetchConversation(id)
        const times = new Map<string, number>()
        Object.values(conversation.mapping).forEach(({ message }) => {
            if (message?.create_time) times.set(message.id, message.create_time)
        })
        return times
    }

    const findCreateTime = (times: Map<string, number>, ids: string[]) => {
        // A block can merge several messages. Use the last one, the reply
        // the user actually sees.
        for (let i = ids.length - 1; i >= 0; i--) {
            const time = times.get(ids[i])
            if (time) return time
        }
        return null
    }

    const stamp = async (unit: Element) => {
        // applyTimeFormat mirrors the timestamp setting to this attribute, and the
        // timestamps stay hidden without it, so skip the fetch until then.
        if (!document.documentElement.hasAttribute(TIME_FORMAT_ATTRIBUTE)) return
        if (isSharePage()) return
        // Stamp the outermost block only.
        if (unit.parentElement?.closest('[data-chatgpt-search-message-ids]')) return

        const currentChatId = getChatIdFromUrl()
        if (!currentChatId) return
        if (currentChatId !== chatId) {
            chatId = currentChatId
            missingIds.clear()
            refetch = null
            createTimes = loadCreateTimes(chatId).catch(() => new Map())
        }

        const ids = unit.getAttribute('data-chatgpt-search-message-ids')?.split(/\s+/).filter(Boolean) ?? []
        if (ids.length === 0) return

        let createTime = findCreateTime(await createTimes, ids)
        // Messages sent after the first fetch are not in it yet.
        if (!createTime && ids.some(id => !missingIds.has(id)) && currentChatId === chatId) {
            ids.forEach(id => missingIds.add(id))
            refetch ??= loadCreateTimes(chatId)
                .catch(() => new Map<string, number>())
                .finally(() => {
                    refetch = null
                })
            createTimes = refetch
            createTime = findCreateTime(await createTimes, ids)
        }

        if (!createTime || !unit.isConnected || unit.querySelector(':scope > time[data-ce-timestamp]')) return
        unit.append(createTimestamp(createTime))
    }

    sentinel.on(MESSAGE_UNIT_SELECTOR, stamp)

    // Blocks that mounted while the setting was off, or before it
    // was applied on load, were skipped. Stamp them once it turns on.
    new MutationObserver(() => {
        document.querySelectorAll(MESSAGE_UNIT_SELECTOR).forEach(stamp)
    }).observe(document.documentElement, { attributes: true, attributeFilter: [TIME_FORMAT_ATTRIBUTE] })
}

function createTimestamp(createTime: number) {
    const date = new Date(createTime * 1000)

    const timestamp = document.createElement('time')
    timestamp.className = 'ce-timestamp'
    timestamp.setAttribute('data-ce-timestamp', '')
    timestamp.dateTime = date.toISOString()
    timestamp.title = date.toLocaleString()

    const hour12 = document.createElement('span')
    hour12.setAttribute('data-time-format', '12')
    hour12.textContent = clockTime(date, false)
    const hour24 = document.createElement('span')
    hour24.setAttribute('data-time-format', '24')
    hour24.textContent = clockTime(date, true)
    timestamp.append(hour12, hour24)
    return timestamp
}
