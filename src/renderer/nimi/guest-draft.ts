const GUEST_DRAFT_STORAGE_KEY = 'chatbox:nimi:guest-draft'

export interface NimiGuestDraft {
  prompt: string
  systemPrompt: string
}

const EMPTY_DRAFT: NimiGuestDraft = { prompt: '', systemPrompt: '' }

let memoryDraft: NimiGuestDraft = { ...EMPTY_DRAFT }
let pendingSystemPromptHandoff: string | null = null
let guestDraftHandedOff = false

function readSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null
  } catch {
    return null
  }
}

export function readGuestDraft(): NimiGuestDraft {
  const storage = readSessionStorage()
  if (storage) {
    try {
      const raw = storage.getItem(GUEST_DRAFT_STORAGE_KEY)
      if (!raw) return { ...EMPTY_DRAFT }
      const parsed = JSON.parse(raw) as Partial<NimiGuestDraft> | null
      const draft: NimiGuestDraft = {
        prompt: typeof parsed?.prompt === 'string' ? parsed.prompt : '',
        systemPrompt: typeof parsed?.systemPrompt === 'string' ? parsed.systemPrompt : '',
      }
      memoryDraft = draft
      return { ...draft }
    } catch {
      return { ...EMPTY_DRAFT }
    }
  }
  return { ...memoryDraft }
}

export function saveGuestDraft(draft: NimiGuestDraft): void {
  const normalized: NimiGuestDraft = {
    prompt: draft.prompt,
    systemPrompt: draft.systemPrompt,
  }
  memoryDraft = normalized
  const storage = readSessionStorage()
  if (!storage) return
  try {
    if (!normalized.prompt && !normalized.systemPrompt) {
      storage.removeItem(GUEST_DRAFT_STORAGE_KEY)
    } else {
      storage.setItem(GUEST_DRAFT_STORAGE_KEY, JSON.stringify(normalized))
    }
  } catch {
    // Keep the in-memory copy if sessionStorage is unavailable.
  }
}

export function clearGuestDraft(): void {
  memoryDraft = { ...EMPTY_DRAFT }
  pendingSystemPromptHandoff = null
  guestDraftHandedOff = false
  const storage = readSessionStorage()
  try {
    storage?.removeItem(GUEST_DRAFT_STORAGE_KEY)
  } catch {
    // Ignore storage cleanup errors.
  }
}

export function hasPendingGuestDraft(): boolean {
  const draft = readGuestDraft()
  return draft.prompt.length > 0 || draft.systemPrompt.length > 0
}

/**
 * Transfers any unsent guest prompt and prompt template into the newly opened
 * signed-in workspace without auto-sending.
 */
export function handoffGuestDraftToWorkspace(writeNewChatDraft: (prompt: string) => void): boolean {
  const draft = readGuestDraft()
  if (!draft.prompt && !draft.systemPrompt) {
    return false
  }
  if (draft.prompt) {
    writeNewChatDraft(draft.prompt)
  }
  pendingSystemPromptHandoff = draft.systemPrompt || null
  guestDraftHandedOff = true
  memoryDraft = { ...EMPTY_DRAFT }
  const storage = readSessionStorage()
  try {
    storage?.removeItem(GUEST_DRAFT_STORAGE_KEY)
  } catch {
    // Ignore storage cleanup errors.
  }
  return true
}

export function hasGuestDraftHandoff(): boolean {
  return guestDraftHandedOff || hasPendingGuestDraft()
}

export function getPendingGuestSystemPrompt(): string | null {
  return pendingSystemPromptHandoff
}

export function clearPendingGuestSystemPrompt(): void {
  pendingSystemPromptHandoff = null
}
