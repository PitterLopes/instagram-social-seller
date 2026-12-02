import { cancelPendingJobs, parsePayload } from "@/db/queries/jobs";
import { resolveWaitingFor } from "@/db/queries/today";
import { getLead, getLeadByIgUserId, getMessageByExternalId, insertMessage, isDoNotContact, linkIgUserId, listMessages, moveChannel, movePipeline, updateLeadFields, upsertDiscoveredLead } from "@/db/queries/leads";
import { audit, raiseException, recordLeadEvent } from "@/db/queries/events";
import type { Lead } from "@/db/schema";
import type { BusinessConfig } from "@/lib/config";
import type { WorkerContext } from "../context";
import { done, type JobHandler } from "./types";

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

function fromAutomation(text: string, config: BusinessConfig): boolean {
  const prefixes = config.conversations?.automationTexts ?? [];
  const t = text.replace(/\s+/g, " ").trim().toLowerCase();
  return prefixes.some((p) => t.startsWith(p.replace(/\s+/g, " ").trim().toLowerCase()));
}

/**
 * A DM from someone the system never wrote to: usually an answer to another automation's message (the "comment
 * ROTEIRO" DM), sometimes a person writing on their own. The AI takes it over with the thread's history, unless the
 * owner wrote by hand in that thread recently: then the conversation is his.
 */
export async function adoptInbound(ctx: WorkerContext, payload: { mid: string; senderId: string; timestamp: string; ownerSilent?: boolean }): Promise<Lead | null> {
  const cfg = ctx.config.conversations;
  if (!cfg?.adoptInbound) return null;
  const graph = ctx.graph();
  if (!graph) return null;
  const profile = await graph.getUserProfile(payload.senderId).catch(() => null);
  if (!profile?.username) return null;
  const username = profile.username.toLowerCase();
  if (isDoNotContact(ctx.db, username)) return null;

  const thread = await graph.conversationWith(payload.senderId).catch(() => []);
  const fromAccount = thread.filter((m) => m.fromId !== payload.senderId && m.fromUsername !== username);
  const since = new Date(payload.timestamp).getTime() - cfg.ownerActiveHours * 3_600_000;
  const ownerWrote = fromAccount.find((m) => new Date(m.createdAt).getTime() >= since && m.text && !fromAutomation(m.text, ctx.config));
  // ownerSilent: the inbox sweep saw the person waiting past ownerReplyHours with no answer from the owner.
  if (ownerWrote && !payload.ownerSilent) {
    audit(ctx.db, "worker", "inbound_left_to_owner", username, { mid: payload.mid, ownerText: ownerWrote.text.slice(0, 120) });
    // The conversation is the owner's, so the AI stays out; but he hears that the person wrote, or the message waits unseen.
    raiseException(ctx.db, "human_review", `@${username} escreveu numa conversa que você está levando à mão`, { payload: { mid: payload.mid } });
    return null;
  }

  const upsert = upsertDiscoveredLead(ctx.db, "customers", { username, fullName: profile.name, followers: profile.followerCount, source: "inbound_dm", sourceDetail: "respondeu no direct" });
  if (upsert.status === "do_not_contact" || upsert.status === "blocked") return null;
  let lead = upsert.lead;
  if (lead.channelState !== "browser_contact_pending" || lead.contactedAt) {
    // An existing lead the match by id missed: link it and let the normal flow handle it as it is.
    linkIgUserId(ctx.db, lead.id, payload.senderId);
    return getLead(ctx.db, lead.id);
  }
  linkIgUserId(ctx.db, lead.id, payload.senderId);
  // The thread so far, so the AI answers in context: the other automation's message and what the person said before.
  for (const m of thread) {
    if (!m.id || m.id === payload.mid || !m.text) continue;
    const outbound = m.fromId !== payload.senderId && m.fromUsername !== username;
    insertMessage(ctx.db, { leadId: lead.id, direction: outbound ? "outbound" : "inbound", channel: "api", text: m.text, status: outbound ? "sent" : "received", externalId: m.id, sentAt: m.createdAt });
  }
  lead = movePipeline(ctx.db, lead, "qualified", "webhook", "wrote in the direct");
  lead = movePipeline(ctx.db, lead, "contacted", "webhook", "conversation adopted from the inbox");
  lead = moveChannel(ctx.db, lead, "browser_contact_sent", "webhook", "conversation adopted from the inbox");
  lead = moveChannel(ctx.db, lead, "waiting_inbound_reply", "webhook");
  updateLeadFields(ctx.db, lead.id, { contactedAt: thread[0]?.createdAt ?? payload.timestamp, tags: JSON.stringify([...new Set([...(JSON.parse(lead.tags) as string[]), "inbound_dm"])]) });
  recordLeadEvent(ctx.db, lead.id, "conversation_adopted", "webhook", { mid: payload.mid, history: thread.length });
  return getLead(ctx.db, lead.id);
}

/**
 * The account sent a message (Instagram echoes every one). Ours or another automation's: nothing to do. Anything else
 * is the owner writing by hand: the AI leaves that conversation to him, and its pending replies are cancelled.
 */
export const checkEcho: JobHandler = async (job, ctx) => {
  const echo = parsePayload<{ mid: string; recipientId: string; text: string; timestamp: string }>(job);
  const lead = getLeadByIgUserId(ctx.db, echo.recipientId);
  if (!lead) return done("not a lead");
  if (getMessageByExternalId(ctx.db, echo.mid)) return done("ours");
  const ours = listMessages(ctx.db, lead.id).some((m) => m.direction === "outbound" && same(m.text, echo.text));
  if (ours) return done("ours");
  if (fromAutomation(echo.text, ctx.config)) return done("another automation");

  insertMessage(ctx.db, { leadId: lead.id, direction: "outbound", channel: "api", text: echo.text, status: "sent", externalId: echo.mid, sentAt: echo.timestamp });
  // He answered: whatever was waiting for him in this conversation is done.
  resolveWaitingFor(ctx.db, lead.id);
  // A conversation the system had closed counts too: if the person answers him, it stays his, not the AI's.
  if (["api_active", "api_eligible", "api_window_closed", "waiting_inbound_reply", "completed"].includes(lead.channelState)) {
    moveChannel(ctx.db, lead, "human_review_required", "operator", "the owner wrote by hand");
    updateLeadFields(ctx.db, lead.id, { nextAction: "Conversa com você (você respondeu à mão)", nextActionAt: null });
  }
  const cancelled = cancelPendingJobs(ctx.db, "send_api_reply", lead.id, ctx.now()) + cancelPendingJobs(ctx.db, "follow_up", lead.id, ctx.now());
  recordLeadEvent(ctx.db, lead.id, "owner_took_over", "operator", { text: echo.text.slice(0, 200), cancelled });
  return done(`the owner wrote to @${lead.username}; the AI leaves the conversation`);
};
