import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { buildContext, fakeGraph, TEST_CONFIG, type CannedAi } from "./helpers";
import { processInbound } from "@/worker/handlers/inbound";
import { sendApiReply } from "@/worker/handlers/api-reply";
import { getLeadByUsername } from "@/db/queries/leads";
import { jobs, type Job } from "@/db/schema";
import { decidePrompt } from "@/integrations/openrouter/prompts";
import type { BusinessConfig } from "@/lib/config";

const kbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kb-")), "knowledge.md");
fs.writeFileSync(kbFile, "# Base\n- Modo vidro: texto espelhado; controle remoto exige o mesmo Wi-Fi.\n- Requer iOS 26.");
const CONFIG: BusinessConfig = { ...TEST_CONFIG, knowledgeFile: kbFile, conversations: { adoptInbound: true, automationTexts: [], ownerActiveHours: 48, competitorNames: ["BIGVU"], askReferral: false, ownerReplyHours: null } };

function job(type: Job["type"], payload: Record<string, unknown>): Job {
  const now = new Date().toISOString();
  return { id: `job-${Math.random()}`, type, payload: JSON.stringify(payload), status: "running", runAt: now, attempts: 1, maxAttempts: 3, lastError: null, lockedAt: now, lockedBy: "t", idempotencyKey: null, leadId: null, finishedAt: null, createdAt: now, updatedAt: now };
}
function setup(ai: CannedAi, text: string) {
  const graph = fakeGraph([], { username: "joao.yt" }, undefined, [], [{ id: "m1", message: text, from: { id: "777", username: "joao.yt" }, created_time: new Date().toISOString() }]);
  const built = buildContext({ config: CONFIG, graph, ai, env: { INBOUND_SETTLE_SECONDS: 0, REPLY_DELAY_MIN_SECONDS: 0, REPLY_DELAY_MAX_SECONDS: 0 } as never });
  return built;
}
const inbound = (text: string) => job("process_inbound", { mid: "m1", senderId: "777", recipientId: "biz", text, timestamp: new Date().toISOString(), attachments: 0 });
const replies = (db: ReturnType<typeof setup>["db"]) => db.select().from(jobs).where(eq(jobs.type, "send_api_reply")).all();

