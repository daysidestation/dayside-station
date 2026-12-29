import { INoteRepository } from '../../application/ports/INoteRepository.mjs'
import { NoteNotFound, toNote, toNoteSummary, toNotebook } from '../../domain/Note.mjs'

const SUMMARY_FIELDS = 'id,parent_id,title,created_time,updated_time'
const NOTE_FIELDS = `${SUMMARY_FIELDS},body`

// Joplin's own names (parent_id, created_time, updated_time, source_url, folders)
// stop here. Everything this class answers is in the shapes of domain/Note.mjs.
const toOurNote = ({ id, parent_id, title, body, created_time, updated_time, source_url }) =>
  toNote({ id, notebookId: parent_id, title, body, createdAt: created_time, updatedAt: updated_time, sourceUrl: source_url })
const toTheirs = ({ id, title, body, notebookId, sourceUrl }) => ({ ...(id && { id }), title, body, parent_id: notebookId, ...(sourceUrl && { source_url: sourceUrl }) })

export class JoplinNoteRepository extends INoteRepository {
  #baseUrl
  #token
  #fetch

  constructor({ baseUrl, token, fetch = globalThis.fetch }) {
    super()
    this.#baseUrl = new URL(baseUrl)
    if (!['http:', 'https:'].includes(this.#baseUrl.protocol) ||
        this.#baseUrl.username || this.#baseUrl.password ||
        this.#baseUrl.search || this.#baseUrl.hash) {
      throw new Error('Joplin Data API requires an HTTP(S) base URL without credentials, query, or fragment')
    }
    if (!token?.trim()) throw new Error('Joplin Data API token is required')
    this.#baseUrl.pathname = this.#baseUrl.pathname.replace(/\/?$/, '/')
    this.#token = token
    this.#fetch = fetch
  }

  async #request(path, { query = {}, body, method = body === undefined ? 'GET' : 'POST' } = {}) {
    const url = new URL(path, this.#baseUrl)
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value)
    }
    url.searchParams.set('token', this.#token)

    let response
    try {
      response = await this.#fetch(url, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      throw new Error('Joplin Data API request failed')
    }
    if (response.status === 404) throw new NoteNotFound()
    if (!response.ok) throw Object.assign(new Error(`Joplin Data API returned HTTP ${response.status}`), { status: response.status })
    if (method === 'DELETE') return
    try {
      return await response.json()
    } catch {
      throw new Error('Joplin Data API returned invalid JSON')
    }
  }

  async #list(path, query) {
    const items = []
    for (let page = 1; ; page += 1) {
      const result = await this.#request(path, { query: { ...query, page, limit: 100 } })
      if (!Array.isArray(result?.items)) throw new Error('Joplin Data API returned an invalid page')
      items.push(...result.items)
      if (!result.has_more) return items
    }
  }

  describe() { return { notebooks: true } }

  async listNotebooks() {
    const folders = await this.#list('folders', { fields: 'id,parent_id,title' })
    const byId = new Map()
    const visit = (items, parentId) => {
      for (const { children, ...folder } of items) {
        byId.set(folder.id, toNotebook({ id: folder.id, title: folder.title, parentId: folder.parent_id || parentId }))
        if (Array.isArray(children)) visit(children, folder.id)
      }
    }
    visit(folders, null)
    return [...byId.values()]
  }

  /** A notebook is a Joplin folder; only its title is sent, so it is created at the top level. */
  async createNotebook({ title }) {
    const made = await this.#request('folders', { body: { title } })
    return toNotebook({ id: made.id, title: made.title ?? title, parentId: made.parent_id })
  }

  async listNotes() {
    const rows = await this.#list('notes', { fields: SUMMARY_FIELDS, order_by: 'updated_time', order_dir: 'DESC' })
    return rows.map(toOurNote).map(toNoteSummary)
  }

  async searchNotes(query) {
    const rows = await this.#list('search', { query, type: 'note', fields: SUMMARY_FIELDS })
    return rows.map(toOurNote).map(toNoteSummary)
  }

  #notePath(id) {
    if (typeof id !== 'string' || !id.trim() || id === '.' || id === '..') {
      throw new Error('Joplin note ID is required')
    }
    return `notes/${encodeURIComponent(id)}`
  }

  /** Joplin answers a note in its trash too, and says when it was thrown away. */
  async #row(id) {
    return this.#request(this.#notePath(id), { query: { fields: `${NOTE_FIELDS},source_url,deleted_time` } })
  }

  async getNote(id) {
    const row = await this.#row(id)
    if (row.deleted_time) throw new NoteNotFound()
    return toOurNote(row)
  }

  async findNote(id) {
    return this.#row(id).then(toOurNote).catch(error => { if (error instanceof NoteNotFound) return null; throw error })
  }

  async updateNote(id, draft) {
    const saved = await this.#request(this.#notePath(id), { method: 'PUT', body: toTheirs(draft) })
    return toOurNote({ ...toTheirs(draft), ...saved, id })
  }

  async trashNote(id) {
    await this.#request(this.#notePath(id), { method: 'DELETE' })
  }

  async createNote(draft) {
    const saved = await this.#request('notes', { body: toTheirs(draft) })
    return toOurNote({ ...toTheirs(draft), ...saved })
  }
}
