import {
  getNimiShell,
  type NimiAppScope,
  type NimiShellElement,
  type NimiShellEvents,
  type NimiShellSlotState,
  waitForNimiShell,
} from '@nimiplatform/app-shell'
import { NIMI_CHAT_SLOT_ID, setNimiChatScope } from '@shared/nimi/model'
import { clearActiveNimiScope } from '@shared/nimi/workspace-storage'
import { type ReactNode, useEffect, useState } from 'react'
import { createChatboxWorkspaceGuard } from './web-session'
import './managed-chat.css'

const language = navigator.language.startsWith('zh') ? 'zh' : 'en'

export default function ManagedChat({ children }: { children: ReactNode }) {
  const [shell, setShell] = useState<NimiShellElement | null>(() => {
    const existing = getNimiShell()
    return existing?.ready ? existing : null
  })
  const [workspaceReady, setWorkspaceReady] = useState(false)
  const [slotState, setSlotState] = useState<NimiShellSlotState | null>(
    () => shell?.getSlotState(NIMI_CHAT_SLOT_ID) ?? null
  )

  useEffect(() => {
    let cancelled = false
    let activeShell: NimiShellElement | null = null
    let cleanupListeners: (() => void) | null = null

    const applyScope = (nextScope: NimiAppScope | null) => {
      setNimiChatScope(nextScope)
    }

    const bindShell = (target: NimiShellElement) => {
      activeShell = target
      setShell(target)
      applyScope(target.scope)
      setSlotState(target.getSlotState(NIMI_CHAT_SLOT_ID))

      const guard = createChatboxWorkspaceGuard()

      const syncSnapshot = (nextScope: NimiAppScope | null = target.scope) => {
        void guard
          .sync(target.snapshot, nextScope)
          .then((ready) => {
            if (!cancelled) setWorkspaceReady(ready)
          })
          .catch((error) => {
            console.error('Failed to prepare Chatbox Nimi workspace:', error)
            if (!cancelled) setWorkspaceReady(false)
          })
      }

      const onReady = () => {
        applyScope(target.scope)
        setSlotState(target.getSlotState(NIMI_CHAT_SLOT_ID))
        syncSnapshot(target.scope)
      }
      const onScopeChange = (event: NimiShellEvents['nimi:scope-change']) => {
        applyScope(event.detail.scope)
        syncSnapshot(event.detail.scope)
      }
      const onStateChange = () => {
        applyScope(target.scope)
        syncSnapshot(target.scope)
      }
      const onDisconnected = () => {
        applyScope(target.scope)
        syncSnapshot(target.scope)
      }
      const onSlotChange = (event: NimiShellEvents['nimi:slot-change']) => {
        if (event.detail.slotId === NIMI_CHAT_SLOT_ID) {
          setSlotState(event.detail.slot)
        }
      }
      const onRevoked = () => {
        applyScope(null)
        guard.handleRevoked()
        if (!cancelled) setWorkspaceReady(false)
      }

      target.addEventListener('nimi:ready', onReady)
      target.addEventListener('nimi:scope-change', onScopeChange)
      target.addEventListener('nimi:state-change', onStateChange)
      target.addEventListener('nimi:disconnected', onDisconnected)
      target.addEventListener('nimi:slot-change', onSlotChange)
      target.addEventListener('nimi:revoked', onRevoked)

      syncSnapshot(target.scope)

      cleanupListeners = () => {
        target.removeEventListener('nimi:ready', onReady)
        target.removeEventListener('nimi:scope-change', onScopeChange)
        target.removeEventListener('nimi:state-change', onStateChange)
        target.removeEventListener('nimi:disconnected', onDisconnected)
        target.removeEventListener('nimi:slot-change', onSlotChange)
        target.removeEventListener('nimi:revoked', onRevoked)
      }
    }

    const existing = getNimiShell()
    if (existing?.ready) {
      bindShell(existing)
    } else {
      const controller = new AbortController()
      void waitForNimiShell({ signal: controller.signal })
        .then((resolved) => {
          if (!cancelled) bindShell(resolved)
        })
        .catch(() => {
          // Aborted on unmount or shell unavailable in non-host environments.
        })
      return () => {
        cancelled = true
        controller.abort()
        cleanupListeners?.()
        clearActiveNimiScope()
        if (activeShell) setNimiChatScope(null)
      }
    }

    return () => {
      cancelled = true
      cleanupListeners?.()
      clearActiveNimiScope()
      if (activeShell) setNimiChatScope(null)
    }
  }, [])

  useEffect(() => {
    const openModelConfig = () => {
      const target = shell ?? getNimiShell()
      target?.openModelDrawer('main')
    }
    window.addEventListener('chatbox:open-model-config', openModelConfig)
    return () => window.removeEventListener('chatbox:open-model-config', openModelConfig)
  }, [shell])

  return (
    <div className="nimi-chatbox-frame" data-nimi-slot-source={slotState?.source ?? 'unset'}>
      <div className="nimi-chatbox-bar">
        <span className="nimi-chatbox-notice">
          {language === 'zh'
            ? 'Nimi 文本对话 · 文件、语音与绘图请使用独立 Chatbox'
            : 'Nimi text chat · Use standalone Chatbox for files, voice and images'}
        </span>
        <div className="nimi-chatbox-controls">
          <nimi-model-pill slot-id="main" />
          <nimi-status-pill variant="compact" align="end" />
        </div>
      </div>
      <div className="nimi-chatbox-product">{workspaceReady ? children : null}</div>
    </div>
  )
}
