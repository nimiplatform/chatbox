import type { SessionRowStorePort } from '@chatbox/core/ports'
import { type AnalyticsEventParams, GOOGLE_ANALYTICS_MEASUREMENT_ID } from '@shared/analytics'
import * as defaults from '@shared/defaults'
import { isNimiStorageMode } from '@shared/nimi/workspace-storage'
import type { Config, Settings, ShortcutSetting } from '@shared/types'
import localforage from 'localforage'
import { v4 as uuidv4 } from 'uuid'
import { parseLocale } from '@/i18n/parser'
import {
  NimiImageGenerationStorage,
  NimiRuntimeBlobStorage,
  NimiRuntimeKVStorage,
  NimiSessionMetaStorage,
  NimiSessionRowStore,
} from '@/nimi/nimi-storage'
import { type ImageGenerationStorage, IndexedDBImageGenerationStorage } from '@/storage/ImageGenerationStorage'
import { IndexedDBSessionMetaStorage, type SessionMetaStorage } from '@/storage/SessionMetaStorage'
import { IndexedDBSessionRowStore } from '@/storage/SessionRowStorage'
import { getBrowser, getOS } from '../packages/navigator'
import type { Platform, PlatformType } from './interfaces'
import type { KnowledgeBaseController } from './knowledge-base/interface'
import type { SessionAttachmentRagController } from './session-attachment-rag/interface'
import { IndexedDBStorage } from './storages'
import WebExporter from './web_exporter'
import webLogger from './web_logger'
import { parseFileLocallyInBrowser } from './web_platform_utils'

export default class WebPlatform extends IndexedDBStorage implements Platform {
  public type: PlatformType = 'web'
  public readonly isDesktopLike = false

  public exporter = new WebExporter()

  private imageGenerationStorage: ImageGenerationStorage | null = null
  private sessionMetaStorage: SessionMetaStorage | null = null
  private sessionRowStore: SessionRowStorePort | null = null
  private nimiKVStorage: NimiRuntimeKVStorage | null = null
  private nimiBlobStorage: NimiRuntimeBlobStorage | null = null

  constructor() {
    super()
    if (!isNimiStorageMode()) {
      webLogger.init().catch((e) => console.error('Failed to init web logger:', e))
    }
  }

  private getNimiKVStorage(): NimiRuntimeKVStorage {
    if (!this.nimiKVStorage) {
      this.nimiKVStorage = new NimiRuntimeKVStorage()
    }
    return this.nimiKVStorage
  }

  private getNimiBlobStorage(): NimiRuntimeBlobStorage {
    if (!this.nimiBlobStorage) {
      this.nimiBlobStorage = new NimiRuntimeBlobStorage()
    }
    return this.nimiBlobStorage
  }

  public override getStorageType(): string {
    return isNimiStorageMode() ? this.getNimiKVStorage().getStorageType() : super.getStorageType()
  }

  public override async setStoreValue(key: string, value: unknown): Promise<void> {
    if (isNimiStorageMode()) {
      return this.getNimiKVStorage().setStoreValue(key, value)
    }
    return super.setStoreValue(key, value)
  }

  public override async getStoreValue(key: string): Promise<any> {
    if (isNimiStorageMode()) {
      return this.getNimiKVStorage().getStoreValue(key)
    }
    return super.getStoreValue(key)
  }

  public override async delStoreValue(key: string): Promise<void> {
    if (isNimiStorageMode()) {
      return this.getNimiKVStorage().delStoreValue(key)
    }
    return super.delStoreValue(key)
  }

  public async delStoreValues(keys: string[]): Promise<void> {
    if (isNimiStorageMode()) {
      return this.getNimiKVStorage().delStoreValues(keys)
    }
    for (const key of keys) {
      await super.delStoreValue(key)
    }
  }

