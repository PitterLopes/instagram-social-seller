import Link from "next/link";
import { getDb } from "@/db/client";
import { monthlySpendUsd, recentAiCalls, spendByPurpose } from "@/db/queries/ai";
import { dashboardMetrics } from "@/db/queries/dashboard";
import { env } from "@/lib/env";
import { money, quoteNote, usdBrl, type UsdBrl } from "@/lib/fx";
import { formatsFor, type Locale } from "@/lib/i18n";
import { getLocale } from "../_components/locale";
import { Badge, Card, EmptyState, PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: {
    title: "Custos",
    subtitle: (brl: string, usd: string) => `Quanto a IA custou neste mês, em reais e em dólar (a OpenRouter cobra em dólar). Ao chegar a ${brl} (${usd}) no mês, o sistema pausa sozinho.`,
    month: "Gasto no mês",
    ofCeiling: (pct: number, brl: string) => `${pct}% do teto de ${brl}`,
    perPerson: "Por pessoa com quem conversou",
    perPersonHint: "o custo do mês dividido por quem recebeu mensagem",
    perCustomer: "Por cliente",
    perCustomerHint: "aparece quando você marca clientes numa conversa",
    ceiling: "Uso do teto mensal",
    where: "No que o dinheiro foi (mês)",
    noUse: "Nenhum uso de IA neste mês.",
    what: "Para quê",
    times: "Vezes",
    cost: "Custo",
    failures: (n: string) => `${n} falha(s)`,
    recent: "Últimos usos",
    none: "Nenhum uso ainda.",
    failed: "falhou",
    conversation: "conversa",
    purpose: {
      opening: "Primeira mensagem",
      classify: "Entender o que a pessoa quis dizer",
      decide: "Escrever a resposta",
      follow_up: "Lembrete (follow-up)",
      comment: "Responder comentários nos seus posts",
      post_comment: "Comentar em posts do público",
      media: "Ver fotos, ouvir áudios e vídeos",
    } as Record<string, string>,
  },
  en: {
    title: "Costs",
    subtitle: (brl: string, usd: string) => `What the AI cost this month, in reais and in dollars (OpenRouter bills in dollars). When the month reaches ${brl} (${usd}), the system pauses itself.`,
    month: "Spent this month",
    ofCeiling: (pct: number, brl: string) => `${pct}% of the ${brl} ceiling`,
    perPerson: "Per person talked to",
    perPersonHint: "the month's cost divided by everyone who got a message",
    perCustomer: "Per customer",
    perCustomerHint: "shows once you mark customers in a conversation",
    ceiling: "Monthly ceiling used",
    where: "Where the money went (month)",
    noUse: "No AI use this month.",
    what: "What for",
    times: "Times",
    cost: "Cost",
    failures: (n: string) => `${n} failure(s)`,
    recent: "Latest uses",
    none: "No use yet.",
    failed: "failed",
    conversation: "conversation",
    purpose: {
      opening: "First message",
      classify: "Understand what the person meant",
      decide: "Write the reply",
      follow_up: "Reminder (follow-up)",
      comment: "Answer comments on your posts",
      post_comment: "Comment on audience posts",
      media: "Look at photos, listen to audio and video",
    } as Record<string, string>,
  },
  es: {
    title: "Costos",
    subtitle: (brl: string, usd: string) => `Cuánto costó la IA este mes, en reales y en dólares (OpenRouter cobra en dólares). Al llegar a ${brl} (${usd}) en el mes, el sistema se pausa solo.`,
    month: "Gasto del mes",
    ofCeiling: (pct: number, brl: string) => `${pct}% del tope de ${brl}`,
    perPerson: "Por persona con la que conversó",
    perPersonHint: "el costo del mes dividido por quienes recibieron un mensaje",
    perCustomer: "Por cliente",
    perCustomerHint: "aparece cuando marcas clientes en una conversación",
    ceiling: "Uso del tope mensual",
    where: "En qué se fue el dinero (mes)",
    noUse: "Ningún uso de IA este mes.",
    what: "Para qué",
    times: "Veces",
    cost: "Costo",
    failures: (n: string) => `${n} falla(s)`,
    recent: "Últimos usos",
    none: "Todavía no hay usos.",
    failed: "falló",
    conversation: "conversación",
    purpose: {
      opening: "Primer mensaje",
      classify: "Entender lo que la persona quiso decir",
      decide: "Escribir la respuesta",
      follow_up: "Recordatorio (seguimiento)",
      comment: "Responder comentarios en tus posts",
      post_comment: "Comentar posts del público",
      media: "Ver fotos, escuchar audios y videos",
    } as Record<string, string>,
  },
} satisfies Record<Locale, unknown>;

