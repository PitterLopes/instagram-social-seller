import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { getLead, getOrCreateConversation, listMessages } from "@/db/queries/leads";
import { listLeadEvents } from "@/db/queries/events";
import { leadSpendUsd } from "@/db/queries/ai";
import { env } from "@/lib/env";
import { money, usdBrl } from "@/lib/fx";
import { formatsFor, labelsFor, type Locale } from "@/lib/i18n";
import { label } from "@/lib/labels";
import { leadActionDispatcher } from "../../actions";
import { getLocale } from "../../_components/locale";
import { Badge, Button, Card, EmptyState, PageHeader, channelTone, pipelineTone } from "../../_components/ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: {
    openInstagram: "Abrir no Instagram ↗",
    inbox: "Caixa de mensagens ↗",
    profile: "Cadastro",
    rows: {
      stage: "Etapa",
      channel: "Canal",
      owner: "Dono do canal",
      source: "Origem",
      segment: "Segmento",
      role: "Papel provável",
      score: "Pontuação ICP",
      followers: "Seguidores",
      category: "Categoria",
      bio: "Bio",
      window: "Melhor janela",
      nextAction: "Próxima ação",
      intent: "Última intenção",
      apiWindow: "Janela da API até",
      cost: "Custo de IA neste lead",
      tags: "Tags",
      discovered: "Descoberto em",
    },
    ownerApi: "API oficial",
    ownerBrowser: "Navegador",
    ownerNone: "Ninguém",
    priority: (n: string) => `prioridade ${n}`,
    whyScore: "Por que esta pontuação",
    actions: "Ações",
    action: {
      release_review: "Liberar da revisão",
      send_now: "Enviar primeira mensagem agora",
      mark_registered: "Marcar como cadastrado",
      mark_active_customer: "Marcar como cliente ativo",
      close: "Encerrar",
      do_not_contact: "Não contatar nunca mais",
    },
    notePlaceholder: "Anotação",
    note: "Anotar",
    conversation: "Conversa",
    noMessages: "Nenhuma mensagem ainda.",
    us: "Nós",
    lead: "Lead",
    channelApi: "API oficial",
    channelBrowser: "Navegador",
    timeline: "Linha do tempo",
    by: (actor: string) => `por ${actor}`,
    details: "detalhes",
    back: "← Voltar às conversas",
  },
  en: {
    openInstagram: "Open on Instagram ↗",
    inbox: "Message inbox ↗",
    profile: "Profile",
    rows: {
      stage: "Stage",
      channel: "Channel",
      owner: "Channel owner",
      source: "Source",
      segment: "Segment",
      role: "Likely role",
      score: "ICP score",
      followers: "Followers",
      category: "Category",
      bio: "Bio",
      window: "Best window",
      nextAction: "Next action",
      intent: "Last intent",
      apiWindow: "API window until",
      cost: "AI cost for this lead",
      tags: "Tags",
      discovered: "Found on",
    },
    ownerApi: "Official API",
    ownerBrowser: "Browser",
    ownerNone: "Nobody",
    priority: (n: string) => `priority ${n}`,
    whyScore: "Why this score",
    actions: "Actions",
    action: {
      release_review: "Release from review",
      send_now: "Send first message now",
      mark_registered: "Mark as signed up",
      mark_active_customer: "Mark as customer",
      close: "Close",
      do_not_contact: "Never contact again",
    },
    notePlaceholder: "Note",
    note: "Add note",
    conversation: "Conversation",
    noMessages: "No messages yet.",
    us: "Us",
    lead: "Lead",
    channelApi: "Official API",
    channelBrowser: "Browser",
    timeline: "Timeline",
    by: (actor: string) => `by ${actor}`,
    details: "details",
    back: "← Back to conversations",
  },
  es: {
    openInstagram: "Abrir en Instagram ↗",
    inbox: "Bandeja de mensajes ↗",
    profile: "Ficha",
    rows: {
      stage: "Etapa",
      channel: "Canal",
      owner: "Dueño del canal",
      source: "Origen",
      segment: "Segmento",
      role: "Rol probable",
      score: "Puntaje ICP",
      followers: "Seguidores",
      category: "Categoría",
      bio: "Bio",
      window: "Mejor horario",
      nextAction: "Próxima acción",
      intent: "Última intención",
      apiWindow: "Ventana de la API hasta",
      cost: "Costo de IA en este lead",
      tags: "Etiquetas",
      discovered: "Encontrado el",
    },
    ownerApi: "API oficial",
    ownerBrowser: "Navegador",
    ownerNone: "Nadie",
    priority: (n: string) => `prioridad ${n}`,
    whyScore: "Por qué este puntaje",
    actions: "Acciones",
    action: {
      release_review: "Liberar de la revisión",
      send_now: "Enviar primer mensaje ahora",
      mark_registered: "Marcar como registrado",
      mark_active_customer: "Marcar como cliente",
      close: "Cerrar",
      do_not_contact: "No contactar nunca más",
    },
    notePlaceholder: "Nota",
    note: "Anotar",
    conversation: "Conversación",
    noMessages: "Todavía no hay mensajes.",
    us: "Nosotros",
    lead: "Lead",
    channelApi: "API oficial",
    channelBrowser: "Navegador",
    timeline: "Línea de tiempo",
    by: (actor: string) => `por ${actor}`,
    details: "detalles",
    back: "← Volver a las conversaciones",
  },
} satisfies Record<Locale, unknown>;

