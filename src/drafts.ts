import { tr, translateMessage } from './i18n'
import type { Draft } from './EditorLayer'
import type { Bytes } from './pdf'

export type PendingText = Draft & { page: number }
export type DraftInfo = {
  id: string
  name: string
  page: number
  pages: number
  bytes: number
  time: number
  // Legacy local drafts have no revision. Upload only after an explicit save.
  revision?: string
  base?: string
  synced?: boolean
}
export type DraftRef = Pick<DraftInfo, 'id' | 'revision' | 'base' | 'synced'>
export type DraftState = DraftRef & {
  fileId?: string
  page: number
  zoom: number
  pending?: PendingText
}
type DocumentCopy = DraftState & { name: string; data: Bytes }
type StoredCopy = DraftState & { name: string; data: Blob }
export type DraftResult = {
  ok?: boolean
  conflict?: boolean
  drafts?: DraftInfo[]
  draft?: DraftInfo & { data: Bytes; state: Pick<DraftState, 'zoom' | 'fileId' | 'pending'> }
}

// Keep the list small, and commit its entry and PDF in the same transaction.
// IndexedDB's structured clone also preserves the Map of PDF glyph advances.
function access<T>(
  owner: string,
  mode: IDBTransactionMode,
  action: (index: IDBObjectStore, documents: IDBObjectStore) => IDBRequest<T>,
) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('paper-drafts-' + owner, 1)
    open.onupgradeneeded = () => {
      open.result.createObjectStore('summary', { keyPath: 'id' })
      open.result.createObjectStore('documents', { keyPath: 'id' })
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction(['summary', 'documents'], mode, { durability: 'strict' })
        tx.onabort = () => reject(tx.error)
        try {
          const request = action(tx.objectStore('summary'), tx.objectStore('documents'))
          tx.oncomplete = () => resolve(request.result)
        } catch (error) {
          tx.abort()
          reject(error)
        }
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export async function listDrafts(owner: string) {
  const local = await access<DraftInfo[]>(owner, 'readonly', (index) => index.getAll())
  const remote = await window.desktop?.library('draftList', { owner }).catch(() => undefined)
  const rows = new Map<string, DraftInfo>()
  for (const d of remote?.drafts ?? []) rows.set(d.id, { ...d, synced: true })
  for (const d of local) {
    if (!remote?.drafts || !d.synced) {
      // A timeout may have happened after the server committed this revision.
      if (!d.revision || rows.get(d.id)?.revision !== d.revision) rows.set(d.id, d)
    } else if (!rows.has(d.id)) {
      await clearCache(owner, d)
    }
  }
  return {
    rows: [...rows.values()].sort((a, b) => b.time - a.time),
    offline: !!window.desktop && !remote?.drafts,
  }
}

async function cache(owner: string, info: DraftInfo, copy: DocumentCopy, replace?: string) {
  const { data } = copy
  const pdf = new Blob([data], { type: 'application/pdf' })
  await access(owner, 'readwrite', (index, documents) => {
    if (replace) {
      index.delete(replace)
      documents.delete(replace)
    }
    index.put(info)
    return documents.put({ ...copy, data: pdf })
  })
}

export async function saveDraft(owner: string, copy: DocumentCopy, pages: number) {
  const { id, name, page, data, base, fileId, zoom, pending } = copy
  let info: DraftInfo = {
    id,
    name,
    page,
    pages,
    bytes: data.byteLength,
    time: Date.now(),
    revision: crypto.randomUUID(),
    base,
    synced: false,
  }
  await cache(owner, info, copy)
  if (!window.desktop) return { info }
  const upload = () =>
    window.desktop!.library('draftSave', {
      owner,
      ...info,
      data,
      state: { fileId, zoom, pending },
    })
  let fork = false
  try {
    let result = await upload()
    if (result.conflict) {
      // A concurrent edit or deletion wins on the original id. Keep our copy separately.
      const next = { ...info, id: crypto.randomUUID(), base: undefined }
      await cache(owner, next, { ...copy, id: next.id, base: undefined }, id)
      info = next
      fork = true
      result = await upload()
    }
    if (!result.ok) return { info, fork, error: translateMessage(result.error) || tr('同步失败') }
    info = { ...info, synced: true, base: undefined }
    await access(owner, 'readwrite', (index) => index.put(info)).catch(() => {})
    return { info, fork }
  } catch {
    return { info, fork, error: tr('网络异常') }
  }
}

export async function readDraft(owner: string, info: DraftInfo): Promise<DocumentCopy> {
  const { id } = info
  const local = await access<DraftInfo | undefined>(owner, 'readonly', (index) => index.get(id))
  if (local && local.revision === info.revision) {
    const copy = await access<StoredCopy | undefined>(owner, 'readonly', (_, documents) =>
      documents.get(id),
    )
    if (copy)
      return {
        ...copy,
        revision: info.revision,
        synced: info.synced,
        base: info.base,
        data: new Uint8Array(await copy.data.arrayBuffer()),
      }
  }
  const result = await window.desktop?.library('draftRead', { owner, id })
  if (!result?.draft || result.draft.id !== id)
    throw Error(translateMessage(result?.error) || tr('无法下载草稿'))
  const { data, state, ...row } = result.draft
  const copy = {
    ...state,
    id,
    name: row.name,
    page: row.page,
    data,
    revision: row.revision,
    synced: true,
  }
  await cache(owner, { ...row, synced: true }, copy).catch(() => {})
  return copy
}

function clearCache(owner: string, info: DraftRef) {
  return access(owner, 'readwrite', (index, documents) => {
    const request = index.get(info.id)
    request.onsuccess = () => {
      if (request.result?.revision === info.revision) {
        index.delete(info.id)
        documents.delete(info.id)
      }
    }
    return request
  })
}

export async function removeDraft(owner: string, info: DraftRef) {
  if (info.revision && window.desktop) {
    const { id, revision, base } = info
    const result = await window.desktop.library('draftDelete', { owner, id, revision, base })
    if (!result.ok) throw Error(translateMessage(result.error) || tr('无法确认云端删除，请稍后重试'))
  }
  await clearCache(owner, info)
}
