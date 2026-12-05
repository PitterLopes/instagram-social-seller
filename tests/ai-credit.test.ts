import { describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { fakeGraph, testEnv, TEST_CONFIG } from "./helpers";
import { openTestDatabase } from "@/db/client";
import { AiCreditExhaustedError, BudgetExceededError, OpenRouterClient, type ModelTransport } from "@/integrations/openrouter/client";
import { ingestWebhookBody } from "@/integrations/instagram/inbox";
import { createContext } from "@/worker/context";
import { runOnce } from "@/worker/index";
import { FakeInstagramBrowser } from "@/integrations/browser/fake";
import { exceptions, jobs } from "@/db/schema";

// Seen on 2026-12-04: the key's total limit was reached and OpenRouter answered every call with this.
const noCredit: ModelTransport = async () => ({ status: 403, data: { error: { message: "Key limit exceeded (total limit). Manage it using https://openrouter.ai/settings/keys", code: 403 } } });

function setup() {
  const db = openTestDatabase();
  const env = testEnv({ COMMENT_REPLIES_ENABLED: true });
  const ai = new OpenRouterClient(db, { apiKey: "test", mainModel: "m", fastModel: "f", monthlyBudgetUsd: 20, transport: noCredit });
  const ctx = createContext({ db, env, config: { ...TEST_CONFIG, comments: { enabled: true, handledElsewhere: [], dmPrice: "Oi, {nome}! O link: {link}", dmInterest: "Oi, {nome}! O app: {link}", publicAcks: ["Te chamei no direct"], maxAgeDays: 7 } }, ai, browser: new FakeInstagramBrowser({ profiles: [] }), graph: fakeGraph(), random: () => 0.5, sleep: async () => undefined });
  return { db, ai, ctx };
}

const openNotices = (db: ReturnType<typeof setup>["db"]) => db.select().from(exceptions).where(and(eq(exceptions.kind, "budget_exceeded"), isNull(exceptions.resolvedAt))).all();

describe("when the OpenRouter key runs out of credit", () => {
  it("the call stops as a budget stop and the owner gets one notice, not one per call", async () => {
    const { db, ai } = setup();
    for (let i = 0; i < 3; i += 1) {
      const error = await ai.call({ purpose: "comment", tier: "fast", system: "s", user: "u" }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AiCreditExhaustedError);
      expect(error).toBeInstanceOf(BudgetExceededError);
    }
    expect(openNotices(db)).toHaveLength(1);
    expect(openNotices(db)[0]!.message).toContain("openrouter.ai/settings/keys");
  });

  it("a comment on the account's post waits for the credit instead of being dropped after three tries", async () => {
    const { db, ctx } = setup();
    const webhook = { object: "instagram", entry: [{ id: "own", time: Math.floor(Date.now() / 1000), changes: [{ field: "comments", value: { id: "c-1", text: "Uso outro app, vou testar esse", from: { id: "777", username: "maria.teste" }, media: { id: "m1", media_product_type: "REELS" } } }] }] };
    expect(ingestWebhookBody(db, JSON.stringify(webhook), "relay", "own").queued).toBe(1);
    await runOnce(ctx, 5);
    const [job] = db.select().from(jobs).where(eq(jobs.type, "handle_comment")).all();
    expect(job!.status).toBe("pending");
    expect(job!.attempts).toBe(0);
    expect(new Date(job!.runAt).getTime()).toBeGreaterThan(Date.now() + 50 * 60 * 1000);
    expect(db.select().from(exceptions).where(eq(exceptions.kind, "job_dead")).all()).toHaveLength(0);
  });
});
