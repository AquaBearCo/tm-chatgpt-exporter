import { expect, it } from 'vitest'
import { clockTime } from '../src/utils/utils'

it('shows midnight as 00, not 24', () => {
    const midnight = new Date(2026, 0, 1, 0, 5)
    expect(clockTime(midnight, true)).toBe('00:05')
    expect(clockTime(midnight, false)).toBe('12:05 AM')
    expect(clockTime(new Date(2026, 0, 1, 20, 12), true)).toBe('20:12')
})
