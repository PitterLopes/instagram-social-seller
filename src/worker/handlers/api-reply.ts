import { and, eq, isNull } from "drizzle-orm";
import { resolveWaitingFor } from "@/db/queries/today";
import { messages } from "@/db/schema";
import { enqueue, parsePayload } from "@/db/queries/jobs";
import { getLead, getOrCreateConversation, insertMessage, isDoNotContact, moveChannel, updateMessage } from "@/db/queries/leads";
import { raiseException, recordLeadEvent } from "@/db/queries/events";
import { channelOwner, type ChannelState } from "@/features/leads/states";
import { checkClaims } from "@/features/conversations/claims-guard";
import { GraphApiError, apiWindowOpen } from "@/integrations/instagram/graph";
import { addSeconds } from "@/lib/time";
import { withBrowserLock } from "@/integrations/browser/lock";
import { BrowserUnavailableError } from "@/integrations/browser/types";
import { isBrowserPaused, isSystemPaused, pauseBrowser, tripOnDuplicate } from "../safety";
import { done, fail, postpone, type JobHandler } from "./types";

export type ApiReplyPayload = { leadId: string; text: string; dedupeKey: string; action: string; escalateAfter?: boolean; closeAfter?: boolean };

/**
 * Sends one reply through the official API. Checks, in order: pause, channel ownership, do-not-contact,
 * messaging window, claims guard (again, at the edge), dedupe row, then the call. Never falls back to the browser.
 */
export const sendApiReply: JobHandler = async (job, ctx) => {
  const payload = parsePayload<ApiReplyPayload>(job);
  const now = ctx.now();
  const lead = getLead(ctx.db, payload.leadId);
  if (!lead) return done("lead no longer exists");
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(now, 10 * 60), "system paused");
  if (isDoNotContact(ctx.db, lead.username) || lead.channelState === "do_not_contact") return done("do not contact");
  if (channelOwner(lead.channelState as ChannelState) !== "api") {
    raiseException(ctx.db, "channel_ownership", `Reply to @${lead.username} refused: channel is ${lead.channelState}, not owned by the API`, { leadId: lead.id, jobId: job.id, payload: { text: payload.text } });
    return done("channel not owned by api");
  }
  const graph = ctx.graph();
  if (!graph || !lead.igUserId) {
    raiseException(ctx.db, "api_not_configured", `Reply to @${lead.username} needs the official API (token or IG user id missing)`, { leadId: lead.id, jobId: job.id, payload: { text: payload.text } });
    moveChannel(ctx.db, lead, "human_review_required", "worker", "api not configured");
    return done("api not configured; escalated");
  }
  const conversation = getOrCreateConversation(ctx.db, lead.id);
  if (!apiWindowOpen(conversation.apiWindowExpiresAt, now)) {
    moveChannel(ctx.db, lead, "api_window_closed", "worker", "24h window expired before sending");
    raiseException(ctx.db, "api_window_closed", `Janela de 24 h fechada para @${lead.username}; a resposta não foi enviada`, { leadId: lead.id, jobId: job.id, payload: { text: payload.text } });
    return done("window closed");
  }
  const guard = checkClaims(payload.text, ctx.config);
  if (!guard.ok) {
    moveChannel(ctx.db, lead, "human_review_required", "worker", "claims guard at send time");
    raiseException(ctx.db, "claims_guard", `Reply to @${lead.username} blocked at send time: ${guard.violations.join(", ")}`, { leadId: lead.id, jobId: job.id, payload: { text: payload.text } });
    return done("blocked by claims guard");
  }
  const row = insertMessage(ctx.db, { leadId: lead.id, direction: "outbound", channel: "api", text: payload.text, status: "planned", dedupeKey: payload.dedupeKey });
  if (!row) {
    tripOnDuplicate(ctx.db, `API reply ${payload.dedupeKey} for @${lead.username} already exists`);
    return done("duplicate blocked");
  }
  try {
    const result = await graph.sendText(lead.igUserId, payload.text);
    updateMessage(ctx.db, row.id, { status: "sent", sentAt: now.toISOString(), externalId: result.messageId || null });
    recordLeadEvent(ctx.db, lead.id, "api_reply_sent", "ai", { action: payload.action, text: payload.text, messageId: result.messageId });
    // Answered: nothing waits for the owner here any more, unless this was the AI handing the conversation to him.
    if (!payload.escalateAfter) resolveWaitingFor(ctx.db, lead.id);
    if (payload.escalateAfter) moveChannel(ctx.db, getLead(ctx.db, lead.id)!, "human_review_required", "ai", "holding reply sent; the owner answers");
    // A goodbye goes out first and only then the conversation is closed: closing before sending dropped the goodbye.
    if (payload.closeAfter) moveChannel(ctx.db, getLead(ctx.db, lead.id)!, "completed", "ai", "goodbye sent; conversation closed");
    return done("sent");
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    updateMessage(ctx.db, row.id, { status: "failed", error: message });
    if (error instanceof GraphApiError && error.isThreadOwnedElsewhere) {
      // The thread is another app's: the same reply goes through the dedicated Chrome, which has no such owner.
      ctx.db.delete(messages).where(and(eq(messages.id, row.id), isNull(messages.sentAt))).run();
      enqueue(ctx.db, "send_browser_reply", payload, { idempotencyKey: `browser:${payload.dedupeKey}`, leadId: lead.id, maxAttempts: 3 });
      recordLeadEvent(ctx.db, lead.id, "reply_rerouted_to_browser", "worker", { reason: message });
      return done("thread owned by another app; the browser sends it");
    }
    if (error instanceof GraphApiError && error.isWindowOrPolicyError) {
      moveChannel(ctx.db, lead, "api_window_closed", "worker", message);
      raiseException(ctx.db, "api_window_closed", `Meta recusou a mensagem para @${lead.username}: ${message}`, { leadId: lead.id, jobId: job.id, payload: { text: payload.text } });
      return done("meta refused; exception raised");
    }
    if (error instanceof GraphApiError && (error.status === 401 || error.status === 403 || error.code === 190)) {
      raiseException(ctx.db, "api_unauthorized", `Token da Meta recusado (${message}); a resposta para @${lead.username} ficou pendente`, { leadId: lead.id, jobId: job.id });
      return postpone(addSeconds(now, 30 * 60), "api unauthorized");
    }
    ctx.db.delete(messages).where(and(eq(messages.id, row.id), isNull(messages.sentAt))).run();
    // Seen on 2026-11-24: the Mac's internet dropped for minutes and four quick retries spent the job; two replies were lost.
    // A network failure or a Meta outage is retried for as long as the 24 h window lasts, further apart each time.
    if (!(error instanceof GraphApiError) || error.status >= 500 || error.status === 429) {
      const waited = (now.getTime() - new Date(job.createdAt).getTime()) / 60_000;
      const delayMinutes = Math.min(60, Math.max(2, Math.round(waited / 2)));
      recordLeadEvent(ctx.db, lead.id, "reply_retry_later", "worker", { error: message, inMinutes: delayMinutes });
      return postpone(addSeconds(now, delayMinutes * 60), `network: ${message}; again in ${delayMinutes} min`);
    }
    return fail(message);
  }
};

