import { describe, expect, it } from "vitest";
import { openTestDatabase } from "@/db/client";
import { audit, listOpenExceptions, raiseException, recordLeadEvent } from "@/db/queries/events";
import { insertMessage, upsertDiscoveredLead } from "@/db/queries/leads";
import { activityBetween, resolveWaitingFor, waitingForOwner } from "@/db/queries/today";
import { money, usdBrl } from "@/lib/fx";
import { pullRelaySafely } from "@/integrations/instagram/relay";
import { getSetting } from "@/db/queries/settings";

const quote = (bid: string, status = 200): typeof fetch => (async () => new Response(JSON.stringify({ USDBRL: { bid } }), { status })) as typeof fetch;

function lead(db: ReturnType<typeof openTestDatabase>, username: string) {
  const upsert = upsertDiscoveredLead(db, "customers", { username, source: "inbound_dm" });
  if (!("lead" in upsert) || !upsert.lead) throw new Error("no lead");
  return upsert.lead;
}

describe("costs in reais and dollars", () => {
  it("fetches the day's quote once and keeps it for 12 hours", async () => {
    const db = openTestDatabase();
    const now = new Date("2026-11-28T12:00:00Z");
    expect(await usdBrl(db, { fetchImpl: quote("5.43"), now })).toMatchObject({ rate: 5.43, source: "live" });
    const later = new Date(now.getTime() + 3_600_000);
    expect(await usdBrl(db, { fetchImpl: (async () => { throw new Error("not called"); }) as typeof fetch, now: later })).toMatchObject({ rate: 5.43, source: "saved" });
  });

  it("a quote that fails falls back to the last one, then to an approximate rate, and a fixed .env rate wins", async () => {
    const db = openTestDatabase();
    expect((await usdBrl(db, { fetchImpl: quote("x", 500) })).source).toBe("approximate");
    await usdBrl(db, { fetchImpl: quote("5.2"), now: new Date("2026-11-01T00:00:00Z") });
    expect(await usdBrl(db, { fetchImpl: quote("x", 500) })).toMatchObject({ rate: 5.2, source: "saved" });
    expect(await usdBrl(db, { fixed: 6 })).toMatchObject({ rate: 6, source: "fixed" });
  });

  it("shows both currencies", () => {
    const m = money(1.6727, { rate: 5.5, at: null, source: "fixed" });
    expect(m.brl.replace(/\s/g, " ")).toBe("R$ 9,20");
    expect(m.usd.replace(/\s/g, " ")).toBe("US$ 1,67");
  });
});

describe("the Today page", () => {
  it("counts what the social seller did in the day", () => {
    const db = openTestDatabase();
    const ana = lead(db, "ana");
    const from = "2026-11-28T03:00:00.000Z";
    const to = "2026-11-29T03:00:00.000Z";
    audit(db, "worker", "post_comment", "https://www.instagram.com/p/X/", { outcome: "posted", author: "bia" });
    insertMessage(db, { leadId: ana.id, direction: "inbound", channel: "api", text: "oi", status: "received", sentAt: "2026-11-28T12:00:00.000Z" });
    insertMessage(db, { leadId: ana.id, direction: "outbound", channel: "api", text: "o link: https://apps.apple.com/app/id1", status: "sent", sentAt: "2026-11-28T12:01:00.000Z" });
    insertMessage(db, { leadId: ana.id, direction: "outbound", channel: "api", text: "simulada", status: "dry_run", sentAt: "2026-11-28T12:02:00.000Z" });
    recordLeadEvent(db, ana.id, "welcome_dm_sent", "browser");
    const day = activityBetween(db, from, to, "apps.apple.com");
    expect(day).toMatchObject({ peopleWrote: 1, messagesSent: 1, storeLinks: 1 });
    expect(activityBetween(db, "2000-01-01", "2100-01-01", "apps.apple.com")).toMatchObject({ postComments: 1, welcomes: 1 });
  });

  it("one person waiting is one row, however many notices; answering clears them all", () => {
    const db = openTestDatabase();
    const rod = lead(db, "rodrigo");
    for (let i = 0; i < 4; i += 1) raiseException(db, "human_review", "@rodrigo respondeu enquanto estava em revisão humana", { leadId: rod.id });
    raiseException(db, "human_review", "@rodrigo escreveu numa conversa que você está levando à mão");
    raiseException(db, "human_review", "@carla escreveu numa conversa que você está levando à mão");
    raiseException(db, "relay_unreachable", "Caixa de entrada fora do ar");
    const waiting = waitingForOwner(db, "1970-01-01", 50);
    expect(waiting.map((w) => w.username).sort()).toEqual(["carla", "rodrigo"]);
    expect(waiting.find((w) => w.username === "rodrigo")?.count).toBe(5);
    resolveWaitingFor(db, rod.id);
    expect(waitingForOwner(db, "1970-01-01", 50).map((w) => w.username)).toEqual(["carla"]);
    expect(listOpenExceptions(db).map((e) => e.kind).sort()).toEqual(["human_review", "relay_unreachable"]);
  });
});

describe("system notices that fix themselves", () => {
  it("the Cloudflare inbox answering again clears its 'unreachable' notices", async () => {
    const db = openTestDatabase();
    raiseException(db, "relay_unreachable", "Caixa de entrada na Cloudflare indisponível: fetch failed");
    const fetchOk = (async () => new Response(JSON.stringify({ events: [], last: 0 }), { status: 200 })) as typeof fetch;
    const original = globalThis.fetch;
    globalThis.fetch = fetchOk;
    try {
      await pullRelaySafely(db, { url: "https://relay.example", token: "t" });
    } finally {
      globalThis.fetch = original;
    }
    expect(getSetting<string | null>(db, "relay.lastOkAt", null)).not.toBeNull();
    expect(listOpenExceptions(db)).toHaveLength(0);
  });
});
