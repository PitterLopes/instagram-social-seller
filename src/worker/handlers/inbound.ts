import { guessLanguage, languageCode, type Language } from "@/features/leads/scoring";
import { storeLinkFor, type BusinessConfig } from "@/lib/config";
import { cancelPendingJobs, enqueue, jobByIdempotencyKey, parsePayload, pendingInboundJobsForSender } from "@/db/queries/jobs";
import { getLead, getLeadByIgUserId, getLeadByUsername, getMessageByExternalId, getOrCreateConversation, insertMessage, linkIgUserId, listMessages, markDoNotContact, moveChannel, movePipeline, updateConversation, updateLeadFields } from "@/db/queries/leads";
import { audit, listLeadEvents, raiseException, recordLeadEvent } from "@/db/queries/events";
import { apiWindowExpiry } from "@/integrations/instagram/graph";
import { BudgetExceededError } from "@/integrations/openrouter/client";
import type { Lead, Message } from "@/db/schema";
import type { Funnel, PipelineState } from "@/features/leads/states";
import { canMovePipeline } from "@/features/leads/states";
import { addSeconds } from "@/lib/time";
import { FOLLOW_UP_BEFORE_WINDOW_HOURS, followUpInstant, humanReplyDelaySeconds } from "@/features/conversations/timing";
import type { WorkerContext } from "../context";
import { isSystemPaused, noteOptOut } from "../safety";
import { done, postpone, type JobHandler } from "./types";
import { adoptInbound } from "./takeover";
import { describeMedia, findFfmpeg } from "@/features/conversations/media";
import type { InboundMedia } from "@/integrations/instagram/webhook";

/** Someone who says the phone is not an iPhone: the app is iOS only, so the conversation ends with a thank-you. */
const DOWNLOAD_INVITE = /\b(baixa|baixe|baixar|baixando|descarga|descargala|download)\b/i;
const ANDROID = /\b(android|samsung|galaxy|motorola|moto g|xiaomi|redmi|poco|realme|lg|asus)\b/i;

/** Honest, claim-free, and the same door the opening message opened: feedback either way helps. */
const THANKS_FALLBACK = "Combinado, obrigado de verdade! Qualquer coisa que travar, ou se não fizer sentido pra você, me conta aqui — isso já me ajuda.";
const THANKS_FALLBACK_ES = "¡Buenísimo, muchas gracias! Si algo no te funciona, o si no te hace sentido, me cuentas por aquí: eso ya me ayuda harto.";
const HOLDING_FALLBACK = "Boa pergunta! Já te respondo direitinho por aqui 🙏";
const HOLDING_FALLBACK_ES = "¡Buena pregunta! Ya te respondo bien por aquí 🙏";
const HOLDING_FALLBACK_EN = "Good question! I'll get back to you properly here shortly 🙏";
const THANKS_FALLBACK_EN = "Deal, thank you so much! If anything gets in the way, or it just doesn't make sense for you, tell me here — that already helps.";

/** The thank-you goes out in the language the person wrote in, or the business's own when the message is too short to tell. */
function thanksLanguage(guessed: Language | "unknown", config: BusinessConfig): Language {
  return guessed === "unknown" ? languageCode(config.icp.languages[0] ?? "pt-BR") : guessed;
}

export type InboundPayload = { mid: string; senderId: string; recipientId: string; text: string | null; timestamp: string; attachments: number; media?: InboundMedia[]; ownerSilent?: boolean };

/**
 * A reply arrived through the official webhook. Match it to a lead, hand the channel to the API,
 * classify, decide, and queue the reply as its own idempotent job. Personal conversations that were never
 * prospected are ignored on purpose: the system never answers DMs it did not start.
 */
