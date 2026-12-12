// @vitest-environment jsdom
import { act, fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { NimiImageModelButton } from './NimiImageModelButton'

const host = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('@nimiplatform/app-shell', () => ({ getNimiShell: () => host.current }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

it('updates only the image choice and asks for reconnection without leaving the draft', () => {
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
      act(() => { shell.dispatchEvent(new CustomEvent('nimi:slot-change', { detail: { slotId } })) })
    }
    change('main')
    expect(button.textContent).toBe('Select Model')
    change('image')
    expect(view.getByRole('button', { name: 'Watercolor' })).toBe(button)
    shell.scope = null
    act(() => { shell.dispatchEvent(new Event('nimi:scope-change')) })
    fireEvent.click(button)
    expect(openCenter).toHaveBeenLastCalledWith({ section: 'account' })
  } finally {
    view.unmount()
  }
})
