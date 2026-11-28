import { parsePayload } from "@/db/queries/jobs";
import { getLead, insertMessage, linkIgUserId, moveChannel, movePipeline, updateLeadFields, upsertDiscoveredLead } from "@/db/queries/leads";
import { audit, raiseException, recordLeadEvent } from "@/db/queries/events";
import type { Lead } from "@/db/schema";
import { checkClaims } from "@/features/conversations/claims-guard";
import { looksLikeOptOut } from "@/features/conversations/engine";
import { fillOpening } from "@/features/experiments/opening-texts";
import { matchesAnyTerm } from "@/features/leads/scoring";
import { isTerminalChannel, type ChannelState } from "@/features/leads/states";
import { GraphApiError } from "@/integrations/instagram/graph";
import type { InboundComment } from "@/integrations/instagram/webhook";
import { COMMENT_CATEGORIES, COMMENT_SCHEMA, commentPrompt, type CommentCategory } from "@/integrations/openrouter/prompts";
import { sha256Hex } from "@/lib/ids";
import { storeLinkFor, type BusinessConfig } from "@/lib/config";
import type { WorkerContext } from "../context";
import { done, type JobHandler } from "./types";

/** A price question is plain enough to read in code; the model is only asked about the rest. */
const PRICE = /\b(valor(es)?|pre[cç]os?|quanto (custa|[ée]|sai|fica|cobra)|[ée] pago|tem que pagar|mensalidade|assinatura)\b/i;
const MAX_PUBLIC_REPLY = 260;

type CommentConfig = NonNullable<BusinessConfig["comments"]>;

/**
 * A comment on one of the account's own posts or ads. Words another automation answers are left to it (one private
 * reply per comment is all Instagram allows). A price question or a request gets the approved private reply plus a
 * short public acknowledgement; an objection or a question gets a public answer. With replyAll, everyone else hears back
 * too: a public thank-you (or the answer, for a question) and the opening DM with the free trial. A friend tagged and
 * abuse get nothing. With COMMENT_REPLIES_ENABLED off, every reply is written and recorded, never sent.
 */
export const handleComment: JobHandler = async (job, ctx) => {
  const comment = parsePayload<InboundComment>(job);
  const cfg = ctx.config.comments;
  if (!cfg?.enabled) return done("comment replies are off in business.json");
  const ageDays = (ctx.now().getTime() - new Date(comment.timestamp).getTime()) / 86_400_000;
  if (ageDays > cfg.maxAgeDays) return note(ctx, comment, "too_old", `older than ${cfg.maxAgeDays} days`);
  if (!comment.text) return note(ctx, comment, "empty", "no text");
  if (matchesAnyTerm(comment.text, cfg.handledElsewhere)) return note(ctx, comment, "handled_elsewhere", "left to the other automation");
  if (looksLikeOptOut(comment.text)) return note(ctx, comment, "abuse", "reads as a complaint; nothing sent");
  const live = ctx.env.COMMENT_REPLIES_ENABLED;
  // "comenta ROTEIRO que eu te mando": the post promised the link, so it goes, with no model in between.
  if (matchesAnyTerm(comment.text, cfg.linkKeywords ?? [])) return replyInPrivate(ctx, comment, cfg, "interest", live, null);
  if (tagsAFriend(comment.text, ctx.config)) return note(ctx, comment, "tag", "a friend tagged: a conversation between them");

  const replyAll = Boolean(cfg.replyAll && cfg.dmOpening);
  const triage = await triageComment(ctx, comment.text, replyAll);
  if (triage.category === "price" || triage.category === "interest") return replyInPrivate(ctx, comment, cfg, triage.category, live, null);
  if (replyAll && (triage.category === "question" || triage.category === "praise" || triage.category === "other")) {
    return replyInPrivate(ctx, comment, cfg, "opening", live, triage.publicReply, triage.category);
  }
  if ((triage.category === "objection" || triage.category === "question") && triage.publicReply) {
    const sent = await sendPublic(ctx, comment, triage.publicReply, live);
    return note(ctx, comment, triage.category, `${live ? "public reply sent" : "public reply written (not sent)"}: ${triage.publicReply}`, { publicReply: triage.publicReply, publicReplyId: sent });
  }
  if (triage.category === "abuse") raiseException(ctx.db, "comment_abuse", `Comentário de @${comment.fromUsername ?? comment.fromId} parece ofensa ou spam: "${comment.text.slice(0, 200)}"`, { jobId: job.id, payload: { commentId: comment.commentId } });
  return note(ctx, comment, triage.category, "no reply for this kind of comment");
};

