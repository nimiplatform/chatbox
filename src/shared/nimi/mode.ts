declare const __CHATBOX_NIMI__: boolean

/** Only the supervised desktop and registered Web builds use this carrier. */
export const isNimiManaged = typeof __CHATBOX_NIMI__ !== 'undefined' && __CHATBOX_NIMI__
export const nimiChatSettings = { provider: 'nimi', modelId: 'text.generate' } as const
export const nimiImageSettings = { provider: nimiChatSettings.provider, model: 'image.generate' } as const
export const nimiAppId = 'io.github.nimiplatform.chatbox'

/** A restored conversation may name features that are absent in the hosted editor. */
export function chatSetupNeeded(
  model: { provider: string; modelId: string } | undefined,
  workMode: boolean,
  search: boolean
) {
  if (workMode) return 'work'
  if (model?.provider !== nimiChatSettings.provider || model.modelId !== nimiChatSettings.modelId) return 'model'
  if (search) return 'search'
  return null
}
