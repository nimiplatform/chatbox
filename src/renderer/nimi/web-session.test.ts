// @vitest-environment jsdom
import type { NimiAppScope, NimiAppSessionSnapshot } from '@nimiplatform/app-shell'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMockNimiScope } from './mock-nimi-storage'

function snapshotFor(
  identity: NimiAppSessionSnapshot['identity'],
  runtime: NimiAppSessionSnapshot['runtime'] = { status: 'disconnected' },
  view: NimiAppSessionSnapshot['view'] = null
): NimiAppSessionSnapshot {
  return {
    identity,
    runtime,
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    revoked: false,
    webView: null,
    view,
  }
}

describe('Chatbox Nimi shell workspace guard', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('requires active scope.client.storage for Desktop-like sessions WITHOUT accountId and isolates accounts with zero IndexedDB fallback', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('IndexedDB must not be opened in Nimi mode')
      },
    })

    const { createChatboxWorkspaceGuard } = await import('./web-session')
    const storage = await import('@shared/nimi/workspace-storage')
    await import('@/platform')
    const { default: WebPlatform } = await import('@/platform/web_platform')

    const reloadDocument = vi.fn()
    const guard = createChatboxWorkspaceGuard({ reloadDocument })

    // Before sign-in, workspace stays closed and fails closed.
    expect(await guard.sync(snapshotFor({ status: 'checking' }))).toBe(false)
    expect(() => storage.requireActiveNimiScope()).toThrow(/Sign in/)

    // Signed-in Desktop identity WITHOUT accountId, but scope not connected yet: stays closed!
    const aliceIdentitySignal = new AbortController().signal
    expect(
      await guard.sync(
        snapshotFor({
          status: 'signed-in',
          user: { displayName: 'Alice', handle: '@alice', avatarUrl: null },
          viewKey: 'desktop-alice',
          signal: aliceIdentitySignal,
        })
      )
    ).toBe(false)
    expect(() => storage.requireActiveNimiScope()).toThrow(/Sign in/)

    // Desktop scope connects (still NO accountId on identity.user!).
    const aliceBackend = createMockNimiScope('desktop-alice')
    expect(
      await guard.sync(
        snapshotFor(
          {
            status: 'signed-in',
            user: { displayName: 'Alice', handle: '@alice', avatarUrl: null },
            viewKey: 'desktop-alice',
            signal: aliceIdentitySignal,
          },
          { status: 'connected', scope: aliceBackend.scope },
          { viewKey: aliceBackend.scope.viewKey, scope: aliceBackend.scope }
        )
      )
    ).toBe(true)

    const platform = new WebPlatform()
    expect(platform.getStorageType()).toBe('NIMI_STORAGE')
    await platform.setStoreValue('settings', { theme: 'dark', owner: 'alice' })
    await platform.setStoreBlob('picture:chat:1', 'data:image/png;base64,QUxJQ0U=')
    expect(await platform.getStoreValue('settings')).toEqual({ theme: 'dark', owner: 'alice' })
    expect(await platform.getStoreBlob('picture:chat:1')).toBe('data:image/png;base64,QUxJQ0U=')
    expect(aliceBackend.jsonFiles.size).toBeGreaterThan(0)
    expect(aliceBackend.assetFiles.size).toBe(1)

    // Transient runtime disconnect clears active scope so storage fails closed (zero IndexedDB fallback)
    // while keeping the signed-in view mounted for reconnect.
    expect(
      await guard.sync(
        snapshotFor(
          {
            status: 'signed-in',
            user: { displayName: 'Alice', handle: '@alice', avatarUrl: null },
            viewKey: 'desktop-alice',
            signal: aliceIdentitySignal,
          },
          { status: 'recovering' },
          { viewKey: 'desktop-alice', scope: null }
        )
      )
    ).toBe(true)
    await expect(platform.getStoreValue('settings')).rejects.toThrow(/Sign in/)

    // Runtime reconnects for the SAME Desktop identity with a fresh scope sharing Alice's backend.
    const aliceReconnectedScope = {
      ...aliceBackend.scope,
      signal: new AbortController().signal,
    } as NimiAppScope
    expect(
      await guard.sync(
        snapshotFor(
          {
            status: 'signed-in',
            user: { displayName: 'Alice', handle: '@alice', avatarUrl: null },
            viewKey: 'desktop-alice',
            signal: aliceIdentitySignal,
          },
          { status: 'connected', scope: aliceReconnectedScope },
          { viewKey: aliceReconnectedScope.viewKey, scope: aliceReconnectedScope }
        )
      )
    ).toBe(true)
    expect(await platform.getStoreValue('settings')).toEqual({ theme: 'dark', owner: 'alice' })

    // Switching directly to Bob (Desktop identity WITHOUT accountId) retires Alice's workspace and triggers reload.
    const bobBackend = createMockNimiScope('desktop-bob')
    const bobIdentitySignal = new AbortController().signal
    expect(
      await guard.sync(
        snapshotFor(
          {
            status: 'signed-in',
            user: { displayName: 'Bob', handle: '@bob', avatarUrl: null },
            viewKey: 'desktop-bob',
            signal: bobIdentitySignal,
          },
          { status: 'connected', scope: bobBackend.scope },
          { viewKey: bobBackend.scope.viewKey, scope: bobBackend.scope }
        )
      )
    ).toBe(false)
    expect(reloadDocument).toHaveBeenCalledTimes(1)
    await expect(platform.getStoreValue('settings')).rejects.toThrow(/Sign in/)
    expect(bobBackend.jsonFiles.size).toBe(0)
    expect(bobBackend.assetFiles.size).toBe(0)
  })

  it('isolates hosted-web sessions via scope.client.storage and retires on sign-out or revocation', async () => {
    vi.stubGlobal('__NIMI_APP_WEB_CONFIG__', {})
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new Error('IndexedDB must not be opened in hosted-web Nimi mode')
      },
    })

    const { createChatboxWorkspaceGuard } = await import('./web-session')
    const storage = await import('@shared/nimi/workspace-storage')

    const reloadDocument = vi.fn()
    const guard = createChatboxWorkspaceGuard({ reloadDocument })

    expect(await guard.sync(snapshotFor({ status: 'signed-out' }))).toBe(false)
    expect(() => storage.storageName('chatboxstore')).toThrow(/Sign in/)

    const aliceBackend = createMockNimiScope('web-identity-1')
    const aliceSignal = new AbortController().signal
    expect(
      await guard.sync(
        snapshotFor(
          {
            status: 'signed-in',
            user: { displayName: 'Alice', accountId: 'acct-alice' },
            viewKey: 'web-identity-1',
            signal: aliceSignal,
          },
          { status: 'connected', scope: aliceBackend.scope },
          { viewKey: 'web-identity-1', scope: aliceBackend.scope }
        )
      )
    ).toBe(true)
    expect(storage.getActiveNimiScope()).toBe(aliceBackend.scope)
    expect(storage.storageName('chatbox-draft')).toBe('chatbox:nimi:web-identity-1:chatbox-draft')

    // Sign-out retires the workspace permanently for this document.
    expect(await guard.sync(snapshotFor({ status: 'signed-out' }))).toBe(false)
    expect(() => storage.requireActiveNimiScope()).toThrow(/Sign in/)
    expect(() => storage.storageName('chatbox-draft')).toThrow(/Sign in/)

    // Signing in as Bob in the retired document triggers a fresh document reload.
    const bobBackend = createMockNimiScope('web-identity-2')
    expect(
      await guard.sync(
        snapshotFor(
          {
            status: 'signed-in',
            user: { displayName: 'Bob', accountId: 'acct-bob' },
            viewKey: 'web-identity-2',
            signal: new AbortController().signal,
          },
          { status: 'connected', scope: bobBackend.scope },
          { viewKey: bobBackend.scope.viewKey, scope: bobBackend.scope }
        )
      )
    ).toBe(false)
    expect(reloadDocument).toHaveBeenCalledTimes(1)
  })

  it('never derives a workspace from a live transport and retires on same-account view replacement', async () => {
    const { createChatboxWorkspaceGuard } = await import('./web-session')
    const storage = await import('@shared/nimi/workspace-storage')
    const reloadDocument = vi.fn()
    const guard = createChatboxWorkspaceGuard({ reloadDocument })
    const { scope } = createMockNimiScope('connection-1')
    const identity = { status: 'signed-in' as const, user: null, viewKey: 'alice', signal: new AbortController().signal }
    const snapshot = snapshotFor(identity, { status: 'connected', scope })
    expect(guard.sync(snapshot)).toBe(false)
    expect(guard.sync({ ...snapshot, view: { viewKey: 'pc-1', scope } })).toBe(true)
    expect(guard.sync({ ...snapshot, view: { viewKey: 'pc-2', scope } })).toBe(false)
    expect(storage.getActiveNimiScope()).toBeNull()
    expect(reloadDocument).toHaveBeenCalledOnce()
  })

  it('retires workspace immediately when the shell snapshot is revoked', async () => {
    const { createChatboxWorkspaceGuard } = await import('./web-session')
    const storage = await import('@shared/nimi/workspace-storage')

    const guard = createChatboxWorkspaceGuard({ reloadDocument: vi.fn() })
    const backend = createMockNimiScope('desktop-revoke-1')
    const signal = new AbortController().signal

    expect(
      await guard.sync(
        snapshotFor(
          {
            status: 'signed-in',
            user: null,
            viewKey: 'desktop-revoke-1',
            signal,
          },
          { status: 'connected', scope: backend.scope },
          { viewKey: backend.scope.viewKey, scope: backend.scope }
        )
      )
    ).toBe(true)

    guard.sync({ ...snapshotFor({ status: 'signed-out' }), revoked: true })
    expect(guard.isReady()).toBe(false)
    expect(storage.getActiveNimiScope()).toBeNull()
    expect(() => storage.requireActiveNimiScope()).toThrow(/Sign in/)
  })
})
