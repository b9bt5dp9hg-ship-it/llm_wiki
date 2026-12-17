import { useContext, useEffect, useState } from "react"
import { Check, Copy, Pencil, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { changeFolderName, folderHandoff, removeFolder, updateFolder } from "@/lib/workspace"
import { mergeSteps } from "@/lib/work-steps"
import { calendarDay } from "@/lib/follow-ups"
import { useAppDialog } from "@/stores/app-dialog-store"
import { WorkspaceContext } from "./workspace-context"
import { deskLabels } from "./workspace-labels"
import { FileRow, type WorkspaceFiles } from "./file-finder"
import { FolderSteps, useStepTemplate } from "./folder-steps"

export function FolderNameForm({ create, onClose }: { create: boolean; onClose: () => void }) {
  const { language, state, save } = useContext(WorkspaceContext)!
  const t = deskLabels[language]
  const [name, setName] = useState(create ? "" : state.folders[state.active].name)
  const [error, setError] = useState(false)
  const template = useStepTemplate(true)
  return (
    <form className="mb-3 w-full space-y-2" onSubmit={event => {
      event.preventDefault()
      const next = changeFolderName(state, name, create)
      if (!next) return setError(true)
      if (create && template.labels) {
        const steps = mergeSteps([], template.labels)
        if (!steps) return
        if (save(updateFolder(next, { steps }))) onClose()
      } else if (save(next)) onClose()
    }} onKeyDown={event => { if (event.key === "Escape") onClose() }}>
      <Input autoFocus maxLength={80} aria-label={t.name} placeholder={t.name} value={name}
        onChange={event => { setName(event.target.value); setError(false) }} />
      {error && <p role="alert" className="text-xs text-destructive">{t.duplicate}</p>}
      {create && <>
        {template.picker}
        {template.labels && <p className="text-xs text-muted-foreground">
          {t.steps} ({template.labels.length}) · {t.copySteps}
        </p>}
      </>}
      <div className="flex flex-wrap gap-1">
        <Button type="submit" size="sm" disabled={!name.trim()}>{t.save}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>{t.cancel}</Button>
      </div>
    </form>
  )
}

export function FolderPanel({ files, open }: WorkspaceFiles) {
  const { language, state, save } = useContext(WorkspaceContext)!
  const dialog = useAppDialog()
  const t = deskLabels[language]
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState<"ok" | "failed">()
  const folder = state.folders[state.active]
  const checked = folder.items.filter(item => item.done).length
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(undefined), 3000)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(folderHandoff(folder, files, language))
      setCopied("ok")
    } catch { setCopied("failed") }
  }

  return (
    <div className="min-w-0 space-y-4 p-4 @lg:p-5">
      {editing ? <FolderNameForm create={false} onClose={() => setEditing(false)} /> : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">
            <h2 className="truncate text-lg font-semibold tracking-tight" title={folder.name}>{folder.name}</h2>
            <Button size="icon-sm" variant="ghost" aria-label={t.rename} title={t.rename} onClick={() => setEditing(true)}>
              <Pencil />
            </Button>
            {state.folders.length > 1 && <Button size="icon-sm" variant="ghost" aria-label={t.delete} title={t.delete}
              className="hover:text-destructive" onClick={async () => {
                if (await dialog.confirm({ title: folder.name, message: t.confirm, variant: "destructive" })) {
                  save(removeFolder(state))
                }
              }}><Trash2 /></Button>}
          </div>
          <Button size="sm" variant="outline" title={t.copyHint} onClick={copy}
            disabled={!folder.items.length && !folder.steps?.length && !folder.next.trim() && !folder.date}>
            {copied === "ok" ? <Check /> : <Copy />}<span aria-live="polite">{copied === "ok" ? t.copied : t.copy}</span>
          </Button>
        </div>
      )}
      {copied === "failed" && <p role="alert" className="text-xs text-destructive">{t.copyError}</p>}
      <div className="flex flex-wrap items-start gap-3">
        <label className="min-w-0 flex-[2_1_13rem] space-y-1.5 text-xs font-medium">
          <span className="block">{t.next}</span>
          <textarea maxLength={500} rows={2} aria-label={t.next} placeholder={t.placeholder} value={folder.next}
            className="block w-full resize-y rounded-lg border border-input bg-background px-2.5 py-2 text-sm font-normal placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onChange={event => save(updateFolder(state, { next: event.target.value }), { keepDraft: true })} />
        </label>
        <div className="min-w-0 flex-[1_1_13rem] text-xs font-medium">
          <label className="block space-y-1.5">
            <span className="block">{t.date}</span>
            <Input type="date" aria-label={t.date} min="0001-01-01" max="9999-12-31" className="w-full font-normal dark:scheme-dark"
              value={folder.date} onChange={event => {
                if (event.target.validity.valid) save(updateFolder(state, { date: event.target.value }))
              }} />
          </label>
          <div className="mt-1 flex flex-wrap items-center gap-x-1 text-muted-foreground">
            {([[0, t.today], [1, t.tomorrow], [7, t.inWeek]] as const).map(([offset, label]) => (
              <button type="button" key={offset} className="min-h-7 rounded px-1 hover:bg-muted hover:text-foreground"
                onClick={() => save(updateFolder(state, { date: calendarDay(new Date(), offset) }))}>{label}</button>
            ))}
            {folder.date && <button type="button" title={t.clearDate} aria-label={t.clearDate}
              className="ml-auto grid size-7 place-items-center rounded hover:bg-muted hover:text-foreground"
              onClick={() => save(updateFolder(state, { date: "" }))}><X className="size-3.5" /></button>}
          </div>
        </div>
      </div>
      <FolderSteps />
      {folder.items.length ? (
        <div>
          <div className="mb-2 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{t.documents}</span>
            <span className="tabular-nums">{checked} / {folder.items.length} {t.done}</span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-teal-600 dark:bg-teal-400" style={{ width: checked / folder.items.length * 100 + "%" }} />
            </div>
          </div>
          <ul className="max-h-80 divide-y overflow-y-auto">
            {folder.items.map(item => (
              <FileRow key={item.path} path={item.path} available={files.has(item.path)} open={open} done={item.done} onCheck={() => {
                const items = folder.items.map(other => other === item ? { ...other, done: !other.done } : other)
                save(updateFolder(state, { items }))
              }} />
            ))}
          </ul>
        </div>
      ) : <p className="border-t pt-3 text-sm text-muted-foreground">{t.empty}</p>}
    </div>
  )
}