export default async function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const locale = await getLocale();
  const t = TEXT[locale];
  const L = labelsFor(locale);
  const e = env();
  const f = formatsFor(locale, e.OPERATING_TIMEZONE);
  const db = getDb();
  const lead = getLead(db, id);
  if (!lead) notFound();
  const conversation = getOrCreateConversation(db, lead.id);
  const messages = listMessages(db, lead.id);
  const events = listLeadEvents(db, lead.id);
  const fx = await usdBrl(db, { fixed: e.USD_BRL_RATE });
  const spend = money(leadSpendUsd(db, lead.id), fx, locale);
  const reasons = JSON.parse(lead.icpReasons) as string[];
  const tags = JSON.parse(lead.tags) as string[];

  return (
    <>
      <PageHeader title={`@${lead.username}`} subtitle={lead.fullName ?? undefined}>
        <a href={`https://www.instagram.com/${lead.username}/`} target="_blank" rel="noreferrer" className="text-sm text-[var(--accent)] hover:underline">
          {t.openInstagram}
        </a>
        <a href={`https://www.instagram.com/direct/inbox/`} target="_blank" rel="noreferrer" className="text-sm text-[var(--accent)] hover:underline">
          {t.inbox}
        </a>
      </PageHeader>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-1">
          <Card title={t.profile}>
            <dl className="space-y-2 text-sm">
              <Row k={t.rows.stage} v={<Badge tone={pipelineTone(lead.pipelineState)}>{label(L.pipeline, lead.pipelineState)}</Badge>} />
              <Row k={t.rows.channel} v={<Badge tone={channelTone(lead.channelState)}>{label(L.channel, lead.channelState)}</Badge>} />
              <Row k={t.rows.owner} v={conversation.channelOwner === "api" ? t.ownerApi : conversation.channelOwner === "browser" ? t.ownerBrowser : t.ownerNone} />
              <Row k={t.rows.source} v={`${lead.source}${lead.sourceDetail ? ` · ${lead.sourceDetail}` : ""}`} />
              <Row k={t.rows.segment} v={lead.segment ?? "—"} />
              <Row k={t.rows.role} v={lead.roleGuess} />
              <Row k={t.rows.score} v={`${f.int(lead.icpScore)} pts · ${t.priority(f.int(lead.priority))}`} />
              <Row k={t.rows.followers} v={lead.followers === null ? "—" : f.int(lead.followers)} />
              <Row k={t.rows.category} v={lead.category ?? "—"} />
              <Row k={t.rows.bio} v={<span className="whitespace-pre-wrap">{lead.bio ?? "—"}</span>} />
              <Row k={t.rows.window} v={lead.bestSendWindow ?? "—"} />
              <Row k={t.rows.nextAction} v={lead.nextAction ? `${lead.nextAction}${lead.nextActionAt ? ` · ${f.dateTime(lead.nextActionAt)}` : ""}` : "—"} />
              <Row k={t.rows.intent} v={label(L.intent, conversation.lastIntent)} />
              <Row k={t.rows.apiWindow} v={f.dateTime(conversation.apiWindowExpiresAt)} />
              <Row
                k={t.rows.cost}
                v={
                  <span className="tabular-nums">
                    {spend.brl} <span className="text-xs text-[var(--muted)]">{spend.usd}</span>
                  </span>
                }
              />
              <Row k={t.rows.tags} v={tags.length ? tags.join(", ") : "—"} />
              <Row k={t.rows.discovered} v={f.dateTime(lead.discoveredAt)} />
            </dl>
            {reasons.length > 0 ? (
              <details className="mt-3 text-xs text-[var(--muted)]">
                <summary className="cursor-pointer">{t.whyScore}</summary>
                <ul className="mt-1 list-disc pl-4">
                  {reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </Card>

          <Card title={t.actions}>
            <div className="flex flex-wrap gap-2">
              <LeadAction leadId={lead.id} action="release_review" label={t.action.release_review} disabled={lead.channelState !== "human_review_required"} />
              <LeadAction leadId={lead.id} action="send_now" label={t.action.send_now} disabled={!(lead.pipelineState === "qualified" && lead.channelState === "browser_contact_pending")} />
              <LeadAction leadId={lead.id} action="mark_registered" label={t.action.mark_registered} disabled={!["interested", "whatsapp_handoff"].includes(lead.pipelineState)} />
              <LeadAction leadId={lead.id} action="mark_active_customer" label={t.action.mark_active_customer} disabled={lead.pipelineState !== "registered"} />
              <LeadAction leadId={lead.id} action="close" label={t.action.close} disabled={lead.pipelineState === "closed"} />
              <LeadAction leadId={lead.id} action="do_not_contact" label={t.action.do_not_contact} tone="bad" disabled={lead.channelState === "do_not_contact"} />
            </div>
            <form action={leadActionDispatcher} className="mt-3 flex gap-2">
              <input type="hidden" name="leadId" value={lead.id} />
              <input type="hidden" name="action" value="note" />
              <input name="note" placeholder={t.notePlaceholder} aria-label={t.notePlaceholder} className="flex-1 rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm" />
              <Button>{t.note}</Button>
            </form>
            {lead.notes ? <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-xs">{lead.notes}</pre> : null}
          </Card>
        </div>

        <div className="space-y-4 lg:col-span-2">
          <Card title={t.conversation}>
            {messages.length === 0 ? (
              <EmptyState>{t.noMessages}</EmptyState>
            ) : (
              <ul className="space-y-2">
                {messages.map((m) => (
                  <li key={m.id} className={`max-w-[85%] rounded-xl p-3 text-sm ${m.direction === "outbound" ? "ml-auto bg-blue-50" : "bg-slate-100"}`}>
                    <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                      <span>{m.direction === "outbound" ? t.us : t.lead}</span>
                      <span>· {m.channel === "api" ? t.channelApi : t.channelBrowser}</span>
                      <Badge tone={m.status === "sent" || m.status === "received" ? "ok" : m.status === "failed" ? "bad" : "accent"}>{label(L.messageStatus, m.status)}</Badge>
                      <span>· {f.dateTime(m.sentAt ?? m.createdAt)}</span>
                    </div>
                    <div className="whitespace-pre-wrap">{m.text}</div>
                    {m.error ? <div className="mt-1 text-xs text-red-700">{m.error}</div> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t.timeline}>
            <ol className="space-y-2 text-sm">
              {events.map((ev) => (
                <li key={ev.id} className="rounded-lg border border-[var(--line)] p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{label(L.event, ev.type)}</span>
                    <span className="text-xs text-[var(--muted)]">
                      {t.by(ev.actor)} · {f.dateTime(ev.createdAt)}
                    </span>
                  </div>
                  <details className="mt-1 text-xs text-[var(--muted)]">
                    <summary className="cursor-pointer">{t.details}</summary>
                    <pre className="mt-1 whitespace-pre-wrap">{JSON.stringify(JSON.parse(ev.payload), null, 2)}</pre>
                  </details>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
      <p className="mt-6 text-sm">
        <Link href="/leads" className="text-[var(--accent)] hover:underline">
          {t.back}
        </Link>
      </p>
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2">
      <dt className="text-[var(--muted)]">{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

function LeadAction({ leadId, action, label: text, tone, disabled }: { leadId: string; action: string; label: string; tone?: "bad"; disabled?: boolean }) {
  if (disabled) return <span className="rounded-lg border border-dashed border-[var(--line)] px-3 py-1.5 text-sm text-[var(--muted)]">{text}</span>;
  return (
    <form action={leadActionDispatcher}>
      <input type="hidden" name="leadId" value={leadId} />
      <input type="hidden" name="action" value={action} />
      <Button tone={tone}>{text}</Button>
    </form>
  );
}
