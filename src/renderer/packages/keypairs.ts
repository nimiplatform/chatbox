import { storageName } from '@shared/nimi/workspace-storage'
import localforage from 'localforage'

export const store = localforage.createInstance({ name: storageName('chatboxkeypair') })
