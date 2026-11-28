import { describe, expect, it } from "vitest";
import { TEST_CONFIG } from "./helpers";
import { storeLinkFor, type BusinessConfig } from "@/lib/config";
import { checkClaims } from "@/features/conversations/claims-guard";
import { onlyStoreLinks } from "@/features/conversations/engine";
import { decidePrompt } from "@/integrations/openrouter/prompts";

const CONFIG: BusinessConfig = { ...TEST_CONFIG, links: { ...TEST_CONFIG.links, appStore: "https://apps.apple.com/br/app/id1234567890", campaign: { providerToken: "123456789", conversation: "ig-dm-ia", comment: "ig-comentario", referral: "ig-indicacao" } } };

describe("store links tagged by channel", () => {
  it("each channel gets its own App Store campaign token", () => {
    expect(storeLinkFor(CONFIG, "conversation")).toBe("https://apps.apple.com/br/app/id1234567890?pt=123456789&ct=ig-dm-ia&mt=8");
    expect(storeLinkFor(CONFIG, "comment")).toContain("ct=ig-comentario");
    expect(storeLinkFor(CONFIG, "referral")).toContain("ct=ig-indicacao");
    expect(storeLinkFor({ ...CONFIG, links: { ...CONFIG.links, campaign: null } }, "conversation")).toBe("https://apps.apple.com/br/app/id1234567890");
  });

  it("a tagged link passes the claims guard and counts as the store link", () => {
    const text = `Baixa aqui: ${storeLinkFor(CONFIG, "conversation")}`;
    expect(checkClaims(text, CONFIG)).toEqual({ ok: true });
    expect(onlyStoreLinks(text, CONFIG)).toBe(true);
  });

  it("the conversation prompt hands the AI the tagged link", () => {
    const prompt = decidePrompt({ username: "x", fullName: null, roleGuess: "unknown" } as never, [], "interested", "ongoing", CONFIG);
    expect(prompt.system).toContain("ct=ig-dm-ia");
  });
});