export const processInbound: JobHandler = async (job, ctx) => {
  const payload = parsePayload<InboundPayload>(job);
  const now = ctx.now();
  const lead = (await matchLead(ctx, payload)) ?? (await adoptInbound(ctx, payload));
  if (!lead) {
    audit(ctx.db, "webhook", "inbound_unmatched", payload.senderId, { mid: payload.mid });
    return done("not a prospected lead; ignored");
  }
  if (lead.channelState === "do_not_contact" || lead.channelState === "blocked") return done(`lead is ${lead.channelState}`);

  let current = lead;
  const stored = getMessageByExternalId(ctx.db, payload.mid);
  let text = payload.text?.trim() ?? "";
  if (!stored && payload.media && payload.media.length > 0) {
    // A photo, a voice note, a video or a shared reel: the AI looks at it (or listens) and the conversation carries what it
    // saw, so the reply is about what the person actually sent. Done once, when the message is first stored.
    const seen = await describeMedia(payload.media, { ai: ctx.ai(), maxBytes: ctx.env.MEDIA_MAX_MB * 1024 * 1024, ffmpegPath: findFfmpeg(ctx.env.FFMPEG_PATH), leadId: lead.id });
    text = [text, ...seen].filter(Boolean).join("\n");
  } else if (!text && payload.attachments > 0) {
    text = "[anexo sem texto]";
  }
  if (stored && jobByIdempotencyKey(ctx.db, `reply:${payload.mid}`)) return done("duplicate webhook event");
  if (!stored) {
    const inserted = insertMessage(ctx.db, { leadId: lead.id, direction: "inbound", channel: "api", text, status: "received", externalId: payload.mid, sentAt: payload.timestamp });
    if (!inserted) return done("duplicate webhook event");

    const conversation = getOrCreateConversation(ctx.db, lead.id);
    updateConversation(ctx.db, conversation.id, { apiWindowExpiresAt: apiWindowExpiry(payload.timestamp), lastInboundAt: payload.timestamp });
    // A reply decided for an earlier message but still waiting its human delay is stale now: the person said more.
    const cancelled = cancelPendingJobs(ctx.db, "send_api_reply", lead.id, ctx.now());
    if (cancelled > 0) recordLeadEvent(ctx.db, lead.id, "reply_cancelled", "worker", { cancelled, mid: payload.mid });

    if (["browser_contact_pending", "browser_contact_sent", "waiting_inbound_reply"].includes(current.channelState)) {
      if (current.channelState !== "waiting_inbound_reply") current = moveChannel(ctx.db, current, current.channelState === "browser_contact_pending" ? "browser_contact_sent" : "waiting_inbound_reply", "webhook", "reply arrived");
      if (current.channelState === "browser_contact_sent") current = moveChannel(ctx.db, current, "waiting_inbound_reply", "webhook");
      current = moveChannel(ctx.db, current, "api_eligible", "webhook", "handoff: browser → API");
      current = moveChannel(ctx.db, current, "api_active", "webhook");
      recordLeadEvent(ctx.db, current.id, "channel_handoff", "webhook", { from: "browser", to: "api", mid: payload.mid });
    } else if (current.channelState === "api_window_closed" || current.channelState === "api_eligible") {
      current = moveChannel(ctx.db, current, "api_active", "webhook", "new inbound reopened the window");
    } else if (current.channelState === "completed") {
      // The system ended this conversation (no answer after the follow-up, or a goodbye) and the person came back. Seen on
      // 2026-12-02: five messages, "Quero assinar" among them, decided but refused at the send because the channel was
      // still completed. Whoever writes again is talking: the conversation reopens.
      current = moveChannel(ctx.db, current, "api_active", "webhook", "a pessoa escreveu de novo numa conversa encerrada");
      if (current.pipelineState === "closed") current = movePipeline(ctx.db, current, "replied", "webhook", "voltou a escrever");
      recordLeadEvent(ctx.db, current.id, "conversation_reopened", "webhook", { mid: payload.mid });
    }
    if (current.pipelineState === "contacted" || current.pipelineState === "qualified") {
      current = movePipelineSafe(ctx, current, "replied", "lead replied");
    }
    if (current.channelState === "human_review_required") {
      raiseException(ctx.db, "human_review", `@${current.username} escreveu de novo, numa conversa que está com você${text ? `: "${text.slice(0, 160)}"` : ""}`, { leadId: current.id, payload: { text } });
      return done("in human review; stored only");
    }
  } else if (current.channelState === "human_review_required") {
    return done("in human review; stored only");
  }
  if (!text) return done("inbound without text stored");
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(now, 10 * 60), "system paused");

  // People answer in bursts of short messages ("Olá", "Posso testar sim", "Obrigada"). Let the burst settle, then let only
  // its newest message answer, with the whole burst in front of the model: three messages in, one reply out.
  const settle = ctx.env.INBOUND_SETTLE_SECONDS;
  const arrived = new Date(payload.timestamp);
  if (settle > 0 && now.getTime() - arrived.getTime() < settle * 1000) return postpone(addSeconds(arrived, settle), "waiting for the burst of messages to settle");
  if (newerInboundExists(ctx, current, payload)) return done("superseded by a newer message from the same person; answered there");

  const history = listMessages(ctx.db, current.id).filter((m) => m.status !== "dry_run" && m.status !== "failed" && m.status !== "planned");
  const unanswered = unansweredInbound(history);
  if (unanswered.length === 0) return done("already answered");
  const inboundText = unanswered.map((m) => m.text).filter((t) => t.length > 0).join("\n");
  const answered = history.slice(0, history.length - unanswered.length);
  try {
    const classification = await ctx.engine().classify(current, inboundText, answered);
    updateConversation(ctx.db, getOrCreateConversation(ctx.db, current.id).id, { lastIntent: classification.intent, summary: classification.summary });
    recordLeadEvent(ctx.db, current.id, "intent_classified", "ai", { ...classification, mid: payload.mid });

    if (classification.intent === "opt_out") {
      markDoNotContact(ctx.db, current, "pediu para parar", "ai");
      noteOptOut(ctx.db, now);
      return done("opt-out honored");
    }

    const stage = history.some((m) => m.direction === "outbound" && m.channel === "api") ? "ongoing" : "first_reply";
    let decision = await ctx.engine().decide(current, history, classification.intent, stage);
    // The model once "closed" a lead who had just said she would test the app. Closing is for not_interested and
    // opt_out only; an interested person who goes quiet gets a light follow-up instead.
    // After a referral ask, the person's "não conheço ninguém" is the end of the conversation, whatever its intent label.
    const referralAsked = listLeadEvents(ctx.db, current.id).some((e) => e.type === "referral_asked");
    if (decision.action === "close" && !referralAsked && !["not_interested", "opt_out"].includes(classification.intent) && !ANDROID.test(inboundText)) {
      decision = { ...decision, action: "schedule_follow_up", followUpHours: decision.followUpHours || 48, reasoning: `${decision.reasoning} [close trocado por follow-up: intenção ${classification.intent}]` };
    }
    // A person who says she will test and hears nothing back reads it as indifference. If the model left the reply
    // empty on a follow-up, a one-line thank-you goes out anyway.
    if (decision.action === "schedule_follow_up" && !decision.reply?.trim()) {
      decision = { ...decision, reply: { en: THANKS_FALLBACK_EN, es: THANKS_FALLBACK_ES, pt: THANKS_FALLBACK }[thanksLanguage(guessLanguage(inboundText), ctx.config)] };
    }
    // Seen on 2026-11-17: "baixa aí e me conta" with no link in it. An invitation to download always carries the link the
    // first time; after that the person already has it.
    const storeLink = storeLinkFor(ctx.config, "conversation");
    const linkSent = history.some((m) => m.direction === "outbound" && /https?:\/\//.test(m.text));
    if (decision.reply && !linkSent && !/https?:\/\//.test(decision.reply) && DOWNLOAD_INVITE.test(decision.reply) && decision.action !== "escalate_to_human" && decision.action !== "close") {
      decision = { ...decision, action: "send_store_link", reply: `${decision.reply.trim()}\n\n${storeLink}`, reasoning: `${decision.reasoning} [link acrescentado: convite para baixar sem link]` };
    }
    // When every reply the model wrote was refused, the person still hears something; the owner answers properly after.
    if (decision.action === "escalate_to_human" && !decision.reply && decision.guardViolations.length > 0) {
      decision = { ...decision, reply: { en: HOLDING_FALLBACK_EN, es: HOLDING_FALLBACK_ES, pt: HOLDING_FALLBACK }[thanksLanguage(guessLanguage(inboundText), ctx.config)] };
    }
    // The referral is asked once: the next "no" closes, and a second ask never goes out.
    if (ctx.config.conversations?.askReferral && !referralAsked && decision.action === "ask" && (classification.intent === "not_interested" || ANDROID.test(inboundText))) {
      recordLeadEvent(ctx.db, current.id, "referral_asked", "ai", { mid: payload.mid });
    }
    recordLeadEvent(ctx.db, current.id, "ai_decision", "ai", { action: decision.action, reasoning: decision.reasoning, pipelineHint: decision.pipelineHint, hasReply: Boolean(decision.reply) });

    if (decision.pipelineHint === "interested" && current.pipelineState === "replied") current = movePipelineSafe(ctx, current, "interested", decision.reasoning);
    if (decision.action === "escalate_to_human" && decision.reply) {
      // The person hears that the owner will answer; the conversation passes to him once that line is sent.
      enqueue(ctx.db, "send_api_reply", { leadId: current.id, text: decision.reply, dedupeKey: `reply:${payload.mid}`, action: decision.action, escalateAfter: true }, { idempotencyKey: `reply:${payload.mid}`, leadId: current.id, maxAttempts: 4, runAt: addSeconds(now, humanReplyDelaySeconds(decision.reply, ctx.env.REPLY_DELAY_MIN_SECONDS, ctx.env.REPLY_DELAY_MAX_SECONDS, ctx.random)) });
      updateLeadFields(ctx.db, current.id, { nextAction: "Responder manualmente", nextActionAt: now.toISOString() });
      raiseException(ctx.db, "human_review", `@${current.username} precisa de resposta sua: ${decision.reasoning}`, { leadId: current.id, payload: { text: inboundText, holding: decision.reply } });
      return done("escalated to human after a holding reply");
    }
    if (decision.action === "escalate_to_human") {
      moveChannel(ctx.db, current, "human_review_required", "ai", decision.reasoning);
      updateLeadFields(ctx.db, current.id, { nextAction: "Responder manualmente", nextActionAt: now.toISOString() });
      raiseException(ctx.db, "human_review", `@${current.username} espera uma resposta que a IA não conseguiu escrever sem afirmar algo que você não provou${inboundText ? `: "${inboundText.slice(0, 160)}"` : ""}`, { leadId: current.id, payload: { text: inboundText, violations: decision.guardViolations } });
      return done("escalated to human");
    }
    if (decision.reply) {
      // A person does not answer in seconds. The reply waits a random human while, longer for a longer text.
      const delay = humanReplyDelaySeconds(decision.reply, ctx.env.REPLY_DELAY_MIN_SECONDS, ctx.env.REPLY_DELAY_MAX_SECONDS, ctx.random);
      enqueue(ctx.db, "send_api_reply", { leadId: current.id, text: decision.reply, dedupeKey: `reply:${payload.mid}`, action: decision.action, ...(decision.action === "close" ? { closeAfter: true } : {}) }, { idempotencyKey: `reply:${payload.mid}`, leadId: current.id, maxAttempts: 4, runAt: addSeconds(now, delay) });
      if (delay > 0) recordLeadEvent(ctx.db, current.id, "reply_scheduled", "worker", { inSeconds: delay, mid: payload.mid });
    }
    const latestInboundAt = unanswered[unanswered.length - 1]?.sentAt ?? payload.timestamp;
    if (decision.action === "schedule_follow_up") {
      updateLeadFields(ctx.db, current.id, { nextAction: "Follow-up", nextActionAt: followUpInstant(now, latestInboundAt, decision.followUpHours ?? FOLLOW_UP_BEFORE_WINDOW_HOURS).toISOString() });
    } else if (decision.action === "close") {
      const closed = movePipelineSafe(ctx, current, "closed", decision.reasoning);
      // With a goodbye queued, the channel closes after it is sent (send_api_reply refuses a closed channel).
      if (!decision.reply) moveChannel(ctx.db, closed, "completed", "ai", decision.reasoning);
      updateLeadFields(ctx.db, current.id, { nextAction: null, nextActionAt: null });
    } else if (decision.action === "send_store_link") {
      updateLeadFields(ctx.db, current.id, { nextAction: "Follow-up: chegou a testar?", nextActionAt: followUpInstant(now, latestInboundAt, FOLLOW_UP_BEFORE_WINDOW_HOURS).toISOString() });
    } else {
      updateLeadFields(ctx.db, current.id, { nextAction: "Aguardar resposta", nextActionAt: null });
    }
    return done(`intent ${classification.intent} → ${decision.action}`);
  } catch (error: unknown) {
    if (error instanceof BudgetExceededError) return postpone(addSeconds(now, 60 * 60), "AI budget reached");
    throw error;
  }
};

