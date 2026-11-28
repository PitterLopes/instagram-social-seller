import Link from "next/link";
import { getDb } from "@/db/client";
import { listJobs } from "@/db/queries/jobs";
import { env } from "@/lib/env";
import { formatsFor, labelsFor, type Locale } from "@/lib/i18n";
import { label } from "@/lib/labels";
import { retryJobAction } from "../actions";
import { getLocale } from "../_components/locale";
import { Badge, Button, Card, EmptyState, PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: {
    title: "Fila de tarefas",
    subtitle: "Cada passo do sistema é uma tarefa guardada no banco. O worker faz uma por vez e, se falhar, tenta de novo mais tarde.",
    empty: "Fila vazia. Suba o worker (npm run dev) para ele agendar os jobs do dia.",
    cols: { job: "Job", status: "Estado", lead: "Lead", runAt: "Roda em", attempts: "Tentativas", note: "Última nota" },
    open: "abrir",
    retry: "Tentar de novo",
  },
  en: {
    title: "Task queue",
    subtitle: "Every step the system takes is a task saved in the database. The worker does one at a time and, if it fails, tries again later.",
    empty: "The queue is empty. Start the worker (npm run dev) so it schedules the day's tasks.",
    cols: { job: "Task", status: "Status", lead: "Lead", runAt: "Runs at", attempts: "Tries", note: "Last note" },
    open: "open",
    retry: "Try again",
  },
  es: {
    title: "Cola de tareas",
    subtitle: "Cada paso del sistema es una tarea guardada en la base de datos. El worker hace una a la vez y, si falla, lo intenta de nuevo más tarde.",
    empty: "La cola está vacía. Inicia el worker (npm run dev) para que agende las tareas del día.",
    cols: { job: "Tarea", status: "Estado", lead: "Lead", runAt: "Corre a las", attempts: "Intentos", note: "Última nota" },
    open: "abrir",
    retry: "Intentar de nuevo",
  },
} satisfies Record<Locale, unknown>;

export default async function JobsPage() {
  const locale = await getLocale();
  const t = TEXT[locale];
  const L = labelsFor(locale);
  const f = formatsFor(locale, env().OPERATING_TIMEZONE);
  const jobs = listJobs(getDb(), 200);
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <Card>
        {jobs.length === 0 ? (
          <EmptyState>{t.empty}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-[var(--muted)]">
                <tr>
                  <th className="py-2 pr-3">{t.cols.job}</th>
                  <th className="py-2 pr-3">{t.cols.status}</th>
                  <th className="py-2 pr-3">{t.cols.lead}</th>
                  <th className="py-2 pr-3">{t.cols.runAt}</th>
                  <th className="py-2 pr-3">{t.cols.attempts}</th>
                  <th className="py-2 pr-3">{t.cols.note}</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td className="py-2 pr-3 font-medium">{label(L.jobType, job.type)}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={job.status === "done" ? "ok" : job.status === "dead" ? "bad" : job.status === "running" ? "accent" : "neutral"}>{label(L.jobStatus, job.status)}</Badge>
                    </td>
                    <td className="py-2 pr-3">
                      {job.leadId ? (
                        <Link href={`/leads/${job.leadId}`} className="text-[var(--accent)] hover:underline">
                          {t.open}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{f.dateTime(job.runAt)}</td>
                    <td className="py-2 pr-3 tabular-nums">
                      {job.attempts}/{job.maxAttempts}
                    </td>
                    <td className="max-w-md truncate py-2 pr-3 text-xs text-[var(--muted)]" title={job.lastError ?? ""}>
                      {job.lastError ?? "—"}
                    </td>
                    <td className="py-2">
                      {job.status === "dead" ? (
                        <form action={retryJobAction}>
                          <input type="hidden" name="id" value={job.id} />
                          <Button>{t.retry}</Button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
