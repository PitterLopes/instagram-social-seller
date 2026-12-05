import { and, desc, eq, gte, inArray } from "drizzle-orm";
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
import { addSeconds, isWithinOperatingHours, isoDateInZone, minutesOfDayInZone, nextOperatingInstant, parseOperatingHours, startOfDayInZone } from "@/lib/time";
import { findFfmpeg, watchPost } from "@/features/conversations/media";
import type { WorkerContext } from "../context";
import { isBrowserPaused, isSystemPaused, pauseBrowser, tripOnRestriction } from "../safety";
import { limitConfig } from "./first-dm";
import { done, postpone, type JobHandler } from "./types";

const AUTHORS_KEY = "postComments.authors";
const MAX_COMMENT = 160;
/** The comment never sells: no product, no link, no call to the profile or the direct. Checked in code, not left to the model. */
/** Politics and elections are never commented on, whatever the model thinks of the caption. */
const POLITICAL = /(#?\belei[çc][õo]es\b|#?\belei[çc][ãa]o\b|#?\bpol[íi]tica\b|#?\bpol[íi]tico\b|\bpartido\b|\bvoto\b|\bvotar\b|\bcandidat[oa]\b|\bbolsonaro\b|\blula\b|\bdireita\b|\besquerda\b|\bstf\b|\bcongresso\b|\bsenado\b|\bprefeit[oa]\b|\bgovernador\b|\bpresidente\b)/i;
const SELLING = /\b(app|apps|aplicativo|teleprompter|prompter|scriptroom|link|bio|direct|dm|inbox|meu perfil|no perfil|me segue|me siga|segue a gente|confere l[áa]|d[áa] uma olhada|me chama|baixa|baixe|gr[áa]tis|promo[cç][ãa]o)\b/i;

type CommentJob = { url: string; kind: "post" | "reel"; author: string | null; query: string; viral?: boolean; light?: boolean; comments?: number | null };

/** The account's latest comments, newest first: the next one must not sound like them. */
function recentComments(ctx: WorkerContext, n: number): string[] {
  return ctx.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "post_comment"))
    .orderBy(desc(auditLog.createdAt))
    .limit(n)
    .all()
    .map((r) => {
      try {
        return String((JSON.parse(String(r.details ?? "{}")) as { text?: string }).text ?? "");
      } catch {
        return "";
      }
    })
    .filter(Boolean);
}

const endingEmoji = (text: string) => /(\p{Extended_Pictographic})\uFE0F?\s*$/u.exec(text.trim())?.[1] ?? null;
const openingOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).slice(0, 2).join(" ");

/**
 * What a comment must not be, beyond the claims and the selling: one of the business's tics, a question when the last
 * ones already asked, or the same opening as a recent one (seen in December 2026: 42% of the comments began "Rapaz,").
 */
export function styleViolations(text: string, avoid: string[], recent: string[], allowQuestion: boolean): string[] {
  const lower = text.toLowerCase();
  const tic = avoid.find((a) => lower.includes(a.toLowerCase()));
  const opening = openingOf(text);
  return [
    ...(tic ? [`uses "${tic}"`] : []),
    ...(!allowQuestion && /\?\s*\p{Extended_Pictographic}?\s*$/u.test(text.trim()) ? ["ends with a question again"] : []),
    ...(endingEmoji(text) && recent.length >= 2 && recent.slice(0, 2).every((r) => endingEmoji(r) === endingEmoji(text)) ? [`ends with ${endingEmoji(text)} like the last two`] : []),
    ...(opening && recent.slice(0, 5).some((r) => openingOf(r) === opening) ? ["same opening as a recent comment"] : []),
  ];
}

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

const RESERVE_KEY = "postComments.reserve";
const TOPUP_KEY = "postComments.topups";
/** Extra searches a day when the reserve runs dry: each one is a search Instagram counts. */
const MAX_TOPUPS = 3;
/** Posts tried in one comment slot before giving the slot up: a skipped post is replaced at once, not lost. */
const TRIES_PER_SLOT = 4;

type Reserve = { day: string; items: CommentJob[] };

function today(ctx: WorkerContext): string {
  return isoDateInZone(ctx.now(), ctx.env.OPERATING_TIMEZONE);
}

