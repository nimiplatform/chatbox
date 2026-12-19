import type { NimiAppScope } from '@nimiplatform/app-shell'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { newConfigs, settings } from '../defaults'
import { getModel } from '../providers'
import type { ModelDependencies } from '../types/adapters'
import {
  buildNimiImageGenerateSpec,
  checkNimiChatInput,
  checkNimiImageInput,
  getNimiChatScope,
  NIMI_CHAT_SLOT_ID,
  NimiChatModel,
  setNimiChatScope,
} from './model'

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
    expect(model.isSupportVision()).toBe(true)
    expect(resolved).toBe(fakeLanguageModel)
    expect(adapterMocks.createNimiLocalAppVercelLanguageModel).toHaveBeenCalledWith({
      ai,
      slotId: NIMI_CHAT_SLOT_ID,
      executionMode: 'sync',
    })
  })

  it.each([
    { kind: 'local', features: ['input.image'], expected: null },
    { kind: 'external', features: [], expected: 'image' },
    { kind: 'cloud', features: ['input.image'], expected: null },
  ])('checks the selected $kind route before sending a picture', async ({ kind, features, expected }) => {
    const resource =
      kind === 'local'
        ? { oneofKind: 'local', local: { configuredFeatures: features } }
        : { oneofKind: kind, [kind]: { target: { supportedFeatures: features } } }
    const get = vi.fn().mockResolvedValue({
      effectiveSelections: [{ capabilityContract: 'text.generate', state: 'ready', resource }],
    })
    setNimiChatScope({ signal: new AbortController().signal, client: { aiConfig: { get } } } as unknown as NimiAppScope)
    expect(await checkNimiChatInput(true)).toBe(expected)
    expect(get).toHaveBeenCalledWith({ slotId: 'main' })
    expect(await checkNimiChatInput(false)).toBeNull()
  })

  it('keeps a draft when no model is ready or the account changes during selection', async () => {
    const get = vi.fn().mockResolvedValue({ effectiveSelections: [] })
    setNimiChatScope({ signal: new AbortController().signal, client: { aiConfig: { get } } } as unknown as NimiAppScope)
    expect(await checkNimiChatInput(false)).toBe('model')
    get.mockResolvedValueOnce({ effectiveSelections: [{ capabilityContract: 'text.generate', state: 'ready' }] })
    const pending = checkNimiChatInput(false)
    setNimiChatScope(null)
    expect(await pending).toBe('connection')
  })

  it('never treats a ready chat model as an image generator, including during a scope change', async () => {
    const get = vi.fn().mockResolvedValue({ effectiveSelections: [{ capabilityContract: 'text.generate', state: 'ready' }] })
    setNimiChatScope({ signal: new AbortController().signal, client: { aiConfig: { get } } } as unknown as NimiAppScope)
    expect(await checkNimiChatInput(false)).toBeNull()
    expect(await checkNimiImageInput()).toBe('model')
    expect(get).toHaveBeenLastCalledWith({ slotId: 'image' })
    get.mockResolvedValueOnce({ effectiveSelections: [{ capabilityContract: 'image.generate', state: 'ready' }] })
    const pending = checkNimiImageInput()
    setNimiChatScope(null)
    expect(await pending).toBe('connection')
  })

  it('never sends picture requests to a fallback provider', async () => {
    const model = new NimiChatModel(deps)
    await expect(model.paint({ prompt: 'A leaf', num: 1 })).rejects.toThrow(/Connect/)
    expect(deps.request.fetchWithOptions).not.toHaveBeenCalled()
  })

  it('submits image references through the image slot and returns the generated bytes to the existing gallery', async () => {
    const uploadStream = vi.fn(async () => ({ artifactId: 'ref' }))
    const read = vi.fn(async () => ({ bytes: new Uint8Array([9, 8]), mimeType: 'image/png' }))
    const submit = vi.fn(async () => ({ job: { jobId: 'img', status: 'queued' } }))
    const cancel = vi.fn(async () => {})
    const scenarioJobs = {
      submit,
      subscribe: async () => ({
        cancel,
        async *[Symbol.asyncIterator]() {
          yield { job: { status: 'completed' } }
        },
      }),
      get: vi.fn(async () => ({
        job: {
          status: 'completed',
          artifacts: [{ artifactId: 'result', bytes: new Uint8Array(), mimeType: 'image/png' }],
        },
      })),
    }
    const signal = new AbortController().signal
    setNimiChatScope({
      client: {
        ai: { artifacts: { uploadStream, read }, scenarioJobs },
        aiConfig: { get: async () => ({
          revision: '2',
          effectiveSelections: [{
            capabilityContract: 'image.generate', state: 'ready', localLoadoutRevision: '7',
            resource: { oneofKind: 'local', local: { loadoutRef: 'illustration' } },
          }],
        }) },
      },
      signal,
    } as unknown as NimiAppScope)
    const save = vi.fn()
    const request = await checkNimiImageInput()
    if (typeof request === 'string') throw new Error(request)
    const result = await new NimiChatModel(deps, request).paint(
      {
        prompt: 'A leaf',
        num: 1,
        aspectRatio: '3:2',
        images: [{ imageUrl: 'data:image/png;base64,AQID' }],
      },
      undefined,
      save
    )
    expect(uploadStream).toHaveBeenCalledWith({ body: new Uint8Array([1, 2, 3]), mimeType: 'image/png', signal })
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'image-generate',
        aspectRatio: '',
        size: '1024x704',
        quality: '',
        style: '',
        negativePrompt: '',
        n: 1,
        inputs: [{ role: 'reference', ref: { artifactId: 'ref' }, mediaKind: 'image' }],
      }),
      { selection: { slotId: 'image', expectedRevision: '2', expectedLocalLoadoutRef: 'illustration', expectedLocalLoadoutRevision: '7' } }
    )
    expect(read).toHaveBeenCalledWith('result')
    expect(cancel).toHaveBeenCalledOnce()
    expect(result).toEqual(['data:image/png;base64,CQg='])
    expect(save).toHaveBeenCalledExactlyOnceWith(result[0])
  })

  it('adapts image options for default, Local SD, and Cloud Connector profiles', async () => {
    const localSdSelection = {
      capabilityContract: 'image.generate',
      state: 'ready' as const,
      localLoadoutRevision: '3',
      reasons: [],
      resource: {
        oneofKind: 'local' as const,
        local: {
          loadoutRef: 'qwen-image-21-q4',
          label: 'Qwen Image 21 Local · Q4',
          capabilityContract: 'image.generate',
          implementation: { implementationId: 'sdcpp', driverId: 'stable-diffusion', driverDialect: 'sdcpp' },
          implementationSupportedFeatures: [],
          configuredFeatures: [],
          state: 'ready' as const,
          reasons: [],
        },
      },
      capabilityProfile: {
        wireDialect: 'stable-diffusion',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: {
          oneofKind: 'image' as const,
          image: {
            supportedBackgrounds: [],
            supportedControlTypes: [],
            supportedOutputFormats: ['png'],
            supportedSizes: [],
            supportedAspectRatios: [],
            supportsNegativePrompt: true,
            supportsSeed: true,
            supportsStrength: true,
            supportedScales: [],
          },
        },
      },
    }
    const geminiCloudSelection = {
      capabilityContract: 'image.generate',
      state: 'ready' as const,
      reasons: [],
      resource: {
        oneofKind: 'cloud' as const,
        cloud: {
          connector: { connectorRef: 'gemini', label: 'Gemini', provider: 'google', state: 'ready' as const, reasons: [] },
          target: {
            connectorRef: 'gemini',
            label: 'gemini-nano-banana-3',
            capabilityContract: 'image.generate',
            target: { provider: 'google', modelId: 'gemini-nano-banana-3', wireDialect: 'gemini.images', targetSource: 'catalog' as const },
            supportedFeatures: [],
            state: 'ready' as const,
            reasons: [],
          },
        },
      },
      capabilityProfile: {
        wireDialect: 'gemini.images',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: {
          oneofKind: 'image' as const,
          image: {
            supportedBackgrounds: [],
            supportedControlTypes: [],
            supportedOutputFormats: ['png', 'jpeg', 'svg'],
            supportedSizes: ['1K', '2K', '4K', '8K'],
            supportedAspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
            supportsNegativePrompt: false,
            supportsSeed: true,
            supportsStrength: false,
            supportedScales: [],
          },
        },
      },
    }

    // Default call without explicit aspect/style/quality omits them
    expect(buildNimiImageGenerateSpec({ prompt: 'A leaf', n: 1, aspectRatio: 'auto' }, localSdSelection)).toEqual({
      type: 'image-generate',
      prompt: 'A leaf',
      n: 1,
      negativePrompt: '',
      size: '',
      aspectRatio: '',
      quality: '',
      style: '',
    })

    // Local SD: translates aspectRatio to 64-aligned WxH, strips quality/style, falls back outputFormat to png, keeps negativePrompt and empty supportedSizes
    expect(
      buildNimiImageGenerateSpec(
        {
          prompt: 'A skyline',
          aspectRatio: '16:9',
          quality: 'hd',
          style: 'vivid',
          outputFormat: 'webp',
          negativePrompt: 'blurry',
        },
        localSdSelection
      )
    ).toEqual({
      type: 'image-generate',
      prompt: 'A skyline',
      negativePrompt: 'blurry',
      size: '1024x576',
      aspectRatio: '',
      quality: '',
      style: '',
      outputFormat: 'png',
    })
    expect(buildNimiImageGenerateSpec({ prompt: 'A square', size: '768x768' }, localSdSelection)).toMatchObject({
      size: '768x768',
      aspectRatio: '',
    })

    // Cloud Connector: keeps supported aspectRatio and cloud params, omits negativePrompt when unsupported, falls back unsupported format
    expect(
      buildNimiImageGenerateSpec(
        {
          prompt: 'A lighthouse',
          aspectRatio: '16:9',
          size: '2K',
          quality: 'high',
          style: 'natural',
          negativePrompt: 'lowres',
          outputFormat: 'webp',
        },
        geminiCloudSelection
      )
    ).toEqual({
      type: 'image-generate',
      prompt: 'A lighthouse',
      negativePrompt: '',
      size: '2K',
      aspectRatio: '16:9',
      quality: 'high',
      style: 'natural',
      outputFormat: 'png',
    })

    // Cloud model with enumerated WxH sizes and empty supportedAspectRatios picks closest WxH
    expect(
      buildNimiImageGenerateSpec(
        { prompt: 'A poster', aspectRatio: '3:2' },
        {
          ...geminiCloudSelection,
          capabilityProfile: {
            ...geminiCloudSelection.capabilityProfile,
            detail: {
              oneofKind: 'image',
              image: {
                ...geminiCloudSelection.capabilityProfile.detail.image,
                supportedSizes: ['1024x1024', '1536x1024', '1024x1536'],
                supportedAspectRatios: [],
              },
            },
          },
        }
      )
    ).toMatchObject({
      aspectRatio: '',
      size: '1536x1024',
    })

    // End-to-end paint() on Cloud Connector preserves supported aspectRatio
    const submit = vi.fn(async () => ({
      job: {
        jobId: 'cloud-img',
        status: 'completed',
        artifacts: [{ artifactId: 'out', bytes: new Uint8Array([1, 2]), mimeType: 'image/png' }],
      },
    }))
    setNimiChatScope({
      client: {
        ai: { artifacts: { uploadStream: vi.fn(), read: vi.fn() }, scenarioJobs: { submit } },
        aiConfig: { get: async () => ({ revision: '4', effectiveSelections: [geminiCloudSelection] }) },
      },
      signal: new AbortController().signal,
    } as unknown as NimiAppScope)
    const cloudRequest = await checkNimiImageInput()
    if (typeof cloudRequest === 'string') throw new Error(cloudRequest)
    await new NimiChatModel(deps, cloudRequest).paint({ prompt: 'A skyline', num: 1, aspectRatio: '16:9' })
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'image-generate',
        aspectRatio: '16:9',
        size: '',
        negativePrompt: '',
        quality: '',
        style: '',
      }),
      { selection: { slotId: 'image', expectedRevision: '4' } }
    )
  })

  it('stops a job accepted while the original session was being revoked', async () => {
    const controller = new AbortController()
    const cancel = vi.fn(async () => {})
    const submit = vi.fn(async () => {
      controller.abort()
      return { job: { jobId: 'img', status: 'queued' } }
    })
    setNimiChatScope({
      client: { ai: { scenarioJobs: { submit, cancel } } },
      signal: controller.signal,
    } as unknown as NimiAppScope)
    const save = vi.fn()
    const request = { scope: getNimiChatScope(), selection: { slotId: 'image' } }
    await expect(new NimiChatModel(deps, request).paint({ prompt: 'A leaf', num: 1 }, undefined, save)).rejects.toThrow()
    expect(cancel).toHaveBeenCalledExactlyOnceWith('img', expect.any(String))
    expect(save).not.toHaveBeenCalled()
  })
})
