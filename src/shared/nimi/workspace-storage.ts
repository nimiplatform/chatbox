// Business storage names are selected only after the verified SDK exchange.
// A document never changes owners in place: the original app caches stores and
// queries at module scope, and those instances belong to its initial workspace.
declare const __NIMI_APP_WEB_CONFIG__: unknown
export const requiresVerifiedWorkspace = typeof __NIMI_APP_WEB_CONFIG__ !== 'undefined'
let namespace: string | null = null
let retired = false

export async function accountNamespace(environment: string, accountId: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([environment, accountId]))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function enterWorkspace(owner: string) {
  if (retired || (namespace && namespace !== owner)) return false
  namespace = owner
  return true
}

export function retireWorkspace() {
  if (namespace) retired = true
}

export function storageName(base: string) {
  if (!requiresVerifiedWorkspace) return base
  if (!namespace || retired) throw new Error('Sign in before opening Chatbox storage.')
  return namespacedStorageName(namespace, base)
}

export function namespacedStorageName(owner: string, base: string) {
  return `chatbox:nimi:${owner}:${base}`
}
