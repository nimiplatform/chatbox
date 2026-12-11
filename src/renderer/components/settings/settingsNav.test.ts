import { describe, expect, test, vi } from 'vitest'

const managed = vi.hoisted(() => ({ enabled: false }))
vi.mock('@shared/nimi/mode', () => ({ get isNimiManaged() { return managed.enabled } }))

vi.mock('@/platform', () => ({ default: { type: 'web' } }))

import { getSettingsNavGroups, SETTINGS_SEARCH_ENTRIES } from './settingsNav'

describe('Settings search entries', () => {
  test('finds the message info row by its model name item', () => {
    expect(SETTINGS_SEARCH_ENTRIES).toContainEqual({ page: 'chat', id: 'message-meta', label: 'Model name' })
  })

  test('gives every entry a distinct result key', () => {
    const keys = SETTINGS_SEARCH_ENTRIES.map((entry) => `${entry.page}:${entry.id}:${entry.label}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

test('keeps chat preferences and backups accessible without a second managed provider console', () => {
  managed.enabled = true
  try {
    const keys = getSettingsNavGroups().flatMap((group) => group.items.map((item) => item.key))
    expect(keys).toEqual(expect.arrayContaining(['appearance', 'chat', 'context', 'hotkeys', 'data']))
    expect(keys).not.toContain('provider')
    expect(keys).not.toContain('default-models')
  } finally {
    managed.enabled = false
  }
})