describe("the conversation AI with its knowledge base", () => {
  it("reads the knowledge base before deciding", () => {
    const { ctx } = setup({}, "oi");
    const prompt = decidePrompt({ username: "x", fullName: null, roleGuess: "unknown" } as never, [], "asked_info", "first_reply", ctx.config);
    expect(prompt.system).toContain("BASE DE CONHECIMENTO");
    expect(prompt.system).toContain("controle remoto exige o mesmo Wi-Fi");
  });

  it("an escalation sends a short holding reply first, and the conversation passes to the owner once it is sent", async () => {
    const { ctx, db } = setup({ classify: { intent: "asked_info" }, decide: { action: "escalate_to_human", reply: "Boa pergunta, vou confirmar e já te respondo por aqui." } }, "Tem plano pra equipe?");
    await processInbound(inbound("Tem plano pra equipe?"), ctx);
    const [reply] = replies(db);
    expect(JSON.parse(reply!.payload)).toMatchObject({ escalateAfter: true, text: "Boa pergunta, vou confirmar e já te respondo por aqui." });
    expect(getLeadByUsername(db, "joao.yt")!.channelState).toBe("api_active");
    await sendApiReply({ ...reply!, status: "running" }, ctx);
    expect(getLeadByUsername(db, "joao.yt")!.channelState).toBe("human_review_required");
  });

  it("answering everything, a question outside the base or a WhatsApp request gets a reply and the conversation stays with the AI", async () => {
    const config: BusinessConfig = { ...CONFIG, conversations: { ...CONFIG.conversations!, alwaysAnswer: true } };
    const prompt = decidePrompt({ username: "x", fullName: null, roleGuess: "unknown" } as never, [], "wants_whatsapp", "ongoing", config);
    expect(prompt.system).toContain("atende por aqui mesmo");
    expect(prompt.system).not.toContain("vou confirmar e já te respondo");
    for (const [action, text] of [["escalate_to_human", "Tem plano pra equipe?"], ["send_whatsapp_link", "Me passa teu WhatsApp?"]] as const) {
      const graph = fakeGraph([], { username: "joao.yt" }, undefined, [], [{ id: "m1", message: text, from: { id: "777", username: "joao.yt" }, created_time: new Date().toISOString() }]);
      const { ctx, db } = buildContext({ config, graph, ai: { classify: { intent: action === "send_whatsapp_link" ? "wants_whatsapp" : "asked_info" }, decide: { action, reply: "Sou eu mesmo aqui, pode falar por aqui! Hoje o plano é individual. Você grava sozinho ou com equipe?" } }, env: { INBOUND_SETTLE_SECONDS: 0, REPLY_DELAY_MIN_SECONDS: 0, REPLY_DELAY_MAX_SECONDS: 0 } as never });
      await processInbound(inbound(text), ctx);
      const [reply] = replies(db);
      expect(JSON.parse(reply!.payload)).toMatchObject({ action: "reply" });
      expect(JSON.parse(reply!.payload).escalateAfter).toBeUndefined();
      await sendApiReply({ ...reply!, status: "running" }, ctx);
      expect(getLeadByUsername(db, "joao.yt")!.channelState).toBe("api_active");
    }
  });

  it("answering everything, a complaint still goes to the owner after a reply saying it was seen", async () => {
    const config: BusinessConfig = { ...CONFIG, conversations: { ...CONFIG.conversations!, alwaysAnswer: true } };
    const graph = fakeGraph([], { username: "joao.yt" }, undefined, [], [{ id: "m1", message: "Vou entrar no Procon", from: { id: "777", username: "joao.yt" }, created_time: new Date().toISOString() }]);
    const { ctx, db } = buildContext({ config, graph, ai: { classify: { intent: "needs_human" }, decide: { action: "escalate_to_human", reply: "Entendi, sinto muito por isso. Vou olhar com cuidado." } }, env: { INBOUND_SETTLE_SECONDS: 0, REPLY_DELAY_MIN_SECONDS: 0, REPLY_DELAY_MAX_SECONDS: 0 } as never });
    await processInbound(inbound("Vou entrar no Procon"), ctx);
    const [reply] = replies(db);
    expect(JSON.parse(reply!.payload)).toMatchObject({ escalateAfter: true });
    await sendApiReply({ ...reply!, status: "running" }, ctx);
    expect(getLeadByUsername(db, "joao.yt")!.channelState).toBe("human_review_required");
  });

  it("a reply that tells the lead the comments are mass-made, or speaks as the lead, never goes out", async () => {
    for (const reply of ["Confesso que comento em tanta coisa que não lembro qual foi o post 🙂", "Passando pra saber se testou. Se não fez sentido pra mim, pode falar."]) {
      const { ctx, db } = setup({ classify: { intent: "ambiguous" }, decide: { action: "reply", reply } }, "Lembra de mim?");
      await processInbound(inbound("Lembra de mim?"), ctx);
      expect(replies(db).map((j) => JSON.parse(j.payload).text)).not.toContain(reply);
    }
  });

  it("someone on Android gets a thank-you and the conversation ends", async () => {
    const { ctx, db } = setup({ classify: { intent: "objection" }, decide: { action: "close", reply: "Valeu, Kelly! Por enquanto é só para iPhone e iPad." } }, "Meu celular é Samsung");
    await processInbound(inbound("Meu celular é Samsung"), ctx);
    const [reply] = replies(db);
    expect(JSON.parse(reply!.payload)).toMatchObject({ closeAfter: true });
    expect(getLeadByUsername(db, "joao.yt")!.pipelineState).toBe("closed");
    // Seen on 2026-11-16: the channel closed before the goodbye went out, and the goodbye was refused. It goes out first now.
    expect(getLeadByUsername(db, "joao.yt")!.channelState).toBe("api_active");
    expect(await sendApiReply({ ...reply!, status: "running" }, ctx)).toMatchObject({ kind: "done", note: "sent" });
    expect(getLeadByUsername(db, "joao.yt")!.channelState).toBe("completed");
  });

  it("a reply naming a competitor is refused; a greeting with no name left in it becomes a plain 'Oi!'", async () => {
    const named = setup({ classify: { intent: "objection" }, decide: { action: "reply", reply: "Diferente do BIGVU, o texto segue a sua voz." } }, "Uso o BIGVU");
    await processInbound(inbound("Uso o BIGVU"), named.ctx);
    // The refused text never goes out; the person hears a short holding line and the owner answers after.
    const held = replies(named.db).map((r) => JSON.parse(r.payload));
    expect(held).toHaveLength(1);
    expect(held[0].text).not.toContain("BIGVU");
    expect(held[0]).toMatchObject({ escalateAfter: true });
    const greeting = setup({ classify: { intent: "asked_info" }, decide: { action: "reply", reply: "Oi, ! Funciona sim no iPad." } }, "funciona no ipad?");
    await processInbound(inbound("funciona no ipad?"), greeting.ctx);
    expect(JSON.parse(replies(greeting.db)[0]!.payload).text).toBe("Oi! Funciona sim no iPad.");
  });
});

