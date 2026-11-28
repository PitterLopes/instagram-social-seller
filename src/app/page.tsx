import Link from "next/link";
import { getDb } from "@/db/client";
import { monthlySpendUsd } from "@/db/queries/ai";
import { activityBetween, latestConversations, latestPostComments, waitingForOwner, type Activity } from "@/db/queries/today";
import { business } from "@/lib/config";
import { env } from "@/lib/env";
import { money, quoteNote, usdBrl } from "@/lib/fx";
import { formatsFor, labelsFor, noticeIn, type Locale } from "@/lib/i18n";
import { label } from "@/lib/labels";
import { startOfDayInZone } from "@/lib/time";
import { getLocale } from "./_components/locale";
import { Badge, Card, EmptyState, PageHeader, channelTone } from "./_components/ui";

export const dynamic = "force-dynamic";

const TEXT = {
  pt: {
    title: "Hoje",
    subtitle: (handle: string) => `O que o seu social seller fez no Instagram ${handle} hoje, e quem está esperando por você.`,
    counters: {
      postComments: ["Comentários em posts", "nos posts do seu público, para atrair visitas"],
      ownComments: ["Comentários respondidos", "nos seus próprios posts"],
      welcomes: ["Boas-vindas", "para quem começou a seguir"],
      peopleWrote: ["Pessoas escreveram", "no direct"],
      messagesSent: ["Mensagens enviadas", "respostas e primeiras mensagens"],
      storeLinks: ["Links da loja enviados", "para baixar ou comprar"],
    },
    waiting: "Esperando você",
    seeAll: "Ver tudo",
    nobodyWaiting: "Ninguém esperando por você agora. O que só você pode decidir aparece aqui.",
    notices: (n: string) => `${n} avisos`,
    profile: "Perfil no Instagram",
    conversation: "Ver conversa",
    month: "Últimos 30 dias",
    monthRows: { peopleWrote: "Pessoas que conversaram", storeLinks: "Links da loja enviados", postComments: "Comentários em posts do público", ownComments: "Comentários respondidos nos seus posts", welcomes: "Boas-vindas a seguidores", cost: "Custo da IA no mês" },
    recent: "Conversas recentes",
    allConversations: "Todas as conversas",
    noConversations: "Nenhuma conversa ainda.",
    person: "Pessoa: ",
    you: "Você: ",
    attachment: "(anexo)",
    commentsToday: "Comentários de hoje nos posts do público",
    noCommentsYet: "Nenhum comentário ainda hoje. Eles saem ao longo do dia, espaçados.",
    commentsOff: "Comentários em posts do público estão desligados no business.json.",
    viral: "viral",
  },
  en: {
    title: "Today",
    subtitle: (handle: string) => `What your social seller did on Instagram ${handle} today, and who is waiting for you.`,
    counters: {
      postComments: ["Comments on posts", "on your audience's posts, to bring visits"],
      ownComments: ["Comments answered", "on your own posts"],
      welcomes: ["Welcomes", "to new followers"],
      peopleWrote: ["People wrote", "in the DMs"],
      messagesSent: ["Messages sent", "replies and first messages"],
      storeLinks: ["Store links sent", "to download or buy"],
    },
    waiting: "Waiting for you",
    seeAll: "See all",
    nobodyWaiting: "Nobody is waiting for you right now. What only you can decide shows up here.",
    notices: (n: string) => `${n} notices`,
    profile: "Instagram profile",
    conversation: "Open conversation",
    month: "Last 30 days",
    monthRows: { peopleWrote: "People who talked", storeLinks: "Store links sent", postComments: "Comments on audience posts", ownComments: "Comments answered on your posts", welcomes: "Welcomes to followers", cost: "AI cost this month" },
    recent: "Recent conversations",
    allConversations: "All conversations",
    noConversations: "No conversations yet.",
    person: "Them: ",
    you: "You: ",
    attachment: "(attachment)",
    commentsToday: "Today's comments on audience posts",
    noCommentsYet: "No comments yet today. They go out through the day, spaced apart.",
    commentsOff: "Comments on audience posts are off in business.json.",
    viral: "viral",
  },
  es: {
    title: "Hoy",
    subtitle: (handle: string) => `Lo que tu social seller hizo hoy en el Instagram ${handle}, y quién te está esperando.`,
    counters: {
      postComments: ["Comentarios en posts", "en posts de tu público, para atraer visitas"],
      ownComments: ["Comentarios respondidos", "en tus propios posts"],
      welcomes: ["Bienvenidas", "a quien empezó a seguirte"],
      peopleWrote: ["Personas escribieron", "por mensaje directo"],
      messagesSent: ["Mensajes enviados", "respuestas y primeros mensajes"],
      storeLinks: ["Links de la tienda enviados", "para descargar o comprar"],
    },
    waiting: "Te están esperando",
    seeAll: "Ver todo",
    nobodyWaiting: "Nadie te está esperando ahora. Lo que solo tú puedes decidir aparece aquí.",
    notices: (n: string) => `${n} avisos`,
    profile: "Perfil de Instagram",
    conversation: "Ver conversación",
    month: "Últimos 30 días",
    monthRows: { peopleWrote: "Personas que conversaron", storeLinks: "Links de la tienda enviados", postComments: "Comentarios en posts del público", ownComments: "Comentarios respondidos en tus posts", welcomes: "Bienvenidas a seguidores", cost: "Costo de la IA del mes" },
    recent: "Conversaciones recientes",
    allConversations: "Todas las conversaciones",
    noConversations: "Todavía no hay conversaciones.",
    person: "Persona: ",
    you: "Tú: ",
    attachment: "(adjunto)",
    commentsToday: "Comentarios de hoy en posts del público",
    noCommentsYet: "Todavía no hay comentarios hoy. Salen a lo largo del día, espaciados.",
    commentsOff: "Los comentarios en posts del público están apagados en business.json.",
    viral: "viral",
  },
} satisfies Record<Locale, unknown>;

