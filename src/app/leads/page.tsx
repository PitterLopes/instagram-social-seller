import Link from "next/link";
import { getDb } from "@/db/client";
import { listLeads } from "@/db/queries/leads";
import { CUSTOMER_PIPELINE, type PipelineState } from "@/features/leads/states";
import { env } from "@/lib/env";
import { formatsFor, labelsFor, type Locale } from "@/lib/i18n";
import { label } from "@/lib/labels";
import { addLeadAction, runDiscoveryNowAction } from "../actions";
import { getLocale } from "../_components/locale";
import { Badge, Button, Card, EmptyState, PageHeader, channelTone } from "../_components/ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: {
    title: "Conversas",
    subtitle: "Todas as pessoas com quem a conta fala, por etapa: de quem só foi encontrado até quem virou cliente. Clique num nome para ler a conversa inteira.",
    addOrSearch: "Adicionar ou buscar perfis ▾",
    profilePlaceholder: "@perfil",
    profileAria: "Perfil do Instagram",
    add: "Adicionar",
    searchPlaceholder: "#hashtag, palavra ou link de post",
    searchAria: "Busca de perfis",
    search: "Buscar",
    searchHint: "A busca lê os perfis e os pontua; nada é enviado sem o seu ok no envio real.",
    filterPlaceholder: "Buscar por @, nome ou bio",
    filterAria: "Buscar pessoas",
    stageAria: "Filtrar por etapa",
    allStages: "Todas as etapas",
    filter: "Filtrar",
    clear: "Limpar",
    empty: "Ninguém ainda. As conversas aparecem aqui quando alguém escreve, comenta ou começa a seguir a conta.",
    column: "Vazio",
    scoreHint: "Quanto o perfil combina com o público ideal (0 a 100)",
    simulated: "Simulado",
    nextAction: "Próxima ação: ",
    updated: "Atualizado ",
    andMore: (n: string) => `… e mais ${n}`,
    closed: "Encerrados",
  },
  en: {
    title: "Conversations",
    subtitle: "Everyone the account talks to, by stage: from people just found to people who became customers. Click a name to read the whole conversation.",
    addOrSearch: "Add or search profiles ▾",
    profilePlaceholder: "@profile",
    profileAria: "Instagram profile",
    add: "Add",
    searchPlaceholder: "#hashtag, word or post link",
    searchAria: "Profile search",
    search: "Search",
    searchHint: "The search reads the profiles and scores them; nothing is sent without your OK on real sending.",
    filterPlaceholder: "Search by @, name or bio",
    filterAria: "Search people",
    stageAria: "Filter by stage",
    allStages: "All stages",
    filter: "Filter",
    clear: "Clear",
    empty: "Nobody yet. Conversations show up here when someone writes, comments or starts following the account.",
    column: "Empty",
    scoreHint: "How well the profile matches the ideal audience (0 to 100)",
    simulated: "Simulated",
    nextAction: "Next action: ",
    updated: "Updated ",
    andMore: (n: string) => `… and ${n} more`,
    closed: "Closed",
  },
  es: {
    title: "Conversaciones",
    subtitle: "Todas las personas con las que habla la cuenta, por etapa: desde quien solo fue encontrado hasta quien se volvió cliente. Haz clic en un nombre para leer la conversación completa.",
    addOrSearch: "Agregar o buscar perfiles ▾",
    profilePlaceholder: "@perfil",
    profileAria: "Perfil de Instagram",
    add: "Agregar",
    searchPlaceholder: "#hashtag, palabra o link de un post",
    searchAria: "Búsqueda de perfiles",
    search: "Buscar",
    searchHint: "La búsqueda lee los perfiles y los puntúa; no se envía nada sin tu ok en el envío real.",
    filterPlaceholder: "Buscar por @, nombre o bio",
    filterAria: "Buscar personas",
    stageAria: "Filtrar por etapa",
    allStages: "Todas las etapas",
    filter: "Filtrar",
    clear: "Limpiar",
    empty: "Nadie todavía. Las conversaciones aparecen aquí cuando alguien escribe, comenta o empieza a seguir la cuenta.",
    column: "Vacío",
    scoreHint: "Qué tanto calza el perfil con el público ideal (0 a 100)",
    simulated: "Simulado",
    nextAction: "Próxima acción: ",
    updated: "Actualizado ",
    andMore: (n: string) => `… y ${n} más`,
    closed: "Cerrados",
  },
} satisfies Record<Locale, unknown>;

type Search = Promise<{ estado?: string; busca?: string; canal?: string }>;

