import type { BackupWorkspace } from '@chatbox/core/backup-v3'
import type { ByteSink, ClosableByteSource } from '@chatbox/core/io'
import { InMemorySessionRowStore } from '@chatbox/core/persistence'
import type {
  GeneratingMessageRef,
  SessionBranchMessagesRequest,
  SessionBranchPreviewRequest,
  SessionMessageMetadataRequest,
  SessionMessageRelationsRequest,
  SessionMessagesRequest,
  SessionMessagesSnapshot,
  SessionRowCommit,
  SessionRowIterationRequest,
  SessionRowMutationResult,
  SessionRowSnapshot,
  SessionRowStorePort,
  SessionRowWriter,
  SessionRowsDiff,
  SessionStoredRow,
  SessionThreadPage,
  SessionThreadPageRequest,
  SessionThreadRead,
  SessionThreadRequest,
  SessionThreadStateRequest,
  SessionTokenCacheRequest,
  SessionTokenCacheResult,
  SessionTranscriptPage,
  SessionTranscriptRequest,
} from '@chatbox/core/ports'
import type { MessageRowStatus, SessionRecordV2, ThreadRow } from '@chatbox/core/session/session-tree'
import { sortSessionRecords } from '@chatbox/core/utils/session-sort'
import type { NimiAppScope } from '@nimiplatform/app-shell'
import { requireActiveNimiScope } from '@shared/nimi/workspace-storage'
import type { ImageGeneration, ImageGenerationPage, SessionMetaPage, SessionMetaRecord } from '@shared/types'
import type { Storage } from '@/platform/interfaces'
import type { ImageGenerationStorage } from '@/storage/ImageGenerationStorage'
import type { SessionMetaStorage } from '@/storage/SessionMetaStorage'

type NimiStorageJsonValue = Parameters<NimiAppScope['client']['storage']['writeJson']>[1]

const MAX_INLINE_JSON_BYTES = 240 * 1024
const MAX_INLINE_JSON_DEPTH = 28
const MAX_INLINE_JSON_NODES = 90_000
const SAFE_DIRECT_SEGMENT_RE = /^[A-Za-z0-9_-]{1,64}$/
const SESSION_META_DEFAULT_PAGE_SIZE = 50
const IMAGE_GENERATION_PAGE_SIZE = 20

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function encodeUtf8Bytes(text: string): Uint8Array {
  const encoded: Uint8Array | ArrayLike<number> = textEncoder.encode(text)
  if (encoded instanceof Uint8Array) return encoded
  const copy = new Uint8Array(encoded.length)
  copy.set(encoded)
  return copy
}

export type NimiScopeProvider = () => NimiAppScope

function readErrorTokens(error: unknown): string[] {
  const tokens: string[] = []
  const visited = new Set<unknown>()
  let current: unknown = error
  while (current && typeof current === 'object' && !visited.has(current)) {
    visited.add(current)
    const record = current as Record<string, unknown>
    for (const field of ['reasonCode', 'code', 'name']) {
      const value = record[field]
      if (typeof value === 'string') tokens.push(value)
      else if (typeof value === 'number') tokens.push(String(value))
    }
    current = record.cause
  }
  return tokens
}

export function isNimiStorageNotFoundError(error: unknown): boolean {
  for (const token of readErrorTokens(error)) {
    if (token === 'not-found' || token === 'APP_STORAGE_ENTRY_NOT_FOUND' || token === 'NOT_FOUND' || token === 'NotFoundError' || token === '5') {
      return true
    }
  }
  return false
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
])

function sha256Hex(input: string): string {
  const bytes = textEncoder.encode(input)
  const bitLength = bytes.length * 8
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLength)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false)
  view.setUint32(paddedLength - 4, bitLength >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3)
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((word) => word.toString(16).padStart(8, '0')).join('')
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function encodeNimiStorageSegment(raw: string): string {
  if (SAFE_DIRECT_SEGMENT_RE.test(raw)) {
    return `k_${raw}`
  }
  const encoded = `x_${bytesToBase64Url(textEncoder.encode(raw))}`
  if (encoded.length <= 96) {
    return encoded
  }
  return `h_${sha256Hex(raw)}`
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fitsInlineJsonBounds(value: unknown, depth = 0, state = { nodes: 0 }): boolean {
  state.nodes += 1
  if (depth > MAX_INLINE_JSON_DEPTH || state.nodes > MAX_INLINE_JSON_NODES) {
    return false
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    return true
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!fitsInlineJsonBounds(item, depth + 1, state)) return false
    }
    return true
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) {
      if (!fitsInlineJsonBounds(item, depth + 1, state)) return false
    }
    return true
  }
  return false
}

function sanitizeJsonValue(value: unknown): { json: NimiStorageJsonValue; serialized: string } {
  const serialized = JSON.stringify(value) ?? 'null'
  return {
    json: JSON.parse(serialized) as NimiStorageJsonValue,
    serialized,
  }
}

async function readAssetBytes(
  scope: NimiAppScope,
  relativePath: string,
  assertCurrent: () => void
): Promise<Uint8Array | null> {
  assertCurrent()
  let readResult: Awaited<ReturnType<NimiAppScope['client']['storage']['assets']['read']>>
  try {
    readResult = await scope.client.storage.assets.read({ relativePath })
  } catch (error) {
    if (isNimiStorageNotFoundError(error)) {
      return null
    }
    throw error
  }
  assertCurrent()
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of readResult.body) {
    assertCurrent()
    const copy = new Uint8Array(chunk.byteLength)
    copy.set(chunk)
    chunks.push(copy)
    total += copy.byteLength
  }
  assertCurrent()
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

