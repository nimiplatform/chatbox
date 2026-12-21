import { requireNimiRuntime } from '@nimiplatform/app-shell'
import { NIMI_CHAT_SLOT_ID } from '@shared/nimi/model'
import type React from 'react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { readGuestDraft, saveGuestDraft } from './guest-draft'

interface StarterTemplate {
  readonly id: string
  readonly labelEn: string
  readonly labelZh: string
  readonly promptEn: string
  readonly promptZh: string
}

const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: 'concise-summary',
    labelEn: 'Concise summary',
    labelZh: '精简总结',
    promptEn: 'Summarize the key points clearly as a short bullet list and call out open questions or next steps.',
    promptZh: '用简明的要点列表总结核心内容，并标出待确认问题或下一步行动。',
  },
  {
    id: 'writing-editor',
    labelEn: 'Writing editor',
    labelZh: '写作润色',
    promptEn: 'Improve clarity, flow, and tone while preserving the original meaning. Explain major edits briefly.',
    promptZh: '在保留原意的前提下优化清晰度、流畅度与语气，并简要说明主要修改。',
  },
  {
    id: 'code-reviewer',
    labelEn: 'Code reviewer',
    labelZh: '代码审查',
    promptEn: 'Review code for bugs, edge cases, and readability. Prioritize concrete fixes over style nitpicks.',
    promptZh: '重点检查代码缺陷、边界条件与可读性，优先给出具体的修复建议。',
  },
]

function detectDarkTheme(): boolean {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme')
    if (attr === 'dark') return true
    if (attr === 'light') return false
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  }
  return false
}

