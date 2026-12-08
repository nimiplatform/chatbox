import type { NimiAppSessionSnapshot, NimiShellBootstrap } from '@nimiplatform/app-shell'
import {
  accountNamespace,
  enterWorkspace,
  requireVerifiedWorkspace,
  requiresVerifiedWorkspace,
  retireWorkspace,
  storageName,
} from '@shared/nimi/workspace-storage'
import localforage from 'localforage'

let configuredLocalForageName: string | null = null

function defaultConfigureLocalForage(name: string): boolean {
  if (configuredLocalForageName === name) return true
  if (localforage.config({ name }) !== true) return false
  configuredLocalForageName = name
  return true
}

export interface ChatboxWorkspaceGuardOptions {
  readonly requiresVerification?: boolean
  readonly realmEnvironmentId?: string
  readonly reloadDocument?: () => void
  readonly configureLocalForage?: (name: string) => boolean
}

export interface ChatboxWorkspaceGuard {
  sync(snapshot: NimiAppSessionSnapshot): Promise<boolean>
  handleRevoked(): void
  isReady(): boolean
}

export function isHostedWebBootstrap(bootstrap?: NimiShellBootstrap | null): boolean {
  return requiresVerifiedWorkspace || bootstrap?.carrier === 'hosted-web'
}

export function createChatboxWorkspaceGuard(options: ChatboxWorkspaceGuardOptions = {}): ChatboxWorkspaceGuard {
  const needsVerification = options.requiresVerification ?? requiresVerifiedWorkspace
  if (needsVerification) requireVerifiedWorkspace(true)
  const realmEnvironmentId = options.realmEnvironmentId || 'production'
  const reloadDocument = options.reloadDocument ?? (() => location.replace(`${location.origin}/`))
  const configureLocalForage = options.configureLocalForage ?? defaultConfigureLocalForage

  let configured = false
  let signedIn = false
  let ready = false
  let generation = 0

  return {
    isReady() {
      return ready
    },
    handleRevoked() {
      generation += 1
      ready = false
      if (signedIn) {
        signedIn = false
        if (needsVerification) retireWorkspace()
      }
    },
    async sync(snapshot: NimiAppSessionSnapshot): Promise<boolean> {
      const current = ++generation
      const status = snapshot.identity.status

      if (!needsVerification) {
        signedIn = status === 'signed-in'
        ready = status === 'signed-in' || snapshot.runtime.status === 'connected'
        return ready
      }

      if (status !== 'signed-in') {
        if (signedIn && status === 'signed-out') {
          signedIn = false
          retireWorkspace()
        }
        ready = false
        return false
      }

      const accountId = snapshot.identity.user?.accountId
      if (!accountId) {
        ready = false
        return false
      }

      const owner = await accountNamespace(realmEnvironmentId, accountId)
      if (current !== generation) return ready

      if (!enterWorkspace(owner)) {
        // Module-level repositories from a previous owner must never be reused.
        ready = false
        reloadDocument()
        return false
      }

      if (!configured) {
        if (!configureLocalForage(storageName('localforage'))) {
          ready = false
          throw new Error('Chatbox browser storage was already opened before account verification.')
        }
        configured = true
      }

      signedIn = true
      ready = true
      return true
    },
  }
}