async function removeAssetQuietly(scope: NimiAppScope, relativePath: string): Promise<void> {
  try {
    await scope.client.storage.assets.remove(relativePath)
  } catch (error) {
    if (!isNimiStorageNotFoundError(error)) {
      throw error
    }
  }
}

interface StoredJsonEnvelope {
  readonly __nimiV: 1
  readonly value?: NimiStorageJsonValue
  readonly assetRef?: string
}

interface StoredIndexDocument {
  readonly version: 1
  readonly keys: readonly string[]
}

/**
 * Bounded key-value JSON collection backed by Nimi Runtime-mediated storage
 * (`scope.client.storage.readJson`/`writeJson`/`removeJson`), automatically
 * spilling payloads over 240 KiB or deep object graphs into `scope.client.storage.assets`.
 */
export class NimiScopedJsonCollection<T> {
  private readonly namespace: string
  private readonly getScope: NimiScopeProvider
  private lastScope: NimiAppScope | null = null
  private readonly spilledKeys = new Set<string>()
  private mutationQueue: Promise<void> = Promise.resolve()

  constructor(namespace: string, getScope: NimiScopeProvider = requireActiveNimiScope) {
    this.namespace = namespace.replace(/^\/+|\/+$/g, '')
    this.getScope = getScope
  }

  private captureScope(): { scope: NimiAppScope; assertCurrent: () => void } {
    const scope = this.getScope()
    if (scope.signal.aborted) {
      throw new Error('Chatbox Nimi storage scope is no longer active.')
    }
    if (this.lastScope !== scope) {
      this.lastScope = scope
      this.spilledKeys.clear()
      this.mutationQueue = Promise.resolve()
    }
    return {
      scope,
      assertCurrent: () => {
        const current = this.getScope()
        if (current !== scope || scope.signal.aborted) {
          throw new Error('Chatbox Nimi storage scope changed during operation.')
        }
      },
    }
  }

  private get indexPath(): string {
    return `${this.namespace}/index.json`
  }

  private entryPath(key: string): string {
    return `${this.namespace}/entries/${encodeNimiStorageSegment(key)}.json`
  }

  private largeAssetPath(key: string): string {
    return `${this.namespace}/large/${encodeNimiStorageSegment(key)}.json`
  }

  private enqueue<R>(operation: (ctx: { scope: NimiAppScope; assertCurrent: () => void }) => Promise<R>): Promise<R> {
    const ctx = this.captureScope()
    const next = this.mutationQueue.catch(() => undefined).then(() => {
      ctx.assertCurrent()
      return operation(ctx)
    })
    this.mutationQueue = next.then(
      () => undefined,
      () => undefined
    )
    return next
  }

  private async readIndexKeys(ctx: { scope: NimiAppScope; assertCurrent: () => void }): Promise<string[]> {
    ctx.assertCurrent()
    try {
      const doc = await ctx.scope.client.storage.readJson(this.indexPath)
      ctx.assertCurrent()
      if (isPlainRecord(doc.value)) {
        if (typeof doc.value.assetRef === 'string') {
          const bytes = await readAssetBytes(ctx.scope, doc.value.assetRef, ctx.assertCurrent)
          if (!bytes) return []
          const parsed = JSON.parse(textDecoder.decode(bytes)) as unknown
          if (isPlainRecord(parsed) && Array.isArray(parsed.keys)) {
            return parsed.keys.filter((item): item is string => typeof item === 'string')
          }
          return []
        }
        if (Array.isArray(doc.value.keys)) {
          return doc.value.keys.filter((item): item is string => typeof item === 'string')
        }
      }
      return []
    } catch (error) {
      if (isNimiStorageNotFoundError(error)) {
        return []
      }
      throw error
    }
  }

  private async writeIndexKeys(
    ctx: { scope: NimiAppScope; assertCurrent: () => void },
    keys: readonly string[]
  ): Promise<void> {
    ctx.assertCurrent()
    const payload: StoredIndexDocument = { version: 1, keys: [...keys] }
    const serialized = JSON.stringify(payload)
    const byteLength = textEncoder.encode(serialized).byteLength
    const indexAssetPath = `${this.namespace}/large/index.json`
    if (byteLength <= MAX_INLINE_JSON_BYTES) {
      await ctx.scope.client.storage.writeJson(this.indexPath, payload as unknown as NimiStorageJsonValue)
    } else {
      await ctx.scope.client.storage.assets.write({
        relativePath: indexAssetPath,
        body: encodeUtf8Bytes(serialized),
        mediaType: 'application/json',
        overwrite: true,
      })
      ctx.assertCurrent()
      await ctx.scope.client.storage.writeJson(this.indexPath, {
        __nimiV: 1,
        assetRef: indexAssetPath,
      })
    }
    ctx.assertCurrent()
  }

