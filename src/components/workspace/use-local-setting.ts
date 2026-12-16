import { useState } from "react"

// The owner is keyed by project. Never persist defaults on mount, clobber
// unreadable data or overwrite changes made in another window.
export function useLocalSetting<T>(key: string, initial: T, parse: (data: unknown) => T) {
  const [snapshot, setSnapshot] = useState(() => {
    try {
      const raw = localStorage.getItem(key)
      return { raw, value: raw === null ? initial : parse(JSON.parse(raw)), error: false }
    } catch {
      return { raw: undefined, value: initial, error: true }
    }
  })

  function save(value: T, { keepDraft = false } = {}) {
    try {
      // Only a failed initial read is permanent. A quota error can be
      // recovered by shortening a note or removing a reference.
      if (snapshot.raw === undefined || localStorage.getItem(key) !== snapshot.raw) throw new Error("Storage changed")
      const raw = JSON.stringify(value)
      localStorage.setItem(key, raw)
      setSnapshot({ raw, value, error: false })
      return true
    } catch {
      // Only a live text input needs its uncommitted value. A failed
      // command must still be retryable against the previous snapshot.
      setSnapshot({ ...snapshot, value: keepDraft ? value : snapshot.value, error: true })
      return false
    }
  }

  return { value: snapshot.value, error: snapshot.error, save }
}
