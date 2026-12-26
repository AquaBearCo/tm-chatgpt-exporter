import './Toggle.css'

interface ToggleProps {
    label: string
    /** Without it the label is for screen readers only */
    showLabel?: boolean
    checked?: boolean
    onCheckedUpdate?: (checked: boolean) => void
}

/**
 * Mimics the style of OpenAI's toggle switches.
 */
export function Toggle({ label, showLabel = true, checked = true, onCheckedUpdate }: ToggleProps) {
    return (
        <div className="ce-toggle">
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={label}
                onClick={() => onCheckedUpdate?.(!checked)}
                data-state={checked ? 'checked' : 'unchecked'}
                className="ce-toggle-switch"
            >
                <span
                    data-state={checked ? 'checked' : 'unchecked'}
                    className="ce-toggle-handle"
                >
                </span>
            </button>
            {showLabel && <span className="ce-toggle-label">{label}</span>}
        </div>
    )
}
