import type { ControlPosition } from '../settings/schema'

// 10 - Geometry
const MARGIN = 12
const STEP = 12
/** How far the control moves up its corner before it tries the space next to the sidebar */
const MAX_LIFT = 180

export interface Placement {
    /** Distance from the side the control is on */
    side: number
    bottom: number
}

const NATIVE_CONTROL = 'a, button, input, textarea, select, [role="button"], [role="textbox"], [contenteditable="true"]'

// 20 - Is a native control there?
/** Hit tests a few points, so it does not depend on ChatGPT's class names */
function nativeControlAt(host: Element, left: number, top: number, width: number, height: number): Element | null {
    const xs = [left + 2, left + width / 2, left + width - 2]
    const ys = [top + 2, top + height / 2, top + height - 2]
    for (const x of xs) {
        for (const y of ys) {
            const hit = document.elementsFromPoint(x, y).find(el => !host.contains(el) && el !== host)
            const control = hit?.closest(NATIVE_CONTROL)
            if (control) return control
        }
    }
    return null
}

// 30 - Find a free spot
/**
 * The bottom corner when it is free. Otherwise above what is there, such as
 * the profile button, and then beside the sidebar. `current` is kept while it
 * is free, so the control does not jump around as lists scroll by.
 */
export function findPlacement(host: Element, size: { width: number, height: number }, position: ControlPosition, current: Placement | null): Placement {
    const corner = { side: MARGIN, bottom: MARGIN }
    if (typeof document.elementsFromPoint !== 'function' || size.width === 0) return current ?? corner

    const { innerWidth, innerHeight } = window
    const blocker = ({ side, bottom }: Placement) => {
        const left = position === 'bottom-left' ? side : innerWidth - side - size.width
        return nativeControlAt(host, left, innerHeight - bottom - size.height, size.width, size.height)
    }
    const fits = ({ side, bottom }: Placement) => side + size.width <= innerWidth && bottom + size.height <= innerHeight
    if (!blocker(corner)) return corner
    if (current && fits(current) && !blocker(current)) return current

    const climb = (side: number): Placement | null => {
        for (let bottom = MARGIN; bottom <= MAX_LIFT; bottom += STEP) {
            const place = { side, bottom }
            if (fits(place) && !blocker(place)) return place
        }
        return null
    }
    const above = climb(MARGIN)
    if (above) return above

    const rect = blocker(corner)!.getBoundingClientRect()
    const beside = Math.ceil(position === 'bottom-left' ? rect.right : innerWidth - rect.left) + MARGIN * 2
    return climb(beside) ?? corner
}