  private async writeEntryWithoutIndex(
    ctx: { scope: NimiAppScope; assertCurrent: () => void },
    key: string,
    value: T
  ): Promise<void> {
    ctx.assertCurrent()
    const { json, serialized } = sanitizeJsonValue(value)
    const envelope: StoredJsonEnvelope = { __nimiV: 1, value: json }
    const envelopeBytes = textEncoder.encode(JSON.stringify(envelope)).byteLength
    const entryPath = this.entryPath(key)
    const largePath = this.largeAssetPath(key)

    if (envelopeBytes <= MAX_INLINE_JSON_BYTES && fitsInlineJsonBounds(envelope)) {
      await ctx.scope.client.storage.writeJson(entryPath, envelope as unknown as NimiStorageJsonValue)
      ctx.assertCurrent()
      if (this.spilledKeys.delete(key)) {
        await removeAssetQuietly(ctx.scope, largePath).catch(() => undefined)
      }
    } else {
      await ctx.scope.client.storage.assets.write({
        relativePath: largePath,
        body: encodeUtf8Bytes(serialized),
        mediaType: 'application/json',
        overwrite: true,
      })
      ctx.assertCurrent()
      const pointer: StoredJsonEnvelope = { __nimiV: 1, assetRef: largePath }
      await ctx.scope.client.storage.writeJson(entryPath, pointer as unknown as NimiStorageJsonValue)
      this.spilledKeys.add(key)
      ctx.assertCurrent()
    }
  }

  async get(key: string): Promise<T | null> {
    const ctx = this.captureScope()
    let doc: Awaited<ReturnType<NimiAppScope['client']['storage']['readJson']>>
    try {
      doc = await ctx.scope.client.storage.readJson(this.entryPath(key))
    } catch (error) {
      if (isNimiStorageNotFoundError(error)) {
        return null
      }
      throw error
    }
    ctx.assertCurrent()
    if (isPlainRecord(doc.value) && doc.value.__nimiV === 1) {
      if (typeof doc.value.assetRef === 'string') {
        const bytes = await readAssetBytes(ctx.scope, doc.value.assetRef, ctx.assertCurrent)
        if (!bytes) return null
        return JSON.parse(textDecoder.decode(bytes)) as T
      }
      return (doc.value.value ?? null) as T | null
    }
    return (doc.value ?? null) as T | null
  }

  async set(key: string, value: T): Promise<void> {
    return this.enqueue(async (ctx) => {
      await this.writeEntryWithoutIndex(ctx, key, value)
      const keys = await this.readIndexKeys(ctx)
      if (!keys.includes(key)) {
        keys.push(key)
        await this.writeIndexKeys(ctx, keys)
      }
    })
  }

  async setMany(entries: ReadonlyArray<readonly [string, T]>): Promise<void> {
    if (entries.length === 0) {
      this.captureScope()
      return
    }
    return this.enqueue(async (ctx) => {
      const keys = await this.readIndexKeys(ctx)
      const keySet = new Set(keys)
      let indexChanged = false
      for (const [key, value] of entries) {
        await this.writeEntryWithoutIndex(ctx, key, value)
        if (!keySet.has(key)) {
          keySet.add(key)
          keys.push(key)
          indexChanged = true
        }
      }
      if (indexChanged) {
        await this.writeIndexKeys(ctx, keys)
      }
    })
  }

  async remove(key: string): Promise<void> {
    return this.removeMany([key])
  }

  async removeMany(keysToRemove: readonly string[]): Promise<void> {
    if (keysToRemove.length === 0) {
      this.captureScope()
      return
    }
    return this.enqueue(async (ctx) => {
      const unique = [...new Set(keysToRemove)]
      for (const key of unique) {
        ctx.assertCurrent()
        try {
          await ctx.scope.client.storage.removeJson(this.entryPath(key))
        } catch (error) {
          if (!isNimiStorageNotFoundError(error)) {
            throw error
          }
        }
        this.spilledKeys.delete(key)
        await removeAssetQuietly(ctx.scope, this.largeAssetPath(key)).catch(() => undefined)
      }
      ctx.assertCurrent()
      const removeSet = new Set(unique)
      const existing = await this.readIndexKeys(ctx)
      const remaining = existing.filter((key) => !removeSet.has(key))
      if (remaining.length !== existing.length) {
        await this.writeIndexKeys(ctx, remaining)
      }
    })
  }

  async keys(): Promise<string[]> {
    const ctx = this.captureScope()
    return this.readIndexKeys(ctx)
  }

  async entries(): Promise<Array<[string, T]>> {
    const ctx = this.captureScope()
    const keys = await this.readIndexKeys(ctx)
    const result: Array<[string, T]> = []
    for (const key of keys) {
      ctx.assertCurrent()
      const value = await this.get(key)
      ctx.assertCurrent()
      if (value !== null) {
        result.push([key, value])
      }
    }
    return result
  }

  async clear(): Promise<void> {
    return this.enqueue(async (ctx) => {
      const keys = await this.readIndexKeys(ctx)
      for (const key of keys) {
        ctx.assertCurrent()
        try {
          await ctx.scope.client.storage.removeJson(this.entryPath(key))
        } catch (error) {
          if (!isNimiStorageNotFoundError(error)) {
            throw error
          }
        }
        this.spilledKeys.delete(key)
        await removeAssetQuietly(ctx.scope, this.largeAssetPath(key)).catch(() => undefined)
      }
      ctx.assertCurrent()
      try {
        await ctx.scope.client.storage.removeJson(this.indexPath)
      } catch (error) {
        if (!isNimiStorageNotFoundError(error)) {
          throw error
        }
      }
      await removeAssetQuietly(ctx.scope, `${this.namespace}/large/index.json`).catch(() => undefined)
    })
  }
}

