// @vitest-environment jsdom
import { ImageGenerationService, type GenerateImageParams } from '@chatbox/core/application/image-generation'
import type { NimiAppScope } from '@nimiplatform/app-shell'
import { setNimiChatScope } from '@shared/nimi/model'
import { nimiImageSettings } from '@shared/nimi/mode'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authorizeNimiImage, requireImageConnection } from './image-generation'
import { createMockNimiScope } from './mock-nimi-storage'
import { NimiImageGenerationStorage } from './nimi-storage'

const openCenter = vi.hoisted(() => vi.fn())
vi.mock('@nimiplatform/app-shell', () => ({ getNimiShell: () => ({ openCenter }) }))

const request: GenerateImageParams = {
  prompt: 'A blue bird',
  referenceImages: ['reference'],
  model: { provider: nimiImageSettings.provider, modelId: nimiImageSettings.model },
}

function fixture() {
  const { scope } = createMockNimiScope('image-editor')
  const get = vi.fn().mockResolvedValue({ effectiveSelections: [] })
  setNimiChatScope({ ...scope, client: { ...scope.client, aiConfig: { get } } } as unknown as NimiAppScope)
  const storage = new NimiImageGenerationStorage(() => scope)
  const paint = vi.fn().mockResolvedValue(['data:image/png;base64,AQID'])
  const service = new ImageGenerationService({
    storage,
    blobStorage: { get: vi.fn(), set: vi.fn(async () => {}), remove: vi.fn(), keys: vi.fn(async () => []) },
    asyncClient: { submit: vi.fn(), poll: vi.fn() },
    createModel: async () => ({ paint }),
    resolveReferenceImage: async () => 'data:image/png;base64,AAAA',
    createImageKey: (id) => `picture:generated:${id}`,
    authorizeRequest: async (...args) => { await authorizeNimiImage(...args) },
  })
  return { get, storage, service, paint }
}

describe('managed image creation before committing a draft or retry', () => {
  afterEach(() => {
    setNimiChatScope(null)
    openCenter.mockClear()
  })

  it.each([
    { kind: 'draft with a reference', keys: ['reference'] },
    { kind: 'quick prompt', keys: [] },
  ])('preserves the $kind until one confirmed submission', async ({ keys }) => {
    const { get, storage, service, paint } = fixture()
    const onRecordCreated = vi.fn()
    const params = { ...request, referenceImages: keys }
    await expect(service.start(params, { interactive: true, onRecordCreated })).rejects.toMatchObject({ name: 'AbortError' })
    expect(get).toHaveBeenCalledWith({ slotId: 'image' })
    expect(openCenter.mock.calls).toEqual([[{ section: 'models', slotId: 'image' }]])
    expect(await storage.getTotal()).toBe(0)
    expect(onRecordCreated).not.toHaveBeenCalled()
    expect(paint).not.toHaveBeenCalled()

    get.mockResolvedValue({ revision: '3', effectiveSelections: [{ capabilityContract: 'image.generate', state: 'ready' }] })
    const handle = await service.start(params, { interactive: true, onRecordCreated })
    await expect(handle.completion).resolves.toMatchObject({ status: 'done', prompt: request.prompt, referenceImages: keys })
    expect(await storage.getTotal()).toBe(1)
    expect(onRecordCreated).toHaveBeenCalledOnce()
    expect(paint).toHaveBeenCalledOnce()
  })

  it('keeps the previous error and images intact when retry has no configured model', async () => {
    const { storage, service, paint } = fixture()
    await storage.create({
      ...request, id: 'previous', createdAt: 10, error: 'Stopped', status: 'error', generatedImages: ['picture:previous'],
    })
    const previous = await storage.getById('previous')
    await expect(service.retry('previous', { interactive: true })).rejects.toMatchObject({ name: 'AbortError' })
    expect(await storage.getById('previous')).toEqual(previous)
    expect(paint).not.toHaveBeenCalled()
    expect(openCenter).toHaveBeenCalledWith({ section: 'models', slotId: 'image' })
  })

  it('opens account before offline storage access and never opens UI for a background caller', () => {
    expect(() => requireImageConnection(false)).toThrow(/Reconnect/)
    expect(openCenter).not.toHaveBeenCalled()
    expect(() => requireImageConnection(true)).toThrow(/Reconnect/)
    expect(openCenter.mock.calls).toEqual([[{ section: 'account' }]])
  })
})
