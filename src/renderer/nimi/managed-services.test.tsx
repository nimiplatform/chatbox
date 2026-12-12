// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useMyCopilots, useRemoteCopilotsByCursor, useRemoteCopilotTags } from '@/hooks/useCopilots'
import useVersion from '@/hooks/useVersion'
import { trackingEvent } from '@/packages/event'
import * as remote from '@/packages/remote'
import platform from '@/platform'
import { initSentry } from '@/setup/sentry_init'
import { trackEvent } from '@/utils/track'

vi.mock('@shared/nimi/mode', () => ({ isNimiManaged: true }))
vi.mock('@/variables', () => ({
  CHATBOX_BUILD_PLATFORM: 'web',
  CHATBOX_BUILD_CHANNEL: 'unknown',
  CHATBOX_BUILD_VERSION: '1.2.3',
}))
vi.mock('@/packages/remote', () => ({
  listCopilotsByCursor: vi.fn(),
  listCopilotTags: vi.fn(),
  checkNeedUpdate: vi.fn(),
}))
vi.mock('@/platform', () => ({
  default: { trackingEvent: vi.fn(), getConfig: vi.fn(), getSettings: vi.fn(), getVersion: vi.fn() },
}))
vi.mock('@/stores/settingsStore', () => ({
  useLanguage: () => 'en',
  initSettingsStore: async () => ({ allowReportingAndTracking: true }),
  settingsStore: { getState: () => ({ allowReportingAndTracking: true }), subscribe: vi.fn() },
}))
vi.mock('@/stores/atoms', async () => ({ remoteConfigAtom: (await import('jotai')).atom({}) }))
vi.mock('@/stores/copilotStore', async () => ({
  myCopilotsAtom: (await import('jotai')).atom([{ id: 'local' }, { id: 'pinned', starred: true }]),
}))

describe('managed Chatbox', () => {
  it('keeps local assistants and search terms on this workspace', () => {
    const client = new QueryClient()
    const { result, unmount } = renderHook(
      () => ({
        saved: useMyCopilots().copilots,
        featured: useRemoteCopilotsByCursor({ search: 'private project' }).copilots,
        tags: useRemoteCopilotTags().tags,
      }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    )

    expect(result.current.saved.map((assistant) => assistant.id)).toEqual(['pinned', 'local'])
    expect(result.current.featured).toEqual([])
    expect(result.current.tags).toEqual([])
    expect(remote.listCopilotsByCursor).not.toHaveBeenCalled()
    expect(remote.listCopilotTags).not.toHaveBeenCalled()
    unmount()
    client.clear()
  })

  it('uses the installed version without requesting a standalone update or reading the device ID', () => {
    const { result, unmount } = renderHook(() => useVersion())
    expect(result.current.version).toBe('1.2.3')
    expect(platform.getConfig).not.toHaveBeenCalled()
    expect(remote.checkNeedUpdate).not.toHaveBeenCalled()
    unmount()
  })

  it('does not re-enable diagnostics or usage tracking from standalone preferences', async () => {
    const analytics = vi.fn()
    window.plausible = analytics
    try {
      expect(await initSentry()).toBe(false)
      trackingEvent('app_open')
      trackEvent('generate')
      expect(platform.trackingEvent).not.toHaveBeenCalled()
      expect(analytics).not.toHaveBeenCalled()
    } finally {
      delete window.plausible
    }
  })
})