function storeHost(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function Counter({ value, text, href }: { value: string; text: readonly string[]; href?: string }) {
  const body = (
    <div className="h-full rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 shadow-sm transition hover:border-slate-300">
      <div className="text-3xl font-semibold tabular-nums">{value}</div>
      <div className="mt-1 text-sm font-medium">{text[0]}</div>
      <div className="mt-0.5 text-xs text-[var(--muted)]">{text[1]}</div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function MonthRow({ text, value }: { text: string; value: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-2">
      <span>{text}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </li>
  );
}

export default async function TodayPage() {
  const locale = await getLocale();
  const t = TEXT[locale];
  const L = labelsFor(locale);
  const db = getDb();
  const e = env();
  const f = formatsFor(locale, e.OPERATING_TIMEZONE);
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
  const cost = money(monthlySpendUsd(db), fx, locale);
  const commentGoal = config.postComments?.enabled ? config.postComments.perDay : null;

  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle(config.company.instagramHandle)} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Counter value={commentGoal ? `${f.int(today.postComments)}/${commentGoal}` : f.int(today.postComments)} text={t.counters.postComments} />
        <Counter value={f.int(today.ownComments)} text={t.counters.ownComments} />
        <Counter value={f.int(today.welcomes)} text={t.counters.welcomes} />
        <Counter value={f.int(today.peopleWrote)} text={t.counters.peopleWrote} href="/leads" />
        <Counter value={f.int(today.messagesSent)} text={t.counters.messagesSent} />
        <Counter value={f.int(today.storeLinks)} text={t.counters.storeLinks} />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card
          title={t.waiting}
          className="lg:col-span-2"
          action={
            <Link href="/exceptions" className="text-sm text-[var(--accent)] hover:underline">
              {t.seeAll}
            </Link>
          }
        >
          {waiting.length === 0 ? (
            <EmptyState>{t.nobodyWaiting}</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {waiting.map((item) => (
                <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.username ? <span className="font-medium">@{item.username}</span> : null}
                      <Badge tone="warn">{label(L.exception, item.kind)}</Badge>
                      <span className="text-xs text-[var(--muted)]">
                        {f.relative(item.createdAt, now)}
                        {item.count > 1 ? ` · ${t.notices(f.int(item.count))}` : ""}
                      </span>
                    </div>
                    <p className="mt-1 text-[var(--muted)]">{noticeIn(item.message, locale)}</p>
                  </div>
                  <div className="flex shrink-0 gap-3 text-xs">
                    {item.username ? (
                      <a href={`https://www.instagram.com/${item.username}/`} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">
                        {t.profile}
                      </a>
                    ) : null}
                    {item.leadId ? (
                      <Link href={`/leads/${item.leadId}`} className="text-[var(--accent)] hover:underline">
                        {t.conversation}
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={t.month}>
          <ul className="divide-y divide-[var(--line)] text-sm">
            <MonthRow text={t.monthRows.peopleWrote} value={f.int(month.peopleWrote)} />
            <MonthRow text={t.monthRows.storeLinks} value={f.int(month.storeLinks)} />
            <MonthRow text={t.monthRows.postComments} value={f.int(month.postComments)} />
            <MonthRow text={t.monthRows.ownComments} value={f.int(month.ownComments)} />
            <MonthRow text={t.monthRows.welcomes} value={f.int(month.welcomes)} />
            <li className="flex items-baseline justify-between gap-3 py-2">
              <span>{t.monthRows.cost}</span>
              <span className="text-right">
                <span className="font-medium tabular-nums">{cost.brl}</span>
                <span className="block text-xs text-[var(--muted)] tabular-nums">{cost.usd}</span>
              </span>
            </li>
          </ul>
          <p className="mt-2 text-xs text-[var(--muted)]">{quoteNote(fx, locale)}</p>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card
          title={t.recent}
          action={
            <Link href="/leads" className="text-sm text-[var(--accent)] hover:underline">
              {t.allConversations}
            </Link>
          }
        >
          {conversations.length === 0 ? (
            <EmptyState>{t.noConversations}</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {conversations.map((c) => (
                <li key={c.leadId} className="py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/leads/${c.leadId}`} className="font-medium hover:underline">
                      @{c.username}
                    </Link>
                    <span className="flex items-center gap-2">
                      <Badge tone={channelTone(c.channelState)}>{label(L.channel, c.channelState)}</Badge>
                      <span className="text-xs text-[var(--muted)]">{f.relative(c.at, now)}</span>
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[var(--muted)]">
                    <span className="font-medium text-[var(--ink)]">{c.direction === "inbound" ? t.person : t.you}</span>
                    {c.text ?? t.attachment}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={t.commentsToday}>
          {comments.length === 0 ? (
            <EmptyState>{config.postComments?.enabled ? t.noCommentsYet : t.commentsOff}</EmptyState>
          ) : (
            <ul className="divide-y divide-[var(--line)] text-sm">
              {comments.map((c) => (
                <li key={c.url + c.at} className="py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a href={c.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">
                      @{c.author ?? "post"}
                    </a>
                    <span className="flex items-center gap-2">
                      {c.viral ? <Badge tone="accent">{t.viral}</Badge> : null}
                      <span className="text-xs text-[var(--muted)]">{f.relative(c.at, now)}</span>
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
