import type { NimiAppSessionSnapshot } from '@nimiplatform/app-shell'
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
  sync(snapshot: NimiAppSessionSnapshot): boolean
  isReady(): boolean
}

export function createChatboxWorkspaceGuard(options: ChatboxWorkspaceGuardOptions = {}): ChatboxWorkspaceGuard {
  // Both Desktop (`managed-web`) and Hosted Web (`web`) carriers store all
  // canonical Chatbox data through Runtime-mediated `scope.client.storage`.
  requireNimiStorage(true)
  const reloadDocument = options.reloadDocument ?? (() => location.replace(`${location.origin}/`))

  let activeViewKey: string | null = null
  let activeIdentity: AbortSignal | null = null
  let ready = false

  return {
    isReady() {
      return ready
    },
    sync({ identity, view, revoked }: NimiAppSessionSnapshot): boolean {
      if (revoked || identity.status !== 'signed-in' || identity.signal.aborted || !view) {
        if (ready || revoked) {
          retireNimiWorkspace()
          clearGuestDraft()
        }
        ready = false
        return false
      }

      if (activeViewKey !== null && (view.viewKey !== activeViewKey || activeIdentity !== identity.signal)) {
        ready = false
        retireNimiWorkspace()
        reloadDocument()
        return false
      }

      const { scope } = view
      if (!scope || scope.signal.aborted) {
        // Keep the same view mounted without an active storage or AI handle.
        clearActiveNimiScope()
        return ready
      }

      if (!enterNimiWorkspace(scope, { viewKey: view.viewKey, signal: identity.signal })) {
        ready = false
        reloadDocument()
        return false
      }

      if (activeViewKey === null) {
        handoffGuestDraftToWorkspace((prompt) => {
          try {
            localStorage.setItem(storageName('new-chat'), prompt)
          } catch {
            // Ignore localStorage quota/availability errors during draft handoff.
          }
        })
      }

      activeViewKey = view.viewKey
      activeIdentity = identity.signal
      ready = true
      return true
    },
  }
}
