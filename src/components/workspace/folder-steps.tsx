import { useContext, useState } from "react"
import { Check, ChevronDown, ListChecks, Pencil, Plus, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAppDialog } from "@/stores/app-dialog-store"
import { maxStepLength, maxSteps, mergeSteps, renameStep, type WorkStep } from "@/lib/work-steps"
import { updateFolder } from "@/lib/workspace"
import { WorkspaceContext } from "./workspace-context"
import { deskLabels } from "./workspace-labels"
import { stepTemplates } from "./step-templates"

export function useStepTemplate(creating: boolean) {
  const { language, state } = useContext(WorkspaceContext)!
  const t = deskLabels[language]
  const [id, select] = useState("")
  const templates = stepTemplates[language]
  const folders = state.folders.filter((folder, i) => (creating || i !== state.active) && folder.steps?.length)
  const source = folders.find(folder => "folder:" + folder.name === id)
  const labels = source?.steps?.map(step => step.text) ?? templates.find(item => item.id === id)?.steps
  const picker = (
    <select value={labels ? id : ""} aria-label={t.template}
      className="h-8 w-full min-w-0 flex-1 truncate rounded-lg border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
      onChange={event => select(event.target.value)}>
      <option value="">{creating ? t.noTemplate : t.chooseTemplate}</option>
      <optgroup label={t.steps}>
        {templates.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </optgroup>
      {folders.length > 0 && <optgroup label={t.fromFolder}>
        {folders.map(folder => <option key={folder.name} value={"folder:" + folder.name}>{folder.name}</option>)}
      </optgroup>}
    </select>
  )
  return { picker, labels, reset: () => select("") }
}

export function FolderSteps() {
  const { state, save, language } = useContext(WorkspaceContext)!
  const { confirm } = useAppDialog()
  const t = deskLabels[language]
  const steps = state.folders[state.active].steps ?? []
  const checked = steps.filter(step => step.done).length
  const [expanded, setExpanded] = useState(steps.length > 0)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<WorkStep | null>(null)
  const [draft, setDraft] = useState("")
  const [invalid, setInvalid] = useState(false)
  const template = useStepTemplate(false)
  const merged = template.labels ? mergeSteps(steps, template.labels) : steps
  const added = merged ? merged.slice(steps.length) : []
  const persist = (next: WorkStep[]) => save(updateFolder(state, { steps: next }))

  function closeForm() {
    setEditing(null)
    setAdding(false)
    setDraft("")
    setInvalid(false)
    template.reset()
  }

  return (
    <section aria-label={t.steps} className="space-y-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="flex min-h-8 min-w-0 items-center gap-2 rounded-md text-left text-sm font-medium hover:text-teal-700 dark:hover:text-teal-300"
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <ListChecks className="size-4 shrink-0 text-teal-700 dark:text-teal-300" />
          {steps.length || expanded ? t.steps : t.startSteps}
          {steps.length > 0 && <span className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
            {checked} / {steps.length}
          </span>}
          <ChevronDown className={"size-4 shrink-0 text-muted-foreground " + (expanded ? "rotate-180" : "")} />
        </button>
        {steps.length > 0 && !adding && !editing && steps.length < maxSteps &&
          <Button size="icon-sm" variant="ghost" aria-label={t.addStep} title={t.addStep}
            onClick={() => { setExpanded(true); setAdding(true) }}><Plus /></Button>}
      </div>
      {expanded && <>
        {steps.length > 0 && <ul>
          {steps.map(step => (
            <li key={step.text} className="flex items-start gap-2">
              <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 py-1.5 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-teal-700" checked={step.done}
                  disabled={!!editing}
                  onChange={() => persist(steps.map(item => item === step ? { ...item, done: !item.done } : item))} />
                <span className={"min-w-0 break-words [overflow-wrap:anywhere] " + (step.done ? "text-muted-foreground line-through" : "")}>
                  {step.text}
                </span>
              </label>
              <Button size="icon-sm" variant="ghost" className="text-muted-foreground"
                aria-label={t.editStep + " · " + step.text} title={t.editStep} disabled={!!editing || adding}
                onClick={() => { setEditing(step); setDraft(step.text); setInvalid(false) }}><Pencil /></Button>
            </li>
          ))}
        </ul>}
        {(editing || adding || !steps.length) && (
          <div className="space-y-2 rounded-lg bg-muted/50 p-2.5">
            {!editing && <>
              <div className="flex flex-wrap items-center gap-2">
                {template.picker}
                <Button size="sm" variant="outline" type="button" disabled={!added.length || !!draft.trim()}
                  onClick={() => { if (merged && persist(merged)) closeForm() }}>{t.applySteps}</Button>
              </div>
              {template.labels && (!merged || !added.length
                ? <p role="status" className="text-xs text-muted-foreground">{merged ? t.unchanged : t.full}</p>
                : <ul className="list-inside list-disc space-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {added.map(item => <li key={item.text}>{item.text}</li>)}
                </ul>)}
            </>}
            <form className="flex flex-wrap items-center gap-1" onSubmit={event => {
              event.preventDefault()
              const next = editing
                ? renameStep(steps, steps.indexOf(editing), draft)
                : mergeSteps(steps, [draft])
              if (!next || next === steps) return setInvalid(true)
              if (persist(next)) closeForm()
            }} onKeyDown={event => {
              if (event.key === "Escape") { closeForm(); if (!steps.length) setExpanded(false) }
            }}>
              <Input value={draft} maxLength={maxStepLength} aria-label={editing ? t.editStep : t.newStep}
                placeholder={t.newStep} className="min-w-0 flex-[1_1_10rem]" autoFocus={!!editing || adding}
                onChange={event => { setDraft(event.target.value); setInvalid(false) }} />
              <Button size="icon-sm" type="submit" disabled={!draft.trim()} aria-label={editing ? t.save : t.addStep}
                title={editing ? t.save : t.addStep}>{editing ? <Check /> : <Plus />}</Button>
              {editing && <Button size="icon-sm" type="button" variant="ghost" className="text-destructive"
                aria-label={t.removeStep} title={t.removeStep} onClick={async () => {
                  if (await confirm({ title: t.removeStep, message: editing.text + "\n\n" + t.removePrompt, variant: "destructive" })
                    && persist(steps.filter(item => item !== editing))) closeForm()
                }}><Trash2 /></Button>}
              {(adding || editing) && <Button size="icon-sm" variant="ghost" type="button"
                aria-label={t.cancel} title={t.cancel} onClick={closeForm}><X /></Button>}
            </form>
            {invalid && <p role="alert" className="text-xs text-destructive">{t.duplicateStep}</p>}
          </div>
        )}
      </>}
    </section>
  )
}