  public async copyStoreValue(source: string, destination: string): Promise<boolean> {
    if (isNimiStorageMode()) {
      return this.getNimiKVStorage().copyStoreValue(source, destination)
    }
    const existing = await super.getStoreValue(source)
    if (existing === null || existing === undefined) return false
    if (source !== destination) {
      await super.setStoreValue(destination, existing)
    }
    return true
  }

  public override async getAllStoreValues(): Promise<{ [key: string]: any }> {
    if (isNimiStorageMode()) {
      return this.getNimiKVStorage().getAllStoreValues()
    }
    return super.getAllStoreValues()
  }

  public override async getAllStoreKeys(): Promise<string[]> {
    if (isNimiStorageMode()) {
      return this.getNimiKVStorage().getAllStoreKeys()
    }
    return super.getAllStoreKeys()
  }

  public override async setAllStoreValues(data: { [key: string]: any }): Promise<void> {
    if (isNimiStorageMode()) {
      return this.getNimiKVStorage().setAllStoreValues(data)
    }
    return super.setAllStoreValues(data)
  }

  public async getVersion(): Promise<string> {
    return 'web'
  }
  public async getPlatform(): Promise<string> {
    return 'web'
  }
  public async getArch(): Promise<string> {
    return 'web'
  }
  public async shouldUseDarkColors(): Promise<boolean> {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  public onSystemThemeChange(callback: () => void): () => void {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', callback)
    return () => {
      window.matchMedia('(prefers-color-scheme: dark)').removeEventListener('change', callback)
    }
  }
  public onWindowShow(callback: () => void): () => void {
    return () => null
  }
  public onWindowFocused(callback: () => void): () => void {
    const onFocus = () => callback()
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        callback()
      }
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }
  public async isWindowFocused(): Promise<boolean> {
    return document.visibilityState === 'visible' && document.hasFocus()
  }
  public onUpdateDownloaded(callback: () => void): () => void {
    return () => null
  }
  public async openLink(url: string): Promise<void> {
    window.open(url)
  }
  public async getDeviceName(): Promise<string> {
    // Web 平台返回浏览器名称
    return await Promise.resolve(getBrowser()!)
  }
  public async getInstanceName(): Promise<string> {
    return `${getOS()} / ${getBrowser()}`
  }
  public async getLocale() {
    const lang = window.navigator.language
    return parseLocale(lang)
  }
  public async ensureShortcutConfig(config: ShortcutSetting): Promise<void> {
    return
  }
  public async ensureProxyConfig(config: { proxy?: string }): Promise<void> {
    return
  }
  public async relaunch(): Promise<void> {
    location.reload()
  }

  public async getConfig(): Promise<Config> {
    let value: Config = await this.getStoreValue('configs')
    if (value === undefined || value === null) {
      value = defaults.newConfigs()
      await this.setStoreValue('configs', value)
    }
    return value
  }
  public async getSettings(): Promise<Settings> {
    let value: Settings = await this.getStoreValue('settings')
    if (value === undefined || value === null) {
      value = defaults.settings()
      await this.setStoreValue('settings', value)
    }
    return value
  }

  public async getStoreBlob(key: string): Promise<string | null> {
    if (isNimiStorageMode()) {
      return this.getNimiBlobStorage().getStoreBlob(key)
    }
    return localforage.getItem<string>(key)
  }
  public async setStoreBlob(key: string, value: string): Promise<void> {
    if (isNimiStorageMode()) {
      return this.getNimiBlobStorage().setStoreBlob(key, value)
    }
    await localforage.setItem(key, value)
  }
  public async delStoreBlob(key: string) {
    if (isNimiStorageMode()) {
      return this.getNimiBlobStorage().delStoreBlob(key)
    }
    return localforage.removeItem(key)
  }
  public async listStoreBlobKeys(): Promise<string[]> {
    if (isNimiStorageMode()) {
      return this.getNimiBlobStorage().listStoreBlobKeys()
    }
    return localforage.keys()
  }

