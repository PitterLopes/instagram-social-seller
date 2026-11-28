import Link from "next/link";
import { getDb } from "@/db/client";
import { monthlySpendUsd } from "@/db/queries/ai";
import { activityBetween, latestConversations, latestPostComments, waitingForOwner, type Activity } from "@/db/queries/today";
import { business } from "@/lib/config";
import { env } from "@/lib/env";
import { money, quoteNote, usdBrl } from "@/lib/fx";
import { CHANNEL_LABELS, EXCEPTION_LABELS, formatInt, formatRelative, label, plainNotice } from "@/lib/labels";
import { startOfDayInZone } from "@/lib/time";
import { Badge, Card, EmptyState, PageHeader, channelTone } from "./_components/ui";

export const dynamic = "force-dynamic";

function storeHost(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function Counter({ value, label: text, hint, href }: { value: string; label: string; hint?: string; href?: string }) {
  const body = (
    <div className="h-full rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 shadow-sm transition hover:border-slate-300">
      <div className="text-3xl font-semibold tabular-nums">{value}</div>
      <div className="mt-1 text-sm font-medium">{text}</div>
      {hint ? <div className="mt-0.5 text-xs text-[var(--muted)]">{hint}</div> : null}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function MonthRow({ label: text, value }: { label: string; value: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-2">
      <span>{text}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </li>
  );
}

export default async function TodayPage() {
  const db = getDb();
  const e = env();
  const config = business();
  const now = new Date();
  const dayStart = startOfDayInZone(now, e.OPERATING_TIMEZONE).toISOString();
  const monthStart = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const host = storeHost(config.links.appStore);
  const today: Activity = activityBetween(db, dayStart, now.toISOString(), host);
  const month: Activity = activityBetween(db, monthStart, now.toISOString(), host);
  const waiting = waitingForOwner(db, new Date(now.getTime() - 7 * 86_400_000).toISOString(), 6);
  const conversations = latestConversations(db, 8);
  const comments = latestPostComments(db, dayStart, 10);
  const fx = await usdBrl(db, { fixed: e.USD_BRL_RATE });
  const cost = money(monthlySpendUsd(db), fx);
  const commentGoal = config.postComments?.enabled ? config.postComments.perDay : null;

  return (
    <>
      <PageHeader title="Hoje" subtitle={`O que o seu social seller fez no Instagram ${config.company.instagramHandle} hoje, e quem está esperando por você.`} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Counter value={commentGoal ? `${formatInt(today.postComments)}/${commentGoal}` : formatInt(today.postComments)} label="Comentários em posts" hint="nos posts do seu público, para atrair visitas" />
        <Counter value={formatInt(today.ownComments)} label="Comentários respondidos" hint="nos seus próprios posts" />
        <Counter value={formatInt(today.welcomes)} label="Boas-vindas" hint="para quem começou a seguir" />
        <Counter value={formatInt(today.peopleWrote)} label="Pessoas escreveram" hint="no direct" href="/leads" />
        <Counter value={formatInt(today.messagesSent)} label="Mensagens enviadas" hint="respostas e primeiras mensagens" />
        <Counter value={formatInt(today.storeLinks)} label="Links da loja enviados" hint="para baixar o app" />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card
          title="Esperando você"
          className="lg:col-span-2"
          action={
            <Link href="/exceptions" className="text-sm text-[var(--accent)] hover:underline">
              Ver tudo
            </Link>
          }
        >
          {waiting.length === 0 ? (
            <EmptyState>Ninguém esperando por você agora. O que só você pode decidir aparece aqui.</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {waiting.map((item) => (
                <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.username ? <span className="font-medium">@{item.username}</span> : null}
                      <Badge tone="warn">{label(EXCEPTION_LABELS, item.kind)}</Badge>
                      <span className="text-xs text-[var(--muted)]">
                        {formatRelative(item.createdAt, now)}
                        {item.count > 1 ? ` · ${formatInt(item.count)} avisos` : ""}
                      </span>
                    </div>
                    <p className="mt-1 text-[var(--muted)]">{plainNotice(item.message)}</p>
                  </div>
                  <div className="flex shrink-0 gap-3 text-xs">
                    {item.username ? (
                      <a href={`https://www.instagram.com/${item.username}/`} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                        Perfil no Instagram
                      </a>
                    ) : null}
                    {item.leadId ? (
                      <Link href={`/leads/${item.leadId}`} className="text-[var(--accent)] hover:underline">
                        Ver conversa
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Últimos 30 dias">
          <ul className="divide-y divide-[var(--line)] text-sm">
            <MonthRow label="Pessoas que conversaram" value={formatInt(month.peopleWrote)} />
            <MonthRow label="Links da loja enviados" value={formatInt(month.storeLinks)} />
            <MonthRow label="Comentários em posts do público" value={formatInt(month.postComments)} />
            <MonthRow label="Comentários respondidos nos seus posts" value={formatInt(month.ownComments)} />
            <MonthRow label="Boas-vindas a seguidores" value={formatInt(month.welcomes)} />
            <li className="flex items-baseline justify-between gap-3 py-2">
              <span>Custo da IA no mês</span>
              <span className="text-right">
                <span className="font-medium tabular-nums">{cost.brl}</span>
                <span className="block text-xs text-[var(--muted)] tabular-nums">{cost.usd}</span>
              </span>
            </li>
          </ul>
          <p className="mt-2 text-xs text-[var(--muted)]">{quoteNote(fx)}</p>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card
          title="Conversas recentes"
          action={
            <Link href="/leads" className="text-sm text-[var(--accent)] hover:underline">
              Todas as conversas
            </Link>
          }
        >
          {conversations.length === 0 ? (
            <EmptyState>Nenhuma conversa ainda.</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {conversations.map((c) => (
                <li key={c.leadId} className="py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/leads/${c.leadId}`} className="font-medium hover:underline">
                      @{c.username}
                    </Link>
                    <span className="flex items-center gap-2">
                      <Badge tone={channelTone(c.channelState)}>{label(CHANNEL_LABELS, c.channelState)}</Badge>
                      <span className="text-xs text-[var(--muted)]">{formatRelative(c.at, now)}</span>
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[var(--muted)]">
                    <span className="font-medium text-[var(--ink)]">{c.direction === "inbound" ? "Pessoa: " : "Você: "}</span>
                    {c.text ?? "(anexo)"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Comentários de hoje nos posts do público">
          {comments.length === 0 ? (
            <EmptyState>{config.postComments?.enabled ? "Nenhum comentário ainda hoje. Eles saem ao longo do dia, espaçados." : "Comentários em posts do público estão desligados no business.json."}</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {comments.map((c) => (
                <li key={c.url + c.at} className="py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a href={c.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                      @{c.author ?? "post"}
                    </a>
                    <span className="flex items-center gap-2">
                      {c.viral ? <Badge tone="accent">viral</Badge> : null}
                      <span className="text-xs text-[var(--muted)]">{formatRelative(c.at, now)}</span>
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[var(--muted)]">{c.text}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
