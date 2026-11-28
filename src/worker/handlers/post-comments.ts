import { and, eq, gte, inArray } from "drizzle-orm";
import { auditLog, jobs } from "@/db/schema";
import { enqueue, parsePayload } from "@/db/queries/jobs";
import { audit, raiseException } from "@/db/queries/events";
import { getSetting, setSetting } from "@/db/queries/settings";
import { checkClaims } from "@/features/conversations/claims-guard";
import { withBrowserLock } from "@/integrations/browser/lock";
import { BrowserUnavailableError, InstagramRestrictionError, type PostCandidate } from "@/integrations/browser/types";
import { POST_COMMENT_SCHEMA, postCommentPrompt } from "@/integrations/openrouter/prompts";
import { BudgetExceededError } from "@/integrations/openrouter/client";
import { postedAtFromUrl } from "@/lib/ids";
import { addSeconds, isWithinOperatingHours, isoDateInZone, nextOperatingInstant, startOfDayInZone } from "@/lib/time";
import type { WorkerContext } from "../context";
import { isBrowserPaused, isSystemPaused, pauseBrowser, tripOnRestriction } from "../safety";
import { limitConfig } from "./first-dm";
import { done, postpone, type JobHandler } from "./types";

const AUTHORS_KEY = "postComments.authors";
const MAX_COMMENT = 200;
/** The comment never sells: no product, no link, no call to the profile or the direct. Checked in code, not left to the model. */
/** Politics and elections are never commented on, whatever the model thinks of the caption. */
const POLITICAL = /(#?\belei[çc][õo]es\b|#?\belei[çc][ãa]o\b|#?\bpol[íi]tica\b|#?\bpol[íi]tico\b|\bpartido\b|\bvoto\b|\bvotar\b|\bcandidat[oa]\b|\bbolsonaro\b|\blula\b|\bdireita\b|\besquerda\b|\bstf\b|\bcongresso\b|\bsenado\b|\bprefeit[oa]\b|\bgovernador\b|\bpresidente\b)/i;
const SELLING = /\b(app|apps|aplicativo|teleprompter|prompter|scriptroom|link|bio|direct|dm|inbox|meu perfil|no perfil|me segue|me siga|segue a gente|confere l[áa]|d[áa] uma olhada|me chama|baixa|baixe|gr[áa]tis|promo[cç][ãa]o)\b/i;

type CommentJob = { url: string; kind: "post" | "reel"; author: string | null; query: string; viral?: boolean; comments?: number | null };

function commentsToday(ctx: WorkerContext): number {
  const start = startOfDayInZone(ctx.now(), ctx.env.OPERATING_TIMEZONE).toISOString();
  return ctx.db.select().from(auditLog).where(and(eq(auditLog.action, "post_comment"), gte(auditLog.createdAt, start))).all().length;
}

/** Viral comments posted (or rehearsed) today. */
function viralToday(ctx: WorkerContext): number {
  const start = startOfDayInZone(ctx.now(), ctx.env.OPERATING_TIMEZONE).toISOString();
  return ctx.db.select().from(auditLog).where(and(eq(auditLog.action, "post_comment"), gte(auditLog.createdAt, start))).all().filter((r) => {
    try {
      return Boolean((JSON.parse(String(r.details ?? "{}")) as { viral?: boolean }).viral);
    } catch {
      return false;
    }
  }).length;
}

function recentAuthors(ctx: WorkerContext, cooldownDays: number): Record<string, string> {
  const all = getSetting<Record<string, string>>(ctx.db, AUTHORS_KEY, {});
  const cutoff = ctx.now().getTime() - cooldownDays * 86_400_000;
  return Object.fromEntries(Object.entries(all).filter(([, at]) => new Date(at).getTime() >= cutoff));
}

/** Once a day: search the audience's hashtags, pick a few recent posts with a conversation, and spread the comments over the day. */
export const planPostComments: JobHandler = async (job, ctx) => {
  const cfg = ctx.config.postComments;
  if (!cfg?.enabled) return done("post comments are off in business.json");
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(ctx.now(), 10 * 60), "system paused");
  if (isBrowserPaused(ctx.db)) return postpone(addSeconds(ctx.now(), 15 * 60), "browser queue paused");
  const pending = ctx.db.select().from(jobs).where(and(eq(jobs.type, "comment_on_post"), inArray(jobs.status, ["pending", "running"]))).all().length;
  const room = cfg.perDay - commentsToday(ctx) - pending;
  if (room <= 0) return done("today's comments are already planned");

  const viral = cfg.viral?.enabled ? cfg.viral : null;
  const baseTags = cfg.hashtags.length > 0 ? cfg.hashtags : ctx.config.icp.hashtags;
  // Viral hashtags (big creators of the audience's subjects) go first in the rotation when the viral mode is on.
  const hashtags = viral ? [...new Set([...viral.hashtags, ...baseTags])] : baseTags;
  if (hashtags.length === 0) return done("no hashtags in business.json");
  const dayNumber = Math.floor(startOfDayInZone(ctx.now(), ctx.env.OPERATING_TIMEZONE).getTime() / 86_400_000);
  // queriesPerDay is the most searches a day may use: the next hashtag is searched only while the room is not filled.
  const queries = Array.from({ length: Math.min(cfg.queriesPerDay, hashtags.length) }, (_, i) => `#${hashtags[(dayNumber * cfg.queriesPerDay + i) % hashtags.length]}`);
  const searched: string[] = [];
  const authors = recentAuthors(ctx, cfg.authorCooldownDays);
  const own = ctx.config.company.instagramHandle.replace(/^@/, "").toLowerCase();

  const picked: Array<PostCandidate & { query: string; viral?: boolean }> = [];
  const viralRoom = viral ? Math.min(viral.perDay - viralToday(ctx), room) : 0;
  const isFresh = (url: string, days: number) => {
    const postedAt = postedAtFromUrl(url, ctx.now());
    return !postedAt || ctx.now().getTime() - postedAt.getTime() <= days * 86_400_000;
  };
  for (const query of queries) {
    if (searched.length > 0) await ctx.sleep(20_000 + Math.floor(ctx.random() * 40_000));
    searched.push(query);
    let posts: PostCandidate[];
    try {
      posts = await withBrowserLock(async () => {
        const browser = ctx.browser();
        await browser.connect();
        return browser.searchPosts(query, 12, job.id);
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
    for (const post of posts) {
      if (!post.author || post.author === own || authors[post.author] || picked.some((p) => p.author === post.author || p.url === post.url)) continue;
      // A fresh video with a big conversation: a viral slot, if one is left today.
      if (viral && viralRoom > 0 && picked.filter((p) => p.viral).length < viralRoom * 2 && (post.comments ?? 0) >= viral.minComments && isFresh(post.url, viral.maxPostAgeDays)) {
        picked.push({ ...post, query, viral: true });
        continue;
      }
      const comments = post.comments ?? 0;
      if (comments < cfg.minComments || comments > cfg.maxComments) continue;
      // The search shows the most popular posts, many of them months old: the link carries the date, so old ones never reach the queue.
      const postedAt = postedAtFromUrl(post.url, ctx.now());
      if (postedAt && ctx.now().getTime() - postedAt.getTime() > cfg.maxPostAgeDays * 86_400_000) continue;
      picked.push({ ...post, query });
      // Some posts still fail on reading (unreadable, already commented): plan three times the room; the daily cap stops at perDay.
      if (picked.length >= room * 3) break;
    }
    if (picked.length >= room * 3) break;
  }

  // Spread over the day: the first soon, the next ones at least minGapMinutes apart, with a random extra.
  let at = ctx.now();
  let queued = 0;
  for (const post of picked) {
    at = addSeconds(at, (queued === 0 ? 5 : cfg.minGapMinutes) * 60 + Math.floor(ctx.random() * 30 * 60));
    if (enqueue(ctx.db, "comment_on_post", { url: post.url, kind: post.kind, author: post.author, query: post.query, viral: post.viral ?? false, comments: post.comments } satisfies CommentJob, { idempotencyKey: `post_comment:${post.url}`, maxAttempts: 2, runAt: at })) queued += 1;
  }
  audit(ctx.db, "worker", "post_comments_planned", searched.join(" "), { queued, picked: picked.map((p) => `${p.author} ${p.url}`) });
  return done(`${queued} comment(s) planned from ${searched.join(", ")}`);
};

/** One comment: read the post, let the model write it for that post, check it, type it (or, in rehearsal, type and clear). */
export const commentOnPost: JobHandler = async (job, ctx) => {
  const cfg = ctx.config.postComments;
  if (!cfg?.enabled) return done("post comments are off in business.json");
  const target = parsePayload<CommentJob>(job);
  const now = ctx.now();
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(now, 10 * 60), "system paused");
  if (isBrowserPaused(ctx.db)) return postpone(addSeconds(now, 15 * 60), "browser queue paused");
  const limits = limitConfig(ctx);
  if (!isWithinOperatingHours(now, limits.operatingHours, limits.timeZone)) return postpone(nextOperatingInstant(now, limits.operatingHours, limits.timeZone), "outside hours");
  if (commentsToday(ctx) >= cfg.perDay) return postpone(addSeconds(startOfDayInZone(now, ctx.env.OPERATING_TIMEZONE), 86_400 + 9 * 3600), "daily comment cap");

  const record = (outcome: string, extra: Record<string, unknown> = {}) => audit(ctx.db, "worker", outcome === "posted" || outcome === "dry_run" ? "post_comment" : "post_comment_skipped", target.url, { outcome, author: target.author, query: target.query, viral: target.viral ?? false, day: isoDateInZone(now, ctx.env.OPERATING_TIMEZONE), ...extra });

  try {
    const post = await withBrowserLock(async () => {
      const browser = ctx.browser();
      await browser.connect();
      return browser.readPostForComment(target.url, target.kind, job.id);
    });
    if (!post) return (record("unreadable"), done("post could not be read"));
    if (post.alreadyCommented) return (record("already_commented"), done("already commented there"));
    if (POLITICAL.test(post.caption)) return (record("political"), done("political subject; not commented"));
    const maxAge = target.viral && cfg.viral ? cfg.viral.maxPostAgeDays : cfg.maxPostAgeDays;
    if (post.postedAt && now.getTime() - new Date(post.postedAt).getTime() > maxAge * 86_400_000) return (record("too_old"), done("post too old"));

    let text = "";
    let violations: string[] = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const prompt = postCommentPrompt({ author: post.author ?? target.author, caption: post.caption, kind: post.kind, viral: target.viral, comments: target.comments }, ctx.config, attempt > 0 ? violations : undefined);
      const result = await ctx.ai().call<{ skip: boolean; reason: string; comment: string }>({ purpose: "post_comment", tier: "main", system: prompt.system, user: prompt.user, schema: POST_COMMENT_SCHEMA, maxTokens: 600, temperature: 0.7 });
      if (result.json.skip) return (record("model_skipped", { reason: result.json.reason }), done(`skipped by the model: ${result.json.reason}`));
      text = result.json.comment.trim();
      const guard = checkClaims(text, ctx.config);
      violations = [...(guard.ok ? [] : guard.violations), ...(SELLING.test(text) ? ["sells_or_points_to_profile"] : []), ...(text.length > MAX_COMMENT ? ["too_long"] : []), ...(/[#@]|https?:\/\//.test(text) ? ["hashtag_mention_or_link"] : []), ...((text.match(/\p{Extended_Pictographic}/gu) ?? []).length > 1 ? ["more_than_one_emoji"] : []), ...(text ? [] : ["empty"])];
      if (violations.length === 0) break;
    }
    if (violations.length > 0) return (record("refused", { violations, text }), done(`comment refused: ${violations.join(", ")}`));

    const dryRun = !ctx.env.POST_COMMENTS_ENABLED || !ctx.sendEnabled();
    if (dryRun) {
      // Rehearsal never touches someone else's comment box: the comment is written and recorded for the owner to read.
      record("dry_run", { text, caption: post.caption.slice(0, 200) });
      const author = post.author ?? target.author;
      if (author) setSetting(ctx.db, AUTHORS_KEY, { ...recentAuthors(ctx, cfg.authorCooldownDays), [author]: now.toISOString() });
      return done(`rehearsed (written, not typed) on @${author}: ${text}`);
    }
    const outcome = await withBrowserLock(async () => {
      const browser = ctx.browser();
      await browser.connect();
      return browser.commentOnPost(target.url, text, { dryRun, jobId: job.id, random: ctx.random });
    });
    if (outcome.status === "failed") {
      record("failed", { error: outcome.error, text });
      raiseException(ctx.db, "post_comment_failed", `Comentário em ${target.url} falhou: ${outcome.error}`, { jobId: job.id, payload: { ...outcome.artifacts, text } });
      return done(`failed: ${outcome.error}`);
    }
    record(outcome.status, { text, caption: post.caption.slice(0, 200) });
    const author = post.author ?? target.author;
    if (author) setSetting(ctx.db, AUTHORS_KEY, { ...recentAuthors(ctx, cfg.authorCooldownDays), [author]: now.toISOString() });
    return done(`${outcome.status === "posted" ? "posted" : "rehearsed (typed and cleared)"} on @${author}: ${text}`);
  } catch (error) {
    if (error instanceof BudgetExceededError) return postpone(addSeconds(now, 60 * 60), "AI budget reached");
    if (error instanceof BrowserUnavailableError) {
      pauseBrowser(ctx.db, error.message);
      return postpone(addSeconds(now, 15 * 60), error.message);
    }
    if (error instanceof InstagramRestrictionError) {
      tripOnRestriction(ctx.db, `${error.message}${error.detail ? ` — ${error.detail}` : ""}`);
      return done("restriction; system paused");
    }
    throw error;
  }
};
