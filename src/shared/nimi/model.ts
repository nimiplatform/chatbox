import { encodeBase64 } from '@chatbox/core/application/attachments'
import type { NimiAppScope } from '@nimiplatform/app-shell'
import type { NimiAIConfigEffectiveSelection, NimiAppAIConfigSelection } from '@nimiplatform/sdk/ai'
import type { NimiLocalAppScenarioJobSpec } from '@nimiplatform/sdk/app'
import { createNimiLocalAppVercelLanguageModel } from '@nimiplatform/sdk-adapter-vercel-ai'
import AbstractAISDKModel from '../models/abstract-ai-sdk'
import type { ModelDependencies } from '../types/adapters'
import { nimiChatSettings } from './mode'

export const NIMI_CHAT_SLOT_ID = 'main' as const
export const NIMI_IMAGE_SLOT_ID = 'image' as const

export type NimiImageGenerateSpec = Extract<NimiLocalAppScenarioJobSpec, { type: 'image-generate' }>
type NimiImageOutputFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'svg'

const IMAGE_OUTPUT_FORMATS = new Set<string>(['png', 'jpeg', 'webp', 'gif', 'svg'])

function isImageOutputFormat(value: string): value is NimiImageOutputFormat {
  return IMAGE_OUTPUT_FORMATS.has(value)
}

function parsePixelSize(value: string): { width: number; height: number } | null {
  const match = /^(\d+)\s*[xX]\s*(\d+)$/.exec(value.trim())
  if (!match) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null
  return { width, height }
}

function parseAspectRatio(value: string): { w: number; h: number } | null {
  const match = /^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/.exec(value.trim())
  if (!match) return null
  const w = Number(match[1])
  const h = Number(match[2])
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  return { w, h }
}

function aspectRatioToAlignedSize(aspect: { w: number; h: number }): string {
  const align64 = (value: number) => Math.min(4096, Math.max(64, Math.round(value / 64) * 64))
  if (aspect.w >= aspect.h) {
    const width = 1024
    const height = align64((width * aspect.h) / aspect.w)
    return `${width}x${height}`
  }
  const height = 1024
  const width = align64((height * aspect.w) / aspect.h)
  return `${width}x${height}`
}

function selectClosestPixelSize(targetRatio: number, supportedSizes: readonly string[]): string | null {
  let best: { value: string; ratioDiff: number; sizeDiff: number } | null = null
  for (const raw of supportedSizes) {
    const parsed = parsePixelSize(raw)
    if (!parsed) continue
    const ratioDiff = Math.abs(Math.log(parsed.width / parsed.height / targetRatio))
    const sizeDiff = Math.abs(Math.max(parsed.width, parsed.height) - 1024)
    if (
      !best ||
      ratioDiff < best.ratioDiff - 1e-9 ||
      (Math.abs(ratioDiff - best.ratioDiff) <= 1e-9 && sizeDiff < best.sizeDiff)
    ) {
      best = { value: raw, ratioDiff, sizeDiff }
    }
  }
  return best?.value ?? null
}

function resolveRequestedSize(requestedSize: string, supportedSizes: readonly string[]): string {
  if (!requestedSize) return ''
  if (supportedSizes.length === 0 || supportedSizes.includes(requestedSize)) return requestedSize
  const parsed = parsePixelSize(requestedSize)
  if (!parsed) return ''
  return selectClosestPixelSize(parsed.width / parsed.height, supportedSizes) ?? ''
}

function getCapabilityProfile(selection?: NimiAIConfigEffectiveSelection) {
  if (!selection) return undefined
  if (selection.capabilityProfile) return selection.capabilityProfile
  const resource = selection.resource
  if (!resource) return undefined
  if (resource.oneofKind === 'local') return resource.local.capabilityProfile
  if (resource.oneofKind === 'cloud') return resource.cloud.target.capabilityProfile
  if (resource.oneofKind === 'external') return resource.external.target.capabilityProfile
  return undefined
}

export interface NimiImageSpecInput {
  prompt: string
  n?: number
  negativePrompt?: string
  size?: string
  aspectRatio?: string
  quality?: string
  style?: string
  outputFormat?: string
  seed?: number
  strength?: number
  inputs?: NimiImageGenerateSpec['inputs']
}

