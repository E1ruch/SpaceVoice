type Draft = {
  text: string
  file?: File
  reply?: { id: string; author: string; preview: string }
  sending?: boolean
  retry?: { id: string; text: string }
  error?: string
}

const empty: Draft = { text: '' }

// One store per workspace. A pending send can finish while another channel
// is visible, or after the original composer has been mounted again.
export function createDrafts() {
  const values = new Map<string, Draft>()
  const listeners = new Set<() => void>()
  function remove(id: string) {
    if (values.delete(id)) for (const listener of listeners) listener()
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get: (id: string) => values.get(id) ?? empty,
    set(id: string, draft: Draft) {
      if (
        !draft.text &&
        !draft.file &&
        !draft.reply &&
        !draft.error &&
        !draft.retry
      )
        return remove(id)
      values.set(id, draft)
      for (const listener of listeners) listener()
    },
    remove,
  }
}

export type Drafts = ReturnType<typeof createDrafts>
