// @vitest-environment jsdom
import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiRequireRuntimeOptions,
  NimiRequireRuntimeResult,
  NimiShellBootstrap,
} from '@nimiplatform/app-shell'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMockNimiScope } from './mock-nimi-storage'

const shellMocks = vi.hoisted(() => ({
  shell: null as unknown as FakeNimiShell,
  requireNimiRuntime: vi.fn<(options?: NimiRequireRuntimeOptions) => Promise<NimiRequireRuntimeResult>>(),
}))

vi.mock('@nimiplatform/app-shell', () => ({
  waitForNimiShell: vi.fn(async () => shellMocks.shell),
  getNimiShell: () => shellMocks.shell,
  requireNimiRuntime: shellMocks.requireNimiRuntime,
}))

class FakeNimiShell extends EventTarget {
  ready = true
  scope: NimiAppScope | null = null
  snapshot: NimiAppSessionSnapshot
  bootstrap: NimiShellBootstrap
  openCenter = vi.fn()

  constructor(snapshot: NimiAppSessionSnapshot, accessMode: 'guest-preview' | 'auth-required' = 'guest-preview') {
    super()
    this.snapshot = snapshot
    this.bootstrap = { accessMode }
  }
}

function makeSnapshot(
  identity: NimiAppSessionSnapshot['identity'],
  runtime: NimiAppSessionSnapshot['runtime'] = { status: 'disconnected' },
  extra: Partial<Pick<NimiAppSessionSnapshot, 'revoked' | 'view'>> = {}
): NimiAppSessionSnapshot {
  return {
    identity,
    runtime,
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
    revoked: extra.revoked ?? false,
    view: extra.view ?? null,
  }
}