function Money({ usd, fx, locale, big = false }: { usd: number; fx: UsdBrl; locale: Locale; big?: boolean }) {
  const m = money(usd, fx, locale);
  return (
    <span className="tabular-nums">
      <span className={big ? "text-2xl font-semibold" : "font-medium"}>{m.brl}</span>
      <span className={`ml-1.5 text-[var(--muted)] ${big ? "text-sm" : "text-xs"}`}>{m.usd}</span>
    </span>
  );
}

function CostCard({ title, usd, fx, locale, hint }: { title: string; usd: number | null; fx: UsdBrl; locale: Locale; hint?: string }) {
  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 shadow-sm">
      <div className="text-sm font-medium">{title}</div>
      <div className="mt-1">{usd === null ? <span className="text-2xl font-semibold">—</span> : <Money usd={usd} fx={fx} locale={locale} big />}</div>
      {hint ? <div className="mt-1 text-xs text-[var(--muted)]">{hint}</div> : null}
    </div>
  );
}

export default async function AiCostPage() {
  const locale = await getLocale();
  const t = TEXT[locale];
  const db = getDb();
  const e = env();
  const f = formatsFor(locale, e.OPERATING_TIMEZONE);
  const fx = await usdBrl(db, { fixed: e.USD_BRL_RATE });
  const month = monthlySpendUsd(db);
  const byPurpose = spendByPurpose(db);
  const recent = recentAiCalls(db, 40);
  const m = dashboardMetrics(db);
  const budget = money(e.OPENROUTER_MONTHLY_BUDGET_USD, fx, locale);
  const used = Math.min(1, month / e.OPENROUTER_MONTHLY_BUDGET_USD);
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle(budget.brl, budget.usd)} />
      <div className="grid gap-3 sm:grid-cols-3">
        <CostCard title={t.month} usd={month} fx={fx} locale={locale} hint={t.ofCeiling(Math.round(used * 100), budget.brl)} />
        <CostCard title={t.perPerson} usd={m.cost.perContacted} fx={fx} locale={locale} hint={t.perPersonHint} />
        <CostCard title={t.perCustomer} usd={m.cost.perActiveCustomer} fx={fx} locale={locale} hint={t.perCustomerHint} />
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={Math.round(used * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={t.ceiling}>
        <div className={`h-full ${used >= 0.8 ? "bg-amber-500" : "bg-[var(--accent)]"}`} style={{ width: `${Math.max(2, used * 100)}%` }} />
      </div>
      <p className="mt-2 text-xs text-[var(--muted)]">{quoteNote(fx, locale)}</p>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card title={t.where}>
          {byPurpose.length === 0 ? (
            <EmptyState>{t.noUse}</EmptyState>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-[var(--muted)]">
                <tr>
                  <th className="py-1 pr-3 font-medium">{t.what}</th>
                  <th className="py-1 pr-3 font-medium">{t.times}</th>
                  <th className="py-1 font-medium">{t.cost}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {byPurpose.map((row) => (
                  <tr key={`${row.purpose}-${row.model}`}>
                    <td className="py-1.5 pr-3">
                      {t.purpose[row.purpose] ?? row.purpose}
                      <div className="text-xs text-[var(--muted)]">
                        {row.model}
                        {row.failures > 0 ? ` · ${t.failures(f.int(row.failures))}` : ""}
                      </div>
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">{f.int(row.calls)}</td>
                    <td className="py-1.5">
                      <Money usd={row.costUsd} fx={fx} locale={locale} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title={t.recent}>
          {recent.length === 0 ? (
            <EmptyState>{t.none}</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {recent.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  {c.ok ? null : <Badge tone="bad">{t.failed}</Badge>}
                  <span>{t.purpose[c.purpose] ?? c.purpose}</span>
                  <span className="text-xs text-[var(--muted)]">
                    <Money usd={c.costUsd} fx={fx} locale={locale} />
                  </span>
                  {c.leadId ? (
                    <Link href={`/leads/${c.leadId}`} className="text-xs text-[var(--accent)] hover:underline">
                      {t.conversation}
                    </Link>
                  ) : null}
                  <span className="ml-auto text-xs text-[var(--muted)]">{f.dateTime(c.createdAt)}</span>
                  {c.error ? <div className="w-full text-xs text-red-700">{c.error}</div> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
