// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import type { NimiAppSessionSnapshot } from '@nimiplatform/app-shell'
import { afterEach, describe, expect, it, vi } from 'vitest'

function snapshotFor(
  identity: NimiAppSessionSnapshot['identity'],
  runtime: NimiAppSessionSnapshot['runtime'] = { status: 'disconnected' }
): NimiAppSessionSnapshot {
  return {
    identity,
    runtime,
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
  }
}

describe('Chatbox Nimi shell workspace guard', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('isolates hosted-web storage by verified account and reloads after sign-out or account switch', async () => {
    vi.stubGlobal('crypto', webcrypto)
    vi.stubGlobal('__NIMI_APP_WEB_CONFIG__', {})
    const { createChatboxWorkspaceGuard } = await import('./web-session')
    const storage = await import('@shared/nimi/workspace-storage')

    const configureLocalForage = vi.fn(() => true)
    const reloadDocument = vi.fn()
    const guard = createChatboxWorkspaceGuard({
      requiresVerification: true,
      realmEnvironmentId: 'production',
      configureLocalForage,
      reloadDocument,
    })

    // Before sign-in, workspace stays closed.
    expect(await guard.sync(snapshotFor({ status: 'signed-out' }))).toBe(false)
    expect(configureLocalForage).not.toHaveBeenCalled()

    // Verified sign-in namespaces storage and configures localforage once.
    const signal = new AbortController().signal
    expect(
      await guard.sync(
        snapshotFor({
          status: 'signed-in',
          user: { displayName: 'Alice', accountId: 'acct-alice' },
          viewKey: 'identity-1',
          signal,
        })
      )
    ).toBe(true)
    const aliceOwner = await storage.accountNamespace('production', 'acct-alice')
    expect(configureLocalForage).toHaveBeenCalledTimes(1)
    expect(configureLocalForage).toHaveBeenCalledWith(`chatbox:nimi:${aliceOwner}:localforage`)
    expect(storage.storageName('chatboxstore')).toBe(`chatbox:nimi:${aliceOwner}:chatboxstore`)

    // Transient runtime disconnect while still signed-in keeps the workspace live.
    expect(
      await guard.sync(
        snapshotFor(
          {
            status: 'signed-in',
            user: { displayName: 'Alice', accountId: 'acct-alice' },
            viewKey: 'identity-1',
            signal,
          },
          { status: 'recovering' }
        )
      )
    ).toBe(true)
    expect(configureLocalForage).toHaveBeenCalledTimes(1)

    // Sign-out retires the workspace; signing back in forces a fresh document reload.
    expect(await guard.sync(snapshotFor({ status: 'signed-out' }))).toBe(false)
    expect(() => storage.storageName('chatboxstore')).toThrow(/Sign in/)

    expect(
      await guard.sync(
        snapshotFor({
          status: 'signed-in',
          user: { displayName: 'Bob', accountId: 'acct-bob' },
          viewKey: 'identity-2',
          signal,
        })
      )
    ).toBe(false)
    expect(reloadDocument).toHaveBeenCalledTimes(1)
  })

  it('allows managed-web desktop sessions without browser account namespacing', async () => {
    vi.stubGlobal('__NIMI_APP_WEB_CONFIG__', undefined)
    const { createChatboxWorkspaceGuard } = await import('./web-session')

    const configureLocalForage = vi.fn(() => true)
    const guard = createChatboxWorkspaceGuard({
      requiresVerification: false,
      configureLocalForage,
    })

    expect(await guard.sync(snapshotFor({ status: 'checking' }))).toBe(false)
    expect(
      await guard.sync(
        snapshotFor({
          status: 'signed-in',
          user: null,
          viewKey: 'identity-1',
          signal: new AbortController().signal,
        })
      )
    ).toBe(true)
    expect(configureLocalForage).not.toHaveBeenCalled()
  })

  it('namespaces storage for hosted-web bootstrap even without legacy __NIMI_APP_WEB_CONFIG__', async () => {
    vi.stubGlobal('crypto', webcrypto)
    vi.stubGlobal('__NIMI_APP_WEB_CONFIG__', undefined)
    const { createChatboxWorkspaceGuard } = await import('./web-session')
    const storage = await import('@shared/nimi/workspace-storage')

    const configureLocalForage = vi.fn(() => true)
    const guard = createChatboxWorkspaceGuard({
      requiresVerification: true,
      realmEnvironmentId: 'production',
      configureLocalForage,
    })

    expect(() => storage.storageName('chatbox-session-meta')).toThrow(/Sign in/)

    const signal = new AbortController().signal
    expect(
      await guard.sync(
        snapshotFor({
          status: 'signed-in',
          user: { displayName: 'Alice', accountId: 'acct-alice' },
          viewKey: 'identity-1',
          signal,
        })
      )
    ).toBe(true)

    const aliceOwner = await storage.accountNamespace('production', 'acct-alice')
    expect(configureLocalForage).toHaveBeenCalledWith(`chatbox:nimi:${aliceOwner}:localforage`)
    expect(storage.storageName('chatbox-session-meta')).toBe(`chatbox:nimi:${aliceOwner}:chatbox-session-meta`)
  })
})
