export interface WorkStep {
  text: string
  done: boolean
}

export const maxStepLength = 160
export const maxSteps = 40

function validText(text: unknown): text is string {
  return typeof text === "string" && text.length <= maxStepLength && text.trim().length > 0
    && !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(text)
}

function key(text: string) {
  return text.trim().normalize().toLowerCase().replace(/\s+/g, " ")
}

export function validSteps(steps: unknown): steps is WorkStep[] {
  return Array.isArray(steps) && steps.length <= maxSteps
    && steps.every(step => validText(step?.text) && typeof step.done === "boolean")
    && new Set(steps.map(step => key(step.text))).size === steps.length
}

// A template is just a list of labels. It cannot import a completion, a
// document reference, a saved search or another folder's notes.
export function mergeSteps(steps: WorkStep[], labels: readonly string[]): WorkStep[] | null {
  const seen = new Set(steps.map(step => key(step.text)))
  const added: WorkStep[] = []
  for (const text of labels) {
    if (!validText(text)) return null
    const id = key(text)
    if (seen.has(id)) continue
    if (seen.size >= maxSteps) return null
    seen.add(id)
    added.push({ text: text.trim(), done: false })
  }
  return added.length ? [...steps, ...added] : steps
}

export function renameStep(steps: WorkStep[], index: number, text: string): WorkStep[] | null {
  if (!steps[index]) return null
  const next = steps.map((step, i) => i === index ? { ...step, text: text.trim() } : step)
  return validSteps(next) ? next : null
}
