import { and, eq, gte, isNull } from "drizzle-orm";
import { enqueue, jobByIdempotencyKey } from "@/db/queries/jobs";
import { getLeadByIgUserId, getMessageByExternalId, moveChannel } from "@/db/queries/leads";
import { audit, listLeadEvents, recordLeadEvent } from "@/db/queries/events";
import { getSetting, setSetting } from "@/db/queries/settings";
import { exceptions } from "@/db/schema";
import { resolveWaitingFor } from "@/db/queries/today";
import { logger } from "@/lib/logger";
import { notifyOwner } from "@/lib/notify";
import { isoDateInZone } from "@/lib/time";
import type { RecentConversation } from "@/integrations/instagram/graph";
import type { WorkerContext } from "../context";
import { isSystemPaused } from "../safety";
import { done, type JobHandler } from "./types";

const log = logger("sweep");
/** Meta's window to answer is 24 h; a message older than this can no longer be answered through the API. */
const WINDOW_HOURS = 23;
export const UNOPENED = "[Anexo que não consegui abrir: o Instagram não mostra o conteúdo aqui]";
const OWNER_WROTE = "the owner wrote by hand";
const NOTIFIED_KEY = "notify.lastAt";
const DIGEST_KEY = "notify.digestDay";

type Waiting = { partnerId: string; username: string | null; message: RecentConversation["messages"][number] };

/**
 * Seen on 2026-11-21: "Vou querer comprar" sat unanswered for two days because Meta never sent the webhook (the thread
 * began with another app's message). Every few minutes the inbox itself is read: a message from the other person, newer
 * than the account's last word, that the system never saw, goes into the same flow as a webhook would have sent it.
 *
 * The same pass gives back to the AI the conversations the owner took by hand and then left waiting (ownerReplyHours),
 * and tells the owner, on his Mac, what is waiting for him.
 */
export const sweepInbox: JobHandler = async (_job, ctx) => {
  if (isSystemPaused(ctx.db)) return done("system paused");
  const graph = ctx.graph();
  if (!graph) return done("no API configured");
  const now = ctx.now();
  const since = new Date(now.getTime() - WINDOW_HOURS * 3_600_000).toISOString();
  const own = ctx.config.company.instagramHandle.replace(/^@/, "").toLowerCase();
  let conversations: RecentConversation[];
  try {
    conversations = await graph.recentConversations(since);
  } catch (error: unknown) {
    log.warn("could not read the inbox", { error: error instanceof Error ? error.message : String(error) });
    return done("inbox not readable now");
  }
  const found: string[] = [];
  const newestWaiting: Waiting[] = [];
  const answered: Array<{ partnerId: string; username: string | null }> = [];
  for (const conversation of conversations) {
    const partner = conversation.participants.find((p) => p.username !== own);
    if (!partner?.id) continue;
    // Newest first: everything before the account's last message is still waiting for an answer.
    const lastOwn = conversation.messages.findIndex((m) => m.fromUsername === own || (m.fromId !== null && m.fromId !== partner.id));
    const pending = lastOwn === -1 ? conversation.messages : conversation.messages.slice(0, lastOwn);
    if (lastOwn === 0) answered.push({ partnerId: partner.id, username: partner.username });
    if (pending[0]) newestWaiting.push({ partnerId: partner.id, username: partner.username, message: pending[0] });
    for (const message of pending.slice().reverse()) {
      if (!message.id || !message.createdAt || message.createdAt < since) continue;
      if (getMessageByExternalId(ctx.db, message.id) || jobByIdempotencyKey(ctx.db, `inbound:${message.id}`)) continue;
      const media = message.media.filter((m) => m.url);
      // Seen on 2026-11-24: six "unsupported" messages (a view-once photo, a poll, a sticker): Meta shows no content at all.
      // The person still hears back: the AI says it did not open and asks what it was.
      const text = message.text || (media.length === 0 ? UNOPENED : null);
      const queued = enqueue(
        ctx.db,
        "process_inbound",
        { mid: message.id, senderId: partner.id, recipientId: "", text, timestamp: message.createdAt, attachments: media.length, media },
        { idempotencyKey: `inbound:${message.id}`, maxAttempts: 4 },
      );
      if (queued) found.push(`@${partner.username ?? partner.id}`);
    }
  }
  if (found.length > 0) audit(ctx.db, "worker", "inbox_sweep_found", null, { found });

  clearAnswered(ctx, answered);
  const tookBack = takeBackFromSilentOwner(ctx, newestWaiting, since);
  tellTheOwner(ctx, tookBack);

  const notes = [found.length > 0 ? `${found.length} message(s) Meta never announced: ${found.join(", ")}` : "", tookBack.length > 0 ? `AI took back: ${tookBack.join(", ")}` : ""].filter(Boolean);
  return done(notes.length > 0 ? notes.join("; ") : "nothing missed");
};

