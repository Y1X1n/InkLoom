import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

// Independent from the planned live-book database. Never migrate or truncate an unknown file.
const APP_ID = 0x494c4152
const VERSION = 1
const PAGE_SIZE = 20

export type SnapshotInfo = {
  id: number
  projectId: string
  title: string
  nodeCount: number
  savedAt: string
  bytes: number
}

type Input = Pick<SnapshotInfo, 'projectId' | 'title' | 'nodeCount'> & { json: string }
const metadata =
  'id, project_id AS projectId, title, node_count AS nodeCount, saved_at AS savedAt, bytes'
const digest = (json: string) => createHash('sha256').update(json).digest('hex')

function prepareDatabase(db: DatabaseSync) {
  const version = db.prepare('PRAGMA user_version').get()?.user_version
  const app = db.prepare('PRAGMA application_id').get()?.application_id
  const fresh =
    version === 0 && app === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()
  if (!fresh && (app !== APP_ID || version !== VERSION)) throw new Error('Unknown archive format')

  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;',
  )
  if (!fresh) return
  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE snapshots (
      id INTEGER PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      node_count INTEGER NOT NULL CHECK(node_count > 0),
      saved_at TEXT NOT NULL,
      bytes INTEGER NOT NULL CHECK(bytes > 0),
      digest TEXT NOT NULL,
      payload TEXT NOT NULL,
      UNIQUE (project_id, digest)
    ) STRICT;
    PRAGMA application_id=${APP_ID};
    PRAGMA user_version=${VERSION};
    COMMIT;
  `)
}

export class SnapshotArchive {
  readonly #db: DatabaseSync

  constructor(filename: string) {
    this.#db = new DatabaseSync(filename)
    try {
      prepareDatabase(this.#db)
    } catch (error) {
      this.#db.close()
      throw error
    }
  }

  save(input: Input): { snapshot: SnapshotInfo; created: boolean } {
    const { projectId, title, nodeCount, json } = input
    const hash = digest(json)
    // Let SQLite arbitrate identical saves from concurrent tabs, without revising the old row.
    const row = this.#db
      .prepare(`
      INSERT INTO snapshots (project_id, title, node_count, saved_at, bytes, digest, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id,digest) DO NOTHING RETURNING ${metadata}
    `)
      .get(
        projectId,
        title,
        nodeCount,
        new Date().toISOString(),
        Buffer.byteLength(json),
        hash,
        json,
      )
    if (row) return { snapshot: row as SnapshotInfo, created: true }
    const existing = this.#db
      .prepare(`SELECT ${metadata}, payload FROM snapshots WHERE project_id=? AND digest=?`)
      .get(projectId, hash)
    if (
      !existing ||
      existing.payload !== json ||
      existing.title !== title ||
      existing.nodeCount !== nodeCount
    ) {
      throw new Error('Stored snapshot failed verification')
    }
    const { payload: _payload, ...item } = existing
    return { snapshot: item as SnapshotInfo, created: false }
  }

  page(before: number) {
    const rows = this.#db
      .prepare(`SELECT ${metadata} FROM snapshots WHERE id < ? ORDER BY id DESC LIMIT ?`)
      .all(before, PAGE_SIZE + 1) as SnapshotInfo[]
    const items = rows.slice(0, PAGE_SIZE)
    return { items, next: rows.length > PAGE_SIZE ? items.at(-1)?.id : null }
  }

  read(id: number): string | null {
    const row = this.#db.prepare('SELECT digest, payload FROM snapshots WHERE id=?').get(id)
    if (!row) return null
    if (typeof row.payload !== 'string' || digest(row.payload) !== row.digest) {
      throw new Error('Stored snapshot failed verification')
    }
    return row.payload
  }

  close() {
    this.#db.close()
  }
}
