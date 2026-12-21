import { getNimiShell, type NimiShellEvents, requireNimiRuntime } from '@nimiplatform/app-shell'
import { NIMI_CHAT_SLOT_ID, NIMI_IMAGE_SLOT_ID } from '@shared/nimi/model'
import { useCallback, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

function createSlotSubscriber(slotId: string) {
  return (update: () => void) => {
    const shell = getNimiShell()
    const changed = (event: NimiShellEvents['nimi:slot-change']) => {
      if (event.detail.slotId === slotId) update()
    }
    shell?.addEventListener('nimi:slot-change', changed)
    shell?.addEventListener('nimi:scope-change', update)
    return () => {
      shell?.removeEventListener('nimi:slot-change', changed)
      shell?.removeEventListener('nimi:scope-change', update)
    }
  }
}

const subscribeChatModel = createSlotSubscriber(NIMI_CHAT_SLOT_ID)
const subscribeImageModel = createSlotSubscriber(NIMI_IMAGE_SLOT_ID)

function NimiSlotModelButton({
  slotId,
  feature,
  subscribe,
}: {
  slotId: string
  feature: string
  subscribe: (update: () => void) => () => void
}) {
  const { t } = useTranslation()
  const shell = getNimiShell()
  const name = useSyncExternalStore(subscribe, () => (shell?.scope ? shell.getSlotState(slotId)?.modelName : undefined))
  const label = name || t('Select Model') || undefined
  const handleClick = useCallback(() => {
    const current = getNimiShell()
    if (current?.scope && !current.scope.signal.aborted) {
      current.openCenter({ section: 'models', slotId })
      return
    }
    void requireNimiRuntime({ feature, action: 'models', slotId })
  }, [feature, slotId])

  return (
    <button
      type="button"
      className="min-w-0 max-w-[160px] cursor-pointer truncate rounded-lg px-2 py-1 text-sm text-[var(--chatbox-tint-secondary)] hover:bg-[var(--chatbox-background-tertiary)]"
      title={label}
      onClick={handleClick}
    >
      {label}
    </button>
  )
}

export function NimiChatModelButton() {
  const { t } = useTranslation()
  return <NimiSlotModelButton slotId={NIMI_CHAT_SLOT_ID} feature={t('Chat') || 'Chat'} subscribe={subscribeChatModel} />
}

export function NimiImageModelButton() {
  const { t } = useTranslation()
  return (
    <NimiSlotModelButton
      slotId={NIMI_IMAGE_SLOT_ID}
      feature={t('Create Image') || 'Create Image'}
      subscribe={subscribeImageModel}
    />
  )
}
