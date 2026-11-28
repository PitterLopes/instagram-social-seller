import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { buildContext, fakeGraph, TEST_CONFIG, type GraphCall } from "./helpers";
import { checkFollowers, welcomeFollower } from "@/worker/handlers/followers";
import { scheduleTick } from "@/worker/scheduler";
import { getLeadByUsername, listMessages } from "@/db/queries/leads";
import { setSetting } from "@/db/queries/settings";
import { jobs, type Job } from "@/db/schema";
import type { BusinessConfig } from "@/lib/config";

const CONFIG: BusinessConfig = {
  ...TEST_CONFIG,
  company: { ...TEST_CONFIG.company, instagramHandle: "@pitter.inst" },
  followers: { enabled: true, dm: "Oi, {nome}! Vi que você começou a me seguir, valeu 🙏 Você grava vídeo para o seu trabalho?" },
};

function job(type: Job["type"], payload: Record<string, unknown> = {}): Job {
  const now = new Date().toISOString();
  return { id: `job-${Math.random()}`, type, payload: JSON.stringify(payload), status: "running", runAt: now, attempts: 1, maxAttempts: 3, lastError: null, lockedAt: now, lockedBy: "t", idempotencyKey: null, leadId: null, finishedAt: null, createdAt: now, updatedAt: now };
}

function setup(options: { followers: Array<{ username: string; fullName?: string }>; inbox?: string[]; live?: boolean; env?: Record<string, unknown> }) {
  const calls: GraphCall[] = [];
  const built = buildContext({ config: CONFIG, browser: { followers: options.followers }, graph: fakeGraph(calls, undefined, undefined, options.inbox ?? []), env: { BROWSER_SEND_ENABLED: options.live ?? true, MIN_SECONDS_BETWEEN_DMS: 10, MAX_SECONDS_BETWEEN_DMS: 10, ...options.env } as never });
  setSetting(built.db, "browser.sendEnabled", options.live ?? true);
  return built;
}

const welcomeJobs = (db: ReturnType<typeof setup>["db"]) => db.select().from(jobs).where(eq(jobs.type, "welcome_follower")).all();

describe("welcome DMs to new followers", () => {
  it("the first check only records who already follows", async () => {
    const { ctx, db } = setup({ followers: [{ username: "ana.dentista", fullName: "Ana Souza" }, { username: "joao" }] });
    const result = await checkFollowers(job("check_followers"), ctx);
    expect(result).toMatchObject({ kind: "done", note: expect.stringContaining("baseline") });
    expect(welcomeJobs(db)).toHaveLength(0);
  });

  it("a newcomer gets one welcome DM with the first name, sent by the browser", async () => {
    const { ctx, db, browser } = setup({ followers: [{ username: "ana.dentista", fullName: "Ana Souza" }, { username: "joao" }] });
    setSetting(db, "followers.seen", ["joao"]);
    await checkFollowers(job("check_followers"), ctx);
    const queued = welcomeJobs(db);
    expect(queued).toHaveLength(1);
    const result = await welcomeFollower(job("welcome_follower", JSON.parse(queued[0]!.payload)), ctx);
    expect(result).toMatchObject({ kind: "done", note: "sent" });
    expect(browser.sent).toHaveLength(1);
    expect(browser.sent[0]).toMatchObject({ username: "ana.dentista", dryRun: false });
    expect(browser.sent[0]!.text.startsWith("Oi, Ana! Vi que você começou a me seguir")).toBe(true);
    expect(browser.followed).toHaveLength(0);
    const lead = getLeadByUsername(db, "ana.dentista")!;
    expect([lead.pipelineState, lead.channelState]).toEqual(["contacted", "waiting_inbound_reply"]);
    // The next check sees nobody new: one welcome per person.
    await checkFollowers(job("check_followers"), ctx);
    expect(welcomeJobs(db)).toHaveLength(1);
  });

  it("an old follower the last read did not reach is never taken for a newcomer", async () => {
    const { ctx, db } = setup({ followers: [{ username: "nova" }, { username: "joao" }, { username: "antigo.que.nao.carregou" }] });
    setSetting(db, "followers.seen", ["joao"]);
    await checkFollowers(job("check_followers"), ctx);
    expect(welcomeJobs(db).map((j) => JSON.parse(j.payload).leadId)).toHaveLength(1);
    expect(getLeadByUsername(db, "antigo.que.nao.carregou")).toBeNull();
  });

  it("whoever already has a conversation in the inbox (another automation, the owner) gets nothing", async () => {
    const { ctx, db } = setup({ followers: [{ username: "seguidora.teste" }, { username: "joao" }], inbox: ["seguidora.teste"] });
    setSetting(db, "followers.seen", ["joao"]);
    const result = await checkFollowers(job("check_followers"), ctx);
    expect(result).toMatchObject({ note: expect.stringContaining("conversa já aberta") });
    expect(welcomeJobs(db)).toHaveLength(0);
  });

  it("with real sending off, the DM is typed and cleared, and the lead never gets a real one later by surprise", async () => {
    const { ctx, db, browser } = setup({ followers: [{ username: "ana.dentista", fullName: "Ana Souza" }, { username: "joao" }], live: false });
    setSetting(db, "followers.seen", ["joao"]);
    await checkFollowers(job("check_followers"), ctx);
    await welcomeFollower(job("welcome_follower", JSON.parse(welcomeJobs(db)[0]!.payload)), ctx);
    expect(browser.sent[0]!.dryRun).toBe(true);
    const lead = getLeadByUsername(db, "ana.dentista")!;
    expect(lead.channelState).toBe("human_review_required");
    expect(listMessages(db, lead.id).map((m) => m.status)).toEqual(["dry_run"]);
  });

  it("with cold outreach off, the scheduler only reads followers: no searches, no first DMs to strangers", () => {
    const { ctx, db } = setup({ followers: [], env: { COLD_OUTREACH_ENABLED: false } });
    scheduleTick(ctx);
    const types = db.select().from(jobs).all().map((j) => j.type);
    expect(types).toContain("check_followers");
    expect(types).not.toContain("discover_profiles");
    expect(types).not.toContain("send_first_dm");
  });
});