async function matchLead(ctx: WorkerContext, payload: InboundPayload): Promise<Lead | null> {
  const byId = getLeadByIgUserId(ctx.db, payload.senderId);
  if (byId) return byId;
  const graph = ctx.graph();
  if (!graph) return null;
  const profile = await graph.getUserProfile(payload.senderId).catch(() => null);
  if (!profile?.username) return null;
  const lead = getLeadByUsername(ctx.db, profile.username);
  if (!lead) return null;
  linkIgUserId(ctx.db, lead.id, payload.senderId);
  recordLeadEvent(ctx.db, lead.id, "ig_user_id_linked", "webhook", { igUserId: payload.senderId });
  return getLead(ctx.db, lead.id);
}

function movePipelineSafe(ctx: WorkerContext, lead: Lead, to: PipelineState, reason: string): Lead {
  return canMovePipeline(lead.funnel as Funnel, lead.pipelineState as PipelineState, to) ? movePipeline(ctx.db, lead, to, "ai", reason) : lead;
}

/** The inbound messages that came after our last outbound: the burst this reply has to answer as a whole. */
function unansweredInbound(history: Message[]): Message[] {
  let lastOutbound = -1;
  history.forEach((m, i) => {
    if (m.direction === "outbound") lastOutbound = i;
  });
  return history.slice(lastOutbound + 1).filter((m) => m.direction === "inbound");
}

/** A newer message from the same person, stored or still queued, will carry the reply: this one steps aside. */
function newerInboundExists(ctx: WorkerContext, lead: Lead, payload: InboundPayload): boolean {
  const at = new Date(payload.timestamp).getTime();
  const storedNewer = listMessages(ctx.db, lead.id).some((m) => m.direction === "inbound" && m.externalId !== payload.mid && m.sentAt !== null && new Date(m.sentAt).getTime() > at);
  if (storedNewer) return true;
  return pendingInboundJobsForSender(ctx.db, payload.senderId).some((p) => p.mid !== payload.mid && new Date(p.timestamp).getTime() > at);
}