/** Primary Chatbox key-value store backed by `scope.client.storage`. */
export class NimiRuntimeKVStorage implements Storage {
  private readonly collection: NimiScopedJsonCollection<unknown>

  constructor(getScope: NimiScopeProvider = requireActiveNimiScope) {
    this.collection = new NimiScopedJsonCollection<unknown>('chatbox/kv', getScope)
  }

  public getStorageType(): string {
    return 'NIMI_STORAGE'
  }

  public async setStoreValue(key: string, value: unknown): Promise<void> {
    await this.collection.set(key, value)
  }

  public async getStoreValue(key: string): Promise<unknown> {
    return this.collection.get(key)
  }

  public async delStoreValue(key: string): Promise<void> {
    await this.collection.remove(key)
  }

  public async delStoreValues(keys: string[]): Promise<void> {
    await this.collection.removeMany(keys)
  }

  public async copyStoreValue(source: string, destination: string): Promise<boolean> {
    const existing = await this.collection.get(source)
    if (existing === null) {
      return false
    }
    if (source !== destination) {
      await this.collection.set(destination, existing)
    }
    return true
  }

  public async getAllStoreValues(): Promise<{ [key: string]: unknown }> {
    const entries = await this.collection.entries()
    const result: { [key: string]: unknown } = {}
    for (const [key, value] of entries) {
      result[key] = value
    }
    return result
  }

  public async getAllStoreKeys(): Promise<string[]> {
    return this.collection.keys()
  }

  public async setAllStoreValues(data: { [key: string]: unknown }): Promise<void> {
    await this.collection.setMany(Object.entries(data))
  }
}

/** Chatbox blob/image store backed by `scope.client.storage.assets` + JSON key index. */
export class NimiRuntimeBlobStorage {
  private readonly getScope: NimiScopeProvider
  private readonly indexCollection: NimiScopedJsonCollection<true>

  constructor(getScope: NimiScopeProvider = requireActiveNimiScope) {
    this.getScope = getScope
    this.indexCollection = new NimiScopedJsonCollection<true>('chatbox/blob-keys', getScope)
  }

  private captureScope(): { scope: NimiAppScope; assertCurrent: () => void } {
    const scope = this.getScope()
    if (scope.signal.aborted) {
      throw new Error('Chatbox Nimi storage scope is no longer active.')
    }
    return {
      scope,
      assertCurrent: () => {
        const current = this.getScope()
        if (current !== scope || scope.signal.aborted) {
          throw new Error('Chatbox Nimi storage scope changed during blob operation.')
        }
      },
    }
  }

  private assetPath(key: string): string {
    return `chatbox/blobs/${encodeNimiStorageSegment(key)}.bin`
  }

  public async setStoreBlob(key: string, value: string): Promise<void> {
    const ctx = this.captureScope()
    await ctx.scope.client.storage.assets.write({
      relativePath: this.assetPath(key),
      body: encodeUtf8Bytes(value),
      mediaType: 'text/plain',
      overwrite: true,
    })
    ctx.assertCurrent()
    await this.indexCollection.set(key, true)
    ctx.assertCurrent()
  }

  public async getStoreBlob(key: string): Promise<string | null> {
    const ctx = this.captureScope()
    const bytes = await readAssetBytes(ctx.scope, this.assetPath(key), ctx.assertCurrent)
    if (!bytes) {
      return null
    }
    return textDecoder.decode(bytes)
  }

  public async delStoreBlob(key: string): Promise<void> {
    const ctx = this.captureScope()
    await removeAssetQuietly(ctx.scope, this.assetPath(key))
    ctx.assertCurrent()
    await this.indexCollection.remove(key)
    ctx.assertCurrent()
  }

  public async listStoreBlobKeys(): Promise<string[]> {
    this.captureScope()
    return this.indexCollection.keys()
  }
}

function sortArchivedSessionRecords(records: SessionMetaRecord[]): SessionMetaRecord[] {
  return records
    .filter((record) => record.archivedAt !== undefined)
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0))
}

/** Chatbox session metadata repository backed by `scope.client.storage`. */
export class NimiSessionMetaStorage implements SessionMetaStorage {
  private readonly getScope: NimiScopeProvider
  private readonly collection: NimiScopedJsonCollection<SessionMetaRecord>
  private boundScope: NimiAppScope | null = null
  private initPromise: Promise<void> | null = null
  private records = new Map<string, SessionMetaRecord>()

  constructor(getScope: NimiScopeProvider = requireActiveNimiScope) {
    this.getScope = getScope
    this.collection = new NimiScopedJsonCollection<SessionMetaRecord>('chatbox/session-meta', getScope)
  }

  private async ensureLoaded(): Promise<NimiAppScope> {
    const scope = this.getScope()
    if (scope.signal.aborted) {
      this.boundScope = null
      this.initPromise = null
      this.records.clear()
      throw new Error('Chatbox Nimi storage scope is no longer active.')
    }
    if (this.boundScope !== scope) {
      this.boundScope = scope
      this.records.clear()
      this.initPromise = null
    }
    if (!this.initPromise) {
      const targetScope = scope
      this.initPromise = this.collection
        .entries()
        .then((entries) => {
          if (this.boundScope !== targetScope || targetScope.signal.aborted) {
            throw new Error('Chatbox Nimi storage scope changed during initialization.')
          }
          this.records.clear()
          for (const [, record] of entries) {
            this.records.set(record.id, { ...record })
          }
        })
        .catch((error) => {
          if (this.boundScope === targetScope) {
            this.initPromise = null
          }
          throw error
        })
    }
    await this.initPromise
    if (this.getScope() !== scope || scope.signal.aborted) {
      throw new Error('Chatbox Nimi storage scope is no longer active.')
    }
    return scope
  }

