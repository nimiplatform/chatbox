import type { GenerateImageParams } from '@chatbox/core/application/image-generation'
import { getNimiShell, requireNimiRuntime } from '@nimiplatform/app-shell'
import { nimiImageSettings } from '@shared/nimi/mode'
import { checkNimiImageInput, isNimiChatConnected, NIMI_IMAGE_SLOT_ID } from '@shared/nimi/model'

// Storage initialization and history lookup also need a live connection.
export async function requireImageConnection(interactive: boolean): Promise<void> {
  if (isNimiChatConnected()) return
  const runtime = await requireNimiRuntime({
    feature: 'Image Creator',
    action: 'storage',
    silent: !interactive,
  })
  if (runtime.ok && isNimiChatConnected()) return
  throw Object.assign(new Error('Reconnect to Nimi to create an image.'), { name: 'AbortError' })
}

export async function authorizeNimiImage(params: GenerateImageParams, signal: AbortSignal, interactive: boolean) {
  const { model } = params
  if (model.provider !== nimiImageSettings.provider || model.modelId !== nimiImageSettings.model) {
    throw Object.assign(new Error('Start a new image with the model selected in Nimi Center.'), { name: 'AbortError' })
  }
  const runtime = await requireNimiRuntime({
    feature: 'Image Creator',
    action: 'ai',
    slotId: NIMI_IMAGE_SLOT_ID,
    silent: !interactive,
    signal,
  })
  signal.throwIfAborted()
  if (!runtime.ok) {
    throw Object.assign(
      new Error(
        runtime.reason === 'slot-unconfigured' || runtime.reason === 'slot-blocked'
          ? 'Choose an image model in Nimi Center.'
          : 'Reconnect to Nimi to create an image.'
      ),
      { name: 'AbortError' }
    )
  }
  const result = await checkNimiImageInput()
  signal.throwIfAborted()
  if (typeof result !== 'string') return result
  if (interactive) {
    getNimiShell()?.openCenter(
      result === 'connection'
        ? { section: 'account', prompt: { feature: 'Image Creator', action: 'ai', slotId: NIMI_IMAGE_SLOT_ID } }
        : {
            section: 'models',
            slotId: NIMI_IMAGE_SLOT_ID,
            prompt: { feature: 'Image Creator', action: 'ai', slotId: NIMI_IMAGE_SLOT_ID },
          }
    )
  }
  // The service only treats AbortError as a cancellation before creating or resetting a record.
  throw Object.assign(
    new Error(
      result === 'connection' ? 'Reconnect to Nimi to create an image.' : 'Choose an image model in Nimi Center.'
    ),
    { name: 'AbortError' }
  )
}
