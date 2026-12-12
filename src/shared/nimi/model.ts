import { encodeBase64 } from '@chatbox/core/application/attachments'
import type { NimiAppScope } from '@nimiplatform/app-shell'
import type { NimiAppAIConfigSelection } from '@nimiplatform/sdk/ai'
import { createNimiLocalAppVercelLanguageModel } from '@nimiplatform/sdk-adapter-vercel-ai'
import AbstractAISDKModel from '../models/abstract-ai-sdk'
import type { ModelDependencies } from '../types/adapters'
import { nimiChatSettings } from './mode'

export const NIMI_CHAT_SLOT_ID = 'main' as const
export const NIMI_IMAGE_SLOT_ID = 'image' as const

export interface NimiImageRequest {
  scope: NimiAppScope
  selection: NimiAppAIConfigSelection
}

let scope: NimiAppScope | null = null

export function setNimiChatScope(next: NimiAppScope | null) {
  scope = next
}

export function isNimiChatConnected() {
  return scope !== null && !scope.signal.aborted
}

// Chatbox can encode pictures, but the selected text model must also accept them.
export async function checkNimiChatInput(hasPictures: boolean) {
  const current = scope
  if (!current || current.signal.aborted) return 'connection'
  const config = await current.client.aiConfig.get({ slotId: NIMI_CHAT_SLOT_ID }).catch(() => null)
  if (!config || scope !== current || current.signal.aborted) return 'connection'
  const selection = config.effectiveSelections.find((item) => item.capabilityContract === 'text.generate')
  if (selection?.state !== 'ready') return 'model'
  if (!hasPictures) return null

  const resource = selection.resource
  const features =
    resource?.oneofKind === 'local'
      ? resource.local.configuredFeatures
      : resource?.oneofKind === 'cloud'
        ? resource.cloud.target.supportedFeatures
        : resource?.oneofKind === 'external'
          ? resource.external.target.supportedFeatures
          : []
  return features.includes('input.image') ? null : 'image'
}

export async function checkNimiImageInput(): Promise<NimiImageRequest | 'connection' | 'model'> {
  const current = scope
  if (!current || current.signal.aborted) return 'connection'
  const config = await current.client.aiConfig.get({ slotId: NIMI_IMAGE_SLOT_ID }).catch(() => null)
  if (!config || current.signal.aborted || current !== scope) return 'connection'
  const image = config.effectiveSelections.find((item) => item.capabilityContract === 'image.generate')
  if (image?.state !== 'ready') return 'model'
  return {
    scope: current,
    selection: {
      slotId: NIMI_IMAGE_SLOT_ID,
      ...(config.revision !== '0' && { expectedRevision: config.revision }),
      ...(image.resource?.oneofKind === 'local' && image.localLoadoutRevision && {
        expectedLocalLoadoutRef: image.resource.local.loadoutRef,
        expectedLocalLoadoutRevision: image.localLoadoutRevision,
      }),
    },
  }
}

export function getNimiChatScope() {
  if (!scope) throw new Error('Connect to Nimi Home to send a message.')
  scope.signal.throwIfAborted()
  return scope
}

export class NimiChatModel extends AbstractAISDKModel {
  override name = 'Nimi'
  constructor(dependencies: ModelDependencies, private readonly imageRequest?: NimiImageRequest) {
    super(
      {
        model: {
          modelId: nimiChatSettings.modelId,
          providerId: nimiChatSettings.provider,
          type: 'chat',
          capabilities: ['vision'],
        },
      },
      dependencies
    )
  }

  protected override getChatModel() {
    const current = getNimiChatScope()
    return createNimiLocalAppVercelLanguageModel({
      ai: current.client.ai,
      slotId: NIMI_CHAT_SLOT_ID,
      executionMode: 'sync',
    })
  }

  protected override getProvider() {
    return { languageModel: () => this.getChatModel() }
  }

  override async paint(
    params: Parameters<AbstractAISDKModel['paint']>[0],
    caller?: AbortSignal,
    callback?: (dataUrl: string) => void | Promise<void>
  ): Promise<string[]> {
    const scope = getNimiChatScope()
    if (this.imageRequest?.scope !== scope) throw new Error('Review your image model in Nimi Center and try again.')
    const signal = caller ? AbortSignal.any([scope.signal, caller]) : scope.signal
    const { artifacts, scenarioJobs } = scope.client.ai
    const inputs = []
    for (const { imageUrl } of params.images ?? []) {
      signal.throwIfAborted()
      const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(imageUrl)
      if (!match) throw new Error('Choose a PNG, JPEG, WebP or GIF file as a reference.')
      const mimeType = match[1] as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
      const body = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0))
      const { artifactId } = await artifacts.uploadStream({ body, mimeType, signal })
      inputs.push({ role: 'reference' as const, ref: { artifactId }, mediaKind: 'image' as const })
    }

    signal.throwIfAborted()
    const { job: submitted } = await scenarioJobs.submit(
      {
        type: 'image-generate',
        prompt: params.prompt,
        n: params.num,
        aspectRatio: params.aspectRatio === 'auto' ? '' : (params.aspectRatio ?? ''),
        negativePrompt: '',
        size: '',
        style: '',
        quality: '',
        ...(inputs.length ? { inputs } : {}),
      },
      { selection: this.imageRequest.selection }
    )
    let job = submitted
    if (isGenerating(job.status)) {
      const cancel = () => {
        void scenarioJobs.cancel(job.jobId, 'Image creation stopped').catch(() => {})
      }
      if (signal.aborted) cancel()
      signal.addEventListener('abort', cancel, { once: true })
      try {
        signal.throwIfAborted()
        const stream = await scenarioJobs.subscribe(job.jobId)
        const stop = () => {
          void stream.cancel().catch(() => {})
        }
        signal.addEventListener('abort', stop, { once: true })
        try {
          signal.throwIfAborted()
          for await (const event of stream) {
            if (!isGenerating(event.job.status)) break
          }
        } finally {
          signal.removeEventListener('abort', stop)
          await stream.cancel()
        }
        signal.throwIfAborted()
        job = (await scenarioJobs.get(job.jobId)).job
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    }
    signal.throwIfAborted()
    if (job.status !== 'completed') throw new Error(job.reasonDetail || 'Image creation did not finish.')

    const images: string[] = []
    for (const artifact of job.artifacts) {
      if (!artifact.mimeType.startsWith('image/')) continue
      const data = artifact.bytes.length ? artifact : await artifacts.read(artifact.artifactId)
      signal.throwIfAborted()
      if (!data.bytes.length) throw new Error('The generated image was empty.')
      const url = `data:${data.mimeType};base64,${encodeBase64(data.bytes)}`
      await callback?.(url)
      images.push(url)
    }
    if (!images.length) throw new Error('The model returned no images.')
    return images
  }
}

function isGenerating(status: string) {
  return status === 'submitted' || status === 'queued' || status === 'running'
}