describe("the owner's voice", () => {
  it("the persona goes into the conversation prompt, with the owner's own lines and what never to say", () => {
    const config: BusinessConfig = { ...CONFIG, owner: { ...CONFIG.owner, persona: { about: "Fez o app sozinho.", traits: ["Acolhe antes de informar."], avoid: ["Fico à disposição"], examples: ["Agradeço demais, de verdade."] } } };
    const prompt = decidePrompt({ username: "x", fullName: null, roleGuess: "unknown" } as never, [], "interested", "ongoing", config);
    expect(prompt.system).toContain("COMO VOCÊ É E COMO FALA");
    expect(prompt.system).toContain("Agradeço demais, de verdade.");
    expect(prompt.system).toContain('"Fico à disposição"');
    expect(prompt.system).toContain("EMPATIA PRIMEIRO");
  });

  it("without a persona, nothing about it appears", () => {
    const prompt = decidePrompt({ username: "x", fullName: null, roleGuess: "unknown" } as never, [], "interested", "ongoing", CONFIG);
    expect(prompt.system).not.toContain("COMO VOCÊ É E COMO FALA");
  });

  it("an invitation to download with no link in it gets the link, the first time", async () => {
    const { ctx, db } = setup({ classify: { intent: "interested" }, decide: { action: "reply", reply: "Rede social é onde mais ajuda. Baixa aí e me conta como foi 🙂" } }, "Rede");
    await processInbound(inbound("Rede"), ctx);
    const [reply] = replies(db);
    const payload = JSON.parse(reply!.payload);
    expect(payload.action).toBe("send_store_link");
    expect(payload.text).toContain(CONFIG.links.appStore ?? CONFIG.company.website);
  });
});

describe("a reply carrying the store link", () => {
  it("is sent as a store-link send instead of being refused (seen on 2026-11-19: the person got no answer)", async () => {
    const link = CONFIG.links.appStore ?? CONFIG.company.website;
    const { ctx, db } = setup({ classify: { intent: "asked_info" }, decide: { action: "reply", reply: `É o Scriptroom: ${link}` } }, "Qual aplicativo?");
    await processInbound(inbound("Qual aplicativo?"), ctx);
    const [reply] = replies(db);
    expect(JSON.parse(reply!.payload)).toMatchObject({ action: "send_store_link", text: `É o Scriptroom: ${link}` });
  });

  it("a link that is not the business's own is still refused", async () => {
    const { ctx, db } = setup({ classify: { intent: "asked_info" }, decide: { action: "reply", reply: "Olha aqui: https://exemplo-qualquer.com/app" } }, "Qual aplicativo?");
    await processInbound(inbound("Qual aplicativo?"), ctx);
    const texts = replies(db).map((r) => JSON.parse(r.payload).text as string);
    expect(texts.some((t) => t.includes("exemplo-qualquer"))).toBe(false);
  });
});

