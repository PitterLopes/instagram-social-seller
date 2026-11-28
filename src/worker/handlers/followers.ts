import { and, eq, inArray, isNull } from "drizzle-orm";
import { messages } from "@/db/schema";
import { enqueue, parsePayload } from "@/db/queries/jobs";
import { getLead, getLeadByUsername, insertMessage, isDoNotContact, lastBrowserDmSentAt, moveChannel, movePipeline, updateLeadFields, updateMessage, upsertDiscoveredLead } from "@/db/queries/leads";
import { audit, raiseException, recordLeadEvent } from "@/db/queries/events";
import { getSetting, setSetting } from "@/db/queries/settings";
import { decideSend } from "@/features/campaigns/limits";
import { checkClaims } from "@/features/conversations/claims-guard";
import { fillOpening, firstNameOf } from "@/features/experiments/opening-texts";
import { withBrowserLock } from "@/integrations/browser/lock";
import { BrowserUnavailableError, InstagramRestrictionError } from "@/integrations/browser/types";
import { addSeconds } from "@/lib/time";
import type { WorkerContext } from "../context";
import { isBrowserPaused, isSystemPaused, noteSendFailure, pauseBrowser, tripOnDuplicate, tripOnRestriction } from "../safety";
import { allowanceToday, limitConfig, sentToday } from "./first-dm";
import { done, postpone, type JobHandler } from "./types";

/** How many of the newest followers each check reads: the list opens with about a dozen, newest first. */
const FOLLOWERS_PER_CHECK = 25;
/** The followers already seen, so a follower is welcomed once. Kept to the newest few thousand. */
const SEEN_KEY = "followers.seen";
const SEEN_CAP = 3000;
const INLINE_WAIT_MAX_SECONDS = 45;