  public async initTracking() {
    const conf = await this.getConfig()
    window.gtag('config', GOOGLE_ANALYTICS_MEASUREMENT_ID, {
      app_name: 'chatbox',
      user_id: conf.uuid,
      client_id: conf.uuid,
      app_version: await this.getVersion(),
      chatbox_platform_type: 'web',
      chatbox_platform: await this.getPlatform(),
      app_platform: await this.getPlatform(),
    })
  }
  public trackingEvent(name: string, params: AnalyticsEventParams) {
    window.gtag('event', name, params)
  }

  public async shouldShowAboutDialogWhenStartUp(): Promise<boolean> {
    return false
  }

  public async appLog(level: string, message: string): Promise<void> {
    webLogger.log(level, message)
  }

  public async exportLogs(): Promise<string> {
    return webLogger.exportLogs()
  }

  public async clearLogs(): Promise<void> {
    return webLogger.clearLogs()
  }

  public async ensureAutoLaunch(enable: boolean) {
    return
  }

  async parseFileLocally(file: File): Promise<{ key?: string; isSupported: boolean; errorCode?: string }> {
    const result = await parseFileLocallyInBrowser(file)
    if (!result.isSupported) {
      return { isSupported: false, errorCode: result.errorCode }
    }
    const key = `parseFile-` + uuidv4()
    await this.setStoreBlob(key, result.text)
    return { key, isSupported: true }
  }

  getLocalFilePath(file: File): string {
    return file.path || ''
  }

  public async parseUrl(url: string): Promise<{ key: string; title: string }> {
    throw new Error('Not implemented')
  }

  public async isFullscreen() {
    return true
  }

  public async setFullscreen(enabled: boolean): Promise<void> {
    return
  }

  installUpdate(): Promise<void> {
    throw new Error('Method not implemented.')
  }

  public getKnowledgeBaseController(): KnowledgeBaseController {
    throw new Error('Method not implemented.')
  }

  public getSessionAttachmentRagController(): SessionAttachmentRagController {
    throw new Error('Session attachment RAG is not implemented on web.')
  }

  public getImageGenerationStorage(): ImageGenerationStorage {
    if (isNimiStorageMode()) {
      if (!(this.imageGenerationStorage instanceof NimiImageGenerationStorage)) {
        this.imageGenerationStorage = new NimiImageGenerationStorage()
      }
      return this.imageGenerationStorage
    }
    if (!this.imageGenerationStorage || this.imageGenerationStorage instanceof NimiImageGenerationStorage) {
      this.imageGenerationStorage = new IndexedDBImageGenerationStorage()
    }
    return this.imageGenerationStorage
  }

  public getSessionMetaStorage(): SessionMetaStorage {
    if (isNimiStorageMode()) {
      if (!(this.sessionMetaStorage instanceof NimiSessionMetaStorage)) {
        this.sessionMetaStorage = new NimiSessionMetaStorage()
      }
      return this.sessionMetaStorage
    }
    if (!this.sessionMetaStorage || this.sessionMetaStorage instanceof NimiSessionMetaStorage) {
      this.sessionMetaStorage = new IndexedDBSessionMetaStorage()
    }
    return this.sessionMetaStorage
  }

  public getSessionRowStore(): SessionRowStorePort {
    if (isNimiStorageMode()) {
      if (!(this.sessionRowStore instanceof NimiSessionRowStore)) {
        this.sessionRowStore = new NimiSessionRowStore()
      }
      return this.sessionRowStore
    }
    if (!this.sessionRowStore || this.sessionRowStore instanceof NimiSessionRowStore) {
      this.sessionRowStore = new IndexedDBSessionRowStore()
    }
    return this.sessionRowStore
  }

  public minimize() {
    return Promise.resolve()
  }

  public maximize() {
    return Promise.resolve()
  }

  public unmaximize() {
    return Promise.resolve()
  }

  public closeWindow() {
    return Promise.resolve()
  }

  public isMaximized() {
    return Promise.resolve(true)
  }

  public onMaximizedChange() {
    return () => null
  }
}
