import { describe, expect, it } from "vitest";
import { checkClaims } from "@/features/conversations/claims-guard";
import { leadLanguage, openingPrompt } from "@/integrations/openrouter/prompts";
import { TEST_CONFIG } from "./helpers";
import { openTestDatabase } from "@/db/client";
import { getLead, updateLeadFields, upsertDiscoveredLead } from "@/db/queries/leads";

function lead(bio: string, caption: string) {
  const db = openTestDatabase();
  const created = upsertDiscoveredLead(db, "customers", { username: "creator.en", source: "search", sourceDetail: "#teleprompter", bio });
  if (created.status !== "created") throw new Error("fixture");
  updateLeadFields(db, created.lead.id, { recentPosts: JSON.stringify([{ url: "https://www.instagram.com/p/x/", caption, postedAt: null, kind: "reel" }]) });
  return getLead(db, created.lead.id)!;
}

describe("English leads", () => {
  it("the opening is asked in English when the person publishes in English", () => {
    const en = lead("Content creator helping coaches film with confidence", "Here is what I learned when I started filming for my clients and what you can do about it");
    expect(leadLanguage(en)).toBe("en");
    expect(openingPrompt(en, { style: "honest_peer" }, TEST_CONFIG).system).toMatch(/inglês natural/);
    const pt = lead("Dentista. Gravo para você entender seu sorriso", "Hoje eu explico para você o que muda com o alinhador e como isso ajuda quem tem medo");
    expect(leadLanguage(pt)).toBe("pt");
    expect(openingPrompt(pt, { style: "honest_peer" }, TEST_CONFIG).system).toMatch(/português do Brasil/);
  });

  it("the claims guard reads English promises too", () => {
    expect(checkClaims("This is the best app and it will double your reach, guaranteed.", TEST_CONFIG).ok).toBe(false);
    expect(checkClaims("Thousands of users already use it, here is a discount coupon.", TEST_CONFIG).ok).toBe(false);
    expect(checkClaims("I am building a teleprompter for iPhone and would love your honest feedback.", TEST_CONFIG).ok).toBe(true);
  });
});
