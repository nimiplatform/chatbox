// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { webcrypto } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function openDocument(account?: string) {
  vi.resetModules()
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('__NIMI_APP_WEB_CONFIG__', account ? {} : undefined)
  const owner = await import('@shared/nimi/workspace-storage')
  if (account) expect(owner.enterWorkspace(await owner.accountNamespace('production', account))).toBe(true)
  const { IndexedDBSessionMetaStorage } = await import('@/storage/SessionMetaStorage')
  const { safeStorage } = await import('@/stores/safeStorage')
  return { sessions: new IndexedDBSessionMetaStorage(), safeStorage, owner }
}

it('keeps unassigned data and two users separate, and reopens the first user’s records', async () => {
  const id = 'shared-session-id'
  const create = async (space: Awaited<ReturnType<typeof openDocument>>, name: string) => {
    await space.sessions.create({ id, name, sortOrder: 0, createdAt: 1 })
    await space.safeStorage.setItem('test-draft', { state: name })
  }
  const legacy = await openDocument()
  await create(legacy, 'unassigned history')
  const alice = await openDocument('alice')
  expect(await alice.sessions.getById(id)).toBeNull()
  expect(await alice.safeStorage.getItem('test-draft')).toBeNull()
  await create(alice, 'Alice history')
  alice.owner.retireWorkspace()
  expect(() => alice.owner.storageName('test-draft')).toThrow(/Sign in/)
  expect(alice.owner.enterWorkspace(await alice.owner.accountNamespace('production', 'bob'))).toBe(false)

  const bob = await openDocument('bob')
  expect(await bob.sessions.getById(id)).toBeNull()
  expect(await bob.safeStorage.getItem('test-draft')).toBeNull()
  await create(bob, 'Bob history')
  const returned = await openDocument('alice')
  expect((await returned.sessions.getById(id))?.name).toBe('Alice history')
  expect((await returned.safeStorage.getItem('test-draft'))?.state).toBe('Alice history')
  const original = await openDocument()
  expect((await original.sessions.getById(id))?.name).toBe('unassigned history')
})