describe("asking for a referral", () => {
  const REFERRAL: BusinessConfig = { ...CONFIG, conversations: { ...CONFIG.conversations!, askReferral: true } };
  function setupReferral(ai: CannedAi, text: string) {
    const graph = fakeGraph([], { username: "joao.yt" }, undefined, [], [{ id: "m1", message: text, from: { id: "777", username: "joao.yt" }, created_time: new Date().toISOString() }]);
    return buildContext({ config: REFERRAL, graph, ai, env: { INBOUND_SETTLE_SECONDS: 0, REPLY_DELAY_MIN_SECONDS: 0, REPLY_DELAY_MAX_SECONDS: 0 } as never });
  }

  it("the prompt asks once, keeps the conversation open, and never asks for anyone's contact", () => {
    const prompt = decidePrompt({ username: "x", fullName: null, roleGuess: "unknown" } as never, [], "not_interested", "ongoing", REFERRAL);
    expect(prompt.system).toContain("INDICAÇÃO");
    expect(prompt.system).toContain("Nunca peça indicação duas vezes");
    expect(prompt.system).toContain("Não peça o @ nem o telefone");
    expect(decidePrompt({ username: "x", fullName: null, roleGuess: "unknown" } as never, [], "not_interested", "ongoing", CONFIG).system).not.toContain("INDICAÇÃO");
  });

  it("a 'no' gets thanks and the referral question, and the conversation stays open for the answer", async () => {
    const { ctx, db } = setupReferral({ classify: { intent: "not_interested" }, decide: { action: "ask", reply: "Tranquilo, obrigado por responder! Conhece alguém que grava vídeo pro trabalho e ia aproveitar?", pipeline_hint: "closed" } }, "Não gravo não");
    await processInbound(inbound("Não gravo não"), ctx);
    expect(getLeadByUsername(db, "joao.yt")!.channelState).toBe("api_active");
    expect(replies(db)).toHaveLength(1);
  });

  it("after the ask, a second 'no' closes, even if its intent is not 'not interested'", async () => {
    const { ctx, db } = setupReferral({ classify: { intent: "not_interested" }, decide: { action: "ask", reply: "Conhece alguém que grava vídeo e ia aproveitar?" } }, "Não gravo");
    await processInbound(inbound("Não gravo"), ctx);
    const lead = getLeadByUsername(db, "joao.yt")!;
    const second = buildContext({ db, config: REFERRAL, graph: fakeGraph([], { username: "joao.yt" }), ai: { classify: { intent: "ambiguous" }, decide: { action: "close", reply: "Sem problema, obrigado mesmo assim 🙏" } }, env: { INBOUND_SETTLE_SECONDS: 0, REPLY_DELAY_MIN_SECONDS: 0, REPLY_DELAY_MAX_SECONDS: 0 } as never });
    await processInbound(job("process_inbound", { mid: "m2", senderId: "777", recipientId: "biz", text: "Não conheço ninguém", timestamp: new Date().toISOString(), attachments: 0 }), second.ctx);
    const last = JSON.parse(replies(db).at(-1)!.payload);
    expect(last).toMatchObject({ action: "close", closeAfter: true });
    expect(getLeadByUsername(db, lead.username)!.pipelineState).toBe("closed");
  });
});

describe("links and names the business owns", () => {
  it("a tutorials page link goes in a normal reply, and is not taken for a store-link send", async () => {
    const tutorials = `${CONFIG.company.website.replace(/\/+$/, "")}/tutorials`;
    const { ctx, db } = setup({ classify: { intent: "asked_info" }, decide: { action: "reply", reply: `É na engrenagem, em Espelhar texto. O passo a passo: ${tutorials}` } }, "Como espelho o texto?");
    await processInbound(inbound("Como espelho o texto?"), ctx);
    expect(JSON.parse(replies(db)[0]!.payload)).toMatchObject({ action: "reply" });
  });

  it("a competitor's name that is also the name of one of our plans is not refused", async () => {
    const config: BusinessConfig = { ...CONFIG, offer: { ...CONFIG.offer, revenueModel: "Depois, o Teleprompter Pro, um plano só." }, conversations: { ...CONFIG.conversations!, competitorNames: ["Teleprompter Pro", "BIGVU"] } };
    const graph = fakeGraph([], { username: "joao.yt" }, undefined, [], [{ id: "m1", message: "quanto custa", from: { id: "777", username: "joao.yt" }, created_time: new Date().toISOString() }]);
    const { ctx, db } = buildContext({ config, graph, ai: { classify: { intent: "asked_pricing" }, decide: { action: "reply", reply: "Depois das 3 grátis, é o Teleprompter Pro." } }, env: { INBOUND_SETTLE_SECONDS: 0, REPLY_DELAY_MIN_SECONDS: 0, REPLY_DELAY_MAX_SECONDS: 0 } as never });
    await processInbound(inbound("quanto custa"), ctx);
    expect(JSON.parse(replies(db)[0]!.payload).text).toBe("Depois das 3 grátis, é o Teleprompter Pro.");
  });
});
