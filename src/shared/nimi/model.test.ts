import type { NimiAppScope } from '@nimiplatform/app-shell'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { newConfigs, settings } from '../defaults'
import { getModel } from '../providers'
import type { ModelDependencies } from '../types/adapters'
import { getNimiChatScope, NIMI_CHAT_SLOT_ID, NimiChatModel, setNimiChatScope } from './model'

const adapterMocks = vi.hoisted(() => ({
  createNimiLocalAppVercelLanguageModel: vi.fn(),
}))

vi.mock('@nimiplatform/sdk-adapter-vercel-ai', () => ({
  createNimiLocalAppVercelLanguageModel: adapterMocks.createNimiLocalAppVercelLanguageModel,
}))

vi.mock('./mode', () => ({
  isNimiManaged: true,
  nimiChatSettings: { provider: 'nimi', modelId: 'text.generate' },
}))

describe('managed Chatbox model routing', () => {
  const deps = { request: { fetchWithOptions: vi.fn(), apiRequest: vi.fn() } } as unknown as ModelDependencies
  afterEach(() => {
    setNimiChatScope(null)
    adapterMocks.createNimiLocalAppVercelLanguageModel.mockReset()
  })

  it('does not use existing provider keys from a standalone conversation', () => {
    expect(() => getModel({ provider: 'openai', modelId: 'stored' }, settings(), newConfigs(), deps)).toThrow(
      /Standalone providers/
    )
    expect(deps.request.fetchWithOptions).not.toHaveBeenCalled()
  })

  it('requires a connected, live Nimi session for generation', async () => {
    const model = getModel({ provider: 'nimi', modelId: 'text.generate' }, settings(), newConfigs(), deps)
    expect(model).toBeInstanceOf(NimiChatModel)
    const first = model.chatStream([], {})
    await expect(first.next()).rejects.toThrow(/Connect to Nimi/)
    const state = new AbortController()
    setNimiChatScope({ signal: state.signal } as NimiAppScope)
    state.abort(new Error('session revoked'))
    expect(() => getNimiChatScope()).toThrow('session revoked')
  })

  it('binds text generation requests to the declared main AI slot', () => {
    const ai = { text: {}, scenario: { execute: vi.fn() } }
    const fakeLanguageModel = { specificationVersion: 'v4', provider: 'nimi', modelId: 'main' }
    adapterMocks.createNimiLocalAppVercelLanguageModel.mockReturnValue(fakeLanguageModel)
    const state = new AbortController()
    setNimiChatScope({
      client: { ai },
      signal: state.signal,
      viewKey: 'connection-1',
    } as unknown as NimiAppScope)

    const model = new NimiChatModel(deps)
    const resolved = (model as unknown as { getChatModel(): unknown }).getChatModel()
    expect(resolved).toBe(fakeLanguageModel)
    expect(adapterMocks.createNimiLocalAppVercelLanguageModel).toHaveBeenCalledWith({
      ai,
      slotId: NIMI_CHAT_SLOT_ID,
      executionMode: 'sync',
    })
  })

  it('never sends picture requests to a fallback provider', async () => {
    const model = new NimiChatModel(deps)
    await expect(model.paint()).rejects.toThrow('standalone Chatbox')
    expect(deps.request.fetchWithOptions).not.toHaveBeenCalled()
  })
})
