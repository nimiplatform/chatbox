import { getNimiShell, type NimiShellEvents } from '@nimiplatform/app-shell'
import { NIMI_IMAGE_SLOT_ID } from '@shared/nimi/model'
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

function subscribeImageModel(update: () => void) {
  const shell = getNimiShell()
  const changed = (event: NimiShellEvents['nimi:slot-change']) => {
    if (event.detail.slotId === NIMI_IMAGE_SLOT_ID) update()
  }
  shell?.addEventListener('nimi:slot-change', changed)
  shell?.addEventListener('nimi:scope-change', update)
  return () => {
    shell?.removeEventListener('nimi:slot-change', changed)
    shell?.removeEventListener('nimi:scope-change', update)
  }
}

export function NimiImageModelButton() {
  const { t } = useTranslation()
  const shell = getNimiShell()
  const name = useSyncExternalStore(subscribeImageModel, () =>
    shell?.scope ? shell.getSlotState(NIMI_IMAGE_SLOT_ID)?.modelName : undefined
  )
  const label = name || t('Select Model') || undefined
  return (
    <button
      type="button"
      className="min-w-0 max-w-[120px] cursor-pointer truncate rounded-lg px-2 py-1 text-sm text-[var(--chatbox-tint-secondary)] hover:bg-[var(--chatbox-background-tertiary)]"
      title={label}
      onClick={() => shell?.openCenter(shell.scope && !shell.scope.signal.aborted
        ? { section: 'models', slotId: NIMI_IMAGE_SLOT_ID }
        : { section: 'account' })}
    >
      {label}
    </button>
  )
}
