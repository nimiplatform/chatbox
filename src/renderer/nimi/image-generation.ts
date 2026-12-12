import type { GenerateImageParams } from '@chatbox/core/application/image-generation'
import { getNimiShell } from '@nimiplatform/app-shell'
import { nimiImageSettings } from '@shared/nimi/mode'
import { checkNimiImageInput, isNimiChatConnected, NIMI_IMAGE_SLOT_ID } from '@shared/nimi/model'

// Storage initialization and history lookup also need a live connection.
export function requireImageConnection(interactive: boolean) {
  if (isNimiChatConnected()) return
  if (interactive) getNimiShell()?.openCenter({ section: 'account' })
  throw Object.assign(new Error('Reconnect to Nimi to create an image.'), { name: 'AbortError' })
}

export async function authorizeNimiImage(params: GenerateImageParams, signal: AbortSignal, interactive: boolean) {
  const { model } = params
  if (model.provider !== nimiImageSettings.provider || model.modelId !== nimiImageSettings.model) {
    throw Object.assign(new Error('Start a new image with the model selected in Nimi Center.'), { name: 'AbortError' })
  }
  const result = await checkNimiImageInput()
  signal.throwIfAborted()
  if (typeof result !== 'string') return result
  if (interactive) {
    getNimiShell()?.openCenter(result === 'connection'
      ? { section: 'account' }
      : { section: 'models', slotId: NIMI_IMAGE_SLOT_ID })
  }
  // The service only treats AbortError as a cancellation before creating or resetting a record.
  throw Object.assign(new Error(result === 'connection'
    ? 'Reconnect to Nimi to create an image.'
    : 'Choose an image model in Nimi Center.'), { name: 'AbortError' })
}