export default async function LeadsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const locale = await getLocale();
  const t = TEXT[locale];
  const L = labelsFor(locale);
  const f = formatsFor(locale, env().OPERATING_TIMEZONE);
  const db = getDb();
  const stateFilter = params.estado && (CUSTOMER_PIPELINE as readonly string[]).includes(params.estado) ? (params.estado as PipelineState) : undefined;
  const leads = listLeads(db, { funnel: "customers", pipelineState: stateFilter, search: params.busca?.trim() || undefined }, 1000);
  const columns = stateFilter ? [stateFilter] : CUSTOMER_PIPELINE.filter((s) => s !== "closed");
  const closed = leads.filter((l) => l.pipelineState === "closed");

  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle}>
        <details className="relative text-sm">
          <summary className="cursor-pointer list-none rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 hover:bg-slate-50">{t.addOrSearch}</summary>
          <div className="absolute right-0 z-10 mt-1 w-[22rem] space-y-3 rounded-lg border border-[var(--line)] bg-white p-3 shadow-lg">
            <form action={addLeadAction} className="flex items-center gap-2">
              <input name="username" placeholder={t.profilePlaceholder} aria-label={t.profileAria} className="min-w-0 flex-1 rounded-lg border border-[var(--line)] px-3 py-1.5" />
              <Button>{t.add}</Button>
            </form>
            <form action={runDiscoveryNowAction} className="flex items-center gap-2">
              <input name="query" placeholder={t.searchPlaceholder} aria-label={t.searchAria} className="min-w-0 flex-1 rounded-lg border border-[var(--line)] px-3 py-1.5" />
              <Button>{t.search}</Button>
            </form>
            <p className="text-xs text-[var(--muted)]">{t.searchHint}</p>
          </div>
        </details>
      </PageHeader>

      <form method="get" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <input name="busca" defaultValue={params.busca ?? ""} placeholder={t.filterPlaceholder} aria-label={t.filterAria} className="rounded-lg border border-[var(--line)] px-3 py-1.5" />
        <select name="estado" defaultValue={params.estado ?? ""} aria-label={t.stageAria} className="rounded-lg border border-[var(--line)] bg-white px-3 py-1.5">
          <option value="">{t.allStages}</option>
          {CUSTOMER_PIPELINE.map((s) => (
            <option key={s} value={s}>
              {label(L.pipeline, s)}
            </option>
          ))}
        </select>
        <Button>{t.filter}</Button>
        <Link href="/leads" className="text-[var(--muted)] hover:underline">
          {t.clear}
        </Link>
      </form>

      {leads.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {columns.map((state) => {
            const items = leads.filter((l) => l.pipelineState === state);
            return (
              <Card key={state} title={`${label(L.pipeline, state)} · ${f.int(items.length)}`}>
                {items.length === 0 ? (
                  <p className="text-xs text-[var(--muted)]">{t.column}</p>
                ) : (
                  <ul className="space-y-2">
                    {items.slice(0, 50).map((lead) => (
                      <li key={lead.id} className="rounded-lg border border-[var(--line)] p-2 text-sm">
                        <div className="flex items-start justify-between gap-2">
                          <Link href={`/leads/${lead.id}`} className="font-medium hover:underline">
                            @{lead.username}
                          </Link>
                          {lead.icpScore > 0 ? <span className="text-xs tabular-nums text-[var(--muted)]" title={t.scoreHint}>{lead.icpScore} pts</span> : null}
                        </div>
                        {lead.fullName ? <div className="text-xs text-[var(--muted)]">{lead.fullName}</div> : null}
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge tone={channelTone(lead.channelState)}>{label(L.channel, lead.channelState)}</Badge>
                          {lead.segment ? <Badge>{lead.segment}</Badge> : null}
                          {(JSON.parse(lead.tags) as string[]).includes("dry_run") ? <Badge tone="accent">{t.simulated}</Badge> : null}
                        </div>
                        {lead.nextAction ? (
                          <div className="mt-1 text-xs text-[var(--muted)]">
                            {t.nextAction}
                            {lead.nextAction}
                          </div>
                        ) : null}
                        <div className="mt-1 text-xs text-[var(--muted)]">
                          {t.updated}
                          {f.relative(lead.updatedAt)}
                        </div>
                      </li>
                    ))}
                    {items.length > 50 ? <li className="text-xs text-[var(--muted)]">{t.andMore(f.int(items.length - 50))}</li> : null}
                  </ul>
                )}
              </Card>
            );
          })}
          {!stateFilter && closed.length > 0 ? (
            <Card title={`${t.closed} · ${f.int(closed.length)}`}>
              <ul className="space-y-1 text-sm">
                {closed.slice(0, 30).map((lead) => (
                  <li key={lead.id}>
                    <Link href={`/leads/${lead.id}`} className="hover:underline">
                      @{lead.username}
                    </Link>{" "}
                    <span className="text-xs text-[var(--muted)]">{label(L.channel, lead.channelState)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      )}
    </>
  );
}
