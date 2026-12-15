import { useState } from "react"

// The owner is keyed by project. Never persist defaults on mount, clobber
// unreadable data or overwrite changes made in another window.
export function useLocalSetting<T>(key: string, initial: T, parse: (data: unknown) => T) {
  const [snapshot, setSnapshot] = useState(() => {
    try {
      const raw = localStorage.getItem(key)
      return { raw, value: raw === null ? initial : parse(JSON.parse(raw)), error: false }
    } catch {
      return { raw: null, value: initial, error: true }
    }
  })

  function save(value: T) {
    try {
      if (snapshot.error || localStorage.getItem(key) !== snapshot.raw) throw new Error("Storage changed")
      const raw = JSON.stringify(value)
      localStorage.setItem(key, raw)
      setSnapshot({ raw, value, error: false })
    } catch {
      setSnapshot({ ...snapshot, value, error: true })
    }
  }

  return { value: snapshot.value, error: snapshot.error, save }
}
