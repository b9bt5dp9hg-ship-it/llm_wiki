import { useEffect, useState } from "react"
import { localDate } from "@/lib/workspace"

export function useToday() {
  const [today, setToday] = useState(() => localDate(new Date()))
  useEffect(() => {
    let timer: number
    function update() {
      const now = new Date()
      setToday(localDate(now))
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      window.clearTimeout(timer)
      timer = window.setTimeout(update, +midnight - +now + 50)
    }
    update()
    window.addEventListener("focus", update)
    return () => { window.clearTimeout(timer); window.removeEventListener("focus", update) }
  }, [])
  return today
}