  async initialize(): Promise<void> {
    await this.ensureLoaded()
  }

  async create(record: SessionMetaRecord): Promise<void> {
    const scope = await this.ensureLoaded()
    if (this.records.has(record.id)) {
      throw new DOMException(`Session meta record "${record.id}" already exists.`, 'ConstraintError')
    }
    const copy = { ...record }
    await this.collection.set(copy.id, copy)
    if (this.boundScope === scope && !scope.signal.aborted) {
      this.records.set(copy.id, copy)
    }
  }

  async createMany(records: SessionMetaRecord[]): Promise<void> {
    const scope = await this.ensureLoaded()
    if (records.length === 0) return
    const copies = records.map((record) => ({ ...record }))
    await this.collection.setMany(copies.map((record) => [record.id, record] as const))
    if (this.boundScope === scope && !scope.signal.aborted) {
      for (const copy of copies) {
        this.records.set(copy.id, copy)
      }
    }
  }

  async update(id: string, updates: Partial<SessionMetaRecord>): Promise<SessionMetaRecord | null> {
    const scope = await this.ensureLoaded()
    const existing = this.records.get(id)
    if (!existing) return null
    const updated: SessionMetaRecord = { ...existing, ...updates }
    await this.collection.set(id, updated)
    if (this.boundScope === scope && !scope.signal.aborted) {
      this.records.set(id, updated)
    }
    return { ...updated }
  }

  async getById(id: string): Promise<SessionMetaRecord | null> {
    await this.ensureLoaded()
    const found = this.records.get(id)
    return found ? { ...found } : null
  }

  async delete(id: string): Promise<void> {
    const scope = await this.ensureLoaded()
    await this.collection.remove(id)
    if (this.boundScope === scope && !scope.signal.aborted) {
      this.records.delete(id)
    }
  }

  async deleteMany(ids: string[]): Promise<void> {
    const scope = await this.ensureLoaded()
    if (ids.length === 0) return
    await this.collection.removeMany(ids)
    if (this.boundScope === scope && !scope.signal.aborted) {
      for (const id of ids) {
        this.records.delete(id)
      }
    }
  }

  async getAll(): Promise<SessionMetaRecord[]> {
    await this.ensureLoaded()
    return sortSessionRecords([...this.records.values()].map((record) => ({ ...record })))
  }

  async getAllIncludingHidden(): Promise<SessionMetaRecord[]> {
    await this.ensureLoaded()
    return [...this.records.values()]
      .map((record) => ({ ...record }))
      .sort((a, b) => b.sortOrder - a.sortOrder)
  }

  async *iterateIds(): AsyncGenerator<string> {
    await this.ensureLoaded()
    const ids = [...this.records.keys()].sort()
    for (const id of ids) {
      yield id
    }
  }

  async getArchived(): Promise<SessionMetaRecord[]> {
    await this.ensureLoaded()
    return sortArchivedSessionRecords([...this.records.values()].map((record) => ({ ...record })))
  }

  async getArchivedPage(cursor = 0, limit = SESSION_META_DEFAULT_PAGE_SIZE): Promise<SessionMetaPage> {
    const all = await this.getArchived()
    const items = all.slice(cursor, cursor + limit)
    const nextCursor = cursor + items.length < all.length ? cursor + items.length : null
    return { items, nextCursor, total: all.length }
  }

  async getPage(
    cursor = 0,
    limit = SESSION_META_DEFAULT_PAGE_SIZE,
    folderIds: readonly string[] = []
  ): Promise<SessionMetaPage> {
    await this.ensureLoaded()
    const visible = sortSessionRecords([...this.records.values()], folderIds)
    const items = visible.slice(cursor, cursor + limit).map((record) => ({ ...record }))
    const nextCursor = cursor + items.length < visible.length ? cursor + items.length : null
    return { items, nextCursor, total: visible.length }
  }

  async getTotal(): Promise<number> {
    await this.ensureLoaded()
    return sortSessionRecords([...this.records.values()]).length
  }

  async getAllTotal(): Promise<number> {
    await this.ensureLoaded()
    return this.records.size
  }

  async getArchivedTotal(): Promise<number> {
    return (await this.getArchived()).length
  }

  async clear(): Promise<void> {
    const scope = await this.ensureLoaded()
    await this.collection.clear()
    if (this.boundScope === scope && !scope.signal.aborted) {
      this.records.clear()
    }
  }
}

interface PersistedSessionRowEntry {
  readonly snapshot: SessionRowSnapshot | null
  readonly revision: number
}

async function seedTombstoneRevision(
  store: InMemorySessionRowStore,
  sessionId: string,
  revision: number
): Promise<void> {
  if (!Number.isSafeInteger(revision) || revision < 2) {
    return
  }
  const threadId = '__nimi_tombstone__'
  const thread: ThreadRow = {
    sessionId,
    threadId,
    threadOrder: -1,
    name: null,
    createdAt: 0,
    rootMessageId: null,
    activeLeafMessageId: null,
    compactionPoints: [],
  }
  const record: SessionRecordV2 = {
    id: sessionId,
    name: '',
    type: 'chat',
    activeThreadId: threadId,
    storageFormat: 'rows',
    rowFormatVersion: 3,
    rowAuthority: 1,
  }
  await store.writeRows(
    {
      rows: { sessionId, threads: [thread], messages: [] },
      record,
      revision: revision - 1,
    },
    null
  )
  await store.deleteRows(sessionId, revision - 1)
}

