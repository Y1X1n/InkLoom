import { backupProject, parseBackup } from '@inkloom/core'
import { LIMITS } from '@inkloom/shared'
import type { SnapshotArchive } from '../repositories/archive.js'

export class InvalidSnapshot extends Error {}

export function saveSnapshot(archive: SnapshotArchive, body: string) {
  let input: Parameters<SnapshotArchive['save']>[0]
  try {
    const project = parseBackup(body)
    const json = backupProject(project)
    if (Buffer.byteLength(json) > LIMITS.backup) throw new InvalidSnapshot()
    input = { projectId: project.id, title: project.title, nodeCount: project.nodes.length, json }
  } catch {
    throw new InvalidSnapshot()
  }
  return archive.save(input)
}

export function restoreSnapshot(archive: SnapshotArchive, id: number) {
  const stored = archive.read(id)
  if (stored === null) return null
  // Validate integrity with the running domain version before handing the snapshot to the editor.
  return parseBackup(stored)
}
