import Link from "next/link";
import { getDb } from "@/db/client";
import { listOpenExceptions } from "@/db/queries/events";
import { FOR_THE_OWNER, waitingForOwner } from "@/db/queries/today";
import { EXCEPTION_LABELS, formatDateTime, formatInt, formatRelative, label, plainNotice } from "@/lib/labels";
import { resolveKindAction, resolveWaitingAction } from "../actions";
import { Badge, Button, Card, EmptyState, PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

/** Notices that mean the system stopped itself or cannot work: they stay red until seen. */
const SERIOUS = ["instagram_restriction", "circuit_breaker", "duplicate_send_blocked", "budget_exceeded", "api_unauthorized", "browser_unavailable"];

export default function ExceptionsPage() {
  const now = new Date();
  const db = getDb();
  const items = listOpenExceptions(db);
  const forYou = waitingForOwner(db, "1970-01-01", 500);
  const system = items.filter((ex) => !(FOR_THE_OWNER as readonly string[]).includes(ex.kind));
  const groups = [...new Set(system.map((ex) => ex.kind))]
    .map((kind) => ({ kind, items: system.filter((ex) => ex.kind === kind) }))
    .sort((a, b) => Number(SERIOUS.includes(b.kind)) - Number(SERIOUS.includes(a.kind)) || b.items.length - a.items.length);

  return (
    <>
      <PageHeader
        title="Precisa de você"
        subtitle="Primeiro, as pessoas que esperam uma resposta sua. Embaixo, os avisos do sistema, agrupados. Marcar como visto não envia nada: só tira da lista."
      />

      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">Pessoas esperando você · {formatInt(forYou.length)}</h2>
      {forYou.length === 0 ? (
        <EmptyState>Ninguém esperando por você.</EmptyState>
      ) : (
        <div className="space-y-2">
          {forYou.map((ex) => (
            <Card key={ex.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {ex.username ? <span className="font-medium">@{ex.username}</span> : null}
                    <Badge tone="warn">{label(EXCEPTION_LABELS, ex.kind)}</Badge>
                    <span className="text-xs text-[var(--muted)]" title={formatDateTime(ex.createdAt)}>
                      {formatRelative(ex.createdAt, now)}
                      {ex.count > 1 ? ` · ${formatInt(ex.count)} avisos` : ""}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--muted)]">{plainNotice(ex.message)}</p>
                  <div className="flex gap-3 text-xs">
                    {ex.leadId ? (
                      <Link href={`/leads/${ex.leadId}`} className="text-[var(--accent)] hover:underline">
                        Ver conversa
                      </Link>
                    ) : null}
                    {ex.username ? (
                      <a href={`https://www.instagram.com/${ex.username}/`} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                        Perfil no Instagram
                      </a>
                    ) : null}
                  </div>
                </div>
                <form action={resolveWaitingAction}>
                  <input type="hidden" name="leadId" value={ex.leadId ?? ""} />
                  <input type="hidden" name="id" value={ex.id} />
                  <Button>Já resolvi</Button>
                </form>
              </div>
            </Card>
          ))}
        </div>
      )}

      <h2 className="mb-2 mt-8 text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">Avisos do sistema · {formatInt(system.length)}</h2>
      {groups.length === 0 ? (
        <EmptyState>Nenhum aviso do sistema.</EmptyState>
      ) : (
        <div className="space-y-2">
          {groups.map((group) => {
            const latest = group.items[0]!;
            return (
              <Card key={group.kind}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={SERIOUS.includes(group.kind) ? "bad" : "neutral"}>{label(EXCEPTION_LABELS, group.kind)}</Badge>
                      <span className="text-xs text-[var(--muted)]">
                        {formatInt(group.items.length)} {group.items.length === 1 ? "vez" : "vezes"} · a última {formatRelative(latest.createdAt, now)}
                      </span>
                    </div>
                    <p className="text-sm text-[var(--muted)]">{latest.message}</p>
                    <details className="text-xs text-[var(--muted)]">
                      <summary className="cursor-pointer">ver cada um</summary>
                      <ul className="mt-1 space-y-1">
                        {group.items.slice(0, 30).map((ex) => (
                          <li key={ex.id}>
                            {formatDateTime(ex.createdAt)} · {ex.message}
                            {ex.leadId ? (
                              <>
                                {" "}
                                <Link href={`/leads/${ex.leadId}`} className="text-[var(--accent)] hover:underline">
                                  conversa
                                </Link>
                              </>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </div>
                  <form action={resolveKindAction}>
                    <input type="hidden" name="kind" value={group.kind} />
                    <Button>{group.items.length === 1 ? "Marcar como visto" : "Marcar todos como vistos"}</Button>
                  </form>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