describe('ManagedChat guest-preview composition and session lifecycle', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    shellMocks.requireNimiRuntime.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.resetModules()
    sessionStorage.clear()
    localStorage.clear()
  })

  it('does not expose the composer when the initial snapshot is already revoked', async () => {
    const fakeShell = new FakeNimiShell(makeSnapshot({ status: 'signed-out' }, { status: 'disconnected' }, { revoked: true }))
    shellMocks.shell = fakeShell
    const { default: ManagedChat } = await import('./ManagedChat')
    await act(async () => { render(<ManagedChat>Private history</ManagedChat>) })
    expect(screen.queryByTestId('chatbox-guest-composer')).toBeNull()
    expect(screen.queryByText('Private history')).toBeNull()
    fakeShell.snapshot = makeSnapshot({ status: 'signed-out' })
    act(() => { fakeShell.dispatchEvent(new Event('nimi:state-change')) })
    await screen.findByTestId('chatbox-guest-composer')
  })

  it('lets guests compose a prompt and edit a prompt template without auto-opening Nimi Center, preserves input on cancel, and hands off on sign-in without auto-sending', async () => {
    const fakeShell = new FakeNimiShell(makeSnapshot({ status: 'signed-out' }), 'guest-preview')
    shellMocks.shell = fakeShell
    shellMocks.requireNimiRuntime.mockResolvedValue({
      ok: false,
      reason: 'signed-out',
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
      prompted: true,
      slotId: 'main',
    })

    const { default: ManagedChat } = await import('./ManagedChat')
    const guestDraft = await import('./guest-draft')
    const storage = await import('@shared/nimi/workspace-storage')
    const model = await import('@shared/nimi/model')

    const onProductMount = vi.fn()
    function FakeProduct() {
      onProductMount()
      return <div data-testid="signed-in-workspace">Signed-in workspace</div>
    }

    render(
      <ManagedChat>
        <FakeProduct />
      </ManagedChat>
    )

    // Cold visit opens guest composer directly without auto-opening Nimi Center.
    const promptInput = await screen.findByLabelText('Message input')
    expect(fakeShell.openCenter).not.toHaveBeenCalled()
    expect(shellMocks.requireNimiRuntime).not.toHaveBeenCalled()
    expect(screen.queryByTestId('signed-in-workspace')).toBeNull()

    // Guest selects a starter template, edits it, and composes a prompt.
    fireEvent.click(screen.getByRole('button', { name: /Prompt template/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Concise summary' }))
    const templateInput = screen.getByLabelText(/Prompt template \(System prompt\)/i) as HTMLTextAreaElement
    expect(templateInput.value).toContain('Summarize')
    fireEvent.change(templateInput, { target: { value: 'Answer in three bullet points.' } })
    fireEvent.change(promptInput, { target: { value: 'Summarize the Q4 release notes.' } })

    // Clicking Send triggers on-demand requireNimiRuntime; dismissing/cancelling preserves all typed text.
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => {
      expect(shellMocks.requireNimiRuntime).toHaveBeenCalledWith({
        feature: 'Chat',
        action: 'ai',
        slotId: 'main',
      })
    })
    expect((promptInput as HTMLTextAreaElement).value).toBe('Summarize the Q4 release notes.')
    expect((templateInput as HTMLTextAreaElement).value).toBe('Answer in three bullet points.')
    expect(onProductMount).not.toHaveBeenCalled()

    // User signs in and connects -> guest draft transfers into new-chat storage & system prompt handoff, never auto-sending.
    const alice = createMockNimiScope('guest-to-alice')
    const aliceSignal = new AbortController().signal
    fakeShell.scope = alice.scope
    fakeShell.snapshot = makeSnapshot(
      {
        status: 'signed-in',
        user: { displayName: 'Alice', accountId: 'acct-alice' },
        viewKey: 'guest-to-alice',
        signal: aliceSignal,
      },
      { status: 'connected', scope: alice.scope },
      { view: { viewKey: 'guest-to-alice', scope: alice.scope } }
    )

    act(() => {
      fakeShell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: alice.scope, viewKey: 'guest-to-alice', retained: true, reason: 'connected' },
        })
      )
    })

    await screen.findByTestId('signed-in-workspace')
    expect(model.isNimiChatConnected()).toBe(true)
    expect(localStorage.getItem(storage.storageName('new-chat'))).toBe('Summarize the Q4 release notes.')
    expect(guestDraft.getPendingGuestSystemPrompt()).toBe('Answer in three bullet points.')
    expect(guestDraft.hasGuestDraftHandoff()).toBe(true)
    expect(guestDraft.readGuestDraft()).toEqual({ prompt: '', systemPrompt: '' })
    expect(alice.jsonFiles.size).toBe(0)
  })

  it('keeps the signed-in workspace mounted on transient disconnect (retained: true) and isolates private state on sign-out and revocation (retained: false)', async () => {
    const alice = createMockNimiScope('alice-session')
    const aliceSignal = new AbortController().signal
    const fakeShell = new FakeNimiShell(
      makeSnapshot(
        {
          status: 'signed-in',
          user: { displayName: 'Alice', accountId: 'acct-alice' },
          viewKey: 'alice-session',
          signal: aliceSignal,
        },
        { status: 'connected', scope: alice.scope },
        { view: { viewKey: 'alice-session', scope: alice.scope } }
      ),
      'guest-preview'
    )
    fakeShell.scope = alice.scope
    shellMocks.shell = fakeShell

    const { default: ManagedChat } = await import('./ManagedChat')
    const guestDraft = await import('./guest-draft')
    const model = await import('@shared/nimi/model')
    const storage = await import('@shared/nimi/workspace-storage')

    render(
      <ManagedChat>
        <div data-testid="signed-in-workspace">Alice chats</div>
      </ManagedChat>
    )

    await screen.findByTestId('signed-in-workspace')
    expect(model.isNimiChatConnected()).toBe(true)

    // Transient disconnect (retained: true): keep workspace mounted while closing live scope.
    fakeShell.scope = null
    fakeShell.snapshot = makeSnapshot(
      {
        status: 'signed-in',
        user: { displayName: 'Alice', accountId: 'acct-alice' },
        viewKey: 'alice-session',
        signal: aliceSignal,
      },
      { status: 'recovering' },
      { view: { viewKey: 'alice-session', scope: null } }
    )
    act(() => {
      fakeShell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: 'alice-session', retained: true, reason: 'transient-disconnect' },
        })
      )
    })

    expect(screen.getByTestId('signed-in-workspace')).toBeTruthy()
    expect(model.isNimiChatConnected()).toBe(false)
    expect(storage.getActiveNimiScope()).toBeNull()

    // Sign-out (retained: false): unmount private workspace immediately and clear guest draft handoff.
    guestDraft.saveGuestDraft({ prompt: 'stale', systemPrompt: 'stale' })
    fakeShell.snapshot = makeSnapshot({ status: 'signed-out' }, { status: 'disconnected', reason: 'signed-out' })
    act(() => {
      fakeShell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'signed-out' },
        })
      )
    })

    await screen.findByTestId('chatbox-guest-composer')
    expect(screen.queryByTestId('signed-in-workspace')).toBeNull()
    expect(guestDraft.readGuestDraft()).toEqual({ prompt: '', systemPrompt: '' })
    expect(() => storage.requireActiveNimiScope()).toThrow(/Sign in/)

    // Revocation + paired scope-change(revoked) + state-change(revoked: true) stays hidden under shell revocation lock.
    fakeShell.snapshot = makeSnapshot(
      { status: 'signed-out' },
      { status: 'disconnected' },
      { revoked: true }
    )
    act(() => {
      fakeShell.dispatchEvent(new CustomEvent('nimi:revoked', { detail: { reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED' } }))
      fakeShell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'revoked' },
        })
      )
      fakeShell.dispatchEvent(new CustomEvent('nimi:state-change'))
    })
    expect(screen.queryByTestId('chatbox-guest-composer')).toBeNull()
    expect(screen.queryByTestId('signed-in-workspace')).toBeNull()

    // Explicit sign-out after revocation clears revocation lock cleanly back to guest composer.
    fakeShell.snapshot = makeSnapshot({ status: 'signed-out' }, { status: 'disconnected', reason: 'signed-out' })
    act(() => {
      fakeShell.dispatchEvent(
        new CustomEvent('nimi:scope-change', {
          detail: { scope: null, viewKey: null, retained: false, reason: 'signed-out' },
        })
      )
      fakeShell.dispatchEvent(new CustomEvent('nimi:state-change'))
    })
    await screen.findByTestId('chatbox-guest-composer')
    expect(screen.queryByTestId('signed-in-workspace')).toBeNull()
  })
})
