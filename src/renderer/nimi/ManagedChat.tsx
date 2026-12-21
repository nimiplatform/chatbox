import { type NimiAppSessionSnapshot, type NimiShellEvents, waitForNimiShell } from '@nimiplatform/app-shell'
import { setNimiChatScope } from '@shared/nimi/model'
import { clearActiveNimiScope } from '@shared/nimi/workspace-storage'
import { type ReactNode, useEffect, useState } from 'react'
import { GuestComposer } from './GuestComposer'
import { clearGuestDraft } from './guest-draft'
import { createChatboxWorkspaceGuard } from './web-session'

type ManagedView = 'loading' | 'guest' | 'ready' | 'revoked' | 'failed'

function shouldShowGuestComposer(snapshot: NimiAppSessionSnapshot, accessMode?: string): boolean {
  if (accessMode === 'auth-required' || snapshot.pendingRevocation) {
    return false
  }
  if (snapshot.identity.status === 'checking') {
    return false
  }
  if (
    snapshot.identity.status === 'signed-in' &&
    (snapshot.runtime.status === 'connecting' ||
      snapshot.runtime.status === 'recovering' ||
      snapshot.runtime.status === 'connected')
  ) {
    return false
  }
  return true
}

export default function ManagedChat({ children }: { children: ReactNode }) {
  const [view, setView] = useState<ManagedView>('loading')

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    void waitForNimiShell({ signal })
      .then((shell) => {
        if (signal.aborted) return
        const guard = createChatboxWorkspaceGuard()
        let revokedLocked = false
        const sync = (scope = shell.scope) => {
          const snapshot = shell.snapshot
          const ready = guard.sync(snapshot, scope)
          setNimiChatScope(ready && scope && !scope.signal.aborted ? scope : null)
          if (ready) {
            revokedLocked = false
            setView('ready')
            return
          }
          if (snapshot.pendingRevocation) {
            revokedLocked = true
            setView('revoked')
            return
          }
          if (snapshot.runtime.status === 'disconnected' && snapshot.runtime.reason === 'signed-out') {
            revokedLocked = false
          }
          if (revokedLocked) {
            setView('revoked')
            return
          }
          setView(shouldShowGuestComposer(snapshot, shell.bootstrap?.accessMode) ? 'guest' : 'loading')
        }
        const refresh = () => sync()
        const changeScope = (event: NimiShellEvents['nimi:scope-change']) => {
          const { scope, retained, reason } = event.detail
          if (reason === 'revoked') {
            revoke()
            return
          }
          if (reason === 'signed-out' && !shell.snapshot.pendingRevocation) {
            revokedLocked = false
            if (!retained) {
              clearGuestDraft()
            }
          } else if (reason === 'connected') {
            revokedLocked = false
          }
          sync(scope)
        }
        const revoke = () => {
          revokedLocked = true
          setNimiChatScope(null)
          guard.handleRevoked()
          setView('revoked')
        }

        shell.addEventListener('nimi:ready', refresh, { signal })
        shell.addEventListener('nimi:scope-change', changeScope, { signal })
        shell.addEventListener('nimi:state-change', refresh, { signal })
        shell.addEventListener('nimi:disconnected', refresh, { signal })
        shell.addEventListener('nimi:revoked', revoke, { signal })
        sync()
      })
      .catch(() => {
        if (!signal.aborted) setView('failed')
      })

    return () => {
      controller.abort()
      clearActiveNimiScope()
      setNimiChatScope(null)
    }
  }, [])

  if (view === 'failed') {
    return (
      <p role="alert">
        {navigator.language.startsWith('zh')
          ? '无法打开对话。请从 Nimi Home 重新打开 Chatbox。'
          : 'Could not open your chats. Reopen Chatbox from Nimi Home.'}
      </p>
    )
  }
  if (view === 'guest') {
    return <GuestComposer />
  }
  return view === 'ready' ? children : null
}
