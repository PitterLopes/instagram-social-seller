import { describe, expect, it } from "vitest";
import { buildContext, fakeGraph, TEST_CONFIG } from "./helpers";
import { parseInboundMessages } from "@/integrations/instagram/webhook";
import { describeMedia } from "@/features/conversations/media";
import { processInbound } from "@/worker/handlers/inbound";
import { listMessages, getLeadByUsername } from "@/db/queries/leads";
import type { Job } from "@/db/schema";
import type { BusinessConfig } from "@/lib/config";

const CONFIG: BusinessConfig = { ...TEST_CONFIG, conversations: { adoptInbound: true, automationTexts: [], ownerActiveHours: 48, competitorNames: [], askReferral: false, ownerReplyHours: null } };

function job(payload: Record<string, unknown>): Job {
  const now = new Date().toISOString();
  return { id: `job-${Math.random()}`, type: "process_inbound", payload: JSON.stringify(payload), status: "running", runAt: now, attempts: 1, maxAttempts: 3, lastError: null, lockedAt: now, lockedBy: "t", idempotencyKey: null, leadId: null, finishedAt: null, createdAt: now, updatedAt: now };
}

const fakeFetch = (bytes: Buffer, type: string, status = 200): typeof fetch =>
  (async () => new Response(status === 200 ? new Uint8Array(bytes) : null, { status, headers: { "content-type": type, "content-length": String(bytes.length) } })) as typeof fetch;

describe("attachments in the DMs", () => {
  it("the webhook keeps what was attached: type, link and caption", () => {
    const [m] = parseInboundMessages({
      object: "instagram",
      entry: [{ messaging: [{ sender: { id: "1" }, recipient: { id: "2" }, timestamp: Date.now(), message: { mid: "m1", attachments: [{ type: "audio", payload: { url: "https://cdn/a" } }, { type: "ig_reel", payload: { url: "https://www.instagram.com/reel/X/", title: "Dica de oratória" } }] } }] }],
    });
    expect(m!.attachments).toBe(2);
    expect(m!.media).toEqual([{ type: "audio", url: "https://cdn/a", title: null }, { type: "ig_reel", url: "https://www.instagram.com/reel/X/", title: "Dica de oratória" }]);
  });

  it("a photo is looked at by the media model and becomes a line in the conversation", async () => {
    const calls: Array<{ purpose: string; body: Record<string, unknown> }> = [];
    const { ctx } = buildContext({ ai: { media: "Print da tela de planos do app, com o botão Assinar." }, aiCalls: calls });
    const [line] = await describeMedia([{ type: "image", url: "https://cdn/img", title: null }], { ai: ctx.ai(), maxBytes: 1_000_000, ffmpegPath: null, fetchImpl: fakeFetch(Buffer.from("jpeg-bytes"), "image/jpeg") });
    expect(line).toBe("[Foto: Print da tela de planos do app, com o botão Assinar.]");
    const body = calls.find((c) => c.purpose === "media")!.body;
    expect(body.model).toBe("test/media");
    const content = (body.messages as Array<{ role: string; content: unknown }>)[1]!.content as Array<{ type: string }>;
    expect(content.map((p) => p.type)).toEqual(["text", "image_url"]);
  });

  it("a shared reel is described by its caption, without downloading anything", async () => {
    const { ctx } = buildContext({});
    const [line] = await describeMedia([{ type: "ig_reel", url: "https://www.instagram.com/reel/X/", title: "3 dicas para falar bem na câmera" }], { ai: ctx.ai(), maxBytes: 1_000_000, ffmpegPath: null, fetchImpl: (async () => { throw new Error("no download expected"); }) as typeof fetch });
    expect(line).toBe('[Compartilhou um reels com a legenda: "3 dicas para falar bem na câmera"]');
  });

  it("an attachment that cannot be opened says so, and nothing throws", async () => {
    const { ctx } = buildContext({});
    const lines = await describeMedia(
      [
        { type: "video", url: "https://cdn/expired", title: null },
        { type: "audio", url: "https://cdn/huge", title: null },
      ],
      { ai: ctx.ai(), maxBytes: 4, ffmpegPath: null, fetchImpl: fakeFetch(Buffer.from("0123456789"), "video/mp4") },
    );
    expect(lines).toEqual(["[Vídeo que não consegui abrir]", "[Áudio que não consegui abrir]"]);
  });

  it("the reply is decided with what the person sent in front of the model", async () => {
    const calls: Array<{ purpose: string; body: Record<string, unknown> }> = [];
    const graph = fakeGraph([], { username: "pastor.joao" }, undefined, [], [{ id: "m1", message: "", from: { id: "777", username: "pastor.joao" }, created_time: new Date().toISOString() }]);
    const { ctx, db } = buildContext({ config: CONFIG, graph, aiCalls: calls, ai: { classify: { intent: "interested" }, decide: { action: "ask", reply: "Que pregação forte! Você grava toda semana?" } }, env: { INBOUND_SETTLE_SECONDS: 0, REPLY_DELAY_MIN_SECONDS: 0, REPLY_DELAY_MAX_SECONDS: 0 } as never });
    await processInbound(job({ mid: "m1", senderId: "777", recipientId: "biz", text: null, timestamp: new Date().toISOString(), attachments: 1, media: [{ type: "ig_reel", url: "https://www.instagram.com/reel/X/", title: "Culto de domingo" }] }), ctx);
    const lead = getLeadByUsername(db, "pastor.joao")!;
    expect(listMessages(db, lead.id).find((m) => m.direction === "inbound")!.text).toBe('[Compartilhou um reels com a legenda: "Culto de domingo"]');
    const decide = calls.filter((c) => c.purpose === "decide").at(-1)!.body;
    expect(JSON.stringify(decide.messages)).toContain("Culto de domingo");
  });
});