/**
 * Whether a message left in a conversation the owner took by hand is someone waiting for an answer. Seen on 2026-12-03:
 * the owner joked with a follower about his AI, she answered "Hahahaha muito bom", and two hours later the AI jumped back
 * in with a question it had already asked. A question, an interest or anything longer than a reaction still gets answered
 * (the buyer who wrote "Quero assinar" waited two days in November).
 */
export function needsAnswer(text: string | null | undefined, hasMedia: boolean): boolean {
  const t = (text ?? "").trim();
  if (!t) return hasMedia;
  if (/\?/.test(t) || INTEREST.test(t)) return true;
  const words = t
    .toLowerCase()
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Component}/gu, " ")
    .replace(/[!.,;:…"'()]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  // Only a reaction: laughs, emojis, thanks, agreement. Anything else (even one word, like "Reels") is an answer.
  return !words.every((w) => LAUGH.test(w) || REACTION_WORDS.has(w));
}

const INTEREST = /\b(quero|assin|pre[çc]o|valor|quanto|link|como|baix|test|funciona|compr|plano|pago|grav|ajuda|problema|erro|consigo|cancel|reembols)/i;
const LAUGH = /^(k{2,}|(?:h?[aeiu]h){1,}h?[aeiu]?|(?:ha|he|hi|hu|rs)+|rs+|lol|aff)$/i;
const REACTION_WORDS = new Set(["ok", "okay", "blz", "beleza", "valeu", "vlw", "obrigado", "obrigada", "obrigados", "brigado", "brigada", "top", "show", "massa", "demais", "muito", "bom", "boa", "perfeito", "amém", "amem", "tmj", "isso", "verdade", "sim", "né", "eu", "notei", "também", "tbm", "nossa", "pois", "é", "exato", "imagino", "sério", "kkk", "que", "legal", "lindo", "linda", "maravilha", "fechado", "tá", "ta", "certo", "e", "mesmo"]);

/**
 * Seen on 2026-11-24/26: the buyer who wanted the annual plan, and two others, waited two days in conversations the owner
 * had taken by hand. After ownerReplyHours without his answer (and inside Meta's window), the AI answers. Only for threads
 * the owner took by hand; a question the AI itself passed to him (a partnership, a refund) keeps waiting for him.
 */
function takeBackFromSilentOwner(ctx: WorkerContext, waiting: Waiting[], since: string): string[] {
  const hours = ctx.config.conversations?.ownerReplyHours;
  if (!hours) return [];
  const cutoff = new Date(ctx.now().getTime() - hours * 3_600_000).toISOString();
  const tookBack: string[] = [];
  for (const { partnerId, username, message } of waiting) {
    if (!message.id || !message.createdAt || message.createdAt < since || message.createdAt > cutoff) continue;
    // Only what the normal flow already saw and set aside: a message never seen is the sweep's job above.
    if (!getMessageByExternalId(ctx.db, message.id) && !jobByIdempotencyKey(ctx.db, `inbound:${message.id}`)) continue;
    // A laugh or a thanks in a chat the owner is having is not someone waiting for an answer.
    if (!needsAnswer(message.text, message.media.length > 0)) continue;
    const key = `inbound:${message.id}:takeback`;
    if (jobByIdempotencyKey(ctx.db, key)) continue;
    const lead = getLeadByIgUserId(ctx.db, partnerId);
    if (lead) {
      if (lead.channelState !== "human_review_required") continue;
      const lastChange = listLeadEvents(ctx.db, lead.id).find((e) => e.type === "channel_changed");
      const reason = lastChange ? (JSON.parse(lastChange.payload) as { reason?: string }).reason : null;
      if (reason !== OWNER_WROTE) continue;
      moveChannel(ctx.db, lead, "api_active", "worker", `the owner did not answer in ${hours} h; the AI answers`);
      recordLeadEvent(ctx.db, lead.id, "ai_took_back", "worker", { mid: message.id, afterHours: hours });
      resolveWaitingFor(ctx.db, lead.id);
    }
    const text = message.text || (message.media.some((m) => m.url) ? null : UNOPENED);
    enqueue(
      ctx.db,
      "process_inbound",
      { mid: message.id, senderId: partnerId, recipientId: "", text, timestamp: message.createdAt, attachments: message.media.length, media: message.media.filter((m) => m.url), ownerSilent: true },
      { idempotencyKey: key, maxAttempts: 4 },
    );
    audit(ctx.db, "worker", "ai_took_back", username, { mid: message.id, afterHours: hours });
    tookBack.push(`@${username ?? partnerId}`);
  }
  return tookBack;
}

/**
 * The account spoke last in these conversations: nobody there is waiting for the owner any more (seen in November: one
 * person answered long before still showed up 19 times as waiting). Not when the AI's last word handed the conversation
 * to the owner: that one still waits for him.
 */
function clearAnswered(ctx: WorkerContext, answered: Array<{ partnerId: string; username: string | null }>): void {
  for (const { partnerId, username } of answered) {
    const lead = getLeadByIgUserId(ctx.db, partnerId);
    if (lead?.channelState === "human_review_required") {
      const lastChange = listLeadEvents(ctx.db, lead.id).find((e) => e.type === "channel_changed");
      const reason = lastChange ? (JSON.parse(lastChange.payload) as { reason?: string }).reason : null;
      if (reason !== OWNER_WROTE) continue;
    }
    resolveWaitingFor(ctx.db, lead?.id ?? "", lead?.username ?? username);
  }
}

/** A Mac notification when something new waits for the owner (or the AI took a conversation back), and a 9 am summary. */
function tellTheOwner(ctx: WorkerContext, tookBack: string[]): void {
  const enabled = ctx.env.MAC_NOTIFICATIONS;
  if (!enabled) return;
  const now = ctx.now();
  const lastAt = getSetting<string>(ctx.db, NOTIFIED_KEY, new Date(now.getTime() - 24 * 3_600_000).toISOString());
  const open = ctx.db.select().from(exceptions).where(and(eq(exceptions.kind, "human_review"), isNull(exceptions.resolvedAt), gte(exceptions.createdAt, new Date(now.getTime() - 3 * 86_400_000).toISOString()))).all();
  const handles = (rows: typeof open) => [...new Set(rows.map((e) => e.message.match(/@[\w.]+/)?.[0]).filter(Boolean))] as string[];
  const fresh = handles(open.filter((e) => e.createdAt > lastAt));
  if (fresh.length > 0 || tookBack.length > 0) {
    const parts = [fresh.length > 0 ? `Esperando você: ${fresh.slice(0, 4).join(", ")}${fresh.length > 4 ? ` e mais ${fresh.length - 4}` : ""}` : "", tookBack.length > 0 ? `A IA respondeu por você: ${tookBack.join(", ")}` : ""].filter(Boolean);
    notifyOwner(`${ctx.config.company.name} · direct`, parts.join(" · "), enabled);
    setSetting(ctx.db, NOTIFIED_KEY, now.toISOString());
  }
  const day = isoDateInZone(now, ctx.env.OPERATING_TIMEZONE);
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: ctx.env.OPERATING_TIMEZONE, hour: "2-digit", hourCycle: "h23" }).formatToParts(now).find((p) => p.type === "hour")?.value ?? "0");
  if (hour >= 9 && getSetting<string>(ctx.db, DIGEST_KEY, "") !== day) {
    const all = handles(open);
    if (all.length > 0) notifyOwner(`${ctx.config.company.name} · bom dia`, `${all.length} conversa(s) esperando você no direct: ${all.slice(0, 5).join(", ")}`, enabled);
    setSetting(ctx.db, DIGEST_KEY, day);
  }
}
