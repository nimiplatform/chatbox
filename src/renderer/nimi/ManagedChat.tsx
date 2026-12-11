import { type NimiShellEvents, waitForNimiShell } from '@nimiplatform/app-shell'
import { setNimiChatScope } from '@shared/nimi/model'
import { clearActiveNimiScope } from '@shared/nimi/workspace-storage'
import { type ReactNode, useEffect, useState } from 'react'
import { createChatboxWorkspaceGuard } from './web-session'

export default function ManagedChat({ children }: { children: ReactNode }) {
  const [workspaceReady, setWorkspaceReady] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    void waitForNimiShell({ signal })
      .then((shell) => {
        if (signal.aborted) return
        const guard = createChatboxWorkspaceGuard()
        const sync = (scope = shell.scope) => {
          const ready = guard.sync(shell.snapshot, scope)
          setNimiChatScope(ready ? scope : null)
          setWorkspaceReady(ready)
        }
        const refresh = () => sync()
        const changeScope = (event: NimiShellEvents['nimi:scope-change']) => sync(event.detail.scope)
        const revoke = () => {
          setNimiChatScope(null)
          guard.handleRevoked()
          setWorkspaceReady(false)
        }

        shell.addEventListener('nimi:ready', refresh, { signal })
        shell.addEventListener('nimi:scope-change', changeScope, { signal })
        shell.addEventListener('nimi:state-change', refresh, { signal })
        shell.addEventListener('nimi:disconnected', refresh, { signal })
        shell.addEventListener('nimi:revoked', revoke, { signal })
        sync()
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true)
      })

    return () => {
      controller.abort()
      clearActiveNimiScope()
      setNimiChatScope(null)
    }
  }, [])

  if (failed) {
    return (
      <p role="alert">
        {navigator.language.startsWith('zh') ? '无法打开对话。请从 Nimi Home 重新打开 Chatbox。' : 'Could not open your chats. Reopen Chatbox from Nimi Home.'}
      </p>
    )
  }
  return workspaceReady ? children : null
}
