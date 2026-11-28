import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { buildContext, TEST_CONFIG, type CannedAi } from "./helpers";
import { commentOnPost, planPostComments } from "@/worker/handlers/post-comments";
import { setSetting } from "@/db/queries/settings";
import { auditLog, jobs, type Job } from "@/db/schema";
import type { BusinessConfig } from "@/lib/config";

const URL = "https://www.instagram.com/reel/abc/";
const CONFIG: BusinessConfig = {
  ...TEST_CONFIG,
  company: { ...TEST_CONFIG.company, instagramHandle: "@pitter.inst" },
  icp: { ...TEST_CONFIG.icp, hashtags: ["dicasjuridicas"] },
  postComments: { enabled: true, hashtags: [], perDay: 5, queriesPerDay: 1, maxPostAgeDays: 14, minComments: 2, maxComments: 300, authorCooldownDays: 30, minGapMinutes: 40 },
};
const GOOD = "Muito bom o exemplo da pensão que atrasa dois meses. Você costuma ver mais pai ou mãe pedindo revisão?";

function job(type: Job["type"], payload: Record<string, unknown> = {}): Job {
  const now = new Date().toISOString();
  return { id: `job-${Math.random()}`, type, payload: JSON.stringify(payload), status: "running", runAt: now, attempts: 1, maxAttempts: 2, lastError: null, lockedAt: now, lockedBy: "t", idempotencyKey: null, leadId: null, finishedAt: null, createdAt: now, updatedAt: now };
}

function setup(ai: CannedAi, options: { live?: boolean } = {}) {
  const built = buildContext({
    config: CONFIG,
    ai,
    env: { POST_COMMENTS_ENABLED: options.live ?? false, BROWSER_SEND_ENABLED: true } as never,
    browser: {
      posts: { [URL]: { author: "dra.carla.familia", caption: "Pensão atrasada há dois meses: o que fazer? Neste reel explico o passo a passo da execução de alimentos." } },
      profiles: [
        { username: "dra.carla.familia", exists: true, isPrivate: false, fullName: "Carla", bio: "advogada de família", keywords: ["dicasjuridicas"] },
        { username: "dr.gigante", exists: true, isPrivate: false, fullName: "Gigante", bio: "advogado", keywords: ["dicasjuridicas"] },
      ] as never,
      viralComments: { "dra.carla.familia": 12, "dr.gigante": 5000 },
    },
  });
  setSetting(built.db, "browser.sendEnabled", true);
  return built;
}
const target = { url: URL, kind: "reel", author: "dra.carla.familia", query: "#dicasjuridicas" };

describe("comments on the audience's posts", () => {
  it("in rehearsal, the comment is written for the post and recorded for review, never typed", async () => {
    const { ctx, db, browser } = setup({ postComment: { comment: GOOD } });
    const result = await commentOnPost(job("comment_on_post", target), ctx);
    expect(result).toMatchObject({ kind: "done", note: expect.stringContaining("rehearsed") });
    expect(browser.comments).toHaveLength(0);
    const row = db.select().from(auditLog).where(eq(auditLog.action, "post_comment")).get()!;
    expect(JSON.parse(row.details!)).toMatchObject({ outcome: "dry_run", text: GOOD });
  });

  it("with both switches on, it is published", async () => {
    const { ctx, browser } = setup({ postComment: { comment: GOOD } }, { live: true });
    await commentOnPost(job("comment_on_post", target), ctx);
    expect(browser.comments[0]!.dryRun).toBe(false);
  });

  it("a comment that sells or points to the profile is never typed", async () => {
    const { ctx, browser } = setup({ postComment: { comment: "Ótima dica! Uso um app de teleprompter pra gravar, dá uma olhada no meu perfil." } });
    const result = await commentOnPost(job("comment_on_post", target), ctx);
    expect(result).toMatchObject({ note: expect.stringContaining("sells_or_points_to_profile") });
    expect(browser.comments).toHaveLength(0);
  });

  it("when the model sees nothing specific to say, it skips", async () => {
    const { ctx, browser } = setup({ postComment: { skip: true, reason: "legenda curta" } });
    await commentOnPost(job("comment_on_post", target), ctx);
    expect(browser.comments).toHaveLength(0);
  });

  it("the plan picks posts with a conversation, not giants, and never the same author twice in the cooldown", async () => {
    const { ctx, db } = setup({});
    await planPostComments(job("plan_post_comments"), ctx);
    const planned = db.select().from(jobs).where(eq(jobs.type, "comment_on_post")).all().map((j) => JSON.parse(j.payload).author);
    expect(planned).toEqual(["dra.carla.familia"]);
    setSetting(db, "postComments.authors", { "dra.carla.familia": new Date().toISOString() });
    db.delete(jobs).run();
    await planPostComments(job("plan_post_comments"), ctx);
    expect(db.select().from(jobs).where(eq(jobs.type, "comment_on_post")).all()).toHaveLength(0);
  });
});

