import { useCallback, useEffect, useState } from "react"
import { LoaderCircle, ScanLine, TriangleAlert } from "lucide-react"
import { scannerOverview, scannerRun, type ScannerAction, type ScannerOverview } from "@/commands/scanner"
import { Button } from "@/components/ui/button"
import { useScannerLabels } from "./scanner-labels"
import { ACTIONS, formatDate, healthLabel, kindLabel, percent, reasonLabel, runError } from "./scanner-view-model"

const POLL_ACTIVE_MS = 3000
const POLL_IDLE_MS = 20000

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold">
        {title}{count !== undefined && <span className="ml-2 font-normal text-muted-foreground">{count}</span>}
      </h2>
      {children}
    </section>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md bg-muted/50 px-3 py-2">
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  )
}

export function ScannerView() {
  const { t, language } = useScannerLabels()
  const [data, setData] = useState<ScannerOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<{ text: string; problem: boolean } | null>(null)
  const [starting, setStarting] = useState<ScannerAction | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await scannerOverview())
      setError(null)
    } catch (e) {
      setError(String(e))
    }
  }, [])

  const active = data?.status?.active ?? false
  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), active ? POLL_ACTIVE_MS : POLL_IDLE_MS)
    return () => window.clearInterval(timer)
  }, [load, active])

  const run = async (action: ScannerAction) => {
    setStarting(action)
    setMessage(null)
    try {
      await scannerRun(action)
      setMessage({ text: t.started, problem: false })
      await load()
    } catch (e) {
      setMessage({ text: runError(e, t), problem: true })
    } finally {
      setStarting(null)
    }
  }

  if (error && !data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center" role="alert">
        <TriangleAlert className="size-6 text-destructive" />
        <p className="text-sm">{error}</p>
        <Button variant="outline" onClick={() => void load()}>{t.retry}</Button>
      </div>
    )
  }
  if (!data) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground"><LoaderCircle className="mr-2 size-4 animate-spin" />{t.loading}</div>
  }
  if (!data.available) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <ScanLine className="size-8 text-muted-foreground" />
        <p className="font-medium">{t.unavailable}</p>
        <p className="max-w-md text-sm text-muted-foreground">{t.unavailableHint}</p>
      </div>
    )
  }

  const { status } = data
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6">
        <header>
          <h1 className="flex items-center gap-2 text-xl font-semibold"><ScanLine className="size-5" />{t.title}</h1>
          <p className="text-sm text-muted-foreground">{t.subtitle}</p>
        </header>

        <Section title={status?.active ? t.working : t.idle}>
          {status && (
            <div className="mb-3">
              {status.active ? (
                <>
                  <div className="mb-1 flex justify-between text-sm"><span>{status.text}</span><span className="tabular-nums">{percent(status.progress)} %</span></div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent(status.progress)}>
                    <div className="h-full bg-primary transition-all" style={{ width: `${percent(status.progress)}%` }} />
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{t.lastRun}: {status.text}</p>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label={t.waves} value={data.intakeWaves} />
            <Stat label={t.pages} value={status?.pages ?? 0} />
            <Stat label={t.documents} value={status?.documents ?? 0} />
            <Stat label={t.filed} value={status?.filed ?? 0} />
          </div>
          {data.health.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label={t.health}>
              {data.health.map((code) => (
                <li key={code} className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-700 dark:text-amber-300">{healthLabel(code, t)}</li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={t.actions}>
          <div className="flex flex-wrap gap-2">
            {ACTIONS.map(({ action, label }) => (
              <Button key={action} variant="outline" size="sm" disabled={active || starting !== null} onClick={() => void run(action)}>
                {starting === action && <LoaderCircle className="mr-1.5 size-3.5 animate-spin" />}{t[label]}
              </Button>
            ))}
          </div>
          {message && <p role="status" className={`mt-2 text-sm ${message.problem ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</p>}
        </Section>

        <div className="grid gap-4 lg:grid-cols-2">
          <Section title={t.review} count={data.reviewTotal}>
            {data.review.length === 0 ? <p className="text-sm text-muted-foreground">{t.reviewEmpty}</p> : (
              <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto">
                {data.review.map((item) => (
                  <li key={item.name} className="rounded-md bg-muted/40 px-3 py-1.5">
                    <div className="truncate text-sm" title={item.name}>{item.name.replace(/__.*$/, "").replace(/\.pdf$/i, "")}</div>
                    <div className="text-xs text-muted-foreground">{reasonLabel(item.reason, t)}</div>
                  </li>
                ))}
              </ul>
            )}
            {data.reviewTotal > data.review.length && <p className="mt-2 text-xs text-muted-foreground">+{data.reviewTotal - data.review.length} {t.reviewMore}</p>}
          </Section>

          <Section title={t.deadlines} count={data.deadlinesOpen}>
            {data.deadlines.length === 0 ? <p className="text-sm text-muted-foreground">{t.deadlinesEmpty}</p> : (
              <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto">
                {data.deadlines.map((d) => (
                  <li key={d.id} className="rounded-md bg-muted/40 px-3 py-1.5">
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="truncate" title={d.title || d.action}>{d.title || d.action}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{formatDate(d.date, language, t.noDate)}</span>
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{[kindLabel(d.kind, t), d.caseNumber, d.parties].filter(Boolean).join(" · ")}</div>
                  </li>
                ))}
              </ul>
            )}
            {data.deadlinesOpen > data.deadlines.length && <p className="mt-2 text-xs text-muted-foreground">+{data.deadlinesOpen - data.deadlines.length} {t.deadlinesMore}</p>}
          </Section>
        </div>

        <Section title={t.recent}>
          {data.recent.length === 0 ? <p className="text-sm text-muted-foreground">{t.recentEmpty}</p> : (
            <ul className="flex flex-col divide-y">
              {data.recent.map((item) => (
                <li key={item.path} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                  <span className="min-w-0 truncate" title={item.path}><span className="font-medium">{item.sender}</span> · {item.subject}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{item.folder}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  )
}