/** The usernames that already have a conversation in the account's inbox (another automation's DM, the owner's own). */
async function inboxPartners(ctx: WorkerContext): Promise<Set<string> | null> {
  const graph = ctx.graph();
  if (!graph) return null;
  try {
    return await graph.conversationPartners();
  } catch (error) {
    ctx.log.warn("could not read the inbox conversations", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/**
 * Reads the account's newest followers and queues one welcome DM for each newcomer. The first run only records who
 * already follows (they are not newcomers). Whoever already has a conversation in the inbox, is do-not-contact or is
 * already a lead in contact gets nothing.
 */
export const checkFollowers: JobHandler = async (job, ctx) => {
  const cfg = ctx.config.followers;
  if (!cfg?.enabled) return done("welcome DMs are off in business.json");
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(ctx.now(), 10 * 60), "system paused");
  if (isBrowserPaused(ctx.db)) return postpone(addSeconds(ctx.now(), 15 * 60), "browser queue paused");

  let followers: Array<{ username: string; fullName: string | null }>;
  try {
    followers = await withBrowserLock(async () => {
      const browser = ctx.browser();
      await browser.connect();
      return browser.recentFollowers(ctx.config.company.instagramHandle, FOLLOWERS_PER_CHECK, job.id);
    });
  } catch (error) {
    if (error instanceof BrowserUnavailableError) {
      pauseBrowser(ctx.db, error.message);
      return postpone(addSeconds(ctx.now(), 15 * 60), error.message);
    }
    if (error instanceof InstagramRestrictionError) {
      tripOnRestriction(ctx.db, `${error.message}${error.detail ? ` — ${error.detail}` : ""}`);
      return done("restriction; system paused");
    }
    throw error;
  }
  if (followers.length === 0) return done("the followers list came back empty");

  const seen = getSetting<string[] | null>(ctx.db, SEEN_KEY, null);
  if (seen === null) {
    setSetting(ctx.db, SEEN_KEY, followers.map((f) => f.username));
    audit(ctx.db, "worker", "followers_baseline", null, { count: followers.length });
    return done(`baseline: ${followers.length} current followers recorded, none welcomed`);
  }
  const known = new Set(seen);
  // The list is newest first, and it loads a different number of rows each time: only who comes before the first
  // known follower is new. Someone further down that was not in the last read is an old follower the list did not
  // reach before, never a newcomer. No known follower in the read at all: nothing can be told apart, nobody is welcomed.
  const firstKnown = followers.findIndex((f) => known.has(f.username));
  const newcomers = firstKnown === -1 ? [] : followers.slice(0, firstKnown);
  if (firstKnown === -1) audit(ctx.db, "worker", "followers_unanchored", null, { read: followers.length });
  setSetting(ctx.db, SEEN_KEY, [...followers.map((f) => f.username), ...seen.filter((u) => !followers.some((f) => f.username === u))].slice(0, SEEN_CAP));
  if (newcomers.length === 0) return done("no new followers");

  const partners = await inboxPartners(ctx);
  let queued = 0;
  const skipped: string[] = [];
  // Oldest newcomer first, so the welcome order follows the follow order.
  for (const follower of [...newcomers].reverse()) {
    if (partners?.has(follower.username)) {
      skipped.push(`${follower.username} (conversa já aberta)`);
      continue;
    }
    if (isDoNotContact(ctx.db, follower.username)) {
      skipped.push(`${follower.username} (não contatar)`);
      continue;
    }
    const existing = getLeadByUsername(ctx.db, follower.username);
    if (existing && (existing.contactedAt || existing.channelState !== "browser_contact_pending")) {
      skipped.push(`${follower.username} (já em contato)`);
      continue;
    }
    const upsert = upsertDiscoveredLead(ctx.db, "customers", { username: follower.username, fullName: follower.fullName, source: "new_follower", sourceDetail: `começou a seguir ${ctx.config.company.instagramHandle}` });
    if (upsert.status === "do_not_contact" || upsert.status === "blocked") continue;
    const lead = upsert.lead;
    recordLeadEvent(ctx.db, lead.id, "new_follower", "browser", { fullName: follower.fullName });
    if (enqueue(ctx.db, "welcome_follower", { leadId: lead.id }, { idempotencyKey: `welcome:${follower.username}`, leadId: lead.id, maxAttempts: 3 })) queued += 1;
  }
  audit(ctx.db, "worker", "followers_checked", null, { newcomers: newcomers.map((f) => f.username), queued, skipped, inboxRead: partners !== null });
  return done(`${newcomers.length} new follower(s): ${queued} welcome DM(s) queued${skipped.length ? `; skipped ${skipped.join(", ")}` : ""}`);
};

/** The welcome DM: the owner's approved text, sent by the browser within the day's quota, hours and spacing. */
export const welcomeFollower: JobHandler = async (job, ctx) => {
  const { leadId } = parsePayload<{ leadId: string }>(job);
  const cfg = ctx.config.followers;
  if (!cfg?.enabled) return done("welcome DMs are off in business.json");
  const now = ctx.now();
  const lead = getLead(ctx.db, leadId);
  if (!lead) return done("lead no longer exists");
  if (lead.contactedAt || lead.channelState !== "browser_contact_pending" || !["discovered", "qualified"].includes(lead.pipelineState)) return done(`not eligible (${lead.pipelineState}/${lead.channelState})`);
  if (isDoNotContact(ctx.db, lead.username)) return done("do not contact");
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(now, 10 * 60), "system paused");
  if (isBrowserPaused(ctx.db)) return postpone(addSeconds(now, 15 * 60), "browser queue paused");

  const config = limitConfig(ctx);
  const last = lastBrowserDmSentAt(ctx.db);
  const decision = decideSend({ config, sentToday: sentToday(ctx, now), allowanceToday: allowanceToday(ctx, now), lastSentAt: last ? new Date(last) : null, now }, ctx.random);
  if (!decision.ok) return postpone(decision.retryAt, decision.reason);
  if (decision.waitSeconds > INLINE_WAIT_MAX_SECONDS) return postpone(addSeconds(now, decision.waitSeconds), `spacing ${decision.waitSeconds}s`);

  // Someone may have written (or been written to) since the check: the inbox is read again right before.
  const partners = await inboxPartners(ctx);
  if (partners?.has(lead.username)) {
    moveChannel(ctx.db, lead, "completed", "worker", "already has a conversation in the inbox");
    return done("already has a conversation; no welcome");
  }

  const text = fillOpening(cfg.dm, firstNameOf(lead), ctx.config);
  const guard = checkClaims(text, ctx.config);
  if (!guard.ok) {
    moveChannel(ctx.db, lead, "human_review_required", "worker", "welcome text refused by the claims guard");
    raiseException(ctx.db, "claims_guard", `O texto de boas-vindas foi recusado pelo verificador: ${guard.violations.join(", ")}`, { leadId: lead.id });
    return done("welcome text refused");
  }

  const dryRun = !ctx.sendEnabled();
  if (decision.waitSeconds > 0) await ctx.sleep(decision.waitSeconds * 1000);
  ctx.db.update(messages).set({ dedupeKey: null }).where(and(eq(messages.dedupeKey, `first_dm:${lead.id}`), inArray(messages.status, ["planned", "failed", "dry_run"]), isNull(messages.sentAt))).run();
  const row = insertMessage(ctx.db, { leadId: lead.id, direction: "outbound", channel: "browser", text, status: "planned", dedupeKey: `first_dm:${lead.id}` });
  if (!row) {
    tripOnDuplicate(ctx.db, `first DM for @${lead.username} already exists`);
    return done("duplicate blocked");
  }

  try {
    const outcome = await withBrowserLock(async () => {
      const browser = ctx.browser();
      await browser.connect();
      return browser.sendDirectMessage(lead.username, text, { dryRun, jobId: job.id, random: ctx.random, followFirst: false });
    });
    if (outcome.status === "sent") {
      updateMessage(ctx.db, row.id, { status: "sent", sentAt: outcome.sentAt });
      let current = lead.pipelineState === "discovered" ? movePipeline(ctx.db, lead, "qualified", "worker", "new follower") : lead;
      current = movePipeline(ctx.db, current, "contacted", "browser", "welcome DM sent");
      current = moveChannel(ctx.db, current, "browser_contact_sent", "browser");
      moveChannel(ctx.db, current, "waiting_inbound_reply", "browser");
      updateLeadFields(ctx.db, lead.id, { contactedAt: outcome.sentAt, nextAction: "Aguardar resposta", nextActionAt: null, tags: JSON.stringify([...new Set([...(JSON.parse(lead.tags) as string[]), "new_follower"])]) });
      recordLeadEvent(ctx.db, lead.id, "welcome_dm_sent", "browser", { text, sentAt: outcome.sentAt });
      return done("sent");
    }
    if (outcome.status === "dry_run") {
      updateMessage(ctx.db, row.id, { status: "dry_run" });
      updateLeadFields(ctx.db, lead.id, { tags: JSON.stringify([...new Set([...(JSON.parse(lead.tags) as string[]), "dry_run", "new_follower"])]) });
      // A simulated welcome must never turn into a real one later by surprise.
      moveChannel(ctx.db, lead, "human_review_required", "worker", "welcome simulated");
      recordLeadEvent(ctx.db, lead.id, "welcome_dm_dry_run", "browser", { text, typedChars: outcome.typedChars });
      return done("dry-run");
    }
    updateMessage(ctx.db, row.id, { status: "failed", error: outcome.error });
    ctx.db.update(messages).set({ dedupeKey: null }).where(and(eq(messages.id, row.id), isNull(messages.sentAt))).run();
    moveChannel(ctx.db, lead, "human_review_required", "worker", outcome.error);
    raiseException(ctx.db, "send_failed", `A boas-vindas para @${lead.username} não saiu (detalhe técnico: ${outcome.error})`, { leadId: lead.id, jobId: job.id, payload: { ...outcome.artifacts, text } });
    noteSendFailure(ctx.db, now);
    return done("failed; escalated");
  } catch (error: unknown) {
    updateMessage(ctx.db, row.id, { status: "failed", error: error instanceof Error ? error.message : String(error) });
    if (error instanceof BrowserUnavailableError) {
      pauseBrowser(ctx.db, error.message);
      ctx.db.delete(messages).where(and(eq(messages.id, row.id), isNull(messages.sentAt))).run();
      return postpone(addSeconds(now, 15 * 60), error.message);
    }
    if (error instanceof InstagramRestrictionError) {
      tripOnRestriction(ctx.db, `${error.message}${error.detail ? ` — ${error.detail}` : ""}`);
      moveChannel(ctx.db, lead, "human_review_required", "worker", "restriction during send");
      return done("restriction; system paused");
    }
    throw error;
  }
};
