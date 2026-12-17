import { useEffect, useCallback, useRef } from "react"
import { ArrowLeft, ArrowRight, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useWikiStore } from "@/stores/wiki-store"
import { getFileCategory, isBinary, isExtractedTextPreviewFile } from "@/lib/file-types"
import { WikiEditor } from "@/components/editor/wiki-editor"
import { FilePreview } from "@/components/editor/file-preview"
import { getFileName } from "@/lib/path-utils"
import { createPreviewFileSession, registerPreviewEditor, type PreviewFileWriteOutcome } from "@/lib/preview-file-session"
import { WorkspaceHome } from "@/components/workspace/workspace-home"
import { FolderBookmark, WorkspaceLink } from "@/components/workspace/workspace-context"

export function PreviewPanel() {
  const { t } = useTranslation()
  const selectedFile = useWikiStore((s) => s.selectedFile)
  const fileContent = useWikiStore((s) => s.fileContent)
  const previewContentPath = useWikiStore((s) => s.previewContentPath)
  const previewContentNonce = useWikiStore((s) => s.previewContentNonce)
  const externalPreview = useWikiStore((s) => s.externalPreview)
  const setFileContent = useWikiStore((s) => s.setFileContent)
  const closePreview = useWikiStore((s) => s.closePreview)
  const previewBackStack = useWikiStore((s) => s.previewBackStack)
  const previewForwardStack = useWikiStore((s) => s.previewForwardStack)
  const navigatePreviewBack = useWikiStore((s) => s.navigatePreviewBack)
  const navigatePreviewForward = useWikiStore((s) => s.navigatePreviewForward)
  const loadSessionRef = useRef(createPreviewFileSession())
  useEffect(() => registerPreviewEditor(loadSessionRef.current.hasUnsavedEdits), [])
  // Snapshot of what was most recently loaded from disk. Milkdown re-emits
  // `markdownUpdated` on initial parse (before the user types anything),
  // which used to trigger an auto-save that could write back a placeholder
  // marker if read_file had returned one for a missing/locked file. We
  // skip save when the incoming markdown equals the last-loaded content.
  const lastLoadedRef = useRef<string>("")

  useEffect(() => {
    const session = loadSessionRef.current
    session.activate(selectedFile ?? null)
    if (!selectedFile) {
      session.invalidate()
      setFileContent("")
      lastLoadedRef.current = ""
      return
    }
    if (previewContentPath === selectedFile) {
      session.discardPendingWrites()
      session.invalidate()
      lastLoadedRef.current = fileContent
      return
    }
    if (externalPreview?.path === selectedFile) {
      session.invalidate()
      lastLoadedRef.current = fileContent
      return
    }

    const category = getFileCategory(selectedFile)

    if (isBinary(category) && !isExtractedTextPreviewFile(selectedFile)) {
      session.invalidate()
      setFileContent("")
      lastLoadedRef.current = ""
      return
    }

    void session.load(selectedFile).then(
      (outcome) => {
        if (outcome.status !== "applied") return
        lastLoadedRef.current = outcome.content
        setFileContent(outcome.content)
      },
      (err: unknown) => {
        lastLoadedRef.current = ""
        setFileContent(`Error loading file: ${err}`)
      },
    )
  }, [selectedFile, previewContentPath, previewContentNonce, externalPreview, setFileContent])

  const applyWrite = useCallback((outcome: PreviewFileWriteOutcome) => {
    if (outcome.status !== "applied") return
    lastLoadedRef.current = outcome.content
    setFileContent(outcome.content)
  }, [setFileContent])

  const handleSave = useCallback(
    (markdown: string, options?: { immediate?: boolean }) => {
      if (!selectedFile) return
      // Ignore no-op saves from the editor's initial re-emit. Only write
      // when the user has actually changed the content relative to the
      // last disk read.
      if (markdown === lastLoadedRef.current) return
      const session = loadSessionRef.current
      if (options?.immediate) {
        setFileContent(markdown)
        session.write(selectedFile, markdown)
          .then(applyWrite)
          .catch((err) => console.error("Failed to save:", err))
        return
      }
      session.scheduleWrite(selectedFile, markdown, 1000, applyWrite)
    },
    [selectedFile, setFileContent, applyWrite]
  )

  useEffect(() => {
    return () => {
      loadSessionRef.current.discardPendingWrites()
    }
  }, [])

  if (!selectedFile) {
    return <WorkspaceHome />
  }

  const category = getFileCategory(selectedFile)
  const fileName = externalPreview?.path === selectedFile
    ? externalPreview.title
    : getFileName(selectedFile)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1">
          <button type="button" onClick={navigatePreviewBack} disabled={previewBackStack.length === 0} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30" title={t("preview.back")} aria-label={t("preview.back")}>
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={navigatePreviewForward} disabled={previewForwardStack.length === 0} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30" title={t("preview.forward")} aria-label={t("preview.forward")}>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <span className="truncate text-xs text-muted-foreground" title={selectedFile}>{fileName}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1">
          {!externalPreview && <FolderBookmark path={selectedFile} />}
          <WorkspaceLink />
          <button type="button" onClick={closePreview} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent" title={t("common.close")} aria-label={t("common.close")}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="flex-1 min-w-0 overflow-auto">
        {externalPreview?.path === selectedFile ? (
          <ExternalReferencePreview
            source={externalPreview.source}
            title={externalPreview.title}
            path={externalPreview.url}
            snippet={externalPreview.snippet || fileContent}
          />
        ) : category === "markdown" ? (
          <WikiEditor
            key={`${selectedFile}:${previewContentNonce}`}
            content={fileContent}
            onSave={handleSave}
            filePath={selectedFile}
          />
        ) : (
          <FilePreview
            key={`${selectedFile}:${previewContentNonce}`}
            filePath={selectedFile}
            textContent={fileContent}
          />
        )}
      </div>
    </div>
  )
}

function ExternalReferencePreview({
  source,
  title,
  path,
  snippet,
}: {
  source: string
  title: string
  path: string
  snippet: string
}) {
  return (
    <div className="flex h-full flex-col overflow-auto p-6">
      <div className="mb-4 space-y-2">
        <div className="flex items-center gap-2">
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
            {source}
          </span>
          <h3 className="truncate text-sm font-medium" title={title}>{title}</h3>
        </div>
        <div className="break-all rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {path}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border/60 bg-background p-4">
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6">
          {snippet || "(No preview fragment returned.)"}
        </pre>
      </div>
    </div>
  )
}
