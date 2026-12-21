import type { NimiAppScope, NimiAppSessionSnapshot } from '@nimiplatform/app-shell'
import {
  clearActiveNimiScope,
  enterNimiWorkspace,
  requireNimiStorage,
  retireNimiWorkspace,
  storageName,
} from '@shared/nimi/workspace-storage'
import { clearGuestDraft, handoffGuestDraftToWorkspace } from './guest-draft'

export interface ChatboxWorkspaceGuardOptions {
  readonly reloadDocument?: () => void
}

export interface ChatboxWorkspaceGuard {
  sync(snapshot: NimiAppSessionSnapshot, scope?: NimiAppScope | null): boolean
  handleRevoked(): void
  isReady(): boolean
}

function resolveSnapshotScope(
  snapshot: NimiAppSessionSnapshot,
  explicitScope?: NimiAppScope | null
): NimiAppScope | null {
  if (explicitScope !== undefined) {
    return explicitScope
  }
  if (snapshot.runtime.status === 'connected') {
    return snapshot.runtime.scope
  }
  return snapshot.webView?.scope ?? null
}

export function createChatboxWorkspaceGuard(options: ChatboxWorkspaceGuardOptions = {}): ChatboxWorkspaceGuard {
  // Both Desktop (`managed-web`) and Hosted Web (`web`) carriers store all
  // canonical Chatbox data through Runtime-mediated `scope.client.storage`.
  requireNimiStorage(true)
  const reloadDocument = options.reloadDocument ?? (() => location.replace(`${location.origin}/`))

  let signedIn = false
  let workspaceEntered = false
  let activeIdentityViewKey: string | null = null
  let activeIdentitySignal: AbortSignal | null = null
  let ready = false

  return {
    isReady() {
      return ready
    },
    handleRevoked() {
      ready = false
      clearGuestDraft()
      if (signedIn || workspaceEntered) {
        signedIn = false
        retireNimiWorkspace()
      } else {
        clearActiveNimiScope()
      }
    },
    sync(snapshot: NimiAppSessionSnapshot, explicitScope?: NimiAppScope | null): boolean {
      if (snapshot.pendingRevocation) {
        this.handleRevoked()
        return false
      }

      const status = snapshot.identity.status

      if (status !== 'signed-in') {
        if (signedIn && (status === 'signed-out' || status === 'unavailable')) {
          signedIn = false
          retireNimiWorkspace()
          clearGuestDraft()
        } else {
          clearActiveNimiScope()
        }
        ready = false
        return false
      }

      if (snapshot.identity.signal.aborted) {
        clearActiveNimiScope()
        ready = false
        return false
      }

      const identityViewKey = snapshot.identity.viewKey
      const identitySignal = snapshot.identity.signal
      if (
        activeIdentityViewKey !== null &&
        (activeIdentityViewKey !== identityViewKey || activeIdentitySignal !== identitySignal)
      ) {
        signedIn = false
        ready = false
        retireNimiWorkspace()
        reloadDocument()
        return false
      }

      const scope = resolveSnapshotScope(snapshot, explicitScope)
      if (!scope || scope.signal.aborted) {
        clearActiveNimiScope()
        if (!workspaceEntered) {
          ready = false
          return false
        }
        // Keep the current signed-in view mounted across a transient runtime
        // disconnect while storage remains closed (zero IndexedDB fallback).
        return ready
      }

      if (!enterNimiWorkspace(scope, { viewKey: identityViewKey, signal: identitySignal })) {
        // Module-level repositories from a retired or different owner must never be reused.
        ready = false
        reloadDocument()
        return false
      }

      if (!workspaceEntered) {
        handoffGuestDraftToWorkspace((prompt) => {
          try {
            localStorage.setItem(storageName('new-chat'), prompt)
          } catch {
            // Ignore localStorage quota/availability errors during draft handoff.
          }
        })
      }

      signedIn = true
      workspaceEntered = true
      activeIdentityViewKey = identityViewKey
      activeIdentitySignal = identitySignal
      ready = true
      return true
    },
  }
}
