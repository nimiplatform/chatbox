// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { createMockNimiScope, type MockNimiStorageBackend } from './mock-nimi-storage'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function openDocument(backend?: MockNimiStorageBackend) {
  vi.resetModules()
  vi.stubGlobal('__NIMI_APP_WEB_CONFIG__', backend ? {} : undefined)
  const owner = await import('@shared/nimi/workspace-storage')
  if (backend) {
    expect(owner.enterNimiWorkspace(backend.scope, backend.scope)).toBe(true)
  }
  await import('@/platform')
  const { default: WebPlatform } = await import('@/platform/web_platform')
  const { safeStorage } = await import('@/stores/safeStorage')
  const platform = new WebPlatform()
  return { sessions: platform.getSessionMetaStorage(), safeStorage, owner }
}

it('keeps non-Nimi data and two Nimi accounts separate, and reopens the first account’s records without relying on accountId', async () => {
  const id = 'shared-session-id'
  const create = async (space: Awaited<ReturnType<typeof openDocument>>, name: string) => {
    await space.sessions.create({ id, name, sortOrder: 0, createdAt: 1 })
    await space.safeStorage.setItem('test-draft', { state: name })
  }

  const aliceBackend = createMockNimiScope('view-alice')
  const bobBackend = createMockNimiScope('view-bob')

  const legacy = await openDocument()
  await create(legacy, 'unassigned history')

  const alice = await openDocument(aliceBackend)
  expect(await alice.sessions.getById(id)).toBeNull()
  expect(await alice.safeStorage.getItem('test-draft')).toBeNull()
  await create(alice, 'Alice history')

  alice.owner.retireNimiWorkspace()
  expect(() => alice.owner.storageName('test-draft')).toThrow(/Sign in/)
  expect(alice.owner.enterNimiWorkspace(bobBackend.scope, bobBackend.scope)).toBe(false)

  const bob = await openDocument(bobBackend)
  expect(await bob.sessions.getById(id)).toBeNull()
  expect(await bob.safeStorage.getItem('test-draft')).toBeNull()
  await create(bob, 'Bob history')

  const returned = await openDocument(aliceBackend)
  expect((await returned.sessions.getById(id))?.name).toBe('Alice history')
  expect((await returned.safeStorage.getItem('test-draft'))?.state).toBe('Alice history')

  const original = await openDocument()
  expect((await original.sessions.getById(id))?.name).toBe('unassigned history')
})
