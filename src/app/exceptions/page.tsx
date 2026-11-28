import Link from "next/link";
import { getDb } from "@/db/client";
import { listOpenExceptions } from "@/db/queries/events";
import { FOR_THE_OWNER, waitingForOwner } from "@/db/queries/today";
import { env } from "@/lib/env";
import { formatsFor, labelsFor, noticeIn, type Locale } from "@/lib/i18n";
import { label } from "@/lib/labels";
import { resolveKindAction, resolveWaitingAction } from "../actions";
import { getLocale } from "../_components/locale";
import { Badge, Button, Card, EmptyState, PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

/** Notices that mean the system stopped itself or cannot work: they stay red until seen. */
const SERIOUS = ["instagram_restriction", "circuit_breaker", "duplicate_send_blocked", "budget_exceeded", "api_unauthorized", "browser_unavailable"];

const TEXT = {
  pt: {
    title: "Precisa de você",
    subtitle: "Primeiro, as pessoas que esperam uma resposta sua. Embaixo, os avisos do sistema, agrupados. Marcar como visto não envia nada: só tira da lista.",
    people: "Pessoas esperando você",
    nobody: "Ninguém esperando por você.",
    notices: (n: string) => `${n} avisos`,
    conversation: "Ver conversa",
    profile: "Perfil no Instagram",
    resolved: "Já resolvi",
    system: "Avisos do sistema",
    noSystem: "Nenhum aviso do sistema.",
    times: (n: string, one: boolean, when: string) => `${n} ${one ? "vez" : "vezes"} · a última ${when}`,
    seeEach: "ver cada um",
    conversationShort: "conversa",
    markOne: "Marcar como visto",
    markAll: "Marcar todos como vistos",
  },
  en: {
    title: "Needs you",
    subtitle: "First, the people waiting for a reply from you. Below, the system notices, grouped. Marking as seen sends nothing: it only takes it off the list.",
    people: "People waiting for you",
    nobody: "Nobody is waiting for you.",
    notices: (n: string) => `${n} notices`,
    conversation: "Open conversation",
    profile: "Instagram profile",
    resolved: "Done",
    system: "System notices",
    noSystem: "No system notices.",
    times: (n: string, one: boolean, when: string) => `${n} ${one ? "time" : "times"} · the last ${when}`,
    seeEach: "see each one",
    conversationShort: "conversation",
    markOne: "Mark as seen",
    markAll: "Mark all as seen",
  },
  es: {
    title: "Te necesita",
    subtitle: "Primero, las personas que esperan una respuesta tuya. Abajo, los avisos del sistema, agrupados. Marcar como visto no envía nada: solo lo saca de la lista.",
    people: "Personas que te esperan",
    nobody: "Nadie te está esperando.",
    notices: (n: string) => `${n} avisos`,
    conversation: "Ver conversación",
    profile: "Perfil de Instagram",
    resolved: "Ya lo resolví",
    system: "Avisos del sistema",
    noSystem: "No hay avisos del sistema.",
    times: (n: string, one: boolean, when: string) => `${n} ${one ? "vez" : "veces"} · la última ${when}`,
    seeEach: "ver cada uno",
    conversationShort: "conversación",
    markOne: "Marcar como visto",
    markAll: "Marcar todos como vistos",
  },
} satisfies Record<Locale, unknown>;

export default async function ExceptionsPage() {
  const locale = await getLocale();
  const t = TEXT[locale];
  const L = labelsFor(locale);
  const f = formatsFor(locale, env().OPERATING_TIMEZONE);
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
      <PageHeader title={t.title} subtitle={t.subtitle} />

      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">
        {t.people} · {f.int(forYou.length)}
      </h2>
      {forYou.length === 0 ? (
        <EmptyState>{t.nobody}</EmptyState>
      ) : (
        <div className="space-y-2">
          {forYou.map((ex) => (
            <Card key={ex.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {ex.username ? <span className="font-medium">@{ex.username}</span> : null}
                    <Badge tone="warn">{label(L.exception, ex.kind)}</Badge>
                    <span className="text-xs text-[var(--muted)]" title={f.dateTime(ex.createdAt)}>
                      {f.relative(ex.createdAt, now)}
                      {ex.count > 1 ? ` · ${t.notices(f.int(ex.count))}` : ""}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--muted)]">{noticeIn(ex.message, locale)}</p>
                  <div className="flex gap-3 text-xs">
                    {ex.leadId ? (
                      <Link href={`/leads/${ex.leadId}`} className="text-[var(--accent)] hover:underline">
                        {t.conversation}
                      </Link>
                    ) : null}
                    {ex.username ? (
                      <a href={`https://www.instagram.com/${ex.username}/`} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                        {t.profile}
                      </a>
                    ) : null}
                  </div>
                </div>
                <form action={resolveWaitingAction}>
                  <input type="hidden" name="leadId" value={ex.leadId ?? ""} />
                  <input type="hidden" name="id" value={ex.id} />
                  <Button>{t.resolved}</Button>
                </form>
              </div>
            </Card>
          ))}
        </div>
      )}

      <h2 className="mb-2 mt-8 text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">
        {t.system} · {f.int(system.length)}
      </h2>
      {groups.length === 0 ? (
        <EmptyState>{t.noSystem}</EmptyState>
      ) : (
        <div className="space-y-2">
          {groups.map((group) => {
            const latest = group.items[0]!;
            return (
              <Card key={group.kind}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={SERIOUS.includes(group.kind) ? "bad" : "neutral"}>{label(L.exception, group.kind)}</Badge>
                      <span className="text-xs text-[var(--muted)]">{t.times(f.int(group.items.length), group.items.length === 1, f.relative(latest.createdAt, now))}</span>
                    </div>
                    <p className="text-sm text-[var(--muted)]">{noticeIn(latest.message, locale)}</p>
                    <details className="text-xs text-[var(--muted)]">
                      <summary className="cursor-pointer">{t.seeEach}</summary>
                      <ul className="mt-1 space-y-1">
                        {group.items.slice(0, 30).map((ex) => (
                          <li key={ex.id}>
                            {f.dateTime(ex.createdAt)} · {noticeIn(ex.message, locale)}
                            {ex.leadId ? (
                              <>
                                {" "}
                                <Link href={`/leads/${ex.leadId}`} className="text-[var(--accent)] hover:underline">
                                  {t.conversationShort}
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
                    <Button>{group.items.length === 1 ? t.markOne : t.markAll}</Button>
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