/** "@amiga olha isso": the comment starts by calling someone else (not the account itself). */
function tagsAFriend(text: string, config: BusinessConfig): boolean {
  const own = config.company.instagramHandle.replace(/^@/, "").toLowerCase();
  const first = text.trim().match(/^@([\w.]+)/)?.[1]?.toLowerCase();
  return Boolean(first && first !== own);
}

async function triageComment(ctx: WorkerContext, text: string, thankAll: boolean): Promise<{ category: CommentCategory; publicReply: string | null }> {
  if (PRICE.test(text)) return { category: "price", publicReply: null };
  let violations: string[] = [];
  let seen: CommentCategory = "other";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const prompt = commentPrompt(text, ctx.config, attempt > 0 ? violations : undefined, thankAll);
    const result = await ctx.ai().call<{ category: string; public_reply: string; reasoning: string }>({
      purpose: "comment",
      tier: "main",
      system: prompt.system,
      user: prompt.user,
      schema: COMMENT_SCHEMA,
      maxTokens: 300,
      temperature: 0.4,
    });
    const category = (COMMENT_CATEGORIES as readonly string[]).includes(result.json.category) ? (result.json.category as CommentCategory) : "other";
    seen = category;
    const wantsReply = category === "objection" || category === "question" || (thankAll && (category === "praise" || category === "other"));
    if (!wantsReply) return { category, publicReply: null };
    const reply = result.json.public_reply.trim();
    const guard = checkClaims(reply, ctx.config);
    violations = [...(guard.ok ? [] : guard.violations), ...(reply.length > MAX_PUBLIC_REPLY ? ["too_long"] : []), ...(/https?:\/\//i.test(reply) ? ["link"] : []), ...(reply ? [] : ["empty"])];
    if (violations.length === 0) return { category, publicReply: reply };
  }
  raiseException(ctx.db, "comment_reply_refused", `A resposta pública a um comentário foi recusada duas vezes pelo verificador (${violations.join(", ")}): "${text.slice(0, 200)}"`, {});
  return { category: thankAll ? seen : "other", publicReply: null };
}

/**
 * The private reply (and its public line): the approved price or interest DM, or, with replyAll, the opening DM for
 * everyone else. `publicText` is the model's thank-you or answer, posted ahead of the "te chamei no direct".
 */
async function replyInPrivate(ctx: WorkerContext, comment: InboundComment, cfg: CommentConfig, kind: "price" | "interest" | "opening", live: boolean, publicText: string | null, triaged?: CommentCategory) {
  const category = triaged ?? kind;
  const username = comment.fromUsername;
  if (!username) return note(ctx, comment, category, "no username in the event; nothing sent");
  const upsert = upsertDiscoveredLead(ctx.db, "customers", { username, source: "own_comments", sourceDetail: `comentou "${comment.text.slice(0, 80)}" no post ${comment.mediaId ?? "?"}` });
  if (upsert.status === "do_not_contact" || upsert.status === "blocked" || !upsert.lead) return note(ctx, comment, category, `@${username} is do-not-contact; nothing sent`);
  const lead = upsert.lead;
  if (lead.contactedAt || isTerminalChannel(lead.channelState as ChannelState) || lead.channelState !== "browser_contact_pending") {
    if (kind === "opening") {
      // Someone already talking to the account (or closed): the public line only, never a second first message.
      const sent = publicText ? await sendPublic(ctx, comment, publicText, live) : null;
      return note(ctx, comment, category, `@${username} already has a conversation; ${publicText ? "public reply only" : "nothing sent"}`, { publicReply: publicText, publicReplyId: sent });
    }
    raiseException(ctx.db, "comment_from_known_lead", `@${username} (já em contato ou fechado) comentou "${comment.text.slice(0, 160)}": responda à mão se fizer sentido.`, { leadId: lead.id });
    return note(ctx, comment, category, `@${username} already has a conversation or is closed; left to the owner`);
  }

  const template = kind === "price" ? cfg.dmPrice : kind === "interest" ? cfg.dmInterest : cfg.dmOpening!;
  const text = fillOpening(template, null, ctx.config).replaceAll("{link}", storeLinkFor(ctx.config, "comment"));
  const guard = checkClaims(text, ctx.config);
  if (!guard.ok) {
    raiseException(ctx.db, "comment_dm_refused", `O texto aprovado da DM de comentário (${category}) foi recusado pelo verificador: ${guard.violations.join(", ")}`, { leadId: lead.id });
    return note(ctx, comment, category, "approved text refused by the claims guard");
  }

  let externalId: string | null = null;
  if (live) {
    const graph = ctx.graph();
    if (!graph) {
      raiseException(ctx.db, "comment_no_api", "Comentário pedindo o app, mas a API da Meta não está configurada: a DM não saiu.", { leadId: lead.id });
      return note(ctx, comment, category, "Meta API not configured");
    }
    try {
      const sent = await graph.privateReply(comment.commentId, text);
      externalId = sent.messageId || null;
      linkIgUserId(ctx.db, lead.id, sent.recipientId || comment.fromId);
    } catch (error) {
      if (error instanceof GraphApiError && ((error.status >= 400 && error.status < 500) || error.isCommentAlreadyAnswered)) {
        // Nothing went out. The lead stays pending, which the prospecting queue skips for people who commented first.
        raiseException(ctx.db, "comment_dm_failed", `A Meta recusou a resposta privada ao comentário de @${username}: ${error.message}`, { leadId: lead.id });
        return note(ctx, comment, category, `private reply refused: ${error.message}`);
      }
      throw error;
    }
  } else {
    linkIgUserId(ctx.db, lead.id, comment.fromId);
  }

  const now = ctx.now().toISOString();
  insertMessage(ctx.db, { leadId: lead.id, direction: "outbound", channel: "api", text, status: live ? "sent" : "dry_run", externalId, dedupeKey: `comment_dm:${comment.commentId}`, sentAt: live ? now : null });
  advance(ctx, lead, live, now, category);
  const pick = cfg.publicAcks[Number.parseInt(sha256Hex(comment.commentId).slice(0, 6), 16) % cfg.publicAcks.length]!;
  // The thank-you carries no emoji of its own: the "te chamei no direct" ends with one.
  const thanks = publicText && (category === "praise" || category === "other") ? publicText.replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(/\s+([.!?])/g, "$1").trim().replace(/([^.!?])$/, "$1!") : publicText;
  const ack = thanks ? `${thanks} ${pick}` : pick;
  const ackId = await sendPublic(ctx, comment, ack, live);
  recordLeadEvent(ctx.db, lead.id, "comment_answered", "worker", { commentId: comment.commentId, category, comment: comment.text.slice(0, 200), live, ack, ackId });
  return note(ctx, comment, category, `${live ? "private reply sent" : "private reply written (not sent)"} to @${username}`, { leadId: lead.id });
}

/** The person asked through a comment and got the approved DM: the conversation now waits for their answer, as after a first DM. */
function advance(ctx: WorkerContext, lead: Lead, live: boolean, now: string, category: string): void {
  let current = movePipeline(ctx.db, lead, "qualified", "worker", `asked in a comment (${category})`);
  if (!live) {
    updateLeadFields(ctx.db, current.id, { tags: JSON.stringify([...new Set([...(JSON.parse(current.tags) as string[]), "dry_run", "comment"])]) });
    // Not sent: the lead must never fall into the browser queue of first DMs.
    moveChannel(ctx.db, current, "human_review_required", "worker", "comment reply simulated; the browser never writes to someone who commented");
    return;
  }
  current = movePipeline(ctx.db, current, "contacted", "worker", "private reply to the comment");
  current = moveChannel(ctx.db, current, "browser_contact_sent", "worker", "private reply to the comment (API)");
  current = moveChannel(ctx.db, current, "waiting_inbound_reply", "worker");
  updateLeadFields(ctx.db, current.id, { contactedAt: now, tags: JSON.stringify([...new Set([...(JSON.parse(current.tags) as string[]), "comment"])]) });
  getLead(ctx.db, current.id);
}

async function sendPublic(ctx: WorkerContext, comment: InboundComment, text: string, live: boolean): Promise<string | null> {
  if (!live) return null;
  const graph = ctx.graph();
  if (!graph) return null;
  try {
    return (await graph.replyToComment(comment.commentId, text)).id || null;
  } catch (error) {
    raiseException(ctx.db, "comment_public_reply_failed", `A resposta pública ao comentário de @${comment.fromUsername ?? comment.fromId} falhou: ${error instanceof Error ? error.message : String(error)}`, {});
    return null;
  }
}

function note(ctx: WorkerContext, comment: InboundComment, outcome: string, detail: string, extra: Record<string, unknown> = {}) {
  audit(ctx.db, "worker", "comment_handled", comment.commentId, { outcome, detail, from: comment.fromUsername, text: comment.text.slice(0, 200), mediaId: comment.mediaId, ...extra });
  return done(`${outcome}: ${detail}`);
}
