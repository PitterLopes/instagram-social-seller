import { enqueue } from "@/db/queries/jobs";
import { countQualifiedWaiting, leadsWithDueFollowUp, nextLeadsToContact } from "@/db/queries/leads";
import { getSetting } from "@/db/queries/settings";
import { isWithinOperatingHours, isoDateInZone, nextOperatingInstant, startOfDayInZone } from "@/lib/time";
import type { WorkerContext } from "./context";
import { allowanceToday, limitConfig, sentToday } from "./handlers/first-dm";
import { isBrowserPaused, isSystemPaused } from "./safety";

export const DISCOVERY_PER_QUERY = 12;

/**
 * Turns configuration into due jobs. Idempotency keys carry the operator's date, so a tick can run every
 * few seconds without duplicating anything. Nothing is scheduled while the system is paused.
 */
export function scheduleTick(ctx: WorkerContext): { scheduled: number } {
  const now = ctx.now();
  const day = isoDateInZone(now, ctx.env.OPERATING_TIMEZONE);
  let scheduled = 0;
  const bump = (id: string | null) => {
    if (id) scheduled += 1;
  };

  bump(enqueue(ctx.db, "daily_backup", {}, { idempotencyKey: `backup:${day}`, maxAttempts: 2 }));
  bump(enqueue(ctx.db, "review_experiments", {}, { idempotencyKey: `review:${day}`, maxAttempts: 2 }));
  if (ctx.config.tutorials) bump(enqueue(ctx.db, "refresh_tutorials", {}, { idempotencyKey: `tutorials:${day}`, maxAttempts: 2 }));

  if (isSystemPaused(ctx.db)) return { scheduled };

  // The inbox is read every ten minutes, day and night: a message Meta never announced still gets its answer.
  if (ctx.graph()) {
    const minutes = Math.floor((now.getTime() - startOfDayInZone(now, ctx.env.OPERATING_TIMEZONE).getTime()) / 60_000);
    bump(enqueue(ctx.db, "sweep_inbox", {}, { idempotencyKey: `sweep:${day}:${Math.floor(minutes / 10)}`, maxAttempts: 1 }));
  }

  for (const lead of leadsWithDueFollowUp(ctx.db, now)) {
    bump(enqueue(ctx.db, "follow_up", { leadId: lead.id }, { idempotencyKey: `followup:${lead.id}:${lead.nextActionAt}`, leadId: lead.id, maxAttempts: 2 }));
  }

  if (isBrowserPaused(ctx.db)) return { scheduled };

  // Discover only what can be contacted: a backlog of qualified leads is days of DMs already, and every search is
  // a dozen page loads Instagram counts against the session. A few queries a day, rotating through the list.
  // New followers are read every two hours of the operating day; each newcomer gets one welcome DM.
  if (ctx.config.followers?.enabled) {
    const limits = limitConfig(ctx);
    if (isWithinOperatingHours(now, limits.operatingHours, limits.timeZone)) {
      const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: ctx.env.OPERATING_TIMEZONE, hour: "2-digit", hourCycle: "h23" }).formatToParts(now).find((p) => p.type === "hour")?.value ?? "0");
      bump(enqueue(ctx.db, "check_followers", {}, { idempotencyKey: `followers:${day}:${Math.floor(hour / 2)}`, maxAttempts: 2 }));
    }
  }

  // Comments on the audience's posts: planned once a day, inside the operating hours.
  if (ctx.config.postComments?.enabled) {
    const limits = limitConfig(ctx);
    if (isWithinOperatingHours(now, limits.operatingHours, limits.timeZone)) bump(enqueue(ctx.db, "plan_post_comments", {}, { idempotencyKey: `postcomments:${day}`, maxAttempts: 2 }));
  }

  // Cold prospecting can be off while the browser still welcomes followers.
  if (!ctx.env.COLD_OUTREACH_ENABLED) return { scheduled };

  const discoveryEnabled = getSetting<boolean>(ctx.db, "discovery.enabled", true);
  // The product's own subject comes first and has its own backlog: the cold queue (profiles that merely look like the
  // audience) being full must not stop the search for people who already commented on teleprompter posts.
  const warmAll = ctx.config.icp.warmQueries;
  let warmSlots = 0;
  if (discoveryEnabled && warmAll.length > 0 && ctx.env.WARM_QUERIES_PER_DAY > 0 && countQualifiedWaiting(ctx.db, "customers", "teleprompter_comments") < ctx.env.WARM_BACKLOG_TARGET) {
    const config = limitConfig(ctx);
    const firstSlot = nextOperatingInstant(now, config.operatingHours, config.timeZone);
    const perDay = Math.min(ctx.env.WARM_QUERIES_PER_DAY, warmAll.length);
    const dayNumber = Math.floor(startOfDayInZone(now, ctx.env.OPERATING_TIMEZONE).getTime() / 86_400_000);
    for (let i = 0; i < perDay; i += 1) {
      const query = warmAll[(dayNumber * perDay + i) % warmAll.length]!;
      const runAt = new Date(firstSlot.getTime() + i * 20 * 60_000);
      bump(enqueue(ctx.db, "discover_profiles", { funnel: "customers", query, limit: DISCOVERY_PER_QUERY, warm: true }, { idempotencyKey: `discover:warm:${query}:${day}`, runAt, maxAttempts: 2 }));
    }
    warmSlots = perDay;
  }
  const backlog = countQualifiedWaiting(ctx.db, "customers");
  if (discoveryEnabled && backlog < ctx.env.DISCOVERY_BACKLOG_TARGET && ctx.env.DISCOVERY_QUERIES_PER_DAY > 0) {
    const config = limitConfig(ctx);
    const firstSlot = nextOperatingInstant(now, config.operatingHours, config.timeZone);
    const all = [...ctx.config.icp.hashtags.map((h) => `#${h}`), ...(ctx.config.icp.searchKeywords ? ctx.config.icp.keywords : [])];
    const perDay = Math.min(ctx.env.DISCOVERY_QUERIES_PER_DAY, all.length);
    const dayNumber = Math.floor(startOfDayInZone(now, ctx.env.OPERATING_TIMEZONE).getTime() / 86_400_000);
    const queries = Array.from({ length: perDay }, (_, i) => all[(dayNumber * perDay + i) % all.length]!);
    queries.forEach((query, index) => {
      const runAt = new Date(firstSlot.getTime() + (warmSlots + index) * 20 * 60_000);
      bump(enqueue(ctx.db, "discover_profiles", { funnel: "customers", query, limit: DISCOVERY_PER_QUERY }, { idempotencyKey: `discover:${query}:${day}`, runAt, maxAttempts: 2 }));
    });
  }

  const remaining = Math.max(allowanceToday(ctx, now) - sentToday(ctx, now), 0);
  if (remaining > 0) {
    // Leads already simulated wait for the real switch; once sending is on, they are first in line.
    const sending = ctx.sendEnabled();
    for (const lead of nextLeadsToContact(ctx.db, "customers", remaining).filter((l) => sending || !(JSON.parse(l.tags) as string[]).includes("dry_run"))) {
      // The key carries the lead's last state change: a lead returned to the queue after a failure gets a new job;
      // an untouched lead never gets two.
      bump(enqueue(ctx.db, "send_first_dm", { leadId: lead.id }, { idempotencyKey: `first_dm:${lead.id}:${lead.updatedAt}`, leadId: lead.id, maxAttempts: 3 }));
    }
  }
  return { scheduled };
}
