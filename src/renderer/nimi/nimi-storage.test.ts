// @vitest-environment jsdom
import type { SessionRowSnapshot } from '@chatbox/core/ports'
import type { ImageGeneration, Message, SessionMetaRecord } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMockNimiScope, type MockNimiStorageBackend } from './mock-nimi-storage'
import {
  NimiImageGenerationStorage,
  NimiRuntimeBlobStorage,
  NimiRuntimeKVStorage,
  NimiSessionMetaStorage,
  NimiSessionRowStore,
} from './nimi-storage'

function makeMessage(id: string, role: 'user' | 'assistant', text: string): Message {
  return {
    id,
    role,
    contentParts: [{ type: 'text', text }],
    timestamp: 1717243200000,
  }
}

function makeRowSnapshot(sessionId: string, text: string, revision = 1): SessionRowSnapshot {
  const threadId = `thread-${sessionId}`
  const messageId = `msg-${sessionId}-${revision}`
  const msg = makeMessage(messageId, 'user', text)
  return {
    revision,
    record: {
      id: sessionId,
      name: `Chat ${sessionId}`,
      type: 'chat',
      activeThreadId: threadId,
      storageFormat: 'rows',
      rowFormatVersion: 3,
      rowAuthority: 1,
    },
    rows: {
      sessionId,
      threads: [
        {
          sessionId,
          threadId,
          threadOrder: -1,
          name: 'Main',
          createdAt: 1000,
          rootMessageId: messageId,
          activeLeafMessageId: messageId,
          compactionPoints: [],
        },
      ],
      messages: [
        {
          sessionId,
          threadId,
          messageId,
          parentMessageId: null,
          activeChildId: null,
          siblingOrder: 0,
          kind: 'message',
          status: 'settled',
          createdAt: 1000,
          updatedAt: 1000,
          branchId: null,
          message: msg,
        },
      ],
    },
  }
}

