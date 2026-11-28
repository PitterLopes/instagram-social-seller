import Link from "next/link";
import { getDb } from "@/db/client";
import { monthlySpendUsd, recentAiCalls, spendByPurpose } from "@/db/queries/ai";
import { dashboardMetrics } from "@/db/queries/dashboard";
import { env } from "@/lib/env";
import { money, quoteNote, usdBrl, type UsdBrl } from "@/lib/fx";
import { formatDateTime, formatInt } from "@/lib/labels";
import { Badge, Card, EmptyState, PageHeader } from "../_components/ui";

export const dynamic = "force-dynamic";

/** What each AI call was for, in the owner's words. */
const PURPOSE: Record<string, string> = {
  opening: "Primeira mensagem",
  classify: "Entender o que a pessoa quis dizer",
  decide: "Escrever a resposta",
  follow_up: "Lembrete (follow-up)",
  comment: "Responder comentários nos seus posts",
  post_comment: "Comentar em posts do público",
  media: "Ver fotos, ouvir áudios e vídeos",
};

function Money({ usd, fx, big = false }: { usd: number; fx: UsdBrl; big?: boolean }) {
  const m = money(usd, fx);
  return (
    <span className="tabular-nums">
      <span className={big ? "text-2xl font-semibold" : "font-medium"}>{m.brl}</span>
      <span className={`ml-1.5 text-[var(--muted)] ${big ? "text-sm" : "text-xs"}`}>{m.usd}</span>
    </span>
  );
}

function CostCard({ title, usd, fx, hint }: { title: string; usd: number | null; fx: UsdBrl; hint?: string }) {
  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 shadow-sm">
      <div className="text-sm font-medium">{title}</div>
      <div className="mt-1">{usd === null ? <span className="text-2xl font-semibold">—</span> : <Money usd={usd} fx={fx} big />}</div>
      {hint ? <div className="mt-1 text-xs text-[var(--muted)]">{hint}</div> : null}
    </div>
  );
}

export default async function AiCostPage() {
  const db = getDb();
  const e = env();
  const fx = await usdBrl(db, { fixed: e.USD_BRL_RATE });
  const month = monthlySpendUsd(db);
  const byPurpose = spendByPurpose(db);
  const recent = recentAiCalls(db, 40);
  const m = dashboardMetrics(db);
  const budget = money(e.OPENROUTER_MONTHLY_BUDGET_USD, fx);
  const used = Math.min(1, month / e.OPENROUTER_MONTHLY_BUDGET_USD);
  return (
    <>
      <PageHeader title="Custos" subtitle={`Quanto a IA custou neste mês, em reais e em dólar (a OpenRouter cobra em dólar). Ao chegar a ${budget.brl} (${budget.usd}) no mês, o sistema pausa sozinho.`} />
      <div className="grid gap-3 sm:grid-cols-3">
        <CostCard title="Gasto no mês" usd={month} fx={fx} hint={`${Math.round(used * 100)}% do teto de ${budget.brl}`} />
        <CostCard title="Por pessoa com quem conversou" usd={m.cost.perContacted} fx={fx} hint="o custo do mês dividido por quem recebeu mensagem" />
        <CostCard title="Por cliente" usd={m.cost.perActiveCustomer} fx={fx} hint="aparece quando você marca clientes numa conversa" />
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={Math.round(used * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Uso do teto mensal">
        <div className={`h-full ${used >= 0.8 ? "bg-amber-500" : "bg-[var(--accent)]"}`} style={{ width: `${Math.max(2, used * 100)}%` }} />
      </div>
      <p className="mt-2 text-xs text-[var(--muted)]">{quoteNote(fx)}</p>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card title="No que o dinheiro foi (mês)">
          {byPurpose.length === 0 ? (
            <EmptyState>Nenhum uso de IA neste mês.</EmptyState>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-[var(--muted)]">
                <tr>
                  <th className="py-1 pr-3 font-medium">Para quê</th>
                  <th className="py-1 pr-3 font-medium">Vezes</th>
                  <th className="py-1 font-medium">Custo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {byPurpose.map((row) => (
                  <tr key={`${row.purpose}-${row.model}`}>
                    <td className="py-1.5 pr-3">
                      {PURPOSE[row.purpose] ?? row.purpose}
                      <div className="text-xs text-[var(--muted)]">
                        {row.model}
                        {row.failures > 0 ? ` · ${formatInt(row.failures)} falha(s)` : ""}
                      </div>
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">{formatInt(row.calls)}</td>
                    <td className="py-1.5">
                      <Money usd={row.costUsd} fx={fx} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Últimos usos">
          {recent.length === 0 ? (
            <EmptyState>Nenhum uso ainda.</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {recent.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  {c.ok ? null : <Badge tone="bad">falhou</Badge>}
                  <span>{PURPOSE[c.purpose] ?? c.purpose}</span>
                  <span className="text-xs text-[var(--muted)]">
                    <Money usd={c.costUsd} fx={fx} />
                  </span>
                  {c.leadId ? (
                    <Link href={`/leads/${c.leadId}`} className="text-xs text-[var(--accent)] hover:underline">
                      conversa
                    </Link>
                  ) : null}
                  <span className="ml-auto text-xs text-[var(--muted)]">{formatDateTime(c.createdAt)}</span>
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
