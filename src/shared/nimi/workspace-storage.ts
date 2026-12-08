import type { NimiAppScope } from '@nimiplatform/app-shell'
import { isNimiManaged } from './mode'

// Business storage is bound to the active Nimi Runtime scope (`scope.client.storage`).
// A document never changes owners in place: the original app caches stores and
// queries at module scope, and those instances belong to its initial workspace.
declare const __NIMI_APP_WEB_CONFIG__: unknown

function hasNimiShellBootstrap(): boolean {
  if (typeof __NIMI_APP_WEB_CONFIG__ !== 'undefined') return true
  if (typeof document === 'undefined') return false
  try {
    const raw = document.getElementById('nimi-shell-bootstrap')?.textContent
    if (!raw) return false
    const parsed = JSON.parse(raw) as { carrier?: unknown; appId?: unknown }
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      (typeof parsed.carrier === 'string' || typeof parsed.appId === 'string')
    )
  } catch {
    return false
  }
}

export const requiresNimiWorkspace = isNimiManaged || hasNimiShellBootstrap()

let nimiStorageRequired = requiresNimiWorkspace
let activeScope: NimiAppScope | null = null
let activeOwnerKey: string | null = null
let activeIdentitySignal: AbortSignal | null = null
let retired = false
let scopeGeneration = 0

export function isNimiStorageMode(): boolean {
  return nimiStorageRequired || activeScope !== null || activeOwnerKey !== null || retired
}

export function requireNimiStorage(required = true): void {
  if (required) {
    nimiStorageRequired = true
  }
}

export function getNimiScopeGeneration(): number {
  return scopeGeneration
}

export function getActiveNimiScope(): NimiAppScope | null {
  if (retired || !activeScope || activeScope.signal.aborted) {
    return null
  }
  return activeScope
}

export function requireActiveNimiScope(): NimiAppScope {
  if (retired || !activeScope) {
    throw new Error('Sign in before opening Chatbox storage.')
  }
  if (activeScope.signal.aborted) {
    throw new Error('Chatbox Nimi storage scope is no longer active.')
  }
  return activeScope
}

export function enterNimiWorkspace(
  scope: NimiAppScope,
  identity?: { readonly viewKey?: string; readonly signal?: AbortSignal }
): boolean {
  const ownerKey = (identity?.viewKey || scope.viewKey || '').trim()
  if (!ownerKey || scope.signal.aborted || identity?.signal?.aborted) {
    return false
  }
  if (retired) {
    return false
  }
  if (activeOwnerKey !== null) {
    if (activeOwnerKey !== ownerKey) {
      retireNimiWorkspace()
      return false
    }
    if (activeIdentitySignal && identity?.signal && activeIdentitySignal !== identity.signal) {
      retireNimiWorkspace()
      return false
    }
    if (!activeIdentitySignal && identity?.signal) {
      activeIdentitySignal = identity.signal
    }
    if (activeScope !== scope) {
      activeScope = scope
      scopeGeneration += 1
    }
    return true
  }

  nimiStorageRequired = true
  activeOwnerKey = ownerKey
  activeIdentitySignal = identity?.signal ?? null
  activeScope = scope
  scopeGeneration += 1
  return true
}

export function clearActiveNimiScope(): void {
  if (activeScope !== null) {
    activeScope = null
    scopeGeneration += 1
  }
}

export function retireNimiWorkspace(): void {
  if (activeOwnerKey !== null || activeScope !== null) {
    retired = true
    activeScope = null
    scopeGeneration += 1
  }
}

export function storageName(base: string): string {
  if (!isNimiStorageMode()) {
    return base
  }
  if (!activeOwnerKey || retired) {
    throw new Error('Sign in before opening Chatbox storage.')
  }
  return namespacedStorageName(activeOwnerKey, base)
}

export function namespacedStorageName(owner: string, base: string): string {
  return `chatbox:nimi:${owner}:${base}`
}
