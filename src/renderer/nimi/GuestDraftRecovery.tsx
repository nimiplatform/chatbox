import { Button, CopyButton, Flex, Paper, Stack, Text, Textarea } from '@mantine/core'
import { useState } from 'react'
import { clearGuestDraft, getGuestDraftRecovery } from './guest-draft'

export function GuestDraftRecovery({ language }: { language: string }) {
  const [draft, setDraft] = useState(getGuestDraftRecovery)
  if (!draft) return null

  const zh = language.startsWith('zh')
  const occupied = draft.reason === 'occupied'
  const fields = [
    { label: zh ? '访客消息' : 'Guest message', value: draft.prompt },
    { label: zh ? '提示词模板' : 'Prompt template', value: draft.systemPrompt },
  ]
  return (
    <Paper withBorder p="md" radius="md" w="100%" maw={680} mx="auto">
      <Stack gap="xs">
        <Text fw={600} role="status">
          {occupied
            ? zh
              ? '新对话已有未发送的消息，已保留原文。'
              : 'Your unsent message in this chat is unchanged.'
            : zh
              ? '无法将访客草稿保存到新对话。'
              : 'Your guest draft couldn’t be saved to this chat.'}
        </Text>
        <Text size="sm" c="dimmed">
          {zh
            ? '离开页面或退出登录前，请复制需要保留的内容。'
            : 'Copy what you want to keep before leaving the page or signing out.'}
        </Text>
        {fields.map(
          ({ label, value }) =>
            value && (
              <Flex key={label} align="end" gap="xs">
                <Textarea className="min-w-0 flex-1" label={label} value={value} rows={3} readOnly />
                <CopyButton value={value}>
                  {({ copy, copied }) => (
                    <Button variant="light" size="xs" onClick={copy} aria-label={zh ? `复制${label}` : `Copy ${label}`}>
                      {copied ? (zh ? '已复制' : 'Copied') : zh ? '复制' : 'Copy'}
                    </Button>
                  )}
                </CopyButton>
              </Flex>
            )
        )}
        <Button
          variant="subtle"
          size="xs"
          color="red"
          ml="auto"
          onClick={() => {
            clearGuestDraft()
            setDraft(null)
          }}
        >
          {zh ? '丢弃访客草稿' : 'Discard guest draft'}
        </Button>
      </Stack>
    </Paper>
  )
}
