import type { NimiAppScope } from '@nimiplatform/app-shell'
import { createNimiLocalAppVercelLanguageModel } from '@nimiplatform/sdk-adapter-vercel-ai'
import AbstractAISDKModel from '../models/abstract-ai-sdk'
import type { ModelDependencies } from '../types/adapters'
import { nimiChatSettings } from './mode'

export const NIMI_CHAT_SLOT_ID = 'main' as const

let scope: NimiAppScope | null = null

export function setNimiChatScope(next: NimiAppScope | null) {
  scope = next
}

export function isNimiChatConnected() {
  return scope !== null && !scope.signal.aborted
}

export function getNimiChatScope() {
  if (!scope) throw new Error('Connect to Nimi Home to send a message.')
  scope.signal.throwIfAborted()
  return scope
}

export class NimiChatModel extends AbstractAISDKModel {
  override name = 'Nimi'
  constructor(dependencies: ModelDependencies) {
    super(
      { model: { modelId: nimiChatSettings.modelId, providerId: nimiChatSettings.provider, type: 'chat' } },
      dependencies
    )
  }

  protected override getChatModel() {
    const current = getNimiChatScope()
    return createNimiLocalAppVercelLanguageModel({
      ai: current.client.ai,
      slotId: NIMI_CHAT_SLOT_ID,
      executionMode: 'sync',
    })
  }

  protected override getProvider() {
    return { languageModel: () => this.getChatModel() }
  }

  override async paint(): Promise<string[]> {
    throw new Error('Image generation is available in standalone Chatbox. This connection supports text conversations.')
  }
}