describe("the date in a post's link", () => {
  it("reads when a post was published from its shortcode, and ignores links that are not real", async () => {
    const { postedAtFromUrl } = await import("@/lib/ids");
    const now = new Date("2026-11-15T15:00:00Z");
    expect(postedAtFromUrl("https://www.instagram.com/p/DesJIH5hQPt/", now)?.toISOString().slice(0, 10)).toBe("2026-10-19");
    expect(postedAtFromUrl("https://www.instagram.com/reel/C9KnTkpuOGt/", now)?.toISOString().slice(0, 10)).toBe("2024-07-08");
    expect(postedAtFromUrl("https://www.instagram.com/p/fake-dra.carla/", now)).toBeNull();
    expect(postedAtFromUrl("https://www.instagram.com/reel/abc/", now)).toBeNull();
  });
});

describe("comments on viral videos", () => {
  it("the viral prompt asks for a comment that starts a thread, never for a follow or the profile", async () => {
    const { postCommentPrompt } = await import("@/integrations/openrouter/prompts");
    const viral = postCommentPrompt({ author: "x", caption: "Como falar bem em público", kind: "reel", viral: true, comments: 900 }, TEST_CONFIG);
    expect(viral.system).toContain("viralizou");
    expect(viral.system).toContain("pergunta aberta");
    expect(viral.system).toContain("Não peça para seguir");
    expect(viral.user).toContain("900 comentários");
    expect(postCommentPrompt({ author: "x", caption: "c", kind: "reel" }, TEST_CONFIG).system).not.toContain("viralizou");
  });
});

describe("what the comments never touch", () => {
  it("a post about elections or politics is skipped before the model is asked", async () => {
    const calls: Array<{ purpose: string; body: Record<string, unknown> }> = [];
    const built = buildContext({
      config: CONFIG,
      aiCalls: calls,
      ai: { postComment: { comment: GOOD } },
      env: { POST_COMMENTS_ENABLED: true, BROWSER_SEND_ENABLED: true } as never,
      browser: { posts: { [URL]: { author: "dra.carla.familia", caption: "Pessoas inteligentes caladas. #comunicação #oratória #eleições" } } },
    });
    setSetting(built.db, "browser.sendEnabled", true);
    const result = await commentOnPost(job("comment_on_post", { ...target, viral: true, comments: 600 }), built.ctx);
    expect(result).toMatchObject({ kind: "done", note: expect.stringContaining("political") });
    expect(calls.filter((c) => c.purpose === "post_comment")).toHaveLength(0);
    expect(built.browser.comments).toHaveLength(0);
  });

  it("the viral prompt forbids describing a video it only knows by the caption", async () => {
    const { postCommentPrompt } = await import("@/integrations/openrouter/prompts");
    expect(postCommentPrompt({ author: "x", caption: "5 minutos que mudam", kind: "reel", viral: true, comments: 900 }, TEST_CONFIG).system).toContain("só leu a LEGENDA");
  });
});