export function buildNimiImageGenerateSpec(
  input: NimiImageSpecInput,
  effectiveSelection?: NimiAIConfigEffectiveSelection,
  options?: { isLocalRoute?: boolean }
): NimiImageGenerateSpec {
  const isLocalRoute = options?.isLocalRoute ?? effectiveSelection?.resource?.oneofKind === 'local'
  const imageProfile = getCapabilityProfile(effectiveSelection)?.detail?.image
  const supportedSizes = imageProfile?.supportedSizes ?? []
  const supportedAspectRatios = imageProfile?.supportedAspectRatios ?? []
  const supportedOutputFormats = imageProfile?.supportedOutputFormats ?? []

  const rawAspect = (input.aspectRatio ?? '').trim()
  const requestedAspect = rawAspect.toLowerCase() === 'auto' ? '' : rawAspect
  const requestedSize = (input.size ?? '').trim()

  let aspectRatio = ''
  let size = resolveRequestedSize(requestedSize, supportedSizes)

  if (requestedAspect) {
    const aspectSupported = imageProfile ? supportedAspectRatios.includes(requestedAspect) : !isLocalRoute
    if (aspectSupported) {
      aspectRatio = requestedAspect
    } else {
      const parsedAspect = parseAspectRatio(requestedAspect)
      if (parsedAspect) {
        const closest = selectClosestPixelSize(parsedAspect.w / parsedAspect.h, supportedSizes)
        if (closest) {
          size = closest
        } else if (supportedSizes.length === 0) {
          size = aspectRatioToAlignedSize(parsedAspect)
        }
      }
    }
  }

  const negativePrompt = imageProfile?.supportsNegativePrompt === false ? '' : (input.negativePrompt ?? '').trim()
  const quality = isLocalRoute ? '' : (input.quality ?? '').trim()
  const style = isLocalRoute ? '' : (input.style ?? '').trim()

  const requestedFormat = (input.outputFormat ?? '').trim().toLowerCase()
  let outputFormat: NimiImageOutputFormat | undefined
  if (requestedFormat) {
    if (supportedOutputFormats.length > 0) {
      if (supportedOutputFormats.includes(requestedFormat) && isImageOutputFormat(requestedFormat)) {
        outputFormat = requestedFormat
      } else {
        const fallback = supportedOutputFormats.includes('png')
          ? 'png'
          : supportedOutputFormats.find(isImageOutputFormat)
        if (fallback) outputFormat = fallback
      }
    } else if (isLocalRoute && requestedFormat !== 'png') {
      outputFormat = 'png'
    } else if (isImageOutputFormat(requestedFormat)) {
      outputFormat = requestedFormat
    }
  }

  const seed = typeof input.seed === 'number' && imageProfile?.supportsSeed !== false ? input.seed : undefined
  const strength =
    typeof input.strength === 'number' && imageProfile?.supportsStrength !== false ? input.strength : undefined

  return {
    type: 'image-generate',
    prompt: input.prompt,
    ...(input.n !== undefined ? { n: input.n } : {}),
    negativePrompt,
    size,
    aspectRatio,
    quality,
    style,
    ...(outputFormat ? { outputFormat } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...(strength !== undefined ? { strength } : {}),
    ...(input.inputs?.length ? { inputs: input.inputs } : {}),
  }
}

export interface NimiImageRequest {
  scope: NimiAppScope
  selection: NimiAppAIConfigSelection
  effectiveSelection?: NimiAIConfigEffectiveSelection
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
    effectiveSelection: image,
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
    const spec = buildNimiImageGenerateSpec(
      {
        prompt: params.prompt,
        n: params.num,
        aspectRatio: params.aspectRatio,
        ...(inputs.length ? { inputs } : {}),
      },
      this.imageRequest.effectiveSelection,
      {
        isLocalRoute: this.imageRequest.effectiveSelection
          ? this.imageRequest.effectiveSelection.resource?.oneofKind === 'local'
          : Boolean(this.imageRequest.selection.expectedLocalLoadoutRef),
      }
    )
    const { job: submitted } = await scenarioJobs.submit(spec, { selection: this.imageRequest.selection })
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