describe('Chatbox Nimi Runtime-mediated storage adapters', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('opens a fresh protected desktop store while surfacing other read failures', async () => {
    const { scope } = createMockNimiScope('desktop-first-run')
    const kv = new NimiRuntimeKVStorage(() => scope)
    const read = vi.spyOn(scope.client.storage, 'readJson')
    read.mockRejectedValueOnce(Object.assign(new Error('not-found'), { code: 'not-found' }))
    expect(await kv.getStoreValue('settings')).toBeNull()

    const denied = Object.assign(new Error('not-found'), { code: 'permission-denied' })
    read.mockRejectedValueOnce(denied)
    await expect(kv.getStoreValue('settings')).rejects.toBe(denied)
  })

  it('round-trips KV values, oversized JSON, blobs/images, session metadata, session rows, and image generations over scope.client.storage with zero IndexedDB', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('IndexedDB must not be opened')
      },
    })

    const backend = createMockNimiScope('desktop-alice')
    const getScope = () => backend.scope

    // 1. KV storage (settings, session records, special keys, >256 KiB payload)
    const kv = new NimiRuntimeKVStorage(getScope)
    expect(kv.getStorageType()).toBe('NIMI_STORAGE')
    await kv.setStoreValue('settings', { theme: 'dark', language: 'en' })
    await kv.setStoreValue('session:abc-1', { id: 'abc-1', name: 'Hello' })
    const hugeNote = 'x'.repeat(280 * 1024)
    await kv.setStoreValue('link:https://example.com/very/long/path?query=1&other=2#frag', { text: hugeNote })

    expect(await kv.getStoreValue('settings')).toEqual({ theme: 'dark', language: 'en' })
    expect(await kv.getStoreValue('session:abc-1')).toEqual({ id: 'abc-1', name: 'Hello' })
    expect(await kv.getStoreValue('link:https://example.com/very/long/path?query=1&other=2#frag')).toEqual({
      text: hugeNote,
    })
    expect((await kv.getAllStoreKeys()).sort()).toEqual([
      'link:https://example.com/very/long/path?query=1&other=2#frag',
      'session:abc-1',
      'settings',
    ])
    expect(await kv.copyStoreValue('session:abc-1', 'session:abc-copy')).toBe(true)
    expect(await kv.copyStoreValue('missing-key', 'noop')).toBe(false)
    expect(await kv.getStoreValue('session:abc-copy')).toEqual({ id: 'abc-1', name: 'Hello' })

    await kv.delStoreValues(['session:abc-1', 'session:abc-copy'])
    expect(await kv.getStoreValue('session:abc-1')).toBeNull()
    expect(await kv.getStoreValue('session:abc-copy')).toBeNull()

    // 2. Blob / image storage
    const blobs = new NimiRuntimeBlobStorage(getScope)
    const imageDataUrl = `data:image/png;base64,${'iVBORw0KGgo='.repeat(100)}`
    await blobs.setStoreBlob('picture:chat:img-1', imageDataUrl)
    await blobs.setStoreBlob('file:s1:m1:doc-1', 'parsed text content')
    expect(await blobs.getStoreBlob('picture:chat:img-1')).toBe(imageDataUrl)
    expect((await blobs.listStoreBlobKeys()).sort()).toEqual(['file:s1:m1:doc-1', 'picture:chat:img-1'])
    await blobs.delStoreBlob('picture:chat:img-1')
    expect(await blobs.getStoreBlob('picture:chat:img-1')).toBeNull()
    expect(await blobs.listStoreBlobKeys()).toEqual(['file:s1:m1:doc-1'])

    // 3. Session metadata storage (persists across fresh instances)
    const meta = new NimiSessionMetaStorage(getScope)
    const recA: SessionMetaRecord = { id: 's-1', name: 'First Chat', sortOrder: 10, createdAt: 100 }
    const recB: SessionMetaRecord = {
      id: 's-2',
      name: 'Archived Chat',
      sortOrder: 5,
      createdAt: 200,
      hidden: true,
      archivedAt: 300,
    }
    await meta.create(recA)
    await expect(meta.create(recA)).rejects.toThrow()
    await meta.create(recB)
    await meta.update('s-1', { name: 'Renamed Chat' })

    const reopenedMeta = new NimiSessionMetaStorage(getScope)
    expect((await reopenedMeta.getById('s-1'))?.name).toBe('Renamed Chat')
    expect((await reopenedMeta.getAll()).map((r) => r.id)).toEqual(['s-1'])
    expect((await reopenedMeta.getArchived()).map((r) => r.id)).toEqual(['s-2'])
    expect(await reopenedMeta.getAllTotal()).toBe(2)

    // 4. Session row store (persists snapshots AND deletion tombstones across reload)
    const rows = new NimiSessionRowStore(getScope)
    await rows.initialize()
    await rows.writeRows(makeRowSnapshot('s-1', 'Hello from Alice', 1), null)
    await rows.writeRows(makeRowSnapshot('s-deleted', 'Will be deleted', 1), null)
    await rows.deleteRows('s-deleted', 1)

    const reopenedRows = new NimiSessionRowStore(getScope)
    await reopenedRows.initialize()
    const loadedSnap = await reopenedRows.readSnapshot('s-1')
    expect(loadedSnap?.revision).toBe(1)
    expect(loadedSnap?.rows.messages[0].message.contentParts).toEqual([{ type: 'text', text: 'Hello from Alice' }])
    expect(await reopenedRows.hasRows('s-deleted')).toBe(false)
    expect(await reopenedRows.getRevision('s-deleted')).toBe(2)
    expect(await reopenedRows.listSessionIds()).toEqual(['s-1'])

    // 5. Image generation history storage
    const imageGen = new NimiImageGenerationStorage(getScope)
    const genRecord = {
      id: 'gen-1',
      prompt: 'sunset over mountains',
      model: { provider: 'nimi', modelId: 'image.generate' },
      referenceImages: [],
      generatedImages: ['picture:gen:1'],
      createdAt: 1000,
    } as unknown as ImageGeneration
    await imageGen.create(genRecord)
    expect((await imageGen.getById('gen-1'))?.prompt).toBe('sunset over mountains')
    expect((await imageGen.getPage(0, 10)).total).toBe(1)
    await imageGen.delete('gen-1')
    expect(await imageGen.getById('gen-1')).toBeNull()
  })

  it('completely isolates Desktop Account A and Account B (NO accountId) via separate scope.client.storage instances', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('IndexedDB must not be opened in Nimi mode')
      },
    })

    const aliceBackend = createMockNimiScope('desktop-view-alice')
    const bobBackend = createMockNimiScope('desktop-view-bob')

    const runInFreshDocument = async (backend: MockNimiStorageBackend) => {
      vi.resetModules()
      const workspace = await import('@shared/nimi/workspace-storage')
      await import('@/platform')
      const { default: WebPlatform } = await import('@/platform/web_platform')
      workspace.requireNimiStorage(true)
      expect(workspace.enterNimiWorkspace(backend.scope, backend.scope)).toBe(true)
      return new WebPlatform()
    }

    // Account A writes settings, session meta, session rows, and an image blob
    const alicePlatform = await runInFreshDocument(aliceBackend)
    await alicePlatform.setStoreValue('settings', { nickname: 'Alice' })
    await alicePlatform.setStoreBlob('picture:avatar', 'data:image/png;base64,ALICE')
    await alicePlatform.getSessionMetaStorage().create({
      id: 'shared-session',
      name: 'Alice Secret Thread',
      sortOrder: 1,
      createdAt: 10,
    })
    await alicePlatform.getSessionRowStore().writeRows(makeRowSnapshot('shared-session', 'Alice private msg', 1), null)

    // Account B opens in a fresh document with its own Runtime storage scope
    const bobPlatform = await runInFreshDocument(bobBackend)
    expect(await bobPlatform.getStoreValue('settings')).toBeNull()
    expect(await bobPlatform.getStoreBlob('picture:avatar')).toBeNull()
    expect(await bobPlatform.getSessionMetaStorage().getById('shared-session')).toBeNull()
    expect(await bobPlatform.getSessionRowStore().readSnapshot('shared-session')).toBeNull()

    await bobPlatform.setStoreValue('settings', { nickname: 'Bob' })
    await bobPlatform.setStoreBlob('picture:avatar', 'data:image/png;base64,BOB')
    await bobPlatform.getSessionMetaStorage().create({
      id: 'shared-session',
      name: 'Bob Secret Thread',
      sortOrder: 1,
      createdAt: 20,
    })
    await bobPlatform.getSessionRowStore().writeRows(makeRowSnapshot('shared-session', 'Bob private msg', 1), null)

    // Reopening Account A still returns Alice's exact data untouched
    const aliceReopened = await runInFreshDocument(aliceBackend)
    expect(await aliceReopened.getStoreValue('settings')).toEqual({ nickname: 'Alice' })
    expect(await aliceReopened.getStoreBlob('picture:avatar')).toBe('data:image/png;base64,ALICE')
    expect((await aliceReopened.getSessionMetaStorage().getById('shared-session'))?.name).toBe('Alice Secret Thread')
    const aliceRows = await aliceReopened.getSessionRowStore().readSnapshot('shared-session')
    expect(aliceRows?.rows.messages[0].message.contentParts).toEqual([{ type: 'text', text: 'Alice private msg' }])
  })

  it('fails closed when scope aborts mid-operation', async () => {
    const backend = createMockNimiScope('desktop-abort')
    const kv = new NimiRuntimeKVStorage(() => backend.scope)
    await kv.setStoreValue('k1', { ok: true })
    backend.controller.abort()

    await expect(kv.getStoreValue('k1')).rejects.toThrow(/no longer active/)
    await expect(kv.setStoreValue('k2', { nope: true })).rejects.toThrow(/no longer active/)
  })
})
