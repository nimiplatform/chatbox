import { type NimiAppSessionSnapshot, waitForNimiShell } from '@nimiplatform/app-shell'
import { setNimiChatScope } from '@shared/nimi/model'
import { clearActiveNimiScope } from '@shared/nimi/workspace-storage'
import { type ReactNode, useEffect, useState } from 'react'
import { GuestComposer } from './GuestComposer'
import { createChatboxWorkspaceGuard } from './web-session'

type ManagedView = 'loading' | 'guest' | 'ready' | 'revoked' | 'failed'

function shouldShowGuestComposer(snapshot: NimiAppSessionSnapshot, accessMode?: string): boolean {
  if (accessMode === 'auth-required') {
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
        const sync = () => {
          const snapshot = shell.snapshot
          const ready = guard.sync(snapshot)
          const scope = snapshot.view?.scope
          setNimiChatScope(ready && scope && !scope.signal.aborted ? scope : null)
          if (snapshot.revoked) setView('revoked')
          else if (ready) setView('ready')
          else setView(shouldShowGuestComposer(snapshot, shell.bootstrap.accessMode) ? 'guest' : 'loading')
        }

        shell.addEventListener('nimi:scope-change', sync, { signal })
        shell.addEventListener('nimi:state-change', sync, { signal })
        shell.addEventListener('nimi:revoked', sync, { signal })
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
