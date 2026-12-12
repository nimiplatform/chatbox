import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  interface ProvidedContext {
    attachmentDatabases: string
  }
}

// LibSQLVector holds its SQLite connection until the worker exits. On
// Windows the parent must remove the databases after the workers stop.
export default function setup(project: TestProject) {
  const root = mkdtempSync(join(tmpdir(), 'chatbox-attachments-'))
  project.provide('attachmentDatabases', root)
  return () => rmSync(root, { recursive: true })
}
