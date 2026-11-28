import { sql } from "drizzle-orm";
import type { Db } from "../client";

/** Exceptions that are a person waiting for the owner, as opposed to notices about the system itself. */
export const FOR_THE_OWNER = ["human_review", "comment_from_known_lead", "send_failed", "comment_dm_failed", "api_window_closed", "comment_abuse"] as const;

export type Activity = {
  /** Comments the account left on the audience's posts. */
  postComments: number;
  /** Comments on the account's own posts that got an answer (public, private or both). */
  ownComments: number;
  welcomes: number;
  /** People who wrote in the direct. */
  peopleWrote: number;
  /** Messages the system sent (direct, through the API or the browser). */
  messagesSent: number;
  /** Messages carrying the store link. */
  storeLinks: number;
};

export type WaitingItem = { id: string; kind: string; message: string; leadId: string | null; username: string | null; createdAt: string; count: number };
export type ConversationRow = { leadId: string; username: string; fullName: string | null; text: string | null; direction: string; at: string; channelState: string };
export type PostCommentRow = { url: string; author: string | null; text: string | null; viral: boolean; at: string };

function count(db: Db, query: ReturnType<typeof sql>): number {
  return Number((db.get(query) as { n: number } | undefined)?.n ?? 0);
}

/** What the social seller did between two instants (a day, a month). `storeHost` finds the store link in a message. */
export function activityBetween(db: Db, from: string, to: string, storeHost: string | null): Activity {
  const sent = sql`m.status = 'sent' and m.direction = 'outbound' and coalesce(m.sent_at, m.created_at) >= ${from} and coalesce(m.sent_at, m.created_at) < ${to}`;
  return {
    postComments: count(db, sql`select count(*) n from audit_log where action = 'post_comment' and json_extract(details, '$.outcome') = 'posted' and created_at >= ${from} and created_at < ${to}`),
    ownComments: count(db, sql`select count(*) n from audit_log where action = 'comment_handled' and json_extract(details, '$.detail') like '%sent%' and created_at >= ${from} and created_at < ${to}`),
    welcomes: count(db, sql`select count(*) n from lead_events where type = 'welcome_dm_sent' and created_at >= ${from} and created_at < ${to}`),
    peopleWrote: count(db, sql`select count(distinct m.lead_id) n from messages m where m.direction = 'inbound' and coalesce(m.sent_at, m.created_at) >= ${from} and coalesce(m.sent_at, m.created_at) < ${to}`),
    messagesSent: count(db, sql`select count(*) n from messages m where ${sent}`),
    storeLinks: storeHost ? count(db, sql`select count(*) n from messages m where ${sent} and m.text like ${`%${storeHost}%`}`) : 0,
  };
}

/** The person a notice is about: its lead, or the "@handle" its message starts with. */
const PERSON_KEY = sql.raw(`coalesce(lower(l.username), case when e.message like '@%' then lower(substr(e.message, 2, instr(e.message || ' ', ' ') - 2)) end, e.id)`);

/**
 * People waiting for the owner, newest first: one row per person (a person who sent six messages is one person waiting),
 * with how many notices they have.
 */
export function waitingForOwner(db: Db, sinceIso: string, limit = 8): WaitingItem[] {
  const kinds = sql.join(FOR_THE_OWNER.map((k) => sql`${k}`), sql`, `);
  return db.all(sql`
    select e.id, e.kind, e.message, e.lead_id leadId,
      coalesce(l.username, case when e.message like '@%' then lower(substr(e.message, 2, instr(e.message || ' ', ' ') - 2)) end) username,
      e.created_at createdAt, g.n count
    from exceptions e
    left join leads l on l.id = e.lead_id
    join (
      select ${PERSON_KEY} k, max(e.created_at) last, count(*) n from exceptions e left join leads l on l.id = e.lead_id
      where e.resolved_at is null and e.kind in (${kinds}) and e.created_at >= ${sinceIso}
      group by k
    ) g on g.k = ${PERSON_KEY} and g.last = e.created_at
    where e.resolved_at is null and e.kind in (${kinds})
    group by ${PERSON_KEY}
    order by e.created_at desc limit ${limit}`) as WaitingItem[];
}

/** Everything that was waiting on one person, marked as seen (the owner answered, or the AI did). */
export function resolveWaitingFor(db: Db, leadId: string, username?: string | null): number {
  const kinds = sql.join(FOR_THE_OWNER.map((k) => sql`${k}`), sql`, `);
  const handle = username ?? (db.get(sql`select username from leads where id = ${leadId}`) as { username?: string } | undefined)?.username ?? null;
  const byHandle = handle ? sql` or (lead_id is null and lower(message) like ${`@${handle.toLowerCase()} %`})` : sql``;
  return db.run(sql`update exceptions set resolved_at = ${new Date().toISOString()} where resolved_at is null and kind in (${kinds}) and (lead_id = ${leadId}${byHandle})`).changes;
}

/** The latest conversations: one row per person, with the last message either way. */
export function latestConversations(db: Db, limit = 8): ConversationRow[] {
  return db.all(sql`
    select l.id leadId, l.username, l.full_name fullName, m.text, m.direction, coalesce(m.sent_at, m.created_at) at, l.channel_state channelState
    from messages m join leads l on l.id = m.lead_id
    where m.status in ('sent', 'received') and m.id = (
      select m2.id from messages m2 where m2.lead_id = m.lead_id and m2.status in ('sent', 'received')
      order by coalesce(m2.sent_at, m2.created_at) desc limit 1)
    order by at desc limit ${limit}`) as ConversationRow[];
}

/** Comments left on the audience's posts, newest first. */
export function latestPostComments(db: Db, sinceIso: string, limit = 10): PostCommentRow[] {
  const rows = db.all(sql`
    select target url, json_extract(details, '$.author') author, json_extract(details, '$.text') text, json_extract(details, '$.viral') viral, created_at at
    from audit_log where action = 'post_comment' and json_extract(details, '$.outcome') = 'posted' and created_at >= ${sinceIso}
    order by created_at desc limit ${limit}`) as Array<Omit<PostCommentRow, "viral"> & { viral: number | null }>;
  return rows.map((r) => ({ ...r, viral: Boolean(r.viral) }));
}
