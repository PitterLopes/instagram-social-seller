import { describe, expect, it } from "vitest";
import { buildContext } from "./helpers";
import { enqueue } from "@/db/queries/jobs";
import { getLeadByUsername } from "@/db/queries/leads";
import { runOnce } from "@/worker/index";
import { setSetting } from "@/db/queries/settings";
import { isPostUrl } from "@/worker/handlers/discover";

const POST = "https://www.instagram.com/reel/Cx1Teleprompter/";

describe("discovery from the comments of a post", () => {
  it("tells a post link from a keyword", () => {
    expect(isPostUrl(POST)).toBe(true);
    expect(isPostUrl("https://www.instagram.com/p/ABC123/")).toBe(true);
    expect(isPostUrl("#teleprompter")).toBe(false);
    expect(isPostUrl("teleprompter iphone")).toBe(false);
  });

  it("in a keyword search, the authors come in as before and the commenters of the viral posts come in too", async () => {
    const viralUrl = "https://www.instagram.com/p/fake-dra.ana.sorriso/";
    const { ctx, db } = buildContext({ browser: { viralComments: { "dra.ana.sorriso": 120 }, commenters: { [viralUrl]: ["fan.one", "fan.two"], "https://www.instagram.com/p/fake-studio.pilates.rj/": ["never.read"] } } });
    enqueue(db, "discover_profiles", { funnel: "customers", query: "#dentista", limit: 12 }, { idempotencyKey: "discover:#dentista:test" });
    await runOnce(ctx, 1);
    expect(getLeadByUsername(db, "dra.ana.sorriso")?.source).toBe("search");
    const fan = getLeadByUsername(db, "fan.one");
    expect(fan?.source).toBe("comments");
    expect(fan?.sourceDetail).toContain("120 comentários");
    expect(getLeadByUsername(db, "never.read")).toBeNull();
  });

  it("with real sending on, the commenter's comment is liked before anything else", async () => {
    const viralUrl = "https://www.instagram.com/p/fake-dra.ana.sorriso/";
    const { ctx, db, browser } = buildContext({ env: { BROWSER_SEND_ENABLED: true }, browser: { viralComments: { "dra.ana.sorriso": 120 }, commenters: { [viralUrl]: ["fan.one"] } } });
    setSetting(db, "browser.sendEnabled", true);
    enqueue(db, "discover_profiles", { funnel: "customers", query: "#dentista", limit: 12 }, { idempotencyKey: "discover:#dentista:like" });
    await runOnce(ctx, 1);
    expect(browser.likedComments).toEqual(["fan.one"]);
  });

  it("registers the commenters as leads with the post as their source", async () => {
    const { ctx, db } = buildContext({ browser: { commenters: { [POST]: ["maria.grava", "joao.conteudo", "dra.ana.sorriso"] } } });
    enqueue(db, "discover_profiles", { funnel: "customers", query: POST, limit: 12 }, { idempotencyKey: `discover:${POST}:test` });
    await runOnce(ctx, 1);
    const maria = getLeadByUsername(db, "maria.grava");
    expect(maria?.source).toBe("comments");
    expect(maria?.sourceDetail).toBe(`comentários de ${POST}`);
    expect(getLeadByUsername(db, "joao.conteudo")).not.toBeNull();
  });

  it("on the product's own subject, the commenters are warm leads and the authors (who sell the subject) are not taken", async () => {
    const postUrl = "https://www.instagram.com/p/fake-loja.teleprompter/";
    const { ctx, db, browser } = buildContext({
      env: { BROWSER_SEND_ENABLED: true, WARM_LIKES_PER_POST: 1 },
      browser: { profiles: [{ username: "loja.teleprompter", bio: "teleprompter", keywords: ["teleprompter"] } as never], viralComments: { "loja.teleprompter": 12 }, commenters: { [postUrl]: ["maria.grava", "joao.conteudo"] } },
    });
    setSetting(db, "browser.sendEnabled", true);
    enqueue(db, "discover_profiles", { funnel: "customers", query: "#teleprompter", limit: 12, warm: true }, { idempotencyKey: "discover:warm:test" });
    await runOnce(ctx, 1);
    expect(getLeadByUsername(db, "loja.teleprompter")).toBeNull();
    const maria = getLeadByUsername(db, "maria.grava");
    expect(maria?.source).toBe("teleprompter_comments");
    expect(maria?.sourceDetail).toContain("comentou em post de teleprompter");
    expect(getLeadByUsername(db, "joao.conteudo")?.source).toBe("teleprompter_comments");
    expect(browser.likedComments).toEqual(["maria.grava"]);
  });
});
