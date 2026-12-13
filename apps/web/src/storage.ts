import { type Project, validateProject } from '@inkloom/core'

export type Summary = {
  id: string
  title: string
  chapters: number
  modified: number
}
export type Manuscript = {
  project: Project
  revision: number
  selectedId: string
  automaticCopy?: boolean
}

const fallback = '无法访问本地书架。可继续写作，请及时导出项目备份。'
export class RevisionConflict extends Error {}
let dbPromise: Promise<IDBDatabase> | undefined
function getDatabase() {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('inkloom-author-v1', 1)
      req.onupgradeneeded = () => {
        const db = req.result
        db.createObjectStore('books')
        db.createObjectStore('index', { keyPath: 'id' })
        db.createObjectStore('preferences')
      }
      req.onerror = req.onblocked = () => reject(new Error(fallback))
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          dbPromise = undefined
        }
        resolve(db)
      }
    })
    dbPromise.catch(() => {
      dbPromise = undefined
    })
  }
  return dbPromise
}
function read<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(new Error(fallback))
  })
}
export async function listBooks(): Promise<Summary[]> {
  const db = await getDatabase()
  const list: Summary[] = await read(db.transaction('index').objectStore('index').getAll())
  return list.sort((a, b) => b.modified - a.modified)
}
export async function readBook(id?: string): Promise<Manuscript | null> {
  const db = await getDatabase()
  const preferences = db.transaction('preferences').objectStore('preferences')
  const key: unknown = id ?? (await read(preferences.get('current')))
  if (typeof key !== 'string') return null
  const entry: Manuscript | undefined = await read(
    db.transaction('books').objectStore('books').get(key),
  )
  if (!entry) return null
  const project = validateProject(entry.project)
  if (project.id !== key || !Number.isSafeInteger(entry.revision)) {
    throw new Error('书架记录格式异常，请从项目备份恢复。')
  }
  const selected: unknown = await read(
    db.transaction('preferences').objectStore('preferences').get(`chapter:${key}`),
  )
  return {
    project,
    revision: entry.revision,
    automaticCopy: entry.automaticCopy === true,
    selectedId:
      project.nodes.some((n) => n.id === selected) && typeof selected === 'string'
        ? selected
        : project.mainHeadId,
  }
}
export async function rememberChapter(id: string, chapter: string) {
  const db = await getDatabase()
  const preferences = db.transaction('preferences', 'readwrite').objectStore('preferences')
  preferences.put(id, 'current')
  preferences.put(chapter, `chapter:${id}`)
}

// Check the persisted revision inside the SAME transaction as the write.
// Two tabs cannot both advance a given revision, even after a slow write.
export async function writeBook(book: Manuscript): Promise<Summary> {
  const db = await getDatabase()
  return new Promise((resolve, reject) => {
    const { project, selectedId, revision } = book
    const summary: Summary = {
      id: project.id,
      title: book.automaticCopy ? `${project.title}（副本）` : project.title,
      chapters: project.nodes.length,
      modified: Date.now(),
    }
    const tx = db.transaction(['books', 'index', 'preferences'], 'readwrite')
    const books = tx.objectStore('books')
    const prior = books.get(project.id)
    let conflict = false
    tx.oncomplete = () => resolve(summary)
    tx.onabort = () => reject(conflict ? new RevisionConflict() : new Error(fallback))
    prior.onsuccess = () => {
      const current: Manuscript | undefined = prior.result
      if ((current?.revision ?? 0) !== revision) {
        conflict = true
        tx.abort()
        return
      }
      books.put(
        { project, selectedId, revision: revision + 1, automaticCopy: book.automaticCopy === true },
        project.id,
      )
      tx.objectStore('index').put(summary)
      const preferences = tx.objectStore('preferences')
      preferences.put(project.id, 'current')
      preferences.put(selectedId, `chapter:${project.id}`)
    }
  })
}
