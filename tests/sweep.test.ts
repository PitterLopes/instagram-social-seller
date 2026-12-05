import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { buildContext } from "./helpers";
import { sweepInbox } from "@/worker/handlers/sweep";
import { InstagramGraphClient } from "@/integrations/instagram/graph";
import { getLead, insertMessage, linkIgUserId, moveChannel, upsertDiscoveredLead } from "@/db/queries/leads";
import { jobs, type Job } from "@/db/schema";
import { listOpenExceptions, raiseException } from "@/db/queries/events";

const OWN = "pitter.inst";
function job(): Job {
  const now = new Date().toISOString();
  return { id: `job-${Math.random()}`, type: "sweep_inbox", payload: "{}", status: "running", runAt: now, attempts: 1, maxAttempts: 1, lastError: null, lockedAt: now, lockedBy: "t", idempotencyKey: null, leadId: null, finishedAt: null, createdAt: now, updatedAt: now };
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function inboxGraph(conversations: unknown[]): InstagramGraphClient {
  const fetchImpl: typeof fetch = async () => new Response(JSON.stringify({ data: conversations }), { status: 200 });
  return new InstagramGraphClient({ accessToken: "token", graphVersion: "v24.0", fetchImpl });
}

const conversation = (username: string, id: string, messages: Array<{ id: string; from: string; text: string; minutesAgo: number }>) => ({
  updated_time: ago(Math.min(...messages.map((m) => m.minutesAgo))),
  participants: { data: [{ id: "own-id", username: OWN }, { id, username }] },
  messages: { data: messages.map((m) => ({ id: m.id, message: m.text, created_time: ago(m.minutesAgo), from: m.from === OWN ? { id: "own-id", username: OWN } : { id, username } })) },
});

describe("the inbox sweep", () => {
  it("finds a message Meta never announced and puts it in the normal flow, once", async () => {
    const graph = inboxGraph([
      conversation("cliente_teste", "402", [
        { id: "mid_buy", from: "cliente_teste", text: "Vou querer comprar", minutesAgo: 30 },
        { id: "mid_own", from: OWN, text: "Segue a página de tutoriais", minutesAgo: 60 },
        { id: "mid_old", from: "cliente_teste", text: "Tem tutorial?", minutesAgo: 90 },
      ]),
    ]);
    const { ctx, db } = buildContext({ graph, config: undefined });
    const config = { ...ctx.config, company: { ...ctx.config.company, instagramHandle: `@${OWN}` } };
    const { ctx: c2 } = buildContext({ db, graph, config });
    const result = await sweepInbox(job(), c2);
    expect(result).toMatchObject({ kind: "done" });
    const queued = db.select().from(jobs).where(eq(jobs.type, "process_inbound")).all().map((j) => JSON.parse(j.payload));
    expect(queued).toEqual([expect.objectContaining({ mid: "mid_buy", senderId: "402", text: "Vou querer comprar" })]);
    await sweepInbox(job(), c2);
    expect(db.select().from(jobs).where(eq(jobs.type, "process_inbound")).all()).toHaveLength(1);
  });

  it("leaves alone what the system already has, what the account answered, and what is past Meta's window", async () => {
    const graph = inboxGraph([
      conversation("ana", "1", [{ id: "mid_known", from: "ana", text: "oi", minutesAgo: 10 }]),
      conversation("bia", "2", [{ id: "mid_answered_own", from: OWN, text: "Oi, Bia!", minutesAgo: 5 }, { id: "mid_bia", from: "bia", text: "oi", minutesAgo: 10 }]),
      conversation("caio", "3", [{ id: "mid_old", from: "caio", text: "oi", minutesAgo: 25 * 60 }]),
    ]);
    const { ctx, db } = buildContext({ graph });
    const config = { ...ctx.config, company: { ...ctx.config.company, instagramHandle: `@${OWN}` } };
    const { ctx: c2 } = buildContext({ db, graph, config });
    const upsert = upsertDiscoveredLead(db, "customers", { username: "ana", source: "inbound_dm" });
    if (!("lead" in upsert)) throw new Error("lead not created");
    const ana = upsert.lead;
    insertMessage(db, { leadId: ana.id, direction: "inbound", channel: "api", text: "oi", status: "received", externalId: "mid_known", sentAt: ago(10) });
    await sweepInbox(job(), c2);
    expect(db.select().from(jobs).where(eq(jobs.type, "process_inbound")).all()).toHaveLength(0);
  });

  it("a message Meta shows no content for still gets an answer, asking what it was", async () => {
    const graph = inboxGraph([{ updated_time: ago(5), participants: { data: [{ id: "own-id", username: OWN }, { id: "77", username: "fabricio" }] }, messages: { data: [{ id: "mid_x", message: "", is_unsupported: true, created_time: ago(5), from: { id: "77", username: "fabricio" } }] } }]);
    const { ctx, db } = buildContext({ graph });
    const config = { ...ctx.config, company: { ...ctx.config.company, instagramHandle: `@${OWN}` } };
    const { ctx: c2 } = buildContext({ db, graph, config });
    await sweepInbox(job(), c2);
    const [queued] = db.select().from(jobs).where(eq(jobs.type, "process_inbound")).all().map((j) => JSON.parse(j.payload));
    expect(queued.text).toContain("não consegui abrir");
  });

  function waitingLead(reason: string) {
    const graph = inboxGraph([conversation("joana", "402", [{ id: "mid_annual", from: "joana", text: "Quero passar pro anual", minutesAgo: 180 }, { id: "mid_owner", from: OWN, text: "Segue o tutorial", minutesAgo: 240 }])]);
    const { ctx, db } = buildContext({ graph });
    const config = { ...ctx.config, company: { ...ctx.config.company, instagramHandle: `@${OWN}` }, conversations: { adoptInbound: true, automationTexts: [], ownerActiveHours: 48, ownerReplyHours: 2, competitorNames: [], askReferral: false } };
    const { ctx: c2 } = buildContext({ db, graph, config });
    const upsert = upsertDiscoveredLead(db, "customers", { username: "joana", source: "inbound_dm" });
    if (!("lead" in upsert)) throw new Error("lead not created");
    let lead = linkIgUserId(db, upsert.lead.id, "402") ?? upsert.lead;
    for (const to of ["browser_contact_sent", "waiting_inbound_reply", "api_active"] as const) lead = moveChannel(db, getLead(db, lead.id)!, to, "worker");
    moveChannel(db, getLead(db, lead.id)!, "human_review_required", "operator", reason);
    insertMessage(db, { leadId: lead.id, direction: "inbound", channel: "api", text: "Quero passar pro anual", status: "received", externalId: "mid_annual", sentAt: ago(180) });
    return { ctx: c2, db, leadId: lead.id };
  }

  it("when the owner took the conversation and left the person waiting past ownerReplyHours, the AI answers", async () => {
    const { ctx, db, leadId } = waitingLead("the owner wrote by hand");
    const result = await sweepInbox(job(), ctx);
    expect(result).toMatchObject({ note: expect.stringContaining("AI took back: @joana") });
    expect(getLead(db, leadId)!.channelState).toBe("api_active");
    const queued = db.select().from(jobs).where(eq(jobs.idempotencyKey, "inbound:mid_annual:takeback")).all();
    expect(queued).toHaveLength(1);
    expect(JSON.parse(queued[0]!.payload)).toMatchObject({ ownerSilent: true, text: "Quero passar pro anual" });
    await sweepInbox(job(), ctx);
    expect(db.select().from(jobs).where(eq(jobs.idempotencyKey, "inbound:mid_annual:takeback")).all()).toHaveLength(1);
  });

  it("a question the AI itself passed to the owner keeps waiting for him", async () => {
    const { ctx, db, leadId } = waitingLead("holding reply sent; the owner answers");
    await sweepInbox(job(), ctx);
    expect(getLead(db, leadId)!.channelState).toBe("human_review_required");
    expect(db.select().from(jobs).where(eq(jobs.idempotencyKey, "inbound:mid_annual:takeback")).all()).toHaveLength(0);
  });

  it("a conversation where the account spoke last has nobody waiting: its notices clear, unless the AI handed it to the owner", async () => {
    const graph = inboxGraph([
      conversation("bia", "2", [{ id: "mid_ours", from: OWN, text: "Oi, Bia! Segue o link", minutesAgo: 5 }, { id: "mid_bia", from: "bia", text: "quero", minutesAgo: 10 }]),
      conversation("joana", "402", [{ id: "mid_hold", from: OWN, text: "Vou confirmar e já te respondo", minutesAgo: 5 }, { id: "mid_q", from: "joana", text: "tem reembolso?", minutesAgo: 10 }]),
    ]);
    const { ctx, db } = buildContext({ graph });
    const config = { ...ctx.config, company: { ...ctx.config.company, instagramHandle: `@${OWN}` } };
    const { ctx: c2 } = buildContext({ db, graph, config });
    raiseException(db, "human_review", "@bia escreveu numa conversa que você está levando à mão");
    const upsert = upsertDiscoveredLead(db, "customers", { username: "joana", source: "inbound_dm" });
    if (!("lead" in upsert)) throw new Error("lead not created");
    let lead = linkIgUserId(db, upsert.lead.id, "402") ?? upsert.lead;
    for (const to of ["browser_contact_sent", "waiting_inbound_reply", "api_active"] as const) lead = moveChannel(db, getLead(db, lead.id)!, to, "worker");
    moveChannel(db, getLead(db, lead.id)!, "human_review_required", "ai", "holding reply sent; the owner answers");
    raiseException(db, "human_review", "@joana pediu reembolso", { leadId: lead.id });
    insertMessage(db, { leadId: lead.id, direction: "inbound", channel: "api", text: "tem reembolso?", status: "received", externalId: "mid_q", sentAt: ago(10) });
    await sweepInbox(job(), c2);
    expect(listOpenExceptions(db).map((e) => e.message)).toEqual(["@joana pediu reembolso"]);
  });
});

describe("what counts as waiting for an answer in a chat the owner took", () => {
  it("a laugh or a thanks does not bring the AI back; a question, an interest or an answer does", async () => {
    const { needsAnswer } = await import("@/worker/handlers/sweep");
    for (const text of ["Hahahaha muito bom", "Eu notei kkkkkkkkk", "Valeu! 🙏", "kkkk", "Amém"]) expect(needsAnswer(text, false)).toBe(false);
    for (const text of ["Quero assinar", "Quanto custa?", "Reels.", "Gravo aula pra escola", "vou testar hoje"]) expect(needsAnswer(text, false)).toBe(true);
    expect(needsAnswer("", true)).toBe(true);
  });
});