export function GuestComposer() {
  const isZh = typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')
  const [dark, setDark] = useState(detectDarkTheme)
  const initialDraft = useRef(readGuestDraft())
  const [prompt, setPrompt] = useState(initialDraft.current.prompt)
  const [systemPrompt, setSystemPrompt] = useState(initialDraft.current.systemPrompt)
  const [templateOpen, setTemplateOpen] = useState(() => initialDraft.current.systemPrompt.length > 0)
  const [requesting, setRequesting] = useState(false)
  const composingRef = useRef(false)
  const templateFieldId = useId()
  const promptFieldId = useId()

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => setDark(detectDarkTheme())
    query.addEventListener?.('change', sync)
    return () => query.removeEventListener?.('change', sync)
  }, [])

  const updateDraft = useCallback((nextPrompt: string, nextSystemPrompt: string) => {
    setPrompt(nextPrompt)
    setSystemPrompt(nextSystemPrompt)
    saveGuestDraft({ prompt: nextPrompt, systemPrompt: nextSystemPrompt })
  }, [])

  const handleSubmit = useCallback(async () => {
    const trimmed = prompt.trim()
    if (!trimmed || requesting) return
    saveGuestDraft({ prompt, systemPrompt })
    setRequesting(true)
    try {
      await requireNimiRuntime({
        feature: isZh ? '对话' : 'Chat',
        action: 'ai',
        slotId: NIMI_CHAT_SLOT_ID,
      })
    } finally {
      setRequesting(false)
    }
  }, [isZh, prompt, requesting, systemPrompt])

  const handlePromptKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return
      if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault()
        void handleSubmit()
      }
    },
    [handleSubmit]
  )

  const colors = dark
    ? {
        bg: '#242424',
        card: '#2d2d2d',
        surface: '#262626',
        border: '#3f3f46',
        text: '#f4f4f5',
        muted: '#a1a1aa',
        accent: '#287A73',
        accentHover: '#309188',
        chipBg: '#36363b',
      }
    : {
        bg: '#ffffff',
        card: '#ffffff',
        surface: '#f8fafc',
        border: '#e4e4e7',
        text: '#18181b',
        muted: '#71717a',
        accent: '#287A73',
        accentHover: '#216761',
        chipBg: '#f4f4f5',
      }

  const hasTemplate = systemPrompt.trim().length > 0
  const canSend = prompt.trim().length > 0 && !requesting

  return (
    <main
      data-testid="chatbox-guest-composer"
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '24px 16px',
        backgroundColor: colors.bg,
        color: colors.text,
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ width: '100%', maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
          <svg
            width="44"
            height="36"
            viewBox="35 0 62 60"
            fill="none"
            aria-hidden="true"
            style={{ color: colors.text }}
          >
            <path
              d="M83.0247 4C88.4948 4.00025 92.929 8.43512 92.929 13.9053V38.1172C92.9287 43.5872 88.4946 48.0212 83.0247 48.0215H53.1057L43.468 56.001V46.3486C40.8172 44.5713 39.0717 41.5485 39.0715 38.1172V13.9053C39.0715 8.43496 43.5065 4 48.9768 4H83.0247Z"
              stroke="currentColor"
              strokeWidth="4"
              strokeLinejoin="round"
            />
            <circle cx="57.5" cy="25.7" r="3" fill="currentColor" />
            <circle cx="74.6" cy="25.7" r="3" fill="currentColor" />
          </svg>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
            {isZh ? '今天有什么可以帮您？' : 'What can I help you with today?'}
          </h1>
        </div>

        {templateOpen && (
          <section
            aria-label={isZh ? '提示词模板' : 'Prompt template'}
            style={{
              backgroundColor: colors.surface,
              border: `1px solid ${colors.border}`,
              borderRadius: 14,
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <label htmlFor={templateFieldId} style={{ fontSize: 13, fontWeight: 600 }}>
                {isZh ? '提示词模板（系统提示词）' : 'Prompt template (System prompt)'}
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {STARTER_TEMPLATES.map((tpl) => {
                  const text = isZh ? tpl.promptZh : tpl.promptEn
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => updateDraft(prompt, text)}
                      style={{
                        border: `1px solid ${colors.border}`,
                        backgroundColor: colors.chipBg,
                        color: colors.text,
                        borderRadius: 999,
                        padding: '3px 10px',
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                    >
                      {isZh ? tpl.labelZh : tpl.labelEn}
                    </button>
                  )
                })}
                {hasTemplate && (
                  <button
                    type="button"
                    onClick={() => updateDraft(prompt, '')}
                    style={{
                      border: 'none',
                      backgroundColor: 'transparent',
                      color: colors.muted,
                      fontSize: 12,
                      cursor: 'pointer',
                      padding: '3px 6px',
                    }}
                  >
                    {isZh ? '清空' : 'Clear'}
                  </button>
                )}
              </div>
            </div>
            <textarea
              id={templateFieldId}
              rows={3}
              value={systemPrompt}
              onChange={(event) => updateDraft(prompt, event.target.value)}
              placeholder={
                isZh
                  ? '输入或编辑系统提示词模板，登录后会自动保留到新对话设置中...'
                  : 'Write or edit a system prompt template to apply to your new conversation...'
              }
              style={{
                width: '100%',
                boxSizing: 'border-box',
                resize: 'vertical',
                minHeight: 72,
                padding: '8px 10px',
                borderRadius: 10,
                border: `1px solid ${colors.border}`,
                backgroundColor: colors.card,
                color: colors.text,
                fontSize: 13,
                lineHeight: 1.5,
                fontFamily: 'inherit',
                outline: 'none',
              }}
            />
          </section>
        )}

        <div
          style={{
            backgroundColor: colors.card,
            border: `1px solid ${colors.border}`,
            borderRadius: 16,
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            boxShadow: dark ? '0 2px 10px rgba(0,0,0,0.28)' : '0 2px 12px rgba(0,0,0,0.06)',
          }}
        >
          <textarea
            id={promptFieldId}
            aria-label={isZh ? '输入消息' : 'Message input'}
            rows={3}
            value={prompt}
            onChange={(event) => updateDraft(event.target.value, systemPrompt)}
            onCompositionStart={() => {
              composingRef.current = true
            }}
            onCompositionEnd={() => {
              composingRef.current = false
            }}
            onKeyDown={handlePromptKeyDown}
            placeholder={isZh ? '在这里输入你的问题...' : 'Type your question here...'}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              resize: 'vertical',
              minHeight: 72,
              maxHeight: 280,
              border: 'none',
              outline: 'none',
              backgroundColor: 'transparent',
              color: colors.text,
              fontSize: 14,
              lineHeight: 1.55,
              fontFamily: 'inherit',
              padding: '4px 6px',
            }}
          />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <button
              type="button"
              aria-expanded={templateOpen}
              onClick={() => setTemplateOpen((prev) => !prev)}
              style={{
                border: `1px solid ${hasTemplate ? colors.accent : colors.border}`,
                backgroundColor: hasTemplate ? (dark ? 'rgba(40, 122, 115, 0.2)' : 'rgba(40, 122, 115, 0.08)') : 'transparent',
                color: hasTemplate ? colors.text : colors.muted,
                borderRadius: 10,
                padding: '6px 10px',
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              {isZh ? (hasTemplate ? '提示词模板（已编辑）' : '提示词模板') : hasTemplate ? 'Prompt template (edited)' : 'Prompt template'}
            </button>

            <button
              type="button"
              disabled={!canSend}
              onClick={() => void handleSubmit()}
              style={{
                border: 'none',
                borderRadius: 10,
                padding: '7px 16px',
                fontSize: 13,
                fontWeight: 600,
                cursor: canSend ? 'pointer' : 'not-allowed',
                opacity: canSend ? 1 : 0.45,
                backgroundColor: colors.accent,
                color: '#ffffff',
              }}
            >
              {isZh ? '发送' : 'Send'}
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