/**
 * Durable Chatbox `SessionRowStorePort` backed by Nimi Runtime-mediated storage
 * (`scope.client.storage`), delegating relational/tree/transcript queries to an
 * in-memory index hydrated from and durably flushed to `scope.client.storage`.
 */
export class NimiSessionRowStore implements SessionRowStorePort {
  private readonly getScope: NimiScopeProvider
  private readonly collection: NimiScopedJsonCollection<PersistedSessionRowEntry>
  private boundScope: NimiAppScope | null = null
  private initPromise: Promise<void> | null = null
  private inner = new InMemorySessionRowStore()
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(getScope: NimiScopeProvider = requireActiveNimiScope) {
    this.getScope = getScope
    this.collection = new NimiScopedJsonCollection<PersistedSessionRowEntry>('chatbox/session-rows', getScope)
  }

  private async ensureInitialized(): Promise<{ scope: NimiAppScope; inner: InMemorySessionRowStore }> {
    const scope = this.getScope()
    if (scope.signal.aborted) {
      this.boundScope = null
      this.initPromise = null
      this.inner = new InMemorySessionRowStore()
      throw new Error('Chatbox Nimi storage scope is no longer active.')
    }
    if (this.boundScope !== scope) {
      this.boundScope = scope
      this.inner = new InMemorySessionRowStore()
      this.initPromise = null
      this.writeQueue = Promise.resolve()
    }
    if (!this.initPromise) {
      const targetScope = scope
      const nextInner = new InMemorySessionRowStore()
      this.initPromise = this.collection
        .entries()
        .then(async (entries) => {
          await nextInner.initialize()
          for (const [sessionId, entry] of entries) {
            if (this.boundScope !== targetScope || targetScope.signal.aborted) {
              throw new Error('Chatbox Nimi storage scope changed during row hydration.')
            }
            if (entry.snapshot) {
              await nextInner.writeRows(entry.snapshot)
            } else if (typeof entry.revision === 'number') {
              await seedTombstoneRevision(nextInner, sessionId, entry.revision)
            }
          }
          if (this.boundScope !== targetScope || targetScope.signal.aborted) {
            throw new Error('Chatbox Nimi storage scope changed during row hydration.')
          }
          this.inner = nextInner
        })
        .catch((error) => {
          if (this.boundScope === targetScope) {
            this.initPromise = null
          }
          throw error
        })
    }
    await this.initPromise
    if (this.getScope() !== scope || scope.signal.aborted) {
      throw new Error('Chatbox Nimi storage scope is no longer active.')
    }
    return { scope, inner: this.inner }
  }

