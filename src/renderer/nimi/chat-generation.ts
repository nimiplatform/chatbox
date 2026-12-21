import type { SessionHeader } from '@chatbox/core/ports'
import { getNimiShell, requireNimiRuntime } from '@nimiplatform/app-shell'
import { chatSetupNeeded } from '@shared/nimi/mode'
import { checkNimiChatInput, isNimiChatConnected, NIMI_CHAT_SLOT_ID } from '@shared/nimi/model'
import type { Message } from '@shared/types'
import { rendererApplication } from '@/app/renderer-application'
import i18n from '@/i18n'
import { getSessionSettings } from '@/stores/session/session-settings'
import { getSessionWebBrowsing } from '@/stores/session/utils'
import * as toastActions from '@/stores/toastActions'
import { uiStore } from '@/stores/uiStore'

function chatFeatureLabel(): string {
  return i18n.t('Chat') || 'Chat'
}

export async function hasNimiChatConnection(): Promise<boolean> {
  if (isNimiChatConnected()) return true
  const runtime = await requireNimiRuntime({ feature: chatFeatureLabel(), action: 'storage' })
  return runtime.ok && isNimiChatConnected()
}

type ReplyTarget =
  | { action: 'regenerate' | 'reply-below' | 'retry-tool'; session: SessionHeader }
  | { action: 'save-and-resend'; edit: Message }

export async function canGenerateNimiReply(sessionId: string, targetMessageId: string, target: ReplyTarget) {
  const settings = await getSessionSettings(sessionId, 'session' in target ? target.session : undefined)
  const setup = chatSetupNeeded(
    settings.provider && settings.modelId ? { provider: settings.provider, modelId: settings.modelId } : undefined,
    settings.agentMode?.value === 'on',
    Boolean(uiStore.getState().sessionKnowledgeBaseMap[sessionId] || getSessionWebBrowsing(sessionId, settings.provider))
  )
  if (setup) {
    toastActions.add(
      i18n.t(
        setup === 'model'
          ? 'This conversation used a different model connection.'
          : setup === 'work'
            ? 'Work Mode needs the standalone app. Your conversation stays here.'
            : 'Web or knowledge base search is enabled but unavailable here.'
      )
    )
    return false
  }
  // A full retry replaces the target. A reply below or a resumed tool step retains it.
  const context = await rendererApplication.sessions.getSessionContextSource({
    sessionId,
    targetMessageId,
    includeTarget: target.action === 'reply-below' || target.action === 'retry-tool',
    reserveCurrentInput: target.action === 'save-and-resend',
    maxContextMessageCount: settings.maxContextMessageCount,
  })
  if (!context) return false

  const chatFeature = chatFeatureLabel()
  const runtime = await requireNimiRuntime({
    feature: chatFeature,
    action: 'ai',
    slotId: NIMI_CHAT_SLOT_ID,
  })
  if (!runtime.ok) return false

  const hasPicture = (message: Message) => message.contentParts.some((part) => part.type === 'image' && !part.ocrResult)
  const issue = await checkNimiChatInput(
    context.candidateMessages.some(hasPicture) || ('edit' in target && hasPicture(target.edit))
  )
  if (!issue) return true
  if (issue === 'image') {
    toastActions.add(i18n.t('Choose a chat model that accepts images. Your draft is saved.'))
    getNimiShell()?.openCenter({
      section: 'models',
      slotId: NIMI_CHAT_SLOT_ID,
      prompt: { feature: chatFeature, action: 'models', slotId: NIMI_CHAT_SLOT_ID },
    })
    return false
  }
  if (issue === 'connection') {
    await requireNimiRuntime({ feature: chatFeature, action: 'ai', slotId: NIMI_CHAT_SLOT_ID })
  } else {
    getNimiShell()?.openCenter({
      section: 'models',
      slotId: NIMI_CHAT_SLOT_ID,
      prompt: { feature: chatFeature, action: 'ai', slotId: NIMI_CHAT_SLOT_ID },
    })
  }
  return false
}
