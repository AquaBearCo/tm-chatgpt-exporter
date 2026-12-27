import { createPortal } from 'preact/compat'
import { useLayoutEffect, useState } from 'preact/hooks'
import { t } from '../messages'
import { IconArrowRightFromBracket } from './Icons'

// Added 2026-12-26. Profile and scroll/footer variants also occur in tm.js.
const PROFILE_SELECTOR = '[data-testid="accounts-profile-button"]'
const SCROLL_SELECTOR = '[data-app-action-sidebar-scroll]'
const RAIL_SELECTOR = '[data-app-navigation-rail]'

function visibleExpanded(element: Element): boolean {
    if (element.closest(`${RAIL_SELECTOR}, [hidden], [inert], [aria-hidden="true"]`)) return false
    const rect = element.getBoundingClientRect()
    return rect.width >= 160 && rect.height > 0 && rect.right > 0 && rect.left < innerWidth
        && rect.bottom > 0 && rect.top < innerHeight
}

function nextNativeSibling(element: Element | null | undefined): Element | null {
    const next = element?.nextElementSibling
    return next?.classList.contains('ce-sidebar-entry') ? next.nextElementSibling : next ?? null
}

function findAnchor(): Element | null {
    for (const profile of Array.from(document.querySelectorAll(PROFILE_SELECTOR))) {
        const parent = profile.parentElement
        const anchor = parent?.children.length === 1 ? parent : profile
        if (anchor && visibleExpanded(anchor)) return anchor
    }
    for (const scroll of Array.from(document.querySelectorAll(SCROLL_SELECTOR))) {
        if (!visibleExpanded(scroll)) continue
        // Keep the generic menu selector inside the scroll region's own
        // sidebar container. Do not climb to page siblings looking for menus.
        const footer = nextNativeSibling(scroll)
        if (footer?.querySelector('button[aria-haspopup="menu"]') && visibleExpanded(footer)) return footer
    }
    return null
}

/** Only this small owned entry enters the sidebar; all exporter UI stays in its host. */
export function SidebarEntry({ onOpen }: { onOpen: () => void }) {
    const [entry] = useState(() => {
        const element = document.createElement('div')
        element.className = 'ce-root ce-sidebar-entry'
        element.lang = 'en'
        element.dir = 'ltr'
        return element
    })
    useLayoutEffect(() => {
        const update = () => {
            const anchor = findAnchor()
            if (!anchor) entry.remove()
            else if (entry.nextElementSibling !== anchor) anchor.before(entry)
        }
        update()
        // Bounded polling also handles body replacement and CSS-only sidebar collapse.
        const timer = setInterval(update, 1000)
        window.addEventListener('resize', update)
        return () => {
            clearInterval(timer)
            window.removeEventListener('resize', update)
            entry.remove()
        }
    }, [entry])
    return createPortal(
        <button type="button" className="ce-sidebar-button" aria-haspopup="dialog" onClick={onOpen}>
            <IconArrowRightFromBracket />
            <span>{t('Export')}</span>
        </button>,
        entry,
    )
}
