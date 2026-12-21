// @vitest-environment jsdom
import { type GenerateImageParams, ImageGenerationService } from '@chatbox/core/application/image-generation'
import type { NimiAppScope, NimiRequireRuntimeOptions, NimiRequireRuntimeResult } from '@nimiplatform/app-shell'
import { nimiImageSettings } from '@shared/nimi/mode'
import { setNimiChatScope } from '@shared/nimi/model'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authorizeNimiImage, requireImageConnection } from './image-generation'
import { createMockNimiScope } from './mock-nimi-storage'
import { NimiImageGenerationStorage } from './nimi-storage'

const { openCenter, requireNimiRuntime } = vi.hoisted(() => ({
  openCenter: vi.fn(),
  requireNimiRuntime: vi.fn<(options?: NimiRequireRuntimeOptions) => Promise<NimiRequireRuntimeResult>>(),
}))
vi.mock('@nimiplatform/app-shell', () => ({
  getNimiShell: () => ({ openCenter }),
  requireNimiRuntime,
}))

const request: GenerateImageParams = {
  prompt: 'A blue bird',
  referenceImages: ['reference'],
  model: { provider: nimiImageSettings.provider, modelId: nimiImageSettings.model },
}

function fixture() {
  const { scope } = createMockNimiScope('image-editor')
  const get = vi.fn().mockResolvedValue({ effectiveSelections: [] })
  const fullScope = { ...scope, client: { ...scope.client, aiConfig: { get } } } as unknown as NimiAppScope
  setNimiChatScope(fullScope)
  requireNimiRuntime.mockResolvedValue({ ok: true, scope: fullScope })
  const storage = new NimiImageGenerationStorage(() => scope)
  const paint = vi.fn().mockResolvedValue(['data:image/png;base64,AQID'])
  const service = new ImageGenerationService({
    storage,
    blobStorage: { get: vi.fn(), set: vi.fn(async () => {}), remove: vi.fn(), keys: vi.fn(async () => []) },
    asyncClient: { submit: vi.fn(), poll: vi.fn() },
    createModel: async () => ({ paint }),
    resolveReferenceImage: async () => 'data:image/png;base64,AAAA',
    createImageKey: (id) => `picture:generated:${id}`,
    authorizeRequest: async (...args) => {
      await authorizeNimiImage(...args)
    },
  })
  return { get, storage, service, paint, fullScope }
}

describe('managed image creation before committing a draft or retry', () => {
  afterEach(() => {
    setNimiChatScope(null)
    openCenter.mockClear()
    requireNimiRuntime.mockReset()
  })

  it.each([
    { kind: 'draft with a reference', keys: ['reference'] },
    { kind: 'quick prompt', keys: [] },
  ])('preserves the $kind until one confirmed submission', async ({ keys }) => {
    const { get, storage, service, paint } = fixture()
    const onRecordCreated = vi.fn()
    const params = { ...request, referenceImages: keys }
    requireNimiRuntime.mockResolvedValueOnce({
      ok: false,
      reason: 'slot-unconfigured',
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
      prompted: true,
      slotId: 'image',
    })
    await expect(service.start(params, { interactive: true, onRecordCreated })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(requireNimiRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: 'Image Creator',
        action: 'ai',
        slotId: 'image',
        silent: false,
      })
    )
    expect(await storage.getTotal()).toBe(0)
    expect(onRecordCreated).not.toHaveBeenCalled()
    expect(paint).not.toHaveBeenCalled()

    get.mockResolvedValue({
      revision: '3',
      effectiveSelections: [{ capabilityContract: 'image.generate', state: 'ready' }],
    })
    const handle = await service.start(params, { interactive: true, onRecordCreated })
    await expect(handle.completion).resolves.toMatchObject({
      status: 'done',
      prompt: request.prompt,
      referenceImages: keys,
    })
    expect(await storage.getTotal()).toBe(1)
    expect(onRecordCreated).toHaveBeenCalledOnce()
    expect(paint).toHaveBeenCalledOnce()
  })

  it('keeps the previous error and images intact when retry has no configured model', async () => {
    const { storage, service, paint } = fixture()
    await storage.create({
      ...request,
      id: 'previous',
      createdAt: 10,
      error: 'Stopped',
      status: 'error',
      generatedImages: ['picture:previous'],
    })
    const previous = await storage.getById('previous')
    await expect(service.retry('previous', { interactive: true })).rejects.toMatchObject({ name: 'AbortError' })
    expect(await storage.getById('previous')).toEqual(previous)
    expect(paint).not.toHaveBeenCalled()
    expect(openCenter).toHaveBeenCalledWith({
      section: 'models',
      slotId: 'image',
      prompt: { feature: 'Image Creator', action: 'ai', slotId: 'image' },
    })
  })

  it('gates offline storage access via requireNimiRuntime and stays silent for background callers', async () => {
    requireNimiRuntime.mockResolvedValue({
      ok: false,
      reason: 'disconnected',
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
      prompted: false,
    })
    await expect(requireImageConnection(false)).rejects.toThrow(/Reconnect/)
    expect(requireNimiRuntime).toHaveBeenLastCalledWith({
      feature: 'Image Creator',
      action: 'storage',
      silent: true,
    })
    await expect(requireImageConnection(true)).rejects.toThrow(/Reconnect/)
    expect(requireNimiRuntime).toHaveBeenLastCalledWith({
      feature: 'Image Creator',
      action: 'storage',
      silent: false,
    })
  })
})