function readReserve(ctx: WorkerContext): CommentJob[] {
  const r = getSetting<Reserve | null>(ctx.db, RESERVE_KEY, null);
  return r && r.day === today(ctx) ? r.items : [];
}

function writeReserve(ctx: WorkerContext, items: CommentJob[]): void {
  setSetting(ctx.db, RESERVE_KEY, { day: today(ctx), items } satisfies Reserve);
}

/** Humor comments posted (or rehearsed) today. */
function lightToday(ctx: WorkerContext): number {
  const start = startOfDayInZone(ctx.now(), ctx.env.OPERATING_TIMEZONE).toISOString();
  return ctx.db.select().from(auditLog).where(and(eq(auditLog.action, "post_comment"), gte(auditLog.createdAt, start))).all().filter((r) => {
    try {
      return Boolean((JSON.parse(String(r.details ?? "{}")) as { light?: boolean }).light);
    } catch {
      return false;
    }
  }).length;
}

function pendingComments(ctx: WorkerContext): number {
  return ctx.db.select().from(jobs).where(and(eq(jobs.type, "comment_on_post"), inArray(jobs.status, ["pending", "running"]))).all().length;
}

/** Minutes between comments so the day's room fits before the end of the operating hours (never under 12, never over minGapMinutes). */
function gapMinutes(ctx: WorkerContext, room: number, minGap: number): number {
  const limits = limitConfig(ctx);
  const { end } = parseOperatingHours(limits.operatingHours);
  const left = end - 30 - minutesOfDayInZone(ctx.now(), limits.timeZone);
  if (room <= 0 || left <= 0) return minGap;
  return Math.max(12, Math.min(minGap, Math.floor(left / room)));
}

/**
 * Once a day (and again when the day's reserve runs dry): search the audience's hashtags, pick recent posts with a
 * conversation, queue as many as the day still needs spread over the hours left, and keep the rest in reserve. A
 * comment slot whose post does not work takes the next one from the reserve, so the day reaches perDay.
 */