/**
 * A reply the API could not deliver because the thread belongs to another app: typed in the dedicated Chrome, the same way
 * the welcome DMs go. No 24 h window here, but the browser queue's pause and lock are respected.
 */
export const sendBrowserReply: JobHandler = async (job, ctx) => {
  const payload = parsePayload<ApiReplyPayload>(job);
  const now = ctx.now();
  const lead = getLead(ctx.db, payload.leadId);
  if (!lead) return done("lead no longer exists");
  if (isDoNotContact(ctx.db, lead.username) || lead.channelState === "do_not_contact") return done("do not contact");
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(now, 10 * 60), "system paused");
  if (isBrowserPaused(ctx.db)) return postpone(addSeconds(now, 15 * 60), "browser queue paused");
  const guard = checkClaims(payload.text, ctx.config);
  if (!guard.ok) return done(`blocked by claims guard: ${guard.violations.join(", ")}`);
  const row = insertMessage(ctx.db, { leadId: lead.id, direction: "outbound", channel: "browser", text: payload.text, status: "planned", dedupeKey: `${payload.dedupeKey}:browser` });
  if (!row) return done("already sent through the browser");
  try {
    const outcome = await withBrowserLock(async () => {
      const browser = ctx.browser();
      await browser.connect();
      return browser.sendDirectMessage(lead.username, payload.text, { dryRun: !ctx.sendEnabled(), jobId: job.id, random: ctx.random, followFirst: false });
    });
    if (outcome.status === "sent") {
      updateMessage(ctx.db, row.id, { status: "sent", sentAt: outcome.sentAt });
      recordLeadEvent(ctx.db, lead.id, "browser_reply_sent", "browser", { action: payload.action, text: payload.text });
      const current = getLead(ctx.db, lead.id)!;
      if (payload.escalateAfter && current.channelState !== "human_review_required") moveChannel(ctx.db, current, "human_review_required", "ai", "holding reply sent; the owner answers");
      if (payload.closeAfter && current.channelState !== "completed") moveChannel(ctx.db, current, "completed", "ai", "goodbye sent; conversation closed");
      return done("sent through the browser");
    }
    if (outcome.status === "dry_run") {
      updateMessage(ctx.db, row.id, { status: "dry_run" });
      return done("rehearsed in the browser");
    }
    updateMessage(ctx.db, row.id, { status: "failed", error: outcome.error });
    raiseException(ctx.db, "send_failed", `Resposta para @${lead.username} pelo navegador falhou: ${outcome.error}`, { leadId: lead.id, jobId: job.id, payload: { ...outcome.artifacts, text: payload.text } });
    return done("failed; exception raised");
  } catch (error: unknown) {
    ctx.db.delete(messages).where(and(eq(messages.id, row.id), isNull(messages.sentAt))).run();
    if (error instanceof BrowserUnavailableError) {
      pauseBrowser(ctx.db, error.message);
      return postpone(addSeconds(now, 15 * 60), error.message);
    }
    throw error;
  }
};
