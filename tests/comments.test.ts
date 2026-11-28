import { describe, expect, it } from "vitest";
import { buildContext, fakeGraph, TEST_CONFIG, type GraphCall, type CannedAi } from "./helpers";
import { parseInboundComments } from "@/integrations/instagram/webhook";
import { ingestWebhookBody } from "@/integrations/instagram/inbox";
import { handleComment } from "@/worker/handlers/comment";
import { getLeadByUsername, leadsNeedingEnrichment, listMessages } from "@/db/queries/leads";
import { InstagramGraphClient } from "@/integrations/instagram/graph";
import { jobs, type Job } from "@/db/schema";
import { eq } from "drizzle-orm";
import type { BusinessConfig } from "@/lib/config";
import type { InboundComment } from "@/integrations/instagram/webhook";

const CONFIG: BusinessConfig = {
  ...TEST_CONFIG,
  links: { ...TEST_CONFIG.links, appStore: "https://apps.apple.com/app/id1" },
  comments: {
    enabled: true,
    handledElsewhere: ["roteiro", "teleprompter"],
    dmPrice: "Oi, {nome}! Vi que você perguntou o valor. As 3 primeiras gravações são grátis. O link: {link}\n\nVocê grava vídeo para o seu trabalho?",
    dmInterest: "Oi, {nome}! Como prometi, o app é este: {link}\n\nMe conta: você grava vídeo para quê?",
    publicAcks: ["Te chamei no direct 😉", "Te mandei na DM 👊"],
    maxAgeDays: 7,
  },
};

function commentJob(comment: Partial<InboundComment>): Job {
  const now = new Date().toISOString();
  const payload: InboundComment = { commentId: "c1", text: "Valor", fromId: "777", fromUsername: "maria.dentista", mediaId: "m1", mediaProductType: "AD", parentId: null, timestamp: now, ...comment };
  return { id: `job-${Math.random()}`, type: "handle_comment", payload: JSON.stringify(payload), status: "running", runAt: now, attempts: 1, maxAttempts: 3, lastError: null, lockedAt: now, lockedBy: "t", idempotencyKey: null, leadId: null, finishedAt: null, createdAt: now, updatedAt: now };
}

function setup(options: { live?: boolean; ai?: CannedAi; config?: BusinessConfig } = {}) {
  const calls: GraphCall[] = [];
  const built = buildContext({ config: options.config ?? CONFIG, ai: options.ai, graph: fakeGraph(calls), env: { COMMENT_REPLIES_ENABLED: options.live ?? true } });
  return { ...built, calls };
}

const WEBHOOK = {
  object: "instagram",
  entry: [
    {
      id: "own",
      time: 1_700_000_000,
      changes: [
        { field: "comments", value: { id: "c-1", text: "Valor", from: { id: "777", username: "Maria.Dentista" }, media: { id: "m1", media_product_type: "AD" } } },
        { field: "comments", value: { id: "c-2", text: "Te mandei!", from: { id: "own", username: "pitter.inst" }, media: { id: "m1" } } },
        { field: "comments", value: { id: "c-3", text: "obrigada", from: { id: "778", username: "ana" }, media: { id: "m1" }, parent_id: "c-0" } },
      ],
    },
  ],
};