export const planPostComments: JobHandler = async (job, ctx) => {
  const cfg = ctx.config.postComments;
  if (!cfg?.enabled) return done("post comments are off in business.json");
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(ctx.now(), 10 * 60), "system paused");
  if (isBrowserPaused(ctx.db)) return postpone(addSeconds(ctx.now(), 15 * 60), "browser queue paused");
  const topup = Number((parsePayload<{ topup?: number }>(job).topup ?? 0)) || 0;
  const pending = pendingComments(ctx);
  const room = cfg.perDay - commentsToday(ctx) - pending;
  if (room <= 0 && topup === 0) return done("today's comments are already planned");

  const viral = cfg.viral?.enabled ? cfg.viral : null;
  const light = cfg.light && cfg.light.hashtags.length > 0 ? cfg.light : null;
  const baseTags = cfg.hashtags.length > 0 ? cfg.hashtags : ctx.config.icp.hashtags;
  // Viral hashtags (big creators of the audience's subjects) go first in the rotation when the viral mode is on.
  const hashtags = viral ? [...new Set([...viral.hashtags, ...baseTags])] : baseTags;
  if (hashtags.length === 0) return done("no hashtags in business.json");
  const dayNumber = Math.floor(startOfDayInZone(ctx.now(), ctx.env.OPERATING_TIMEZONE).getTime() / 86_400_000);
  // queriesPerDay searches, rotating through the list; a top-up takes the next ones in the rotation.
  const n = Math.min(cfg.queriesPerDay, hashtags.length);
  const queries = Array.from({ length: n }, (_, i) => ({ query: `#${hashtags[(dayNumber * n + topup * n + i) % hashtags.length]}`, light: false }));
  const lightRoom = light ? Math.max(0, light.perDay - lightToday(ctx)) : 0;
  if (light && lightRoom > 0 && topup === 0) queries.push({ query: `#${light.hashtags[dayNumber % light.hashtags.length]}`, light: true });
  const searched: string[] = [];
  const authors = recentAuthors(ctx, cfg.authorCooldownDays);
  const own = ctx.config.company.instagramHandle.replace(/^@/, "").toLowerCase();
  const reserve = readReserve(ctx);

  const picked: CommentJob[] = [];
  const viralRoom = viral ? Math.min(viral.perDay - viralToday(ctx), Math.max(room, 1)) : 0;
  const want = Math.max(room, 1) * 3;
  const isFresh = (url: string, days: number) => {
    const postedAt = postedAtFromUrl(url, ctx.now());
    return !postedAt || ctx.now().getTime() - postedAt.getTime() <= days * 86_400_000;
  };
  for (const { query, light: isLight } of queries) {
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
    let lightPicked = 0;
    for (const post of posts) {
      if (!post.author || post.author === own || authors[post.author]) continue;
      if ([...picked, ...reserve].some((p) => p.author === post.author || p.url === post.url)) continue;
      const base = { url: post.url, kind: post.kind, author: post.author, query, comments: post.comments };
      if (isLight) {
        if (lightPicked >= lightRoom * 2 || !isFresh(post.url, cfg.maxPostAgeDays)) continue;
        picked.push({ ...base, light: true });
        lightPicked += 1;
        continue;
      }
      // A fresh video with a big conversation: a viral slot, if one is left today.
      if (viral && viralRoom > 0 && picked.filter((p) => p.viral).length < viralRoom * 2 && (post.comments ?? 0) >= viral.minComments && isFresh(post.url, viral.maxPostAgeDays)) {
        picked.push({ ...base, viral: true });
        continue;
      }
      const comments = post.comments ?? 0;
      if (comments < cfg.minComments || comments > cfg.maxComments) continue;
      // The search shows the most popular posts, many of them months old: the link carries the date, so old ones never reach the queue.
      if (!isFresh(post.url, cfg.maxPostAgeDays)) continue;
      picked.push(base);
    }
    if (picked.filter((p) => !p.light).length >= want) break;
  }

  // Humor never takes more than its share; the rest of the slots go to the audience's posts, viral first.
  const ordered = [...picked.filter((p) => p.viral), ...picked.filter((p) => !p.viral && !p.light)];
  const lights = picked.filter((p) => p.light);
  const toQueue: CommentJob[] = [];
  const slots = Math.max(room, 0);
  const lightSlots = Math.min(lightRoom, lights.length, Math.max(1, Math.floor(slots / 5)));
  // Interleave: a humor post now and then, never two in a row.
  for (let i = 0, l = 0, o = 0; toQueue.length < slots && (o < ordered.length || l < lightSlots); i += 1) {
    if (l < lightSlots && i % 5 === 2) toQueue.push(lights[l++]!);
    else if (o < ordered.length) toQueue.push(ordered[o++]!);
    else if (l < lightSlots) toQueue.push(lights[l++]!);
  }
  const queuedUrls = new Set(toQueue.map((p) => p.url));
  writeReserve(ctx, [...reserve, ...picked.filter((p) => !queuedUrls.has(p.url) && (!p.light || lightRoom > lightSlots))]);

  // Spread over the hours left: the first soon, the next ones apart, with a random extra.
  const gap = gapMinutes(ctx, toQueue.length, cfg.minGapMinutes);
  const latest = ctx.db.select().from(jobs).where(and(eq(jobs.type, "comment_on_post"), inArray(jobs.status, ["pending", "running"]))).all().map((j) => j.runAt).sort().at(-1);
  let at = latest && new Date(latest) > ctx.now() ? new Date(latest) : ctx.now();
  let queued = 0;
  for (const post of toQueue) {
    at = addSeconds(at, (queued === 0 && !latest ? 5 : gap) * 60 + Math.floor(ctx.random() * gap * 0.3 * 60));
    if (enqueue(ctx.db, "comment_on_post", post satisfies CommentJob, { idempotencyKey: `post_comment:${post.url}`, maxAttempts: 2, runAt: at })) queued += 1;
  }
  audit(ctx.db, "worker", "post_comments_planned", searched.join(" "), { queued, reserve: readReserve(ctx).length, topup, gapMinutes: gap, picked: picked.map((p) => `${p.author} ${p.url}`) });
  return done(`${queued} comment(s) planned from ${searched.join(", ")}; ${readReserve(ctx).length} in reserve`);
};

