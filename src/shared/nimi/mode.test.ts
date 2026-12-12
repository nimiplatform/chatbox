import { expect, it } from 'vitest'
import { chatSetupNeeded, nimiChatSettings } from './mode'

it('does not silently switch a restored conversation or discard search settings', () => {
  const imported = { provider: 'previous', modelId: 'old' }
  expect(chatSetupNeeded(imported, true, true)).toBe('work')
  expect(chatSetupNeeded(imported, false, true)).toBe('model')
  expect(chatSetupNeeded(undefined, false, false)).toBe('model')
  expect(chatSetupNeeded(nimiChatSettings, false, true)).toBe('search')
  expect(chatSetupNeeded(nimiChatSettings, false, false)).toBeNull()
  expect(imported).toEqual({ provider: 'previous', modelId: 'old' })
})