  private enqueueWrite<R>(action: () => Promise<R>): Promise<R> {
    const next = this.writeQueue.catch(() => undefined).then(action)
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    )
    return next
  }

  private async persistSession(sessionId: string, inner: InMemorySessionRowStore, scope: NimiAppScope): Promise<void> {
    const snapshot = await inner.readSnapshot(sessionId)
    const revision = await inner.getRevision(sessionId)
    if (this.getScope() !== scope || scope.signal.aborted) {
      throw new Error('Chatbox Nimi storage scope is no longer active.')
    }
    if (snapshot) {
      await this.collection.set(sessionId, { snapshot, revision: snapshot.revision })
    } else if (revision !== null) {
      await this.collection.set(sessionId, { snapshot: null, revision })
    } else {
      await this.collection.remove(sessionId)
    }
  }

  private async restoreMemorySession(
    inner: InMemorySessionRowStore,
    sessionId: string,
    previousSnapshot: SessionRowSnapshot | null,
    previousRevision: number | null
  ): Promise<void> {
    // Re-sync the single session in `inner` from its pre-mutation snapshot if durable persistence failed.
    const allSnapshots = inner.snapshot().filter((entry) => entry.rows.sessionId !== sessionId)
    const rebuilt = new InMemorySessionRowStore()
    await rebuilt.initialize()
    for (const snap of allSnapshots) {
      await rebuilt.writeRows(snap)
    }
    if (previousSnapshot) {
      await rebuilt.writeRows(previousSnapshot)
    } else if (previousRevision !== null) {
      await seedTombstoneRevision(rebuilt, sessionId, previousRevision)
    }
    this.inner = rebuilt
  }

  async initialize(): Promise<void> {
    await this.ensureInitialized()
  }

  async readSnapshot(sessionId: string): Promise<SessionRowSnapshot | null> {
    const { inner } = await this.ensureInitialized()
    return inner.readSnapshot(sessionId)
  }

  async readThreadsPage(request: SessionThreadPageRequest): Promise<SessionThreadPage | null> {
    const { inner } = await this.ensureInitialized()
    return inner.readThreadsPage(request)
  }

  async readMessages(request: SessionMessagesRequest): Promise<SessionMessagesSnapshot | null> {
    const { inner } = await this.ensureInitialized()
    return inner.readMessages(request)
  }

  async readCommit(sessionId: string): Promise<SessionRowCommit | null> {
    const { inner } = await this.ensureInitialized()
    return inner.readCommit(sessionId)
  }

  async readExportCommit(sessionId: string): Promise<SessionRowCommit | null> {
    const { inner } = await this.ensureInitialized()
    return inner.readExportCommit(sessionId)
  }

  async readThread(request: SessionThreadRequest): Promise<SessionThreadRead | null> {
    const { inner } = await this.ensureInitialized()
    return inner.readThread(request)
  }

  async readTranscriptWindow(request: SessionTranscriptRequest): Promise<SessionTranscriptPage | null> {
    const { inner } = await this.ensureInitialized()
    return inner.readTranscriptWindow(request)
  }

  async readBranchPreview(request: SessionBranchPreviewRequest) {
    const { inner } = await this.ensureInitialized()
    return inner.readBranchPreview(request)
  }

  async readBranchMessagesPage(request: SessionBranchMessagesRequest) {
    const { inner } = await this.ensureInitialized()
    return inner.readBranchMessagesPage(request)
  }

  async readMessageMetadata(request: SessionMessageMetadataRequest) {
    const { inner } = await this.ensureInitialized()
    return inner.readMessageMetadata(request)
  }

  async readMessageRelationsPage(request: SessionMessageRelationsRequest) {
    const { inner } = await this.ensureInitialized()
    return inner.readMessageRelationsPage(request)
  }

  async readThreadState(request: SessionThreadStateRequest) {
    const { inner } = await this.ensureInitialized()
    return inner.readThreadState(request)
  }

  async readThreadSummariesPage(request: SessionThreadPageRequest) {
    const { inner } = await this.ensureInitialized()
    return inner.readThreadSummariesPage(request)
  }

  async readTokenCache(request: SessionTokenCacheRequest) {
    const { inner } = await this.ensureInitialized()
    return inner.readTokenCache(request)
  }

  async acceptTokenCache(results: readonly SessionTokenCacheResult[]): Promise<void> {
    const { inner } = await this.ensureInitialized()
    await inner.acceptTokenCache(results)
  }

  async *iterateRows(request: SessionRowIterationRequest): AsyncGenerator<SessionStoredRow> {
    const { inner } = await this.ensureInitialized()
    yield* inner.iterateRows(request)
  }

  async stageRows(commit: SessionRowCommit, expectedRevision: number | null): Promise<SessionRowWriter> {
    const { inner } = await this.ensureInitialized()
    const writer = await inner.stageRows(commit, expectedRevision)
    const sessionId = commit.record.id
    return {
      appendThread: (thread) => writer.appendThread(thread),
      appendMessage: (row) => writer.appendMessage(row),
      dispose: () => writer.dispose(),
      publish: () =>
        this.enqueueWrite(async () => {
          const { scope, inner: currentInner } = await this.ensureInitialized()
          const previousSnapshot = await currentInner.readSnapshot(sessionId)
          const previousRevision = await currentInner.getRevision(sessionId)
          await writer.publish()
          try {
            await this.persistSession(sessionId, currentInner, scope)
          } catch (error) {
            await this.restoreMemorySession(currentInner, sessionId, previousSnapshot, previousRevision).catch(
              () => undefined
            )
            throw error
          }
        }),
    }
  }

  writeRows(snapshot: SessionRowSnapshot, expectedRevision?: number | null): Promise<void> {
    return this.enqueueWrite(async () => {
      const { scope, inner } = await this.ensureInitialized()
      const sessionId = snapshot.rows.sessionId
      const previousSnapshot = sessionId ? await inner.readSnapshot(sessionId) : null
      const previousRevision = sessionId ? await inner.getRevision(sessionId) : null
      await inner.writeRows(snapshot, expectedRevision)
      try {
        await this.persistSession(sessionId, inner, scope)
      } catch (error) {
        await this.restoreMemorySession(inner, sessionId, previousSnapshot, previousRevision).catch(() => undefined)
        throw error
      }
    })
  }

  applyDiff(
    diff: SessionRowsDiff,
    commit: SessionRowCommit,
    expectedRevision?: number
  ): Promise<SessionRowMutationResult> {
    return this.enqueueWrite(async () => {
      const { scope, inner } = await this.ensureInitialized()
      const sessionId = diff.sessionId
      const previousSnapshot = sessionId ? await inner.readSnapshot(sessionId) : null
      const previousRevision = sessionId ? await inner.getRevision(sessionId) : null
      const result = await inner.applyDiff(diff, commit, expectedRevision)
      try {
        await this.persistSession(sessionId, inner, scope)
      } catch (error) {
        await this.restoreMemorySession(inner, sessionId, previousSnapshot, previousRevision).catch(() => undefined)
        throw error
      }
      return result
    })
  }

  deleteRows(sessionId: string, expectedRevision?: number | null): Promise<void> {
    return this.enqueueWrite(async () => {
      const { scope, inner } = await this.ensureInitialized()
      const previousSnapshot = await inner.readSnapshot(sessionId)
      const previousRevision = await inner.getRevision(sessionId)
      await inner.deleteRows(sessionId, expectedRevision)
      try {
        await this.persistSession(sessionId, inner, scope)
      } catch (error) {
        await this.restoreMemorySession(inner, sessionId, previousSnapshot, previousRevision).catch(() => undefined)
        throw error
      }
    })
  }

  async hasRows(sessionId: string): Promise<boolean> {
    const { inner } = await this.ensureInitialized()
    return inner.hasRows(sessionId)
  }

  async getRevision(sessionId: string): Promise<number | null> {
    const { inner } = await this.ensureInitialized()
    return inner.getRevision(sessionId)
  }

  async listSessionIds(): Promise<string[]> {
    const { inner } = await this.ensureInitialized()
    return (await inner.listSessionIds()).sort()
  }

  async findMessagesByStatus(status: MessageRowStatus): Promise<GeneratingMessageRef[]> {
    const { inner } = await this.ensureInitialized()
    return inner.findMessagesByStatus(status)
  }
}