/** The reserve ran dry and the day still needs comments: one more search, a few times a day at most. */
function askForMore(ctx: WorkerContext): boolean {
  const cfg = ctx.config.postComments!;
  if (commentsToday(ctx) + pendingComments(ctx) >= cfg.perDay) return false;
  const state = getSetting<{ day: string; n: number }>(ctx.db, TOPUP_KEY, { day: "", n: 0 });
  const n = state.day === today(ctx) ? state.n : 0;
  if (n >= MAX_TOPUPS) return false;
  const queued = enqueue(ctx.db, "plan_post_comments", { topup: n + 1 }, { idempotencyKey: `postcomments:${today(ctx)}:topup:${n + 1}`, maxAttempts: 2 });
  if (queued) setSetting(ctx.db, TOPUP_KEY, { day: today(ctx), n: n + 1 });
  return Boolean(queued);
}

type SlotResult = { posted: boolean; note: string };

/**
 * One comment slot: read the post, watch it (the video transcribed, or the picture read), let the model write the
 * comment for it, check it, type it. A post that does not work (skipped, unreadable, already commented) is replaced
 * by the next one in the day's reserve, in the same slot.
 */
export const commentOnPost: JobHandler = async (job, ctx) => {
  const cfg = ctx.config.postComments;
  if (!cfg?.enabled) return done("post comments are off in business.json");
  const first = parsePayload<CommentJob>(job);
  const now = ctx.now();
  if (isSystemPaused(ctx.db)) return postpone(addSeconds(now, 10 * 60), "system paused");
  if (isBrowserPaused(ctx.db)) return postpone(addSeconds(now, 15 * 60), "browser queue paused");
  const limits = limitConfig(ctx);
  if (!isWithinOperatingHours(now, limits.operatingHours, limits.timeZone)) return postpone(nextOperatingInstant(now, limits.operatingHours, limits.timeZone), "outside hours");
  if (commentsToday(ctx) >= cfg.perDay) return postpone(addSeconds(startOfDayInZone(now, ctx.env.OPERATING_TIMEZONE), 86_400 + 9 * 3600), "daily comment cap");

  try {
    const notes: string[] = [];
    let target: CommentJob | undefined = first;
    for (let attempt = 0; target && attempt < TRIES_PER_SLOT; attempt += 1) {
      if (attempt > 0) await ctx.sleep(15_000 + Math.floor(ctx.random() * 25_000));
      const result = await commentOnce(job.id, target, ctx);
      notes.push(result.note);
      if (result.posted) return done(notes.join(" | "));
      // The next post in reserve; humor only while today's humor share is not used up.
      const reserve = readReserve(ctx);
      const lightFull = !cfg.light || lightToday(ctx) >= cfg.light.perDay;
      const index = reserve.findIndex((p) => !p.light || !lightFull);
      target = index >= 0 ? reserve.splice(index, 1)[0] : undefined;
      writeReserve(ctx, reserve);
    }
    const more = askForMore(ctx);
    return done(`${notes.join(" | ")}${more ? " | reserve empty; searching for more posts" : ""}`);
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

async function commentOnce(jobId: string, target: CommentJob, ctx: WorkerContext): Promise<SlotResult> {
  const cfg = ctx.config.postComments!;
  const now = ctx.now();
  const record = (outcome: string, extra: Record<string, unknown> = {}) => audit(ctx.db, "worker", outcome === "posted" || outcome === "dry_run" ? "post_comment" : "post_comment_skipped", target.url, { outcome, author: target.author, query: target.query, viral: target.viral ?? false, light: target.light ?? false, day: isoDateInZone(now, ctx.env.OPERATING_TIMEZONE), ...extra });
  const post = await withBrowserLock(async () => {
    const browser = ctx.browser();
    await browser.connect();
    return browser.readPostForComment(target.url, target.kind, jobId, { topComment: Boolean(target.viral) });
  });
  if (!post) return (record("unreadable"), { posted: false, note: `${target.url}: unreadable` });
  if (post.alreadyCommented) return (record("already_commented"), { posted: false, note: `${target.url}: already commented` });
  if (POLITICAL.test(post.caption)) return (record("political"), { posted: false, note: `${target.url}: political` });
  const maxAge = target.viral && cfg.viral ? cfg.viral.maxPostAgeDays : cfg.maxPostAgeDays;
  if (post.postedAt && now.getTime() - new Date(post.postedAt).getTime() > maxAge * 86_400_000) return (record("too_old"), { posted: false, note: `${target.url}: too old` });

  // Watch the post before writing: the video transcribed and described, or the picture read. Without it, the caption alone.
  const seen = post.videoUrl || post.imageUrl ? await watchPost({ videoUrl: post.videoUrl, imageUrl: post.imageUrl, caption: post.caption }, { ai: ctx.ai(), maxBytes: ctx.env.MEDIA_MAX_MB * 1024 * 1024, ffmpegPath: findFfmpeg(ctx.env.FFMPEG_PATH) }) : null;
  if (seen && POLITICAL.test(seen)) return (record("political", { seen: seen.slice(0, 300) }), { posted: false, note: `${target.url}: political (seen)` });

  let text = "";
  let violations: string[] = [];
  const recent = recentComments(ctx, 6);
  // At most one comment in three ends with a question: a string of questions to authors reads as engagement bait.
  const allowQuestion = !recent.slice(0, 2).some((r) => /\?\s*\p{Extended_Pictographic}?\s*$/u.test(r.trim()));
  const replyTo = target.viral && post.topComment ? post.topComment : null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const prompt = postCommentPrompt({ author: post.author ?? target.author, caption: post.caption, kind: post.kind, viral: target.viral, comments: target.comments, seen, light: target.light, topComment: replyTo }, ctx.config, attempt > 0 ? violations : undefined, { allowQuestion, recent });
    const result = await ctx.ai().call<{ skip: boolean; reason: string; comment: string }>({ purpose: "post_comment", tier: "main", system: prompt.system, user: prompt.user, schema: POST_COMMENT_SCHEMA, maxTokens: 900, temperature: 0.7 });
    if (result.json.skip) return (record("model_skipped", { reason: result.json.reason, watched: Boolean(seen) }), { posted: false, note: `${target.url}: skipped (${result.json.reason})` });
    text = result.json.comment.trim();
    const guard = checkClaims(text, ctx.config);
    violations = [...(guard.ok ? [] : guard.violations), ...(SELLING.test(text) ? ["sells_or_points_to_profile"] : []), ...(text.length > MAX_COMMENT ? ["too_long"] : []), ...(/[#@]|https?:\/\//.test(text) ? ["hashtag_mention_or_link"] : []), ...((text.match(/\p{Extended_Pictographic}/gu) ?? []).length > 1 ? ["more_than_one_emoji"] : []), ...(text ? [] : ["empty"]), ...styleViolations(text, cfg.avoid ?? [], recent, allowQuestion)];
    if (violations.length === 0) break;
  }
  if (violations.length > 0) return (record("refused", { violations, text }), { posted: false, note: `${target.url}: refused (${violations.join(", ")})` });

  const author = post.author ?? target.author;
  const dryRun = !ctx.env.POST_COMMENTS_ENABLED || !ctx.sendEnabled();
  if (dryRun) {
    // Rehearsal never touches someone else's comment box: the comment is written and recorded for the owner to read.
    record("dry_run", { text, caption: post.caption.slice(0, 200), seen: seen?.slice(0, 400) ?? null, ...(replyTo ? { replyTo: replyTo.username } : {}) });
    if (author) setSetting(ctx.db, AUTHORS_KEY, { ...recentAuthors(ctx, cfg.authorCooldownDays), [author]: now.toISOString() });
    return { posted: true, note: `rehearsed (written, not typed) on @${author}: ${text}` };
  }
  const outcome = await withBrowserLock(async () => {
    const browser = ctx.browser();
    await browser.connect();
    return browser.commentOnPost(target.url, text, { dryRun, jobId, random: ctx.random, ...(replyTo ? { replyTo: { username: replyTo.username, text: replyTo.text } } : {}) });
  });
  if (outcome.status === "failed") {
    record("failed", { error: outcome.error, text });
    raiseException(ctx.db, "post_comment_failed", `Comentário em ${target.url} falhou: ${outcome.error}`, { jobId, payload: { ...outcome.artifacts, text } });
    return { posted: false, note: `${target.url}: failed (${outcome.error})` };
  }
  record(outcome.status, { text, caption: post.caption.slice(0, 200), seen: seen?.slice(0, 400) ?? null, ...(replyTo ? { replyTo: replyTo.username, replyToLikes: replyTo.likes } : {}) });
  if (author) setSetting(ctx.db, AUTHORS_KEY, { ...recentAuthors(ctx, cfg.authorCooldownDays), [author]: now.toISOString() });
  return { posted: true, note: `${outcome.status === "posted" ? "posted" : "rehearsed (typed and cleared)"} on @${author}: ${text}` };
}
