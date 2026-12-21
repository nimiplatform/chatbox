// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NimiChatModelButton, NimiImageModelButton } from './NimiImageModelButton'

const { host, requireNimiRuntime } = vi.hoisted(() => ({
  host: { current: null as unknown },
  requireNimiRuntime: vi.fn(),
}))
vi.mock('@nimiplatform/app-shell', () => ({
  getNimiShell: () => host.current,
  requireNimiRuntime,
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  host.current = null
  requireNimiRuntime.mockReset()
})

it('updates only the image choice and requests runtime on demand when disconnected', () => {
  const openCenter = vi.fn()
  const shell = Object.assign(new EventTarget(), {
    scope: { signal: new AbortController().signal } as { signal: AbortSignal } | null,
    getSlotState: vi.fn().mockReturnValue(null),
    openCenter,
  })
  host.current = shell
  const view = render(<NimiImageModelButton />)
  try {
    const button = view.getByRole('button', { name: 'Select Model' })
    fireEvent.click(button)
    expect(openCenter).toHaveBeenLastCalledWith({ section: 'models', slotId: 'image' })
    shell.getSlotState.mockReturnValue({ modelName: 'Watercolor' })
    const change = (slotId: string) => {
      act(() => {
        shell.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId } }))
      })
    }
    change('main')
    expect(button.textContent).toBe('Select Model')
    change('image')
    expect(view.getByRole('button', { name: 'Watercolor' })).toBe(button)
    shell.scope = null
    act(() => {
      shell.dispatchEvent(new Event('nimi:scope-change'))
    })
    fireEvent.click(button)
    expect(requireNimiRuntime).toHaveBeenLastCalledWith({
      feature: 'Create Image',
      action: 'models',
      slotId: 'image',
    })
  } finally {
    view.unmount()
  }
})

it('renders the chat model picker for the main slot and opens Nimi Center cleanly', () => {
  const openCenter = vi.fn()
  const shell = Object.assign(new EventTarget(), {
    scope: { signal: new AbortController().signal } as { signal: AbortSignal } | null,
    getSlotState: vi.fn((slotId: string) => (slotId === 'main' ? { modelName: 'Local Qwen' } : null)),
    openCenter,
  })
  host.current = shell
  const view = render(<NimiChatModelButton />)
  try {
    const button = view.getByRole('button', { name: 'Local Qwen' })
    fireEvent.click(button)
    expect(openCenter).toHaveBeenLastCalledWith({ section: 'models', slotId: 'main' })
    shell.scope = null
    act(() => {
      shell.dispatchEvent(new Event('nimi:scope-change'))
    })
    fireEvent.click(button)
    expect(requireNimiRuntime).toHaveBeenLastCalledWith({
      feature: 'Chat',
      action: 'models',
      slotId: 'main',
    })
  } finally {
    view.unmount()
  }
})
