import { describe, expect, it } from "vitest";
import { buildContext, fakeGraph, TEST_CONFIG, type GraphCall } from "./helpers";
import { processInbound } from "@/worker/handlers/inbound";
import { checkEcho } from "@/worker/handlers/takeover";
import { getLeadByUsername, listMessages, moveChannel } from "@/db/queries/leads";
import { jobs, type Job } from "@/db/schema";
import { eq } from "drizzle-orm";
import type { BusinessConfig } from "@/lib/config";

const HIGHLEVEL = "Agradeço pelo seu interesse no Teleprompter. O link abaixo é da apple store";
const CONFIG: BusinessConfig = { ...TEST_CONFIG, conversations: { adoptInbound: true, automationTexts: [HIGHLEVEL], ownerActiveHours: 48, competitorNames: [], askReferral: false, ownerReplyHours: null } };

function job(type: Job["type"], payload: Record<string, unknown>): Job {
  const now = new Date().toISOString();
  return { id: `job-${Math.random()}`, type, payload: JSON.stringify(payload), status: "running", runAt: now, attempts: 1, maxAttempts: 3, lastError: null, lockedAt: now, lockedBy: "t", idempotencyKey: null, leadId: null, finishedAt: null, createdAt: now, updatedAt: now };
}
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function setup(thread: Array<{ id: string; message: string; from: { id: string; username: string }; created_time: string }>, config: BusinessConfig = CONFIG) {
  const calls: GraphCall[] = [];
  const graph = fakeGraph(calls, { username: "kevynzanotto" }, undefined, [], thread);
  return { ...buildContext({ config, graph, env: { INBOUND_SETTLE_SECONDS: 0 } as never, ai: { classify: { intent: "positive" }, decide: { action: "reply", reply: "Valeu, Bruno! Se travar em alguma coisa no app, me conta por aqui." } } }), calls };
}

const inbound = (mid: string, text: string) => job("process_inbound", { mid, senderId: "777", recipientId: "biz", text, timestamp: new Date().toISOString(), attachments: 0 });

describe("the AI takes over DMs it did not start", () => {
  it("someone answering the other automation's DM becomes a lead with the thread's history, and gets a reply", async () => {
    const { ctx, db } = setup([
      { id: "a1", message: `${HIGHLEVEL} - ainda não foi desenvolvido para Android.`, from: { id: "biz", username: "pitter.inst" }, created_time: ago(2) },
      { id: "m1", message: "Obrigado, abraço!", from: { id: "777", username: "kevynzanotto" }, created_time: ago(0) },
    ]);
    const result = await processInbound(inbound("m1", "Obrigado, abraço!"), ctx);
    expect(result.kind).toBe("done");
    const lead = getLeadByUsername(db, "kevynzanotto")!;
    expect(lead.source).toBe("inbound_dm");
    expect(lead.channelState).toBe("api_active");
    expect(listMessages(db, lead.id).map((m) => [m.direction, m.text.slice(0, 20)])).toEqual([
      ["outbound", HIGHLEVEL.slice(0, 20)],
      ["inbound", "Obrigado, abraço!"],
    ]);
    expect(db.select().from(jobs).where(eq(jobs.type, "send_api_reply")).all()).toHaveLength(1);
  });

  it("a thread where the owner wrote by hand recently stays his", async () => {
    const { ctx, db } = setup([
      { id: "o1", message: "Opa Bruno, tudo certo? Te mandei o link aqui.", from: { id: "biz", username: "pitter.inst" }, created_time: ago(3) },
      { id: "m1", message: "Valeu!", from: { id: "777", username: "kevynzanotto" }, created_time: ago(0) },
    ]);
    await processInbound(inbound("m1", "Valeu!"), ctx);
    expect(getLeadByUsername(db, "kevynzanotto")).toBeNull();
  });

  it("switched off in business.json, DMs the system did not start are still ignored", async () => {
    const { ctx, db } = setup([], { ...CONFIG, conversations: { ...CONFIG.conversations!, adoptInbound: false } });
    await processInbound(inbound("m1", "Oi"), ctx);
    expect(getLeadByUsername(db, "kevynzanotto")).toBeNull();
  });

  it("when the owner writes by hand in a conversation, the AI leaves it and its pending reply is cancelled", async () => {
    const { ctx, db } = setup([{ id: "m1", message: "Obrigado!", from: { id: "777", username: "kevynzanotto" }, created_time: ago(0) }]);
    await processInbound(inbound("m1", "Obrigado!"), ctx);
    const lead = getLeadByUsername(db, "kevynzanotto")!;
    expect(db.select().from(jobs).where(eq(jobs.type, "send_api_reply")).all()[0]!.status).toBe("pending");
    // Our own message and the other automation's echo change nothing.
    expect((await checkEcho(job("check_echo", { mid: "e0", recipientId: "777", text: `${HIGHLEVEL} …`, timestamp: new Date().toISOString() }), ctx))).toMatchObject({ note: "another automation" });
    const result = await checkEcho(job("check_echo", { mid: "e1", recipientId: "777", text: "Fala Bruno! Aqui é o Pitter mesmo, me conta o que achou.", timestamp: new Date().toISOString() }), ctx);
    expect(result).toMatchObject({ note: expect.stringContaining("leaves the conversation") });
    expect(getLeadByUsername(db, "kevynzanotto")!.channelState).toBe("human_review_required");
    expect(db.select().from(jobs).where(eq(jobs.type, "send_api_reply")).all()[0]!.status).toBe("cancelled");
    expect(listMessages(db, lead.id).at(-1)!.text).toContain("Aqui é o Pitter mesmo");
  });

  it("the owner writing in a conversation the system had closed keeps it with him when the person answers", async () => {
    const { ctx, db } = setup([{ id: "m1", message: "Obrigado!", from: { id: "777", username: "kevynzanotto" }, created_time: ago(0) }]);
    await processInbound(inbound("m1", "Obrigado!"), ctx);
    moveChannel(db, getLeadByUsername(db, "kevynzanotto")!, "completed", "worker", "sem resposta depois do follow-up");
    await checkEcho(job("check_echo", { mid: "e1", recipientId: "777", text: "Márcio, desculpa a demora! Consegue sim.", timestamp: new Date().toISOString() }), ctx);
    expect(getLeadByUsername(db, "kevynzanotto")!.channelState).toBe("human_review_required");
    await processInbound(inbound("m2", "Valeu, vou testar"), ctx);
    expect(getLeadByUsername(db, "kevynzanotto")!.channelState).toBe("human_review_required");
    expect(db.select().from(jobs).where(eq(jobs.type, "send_api_reply")).all().filter((j) => j.status === "pending")).toHaveLength(0);
  });
});