describe("comments on the account's own posts", () => {
  it("reads the comments field and queues one job per top-level comment from someone else", () => {
    const parsed = parseInboundComments(WEBHOOK);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({ commentId: "c-1", text: "Valor", fromId: "777", fromUsername: "maria.dentista", mediaProductType: "AD", parentId: null });
    const { db } = setup();
    const result = ingestWebhookBody(db, JSON.stringify(WEBHOOK), "relay", "own");
    expect(result.queued).toBe(1);
    expect(db.select().from(jobs).where(eq(jobs.type, "handle_comment")).all()).toHaveLength(1);
  });

  it("a price question gets the approved DM as a private reply, and a short public reply", async () => {
    const { ctx, db, calls } = setup();
    const result = await handleComment(commentJob({ text: "Valor?" }), ctx);
    expect(result.kind).toBe("done");
    const dm = calls.find((c) => c.url.includes("/me/messages"))!;
    expect(dm.body).toMatchObject({ recipient: { comment_id: "c1" } });
    const text = (dm.body as { message: { text: string } }).message.text;
    expect(text.startsWith("Oi! Vi que você perguntou o valor")).toBe(true);
    expect(text).toContain("https://apps.apple.com/app/id1");
    expect(calls.some((c) => c.url.includes("/c1/replies"))).toBe(true);
    const lead = getLeadByUsername(db, "maria.dentista")!;
    expect(lead.pipelineState).toBe("contacted");
    expect(lead.channelState).toBe("waiting_inbound_reply");
    expect(lead.igUserId).toBe("123");
    expect(listMessages(db, lead.id).map((m) => [m.channel, m.status])).toEqual([["api", "sent"]]);
  });

  it("a request without the keyword gets the interest DM", async () => {
    const { ctx, calls } = setup({ ai: { comment: { category: "interest" } } });
    await handleComment(commentJob({ text: "Eu preciso" }), ctx);
    const text = (calls.find((c) => c.url.includes("/me/messages"))!.body as { message: { text: string } }).message.text;
    expect(text.startsWith("Oi! Como prometi")).toBe(true);
  });

  it("the words another automation answers are never touched", async () => {
    const { ctx, calls, db } = setup();
    const result = await handleComment(commentJob({ text: "Roteiro" }), ctx);
    expect(result).toMatchObject({ kind: "done", note: expect.stringContaining("handled_elsewhere") });
    expect(calls).toHaveLength(0);
    expect(getLeadByUsername(db, "maria.dentista")).toBeNull();
  });

  it("an objection gets a public answer only, checked by the claims guard", async () => {
    const reply = "Boa observação! O texto fica perto da lente e anda no ritmo da sua voz, aí o olhar fica na câmera.";
    const { ctx, calls, db } = setup({ ai: { comment: { category: "objection", public_reply: reply } } });
    await handleComment(commentJob({ text: "dá pra perceber que tá lendo" }), ctx);
    expect(calls.filter((c) => c.url.includes("/me/messages"))).toHaveLength(0);
    const pub = calls.find((c) => c.url.includes("/c1/replies"))!;
    expect(pub.body).toEqual({ message: reply });
    expect(getLeadByUsername(db, "maria.dentista")).toBeNull();
  });

  it("a public answer that breaks the rules is not posted", async () => {
    const { ctx, calls } = setup({ ai: { comment: { category: "question", public_reply: "É o melhor app do mercado, garantido, com resultado garantido! https://x.com" } } });
    await handleComment(commentJob({ text: "isso funciona mesmo?" }), ctx);
    expect(calls).toHaveLength(0);
  });

  it("praise gets nothing", async () => {
    const { ctx, calls } = setup({ ai: { comment: { category: "praise" } } });
    await handleComment(commentJob({ text: "👏👏" }), ctx);
    expect(calls).toHaveLength(0);
  });

  it("switched off, the reply is written and recorded but never sent, and the lead never joins the browser queue", async () => {
    const { ctx, calls, db } = setup({ live: false });
    await handleComment(commentJob({ text: "quanto custa?" }), ctx);
    expect(calls).toHaveLength(0);
    const lead = getLeadByUsername(db, "maria.dentista")!;
    expect(lead.channelState).toBe("human_review_required");
    expect(listMessages(db, lead.id).map((m) => m.status)).toEqual(["dry_run"]);
  });

  it("someone already in a conversation is not messaged twice", async () => {
    const { ctx, calls } = setup();
    await handleComment(commentJob({ text: "Valor" }), ctx);
    const before = calls.length;
    await handleComment(commentJob({ commentId: "c2", text: "preço?" }), ctx);
    expect(calls.length).toBe(before);
  });

  it("a comment older than 7 days, or with replies turned off in business.json, gets nothing", async () => {
    const old = setup();
    await handleComment(commentJob({ timestamp: new Date(Date.now() - 8 * 86_400_000).toISOString() }), old.ctx);
    expect(old.calls).toHaveLength(0);
    const off = setup({ config: { ...CONFIG, comments: { ...CONFIG.comments!, enabled: false } } });
    await handleComment(commentJob({}), off.ctx);
    expect(off.calls).toHaveLength(0);
  });

  it("a comment another app already answered in private is not retried, and the person never joins the prospecting queue", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/me/messages")) return new Response(JSON.stringify({ error: { message: "O comentário ao qual você está tentando responder já tem uma resposta.", code: -1, error_subcode: 2534023 } }), { status: 500 });
      return new Response(JSON.stringify({ id: "x" }), { status: 200 });
    };
    const graph = new InstagramGraphClient({ accessToken: "t", graphVersion: "v24.0", fetchImpl });
    const { ctx, db } = buildContext({ config: CONFIG, graph, env: { COMMENT_REPLIES_ENABLED: true } });
    const result = await handleComment(commentJob({ text: "Valor" }), ctx);
    expect(result).toMatchObject({ kind: "done", note: expect.stringContaining("private reply refused") });
    expect(getLeadByUsername(db, "maria.dentista")).not.toBeNull();
    expect(leadsNeedingEnrichment(db, 10)).toHaveLength(0);
  });

  describe("with replyAll, everyone who comments hears back", () => {
    const ALL: BusinessConfig = {
      ...CONFIG,
      comments: { ...CONFIG.comments!, handledElsewhere: [], linkKeywords: ["roteiro"], replyAll: true, dmOpening: "Oi, {nome}! Aqui é o {dono} 👋 Vi seu comentário no vídeo, valeu demais! Se quiser testar, o app é este: {link}" },
    };
    const dmText = (calls: GraphCall[]) => (calls.find((c) => c.url.includes("/me/messages"))?.body as { message: { text: string } } | undefined)?.message.text;
    const publicText = (calls: GraphCall[]) => (calls.find((c) => c.url.includes("/c1/replies"))?.body as { message: string } | undefined)?.message;

    it("praise gets a thank-you in public, with the direct mentioned, and the opening DM", async () => {
      const { ctx, calls, db } = setup({ config: ALL, ai: { comment: { category: "praise", public_reply: "Valeu demais, que bom que curtiu!" } } });
      await handleComment(commentJob({ text: "Ótimo!" }), ctx);
      expect(dmText(calls)).toMatch(/^Oi! Aqui é o \w+ 👋 Vi seu comentário/);
      expect(dmText(calls)).toContain("https://apps.apple.com/app/id1");
      expect(publicText(calls)).toMatch(/^Valeu demais, que bom que curtiu! (Te chamei no direct 😉|Te mandei na DM 👊)$/);
      expect(getLeadByUsername(db, "maria.dentista")!.channelState).toBe("waiting_inbound_reply");
    });

    it("the thank-you leaves the one emoji to the direct line, and keeps its punctuation", async () => {
      const { ctx, calls } = setup({ config: ALL, ai: { comment: { category: "praise", public_reply: "Fico feliz que curtiu 🙂" } } });
      await handleComment(commentJob({ text: "Top" }), ctx);
      expect(publicText(calls)).toMatch(/^Fico feliz que curtiu! (Te chamei no direct 😉|Te mandei na DM 👊)$/);
    });

    it("a question gets its public answer and the opening DM; an objection gets the answer only", async () => {
      const q = setup({ config: ALL, ai: { comment: { category: "question", public_reply: "Muda sim, dá pra trocar o fundo no Estúdio." } } });
      await handleComment(commentJob({ text: "Muda o fundo?" }), q.ctx);
      expect(publicText(q.calls)).toContain("Muda sim");
      expect(dmText(q.calls)).toContain("Vi seu comentário");
      const o = setup({ config: ALL, ai: { comment: { category: "objection", public_reply: "Entendo! As 3 primeiras gravações são grátis, dá pra comparar." } } });
      await handleComment(commentJob({ text: "Edits tem isso gratuito" }), o.ctx);
      expect(dmText(o.calls)).toBeUndefined();
      expect(publicText(o.calls)).toContain("Entendo");
    });

    it("the word the video asks for gets the link DM with no model asked", async () => {
      const ai: Array<{ purpose: string; body: Record<string, unknown> }> = [];
      const calls: GraphCall[] = [];
      const { ctx } = buildContext({ config: ALL, graph: fakeGraph(calls), aiCalls: ai, env: { COMMENT_REPLIES_ENABLED: true } });
      await handleComment(commentJob({ text: "Roteiro" }), ctx);
      expect(dmText(calls)).toMatch(/^Oi! Como prometi/);
      expect(ai.filter((c) => c.purpose === "comment")).toHaveLength(0);
    });

    it("a friend tagged, abuse, and someone already in a conversation get no DM", async () => {
      const tag = setup({ config: ALL, ai: { comment: { category: "praise", public_reply: "Valeu!" } } });
      await handleComment(commentJob({ text: "@diegoribas10 seu irmão é?" }), tag.ctx);
      expect(tag.calls).toHaveLength(0);
      const abuse = setup({ config: ALL, ai: { comment: { category: "abuse" } } });
      await handleComment(commentJob({ text: "ganhe dinheiro fácil no meu perfil" }), abuse.ctx);
      expect(abuse.calls).toHaveLength(0);
      const known = setup({ config: ALL, ai: { comment: { category: "praise", public_reply: "Tamo junto!" } } });
      await handleComment(commentJob({ text: "Valor" }), known.ctx);
      const before = known.calls.filter((c) => c.url.includes("/me/messages")).length;
      await handleComment(commentJob({ commentId: "c9", text: "Top demais" }), known.ctx);
      expect(known.calls.filter((c) => c.url.includes("/me/messages"))).toHaveLength(before);
      expect(known.calls.some((c) => c.url.includes("/c9/replies") && (c.body as { message: string }).message === "Tamo junto!")).toBe(true);
    });
  });
});
