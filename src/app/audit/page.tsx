import { getDb } from "@/db/client";
import { listAudit } from "@/db/queries/events";
import { listDoNotContact } from "@/db/queries/leads";
import { env } from "@/lib/env";
import { formatsFor, type Locale } from "@/lib/i18n";
import { addDoNotContactAction } from "../actions";
import { getLocale } from "../_components/locale";
import { Button, Card, EmptyState, PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: {
    title: "Registro",
    subtitle: "Tudo o que o sistema e você fizeram, em ordem. E a lista de quem nunca mais deve ser contatado.",
    dnc: "Não contatar",
    profile: "Perfil",
    add: "Adicionar",
    emptyList: "Lista vazia.",
    log: "Log de decisões e ações",
    emptyLog: "Nada registrado ainda.",
    by: "por",
  },
  en: {
    title: "Log",
    subtitle: "Everything the system and you did, in order. And the list of people who must never be contacted again.",
    dnc: "Do not contact",
    profile: "Profile",
    add: "Add",
    emptyList: "The list is empty.",
    log: "Decisions and actions",
    emptyLog: "Nothing logged yet.",
    by: "by",
  },
  es: {
    title: "Registro",
    subtitle: "Todo lo que el sistema y tú hicieron, en orden. Y la lista de quienes nunca más deben ser contactados.",
    dnc: "No contactar",
    profile: "Perfil",
    add: "Agregar",
    emptyList: "La lista está vacía.",
    log: "Registro de decisiones y acciones",
    emptyLog: "Todavía no hay nada registrado.",
    by: "por",
  },
} satisfies Record<Locale, unknown>;

export default async function AuditPage() {
  const locale = await getLocale();
  const t = TEXT[locale];
  const f = formatsFor(locale, env().OPERATING_TIMEZONE);
  const db = getDb();
  const audit = listAudit(db, 300);
  const dnc = listDoNotContact(db);
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t.dnc} className="lg:col-span-1">
          <form action={addDoNotContactAction} className="mb-3 flex gap-2">
            <input name="username" placeholder="@perfil" aria-label={t.profile} className="flex-1 rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm" />
            <Button>{t.add}</Button>
          </form>
          {dnc.length === 0 ? (
            <EmptyState>{t.emptyList}</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {dnc.map((d) => (
                <li key={d.username} className="py-1.5">
                  @{d.username} <span className="text-xs text-[var(--muted)]">· {d.reason} · {f.dateTime(d.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t.log} className="lg:col-span-2">
          {audit.length === 0 ? (
            <EmptyState>{t.emptyLog}</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {audit.map((a) => (
                <li key={a.id} className="py-1.5">
                  <span className="font-medium">{a.action}</span>{" "}
                  <span className="text-xs text-[var(--muted)]">
                    {t.by} {a.actor}
                    {a.target ? ` · ${a.target}` : ""} · {f.dateTime(a.createdAt)}
                  </span>
                  {a.details !== "{}" ? <pre className="mt-0.5 whitespace-pre-wrap text-xs text-[var(--muted)]">{a.details}</pre> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
