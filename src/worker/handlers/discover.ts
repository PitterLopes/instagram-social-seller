import { recordLeadEvent } from "@/db/queries/events";
import { getSetting } from "@/db/queries/settings";
import type { ProfileCandidate } from "@/integrations/browser/types";
import { parsePayload, enqueue } from "@/db/queries/jobs";
import { upsertDiscoveredLead } from "@/db/queries/leads";
import { audit } from "@/db/queries/events";
import { withBrowserLock } from "@/integrations/browser/lock";
import { BrowserUnavailableError, InstagramRestrictionError } from "@/integrations/browser/types";
import type { Funnel } from "@/features/leads/states";
import { addSeconds } from "@/lib/time";
import { isBrowserPaused, pauseBrowser, tripOnRestriction } from "../safety";
import { done, postpone, type JobHandler } from "./types";

/** `warm`: the query is on the product's own subject, so whoever comments on its posts already knows what the product is. */
export type DiscoverPayload = { funnel: Funnel; query: string; limit: number; warm?: boolean };

/** A query that is the link of a post or reel asks for its commenters instead of a keyword search. */
export function isPostUrl(query: string): boolean {
  return /^https?:\/\/(www\.)?instagram\.com\/(p|reel|reels)\/[A-Za-z0-9_-]+\/?/.test(query.trim());
}

/** Finds candidate profiles for a query (a hashtag, a word, or the link of a post whose commenters are wanted) and registers them once. Enrichment and scoring are separate jobs. */
export const discoverProfiles: JobHandler = async (job, ctx) => {
  const payload = parsePayload<DiscoverPayload>(job);
  if (isBrowserPaused(ctx.db)) return postpone(addSeconds(ctx.now(), 15 * 60), "browser queue paused");
  try {
    let viralPosts = 0;
    const candidates = await withBrowserLock(async () => {
      const browser = ctx.browser();
      await browser.connect();
      if (!(await browser.isLoggedIn())) throw new InstagramRestrictionError("operator session is not logged in");
      const likeComments = ctx.env.BROWSER_SEND_ENABLED && getSetting<boolean>(ctx.db, "browser.sendEnabled", false);
      if (isPostUrl(payload.query)) {
        const commenters = await browser.commentersOf(payload.query, payload.limit, job.id, { likeComments, likeLimit: payload.warm ? ctx.env.WARM_LIKES_PER_POST : undefined });
        return payload.warm ? commenters.map((c) => ({ ...c, source: "teleprompter_comments" as const })) : commenters;
      }
      if (payload.warm) {
        // The authors of posts about the subject sell it or compete with it; the audience is who answers them (2026-10-17).
        const posts = await browser.searchPosts(payload.query, payload.limit, job.id);
        const lent = posts
          .filter((p) => (p.comments ?? 0) >= ctx.env.WARM_MIN_COMMENTS)
          .sort((a, b) => (b.comments ?? 0) - (a.comments ?? 0))
          .slice(0, ctx.env.WARM_POSTS_PER_QUERY);
        const warmSeen = new Set<string>();
        const warmOut: ProfileCandidate[] = [];
        for (const post of lent) {
          const commenters = await browser.commentersOf(post.url, ctx.env.WARM_COMMENTERS_PER_POST, job.id, { likeComments, likeLimit: ctx.env.WARM_LIKES_PER_POST });
          viralPosts += 1;
          for (const c of commenters) {
            if (warmSeen.has(c.username) || c.username === post.author) continue;
            warmSeen.add(c.username);
            warmOut.push({ ...c, source: "teleprompter_comments", sourceDetail: `comentou em post de teleprompter: ${post.url} (${payload.query}, ${post.comments} comentários)` });
          }
        }
        return warmOut;
      }
      // A keyword search is a grid of posts about the subject. Their authors already make content on it; and the
      // posts that drew a crowd lend their commenters, who just showed interest in the subject (2026-10-14).
      const posts = await browser.searchPosts(payload.query, payload.limit, job.id);
      const seen = new Set<string>();
      const out: ProfileCandidate[] = [];
      for (const post of posts) {
        if (!post.author || seen.has(post.author)) continue;
        seen.add(post.author);
        out.push({ username: post.author, sourceDetail: payload.query, source: "search" });
      }
      const viral = posts
        .filter((p) => (p.comments ?? 0) >= ctx.env.VIRAL_MIN_COMMENTS)
        .sort((a, b) => (b.comments ?? 0) - (a.comments ?? 0))
        .slice(0, ctx.env.VIRAL_POSTS_PER_QUERY);
      for (const post of viral) {
        const commenters = await browser.commentersOf(post.url, ctx.env.COMMENTERS_PER_VIRAL_POST, job.id, { likeComments });
        viralPosts += 1;
        for (const c of commenters) {
          if (seen.has(c.username)) continue;
          seen.add(c.username);
          out.push({ ...c, source: "comments", sourceDetail: `comentários de ${post.url} (${payload.query}, ${post.comments} comentários)` });
        }
      }
      return out;
    });
    // An empty grid is almost always Instagram being slow, not a term without posts: try the query once more later.
    if (candidates.length === 0) {
      const alreadyRetried = job.idempotencyKey?.endsWith(":retry") ?? false;
      const queued = alreadyRetried ? null : enqueue(ctx.db, "discover_profiles", payload, { idempotencyKey: `${job.idempotencyKey ?? `discover:${payload.query}`}:retry`, runAt: addSeconds(ctx.now(), 30 * 60), maxAttempts: 2 });
      audit(ctx.db, "worker", "discovery_empty", payload.query, { retryQueued: Boolean(queued) });
      return done(queued ? "no posts in the grid; one retry queued for 30 min from now" : "no posts in the grid");
    }
    let created = 0;
    let duplicates = 0;
    let refused = 0;
    for (const candidate of candidates) {
      const result = upsertDiscoveredLead(ctx.db, payload.funnel, {
        username: candidate.username,
        fullName: candidate.fullName ?? null,
        source: candidate.source ?? (isPostUrl(payload.query) ? "comments" : "search"),
        sourceDetail: candidate.sourceDetail,
      });
      if (result.status === "created") {
        created += 1;
        if (candidate.likedComment) recordLeadEvent(ctx.db, result.lead.id, "comment_liked", "worker", { source: candidate.sourceDetail });
        enqueue(ctx.db, "enrich_and_score", { leadId: result.lead.id }, { idempotencyKey: `enrich:${result.lead.id}`, leadId: result.lead.id });
      } else if (result.status === "duplicate") duplicates += 1;
      else refused += 1;
    }
    const fromComments = candidates.filter((c) => c.source === "comments" || c.source === "teleprompter_comments").length;
    audit(ctx.db, "worker", "discovery_run", payload.query, { candidates: candidates.length, created, duplicates, refused, viralPosts, fromComments, warm: Boolean(payload.warm) });
    return done(`${created} new, ${duplicates} known, ${refused} refused${viralPosts > 0 ? `; ${fromComments} from the comments of ${viralPosts} viral post(s)` : ""}`);
  } catch (error: unknown) {
    if (error instanceof BrowserUnavailableError) {
      pauseBrowser(ctx.db, error.message);
      return postpone(addSeconds(ctx.now(), 15 * 60), error.message);
    }
    if (error instanceof InstagramRestrictionError) {
      tripOnRestriction(ctx.db, `${error.message}${error.detail ? ` — ${error.detail}` : ""}`);
      return postpone(addSeconds(ctx.now(), 60 * 60), error.message);
    }
    throw error;
  }
};
