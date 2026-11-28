import { describe, expect, it } from "vitest";
import { openTestDatabase } from "@/db/client";
import { TEST_CONFIG } from "./helpers";
import { OpenRouterClient, type ModelTransport } from "@/integrations/openrouter/client";
import { ConversationEngine } from "@/features/conversations/engine";
import { openingPrompt } from "@/integrations/openrouter/prompts";
import { updateLeadFields, upsertDiscoveredLead, getLead } from "@/db/queries/leads";
import type { BusinessConfig } from "@/lib/config";

const MESSAGE = "Oi! Vi o cuidado com que você explica nutrição para quem treina. Eu também gravo sozinho, sem time, e estou construindo um teleprompter para iPhone. Testar e me dizer o que não funcionou me ajuda; um não também ajuda. Topa?";

function transportReturning(postIndex: number): ModelTransport {
  return async (body) => ({
    status: 200,
    data: { choices: [{ message: { content: JSON.stringify({ post_index: postIndex, detail_used: "o conjunto do perfil", message: MESSAGE }) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.0001 }, model: body.model as string },
  });
}

function withFocus(focus: BusinessConfig["offer"]["complimentFocus"]): BusinessConfig {
  return { ...TEST_CONFIG, offer: { ...TEST_CONFIG.offer, complimentFocus: focus } };
}

function leadWithPosts() {
  const db = openTestDatabase();
  const created = upsertDiscoveredLead(db, "customers", { username: "nutri.joao", source: "search", sourceDetail: "#nutricionista" });
  if (created.status !== "created") throw new Error("fixture lead not created");
  const lead = created.lead;
  updateLeadFields(db, lead.id, { recentPosts: JSON.stringify([{ url: "https://www.instagram.com/p/abc/", caption: "Proteína antes ou depois do treino?", kind: "reel", postedAt: null }]) });
  return { db, lead: getLead(db, lead.id)! };
}

describe("the compliment focus of the opening", () => {
  it("in profile mode, an opening that names no single post is accepted", async () => {
    const { db, lead } = leadWithPosts();
    const engine = new ConversationEngine(db, new OpenRouterClient(db, { apiKey: "t", mainModel: "m", fastModel: "f", monthlyBudgetUsd: 10, transport: transportReturning(0) }), withFocus("profile"));
    const out = await engine.writeOpening(lead, { style: "honest_peer" });
    expect(out.message).toBe(MESSAGE);
    expect(out.detailUsed).toBe("o conjunto do perfil");
  });

  it("in post mode, the same opening is refused for not referencing a real post", async () => {
    const { db, lead } = leadWithPosts();
    const engine = new ConversationEngine(db, new OpenRouterClient(db, { apiKey: "t", mainModel: "m", fastModel: "f", monthlyBudgetUsd: 10, transport: transportReturning(0) }), withFocus("post"));
    await expect(engine.writeOpening(lead, { style: "honest_peer" })).rejects.toThrow(/opening_refused_twice/);
  });

  it("the prompt asks for the body of work in profile mode and for one real post in post mode", () => {
    const { lead } = leadWithPosts();
    expect(openingPrompt(lead, { style: "honest_ask" }, withFocus("profile")).system).toMatch(/conjunto do perfil/);
    expect(openingPrompt(lead, { style: "honest_ask" }, withFocus("profile")).system).toMatch(/dificuldade de criar conteúdo/);
    expect(openingPrompt(lead, { style: "honest_ask" }, withFocus("post")).system).toMatch(/UM post real/);
  });
});
