const GUEST_DRAFT_STORAGE_KEY = 'chatbox:nimi:guest-draft'

export interface NimiGuestDraft {
  prompt: string
  systemPrompt: string
}

const EMPTY_DRAFT: NimiGuestDraft = { prompt: '', systemPrompt: '' }

type StoredDraft = NimiGuestDraft & { workspace?: string }
type Recovery = NimiGuestDraft & { reason: 'occupied' | 'storage' }

let memoryDraft: StoredDraft | null = null
let recovery: Recovery | null = null
let pendingSystemPromptHandoff: string | null = null
let guestDraftHandedOff = false

function loadDraft(): StoredDraft {
  // The latest edit can be newer than sessionStorage when the tab runs out of space.
  if (memoryDraft) return memoryDraft
  try {
    const raw = sessionStorage.getItem(GUEST_DRAFT_STORAGE_KEY)
    if (!raw) return EMPTY_DRAFT
    const parsed = JSON.parse(raw) as Partial<StoredDraft> | null
    if (parsed?.workspace !== undefined && typeof parsed.workspace !== 'string') return EMPTY_DRAFT
    memoryDraft = {
      prompt: typeof parsed?.prompt === 'string' ? parsed.prompt : '',
      systemPrompt: typeof parsed?.systemPrompt === 'string' ? parsed.systemPrompt : '',
      workspace: parsed?.workspace,
    }
    return memoryDraft
  } catch {
    return EMPTY_DRAFT
  }
}

export function readGuestDraft(): NimiGuestDraft {
  const { prompt, systemPrompt, workspace } = loadDraft()
  return workspace === undefined ? { prompt, systemPrompt } : { ...EMPTY_DRAFT }
}

function storeDraft(draft: StoredDraft): void {
  memoryDraft = draft
  try {
    if (draft.prompt || draft.systemPrompt) {
      sessionStorage.setItem(GUEST_DRAFT_STORAGE_KEY, JSON.stringify(draft))
      return
    }
  } catch {
    // A stale, unbound draft must not be handed to another account on reload.
  }
  try {
    sessionStorage.removeItem(GUEST_DRAFT_STORAGE_KEY)
  } catch {
    // Storage is unavailable. The in-memory copy still belongs to this document.
  }
}

export function saveGuestDraft(draft: NimiGuestDraft): void {
  storeDraft({ ...draft })
}

export function clearGuestDraft(): void {
  storeDraft(EMPTY_DRAFT)
  recovery = null
  pendingSystemPromptHandoff = null
  guestDraftHandedOff = false
}

export function getGuestDraftRecovery(): Recovery | null {
  return recovery
}

export function handoffGuestDraftToWorkspace(newChatKey: string): void {
  const { prompt, systemPrompt, workspace } = loadDraft()
  if (!prompt && !systemPrompt) return
  if (workspace !== undefined && workspace !== newChatKey) return

  // Never apply a guest template to the account's existing unsent message.
  try {
    if (localStorage.getItem(newChatKey)) {
      recovery = { prompt, systemPrompt, reason: 'occupied' }
    } else if (prompt) {
      localStorage.setItem(newChatKey, prompt)
    }
  } catch {
    recovery = { prompt, systemPrompt, reason: 'storage' }
  }
  if (recovery) {
    storeDraft({ prompt, systemPrompt, workspace: newChatKey })
    return
  }
  storeDraft(EMPTY_DRAFT)
  pendingSystemPromptHandoff = systemPrompt || null
  guestDraftHandedOff = true
}

export function hasGuestDraftHandoff(): boolean {
  return guestDraftHandedOff
}

export function getPendingGuestSystemPrompt(): string | null {
  return pendingSystemPromptHandoff
}

export function clearPendingGuestSystemPrompt(): void {
  pendingSystemPromptHandoff = null
}