function normalizeImageGenerationRecord(record: ImageGeneration): ImageGeneration {
  if (record.model && record.prompt && record.referenceImages && record.generatedImages) return record
  return {
    ...record,
    model: record.model ?? { provider: '', modelId: '' },
    prompt: record.prompt ?? '',
    referenceImages: record.referenceImages ?? [],
    generatedImages: record.generatedImages ?? [],
  }
}

/** Chatbox image generation history backed by `scope.client.storage`. */
export class NimiImageGenerationStorage implements ImageGenerationStorage {
  private readonly collection: NimiScopedJsonCollection<ImageGeneration>

  constructor(getScope: NimiScopeProvider = requireActiveNimiScope) {
    this.collection = new NimiScopedJsonCollection<ImageGeneration>('chatbox/image-generation', getScope)
  }

  async initialize(): Promise<void> {
    await this.collection.keys()
  }

  async create(record: ImageGeneration): Promise<void> {
    const existing = await this.collection.get(record.id)
    if (existing) {
      throw new DOMException(`Image generation record "${record.id}" already exists.`, 'ConstraintError')
    }
    await this.collection.set(record.id, record)
  }

  async update(id: string, updates: Partial<ImageGeneration>): Promise<ImageGeneration | null> {
    const existing = await this.getById(id)
    if (!existing) return null
    const updated = { ...existing, ...updates }
    await this.collection.set(id, updated)
    return updated
  }

  async getById(id: string): Promise<ImageGeneration | null> {
    const found = await this.collection.get(id)
    return found ? normalizeImageGenerationRecord(found) : null
  }

  async delete(id: string): Promise<void> {
    await this.collection.remove(id)
  }

  async getPage(cursor = 0, limit = IMAGE_GENERATION_PAGE_SIZE): Promise<ImageGenerationPage> {
    const entries = await this.collection.entries()
    const listable = entries
      .map(([, record]) => normalizeImageGenerationRecord(record))
      .filter((record) => record.createdAt !== undefined)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    const items = listable.slice(cursor, cursor + limit)
    const nextCursor = cursor + items.length < listable.length ? cursor + items.length : null
    return { items, nextCursor, total: listable.length }
  }

  async getTotal(): Promise<number> {
    return (await this.collection.keys()).length
  }
}

/** In-memory scratch workspace for backup import/export in Nimi mode (zero IndexedDB). */
export class NimiMemoryBackupWorkspace implements BackupWorkspace {
  private files = new Map<string, Uint8Array>()
  private catalog = new Map<string, Array<{ key: string; value: string }>>()
  private disposed = false

  constructor(readonly jobId: string) {}

  private assertActive(): void {
    if (this.disposed) throw new Error('Backup workspace is disposed')
  }

  async createFile(name: string): Promise<ByteSink> {
    this.assertActive()
    const chunks: Uint8Array[] = []
    let total = 0
    let closed = false
    return {
      write: async (bytes) => {
        if (closed || this.disposed) throw new Error('Backup file is closed')
        const copy = new Uint8Array(bytes.length)
        copy.set(bytes)
        chunks.push(copy)
        total += copy.length
      },
      close: async () => {
        if (closed) return
        const merged = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) {
          merged.set(chunk, offset)
          offset += chunk.length
        }
        this.files.set(name, merged)
        closed = true
      },
      abort: async () => {
        closed = true
        chunks.length = 0
        this.files.delete(name)
      },
    }
  }

  async openFile(name: string): Promise<ClosableByteSource> {
    this.assertActive()
    const data = this.files.get(name)
    if (!data) throw new Error('Backup file is unavailable')
    let closed = false
    const readBytes = async (offset: number, length: number) => {
      if (closed || this.disposed) throw new Error('Backup file is closed')
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > data.length ||
        !Number.isSafeInteger(length) ||
        length < 0
      ) {
        throw new Error('Invalid backup file range')
      }
      return data.slice(offset, Math.min(data.length, offset + length))
    }
    return {
      size: data.length,
      readBytes,
      close: async () => {
        closed = true
      },
      async *chunks() {
        const chunkSize = 256 * 1024
        for (let offset = 0; offset < data.length; offset += chunkSize) {
          yield await readBytes(offset, Math.min(chunkSize, data.length - offset))
        }
      },
    }
  }

  async put(table: string, key: string, value: string): Promise<boolean> {
    this.assertActive()
    const list = this.catalog.get(table) ?? []
    if (list.some((entry) => entry.key === key)) {
      return false
    }
    list.push({ key, value })
    this.catalog.set(table, list)
    return true
  }

  async get(table: string, key: string): Promise<string | null> {
    this.assertActive()
    return this.catalog.get(table)?.find((entry) => entry.key === key)?.value ?? null
  }

  async *entries(table: string): AsyncIterable<{ key: string; value: string }> {
    this.assertActive()
    for (const entry of this.catalog.get(table) ?? []) {
      yield { key: entry.key, value: entry.value }
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.files.clear()
    this.catalog.clear()
  }
}
