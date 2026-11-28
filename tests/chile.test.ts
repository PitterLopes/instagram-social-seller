import { describe, expect, it } from "vitest";
import { CHILE_CONFIG, SAMPLE_PROFILES, TEST_CONFIG, buildContext } from "./helpers";
import { checkClaims } from "@/features/conversations/claims-guard";
import { fillOpening, firstNameOf, OPENING_TEXTS_ES, professionOf } from "@/features/experiments/opening-texts";
import { ensureOpeningExperiment, listExperiments } from "@/features/experiments/queries";
import { guessLanguage, scoreProfile } from "@/features/leads/scoring";
import { decidePrompt, leadLanguage, openingPrompt } from "@/integrations/openrouter/prompts";
import { getLead, getLeadByUsername, listMessages, upsertDiscoveredLead, updateLeadFields } from "@/db/queries/leads";
import { openTestDatabase } from "@/db/client";
import { discoverProfiles } from "@/worker/handlers/discover";
import { enrichAndScore } from "@/worker/handlers/enrich";
import { sendFirstDm } from "@/worker/handlers/first-dm";
import { jobs, type Job } from "@/db/schema";
import { eq } from "drizzle-orm";
import { scheduleTick } from "@/worker/scheduler";
import type { FakeBrowserOptions } from "@/integrations/browser/fake";

function job(type: Job["type"], payload: Record<string, unknown>, leadId?: string): Job {
  const now = new Date().toISOString();
  return { id: `job-${Math.random().toString(36).slice(2)}`, type, payload: JSON.stringify(payload), status: "running", runAt: now, attempts: 1, maxAttempts: 3, lastError: null, lockedAt: now, lockedBy: "test", idempotencyKey: null, leadId: leadId ?? null, finishedAt: null, createdAt: now, updatedAt: now };
}

const recent = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const CAMILA: NonNullable<FakeBrowserOptions["profiles"]>[number] = {
  username: "camila.abogada",
  exists: true,
  isPrivate: false,
  fullName: "Camila Rojas",
  bio: "Abogada de familia 🇨🇱 Las Condes, Santiago. Te explico tus derechos en videos cortos. Agenda tu hora en el link.",
  category: "Abogado",
  followers: 5200,
  following: 600,
  posts: 140,
  isBusiness: true,
  externalUrl: "https://wa.me/56912345678",
  location: "Las Condes, Chile",
  recentPostsSummary: "Reels sobre pensión de alimentos",
  recentPosts: [
    { url: "https://www.instagram.com/reel/cl1/", caption: "¿Sabías que puedes pedir la pensión de alimentos sin abogado? Hoy te explico cómo funciona y qué necesitas para empezar.", postedAt: recent(2), kind: "reel" },
    { url: "https://www.instagram.com/reel/cl2/", caption: "Grabé este video con las 3 dudas que más me llegan en la consulta. Si te sirvió, compártelo con quien lo necesite.", postedAt: recent(8), kind: "reel" },
  ],
  lastPublicPostAt: recent(2),
  keywords: ["abogada"],
};

const MEXICAN = { ...CAMILA, username: "lic.mariana.mx", fullName: "Mariana López", bio: "Abogada de familia en CDMX 🇲🇽. Te explico tus derechos en videos cortos. Agenda tu cita.", location: "Ciudad de México", externalUrl: null, keywords: ["abogada"] };

describe("Chile: language", () => {
  it("tells Spanish from Portuguese and English", () => {
    expect(guessLanguage("¿Sabías que puedes pedir la pensión de alimentos? Hoy te explico cómo funciona y qué necesitas para empezar con los papeles del tribunal.")).toBe("es");
    expect(guessLanguage("Alinhador invisível dói? Gravei esse vídeo respondendo as dúvidas que mais chegam, com muito carinho para você que tem medo.")).toBe("pt");
    expect(guessLanguage("Here is what you get when you train with us: the best coaches and a plan that works for your goals")).toBe("en");
  });
  it("a Brazilian caption with words Spanish also writes stays Portuguese", () => {
    expect(guessLanguage("Esta semana todo mundo me perguntou sobre isso, então gravei para você: uma dica com muito cuidado.")).toBe("pt");
  });
});

describe("Chile: who qualifies", () => {
  it("a Chilean professional in Spanish qualifies; the same profile in Mexico or in Brazil does not", () => {
    const camila = scoreProfile(CAMILA, CHILE_CONFIG);
    expect(camila.qualified, camila.reasons.join(" | ")).toBe(true);
    expect(camila.reasons).toContain("location in Chile");
    const mexican = scoreProfile(MEXICAN, CHILE_CONFIG);
    expect(mexican.qualified).toBe(false);
    expect(mexican.reasons).toContain("nothing in the profile places the person in Chile");
    const brazilian = scoreProfile(SAMPLE_PROFILES![0]!, CHILE_CONFIG);
    expect(brazilian.qualified).toBe(false);
  });
  it("a warm commenter also needs to be in Chile", () => {
    expect(scoreProfile({ ...MEXICAN, warm: true }, CHILE_CONFIG).qualified).toBe(false);
    expect(scoreProfile({ ...CAMILA, warm: true }, CHILE_CONFIG).qualified).toBe(true);
  });
  it("without location terms the Brazilian business behaves as before", () => {
    expect(scoreProfile(SAMPLE_PROFILES![0]!, TEST_CONFIG).qualified).toBe(true);
  });
});

describe("Chile: the approved opening", () => {
  const text = OPENING_TEXTS_ES.cold[0]!.text;
  it("fills the name, the owner and the profession, and passes the claims guard", () => {
    const filled = fillOpening(text, "Camila", CHILE_CONFIG, "abogadas");
    expect(filled).toMatch(/^¡Hola, Camila! Soy Ana, desarrollador/);
    expect(filled).toContain("guiones de venta personalizados para abogadas.");
    expect(filled).toContain("un grupo chico de profesionales chilenos");
    expect(filled).not.toMatch(/[{}]|https?:\/\//);
    expect(filled.length).toBeLessThanOrEqual(520);
    expect(checkClaims(filled, CHILE_CONFIG).ok).toBe(true);
  });
  it("without a name or a profession it still reads naturally", () => {
    const filled = fillOpening(text, null, CHILE_CONFIG, null);
    expect(filled).toMatch(/^¡Hola! Soy Ana,/);
    expect(filled).toContain("personalizados para tu rubro.");
  });
  it("reads the profession as Chile says it, in the feminine when the profile does", () => {
    expect(professionOf({ fullName: "Camila Rojas", category: "Abogado", bio: "Abogada de familia" })).toBe("abogadas");
    expect(professionOf({ fullName: "Diego Soto", category: null, bio: "Kinesiólogo deportivo · Viña del Mar" })).toBe("kinesiólogos");
    expect(professionOf({ fullName: "Fran", category: null, bio: "Corredora de propiedades en Las Condes" })).toBe("corredoras de propiedades");
    expect(professionOf({ fullName: "Ps. Valentina", category: null, bio: "Psicóloga clínica, adultos" })).toBe("psicólogas");
    expect(professionOf({ fullName: "Nutri Jose", category: null, bio: "Nutricionista deportivo" })).toBe("nutricionistas");
    expect(professionOf({ fullName: "Ana", category: null, bio: "Las propiedades de la avena para tu desayuno" })).toBeNull();
    expect(professionOf({ fullName: "Tomás", category: null, bio: "Viajes y café" })).toBeNull();
  });
  it("takes the first name past Chilean titles and leaves businesses without one", () => {
    expect(firstNameOf({ fullName: "Ps. Camila Rojas", roleGuess: "owner" })).toBe("Camila");
    expect(firstNameOf({ fullName: "Klga. Paula Díaz", roleGuess: "owner" })).toBe("Paula");
    expect(firstNameOf({ fullName: "Clínica Dental Sonrisa", roleGuess: "unknown" })).toBeNull();
  });
});

describe("Chile: the claims guard reads Spanish", () => {
  it("blocks Spanish superlatives, guarantees, reach promises, discounts and credential asks", () => {
    expect(checkClaims("Es la mejor app del mercado.", CHILE_CONFIG).ok).toBe(false);
    expect(checkClaims("Resultados garantizados en un mes.", CHILE_CONFIG).ok).toBe(false);
    expect(checkClaims("Con esto vas a tener más seguidores.", CHILE_CONFIG).ok).toBe(false);
    expect(checkClaims("Te dejo un cupón de descuento.", CHILE_CONFIG).ok).toBe(false);
    expect(checkClaims("Mándame tu RUT y tu contraseña.", CHILE_CONFIG).ok).toBe(false);
    expect(checkClaims("Ya lo usan miles de profesionales.", CHILE_CONFIG).ok).toBe(false);
  });
  it("lets an honest Spanish reply through", () => {
    expect(checkClaims("¡Buenísimo! Es la palabra clave: guiones para tu rubro. Cuando lo quieras, me avisas y te activo el Premium.", CHILE_CONFIG).ok).toBe(true);
  });
});

describe("Chile: the model writes Chilean Spanish", () => {
  function chileanLead() {
    const db = openTestDatabase();
    const created = upsertDiscoveredLead(db, "customers", { username: "camila.abogada", source: "search", sourceDetail: "#abogadochile", bio: CAMILA.bio });
    if (created.status !== "created") throw new Error("fixture");
    updateLeadFields(db, created.lead.id, { recentPosts: JSON.stringify(CAMILA.recentPosts) });
    return getLead(db, created.lead.id)!;
  }
  it("asks for Spanish with the audience's region in the opening and in the replies", () => {
    const lead = chileanLead();
    expect(leadLanguage(lead, CHILE_CONFIG)).toBe("es");
    const opening = openingPrompt(lead, { style: "honest_peer" }, CHILE_CONFIG).system;
    expect(opening).toMatch(/LÍNGUA: espanhol/);
    const reply = decidePrompt(lead, [], "interested", "first_reply", CHILE_CONFIG).system;
    expect(reply).toMatch(/Responda sempre em espanhol/);
    expect(reply).toContain(`REGIÃO DO PÚBLICO: ${CHILE_CONFIG.icp.geography}`);
  });
  it("a profile too short to read falls back to the business's language", () => {
    const db = openTestDatabase();
    const created = upsertDiscoveredLead(db, "customers", { username: "x.cl", source: "search", sourceDetail: "#abogadochile", bio: "🇨🇱" });
    if (created.status !== "created") throw new Error("fixture");
    expect(leadLanguage(getLead(db, created.lead.id)!, CHILE_CONFIG)).toBe("es");
    expect(leadLanguage(getLead(db, created.lead.id)!, TEST_CONFIG)).toBe("pt");
  });
});

describe("Chile: the switch from Brazil", () => {
  it("the Chilean opening experiment replaces the Portuguese one", () => {
    const db = openTestDatabase();
    const pt = ensureOpeningExperiment(db, "customers", "cold", "pt");
    const es = ensureOpeningExperiment(db, "customers", "cold", "es");
    expect(es.name).toMatch(/\(Chile\)$/);
    const all = listExperiments(db);
    expect(all.find((e) => e.id === pt.id)!.status).toBe("concluded");
    expect(all.find((e) => e.id === es.id)!.status).toBe("running");
  });

  it("a Chilean lead goes from discovery to a Spanish first DM in dry-run", async () => {
    const { ctx, db, browser } = buildContext({ config: CHILE_CONFIG, browser: { profiles: [CAMILA, MEXICAN] } });
    expect((await discoverProfiles(job("discover_profiles", { funnel: "customers", query: "abogada", limit: 10 }), ctx)).kind).toBe("done");
    const camila = getLeadByUsername(db, "camila.abogada")!;
    const mariana = getLeadByUsername(db, "lic.mariana.mx")!;
    await enrichAndScore(job("enrich_and_score", { leadId: camila.id }, camila.id), ctx);
    await enrichAndScore(job("enrich_and_score", { leadId: mariana.id }, mariana.id), ctx);
    expect(getLead(db, camila.id)!.pipelineState).toBe("qualified");
    expect(getLead(db, mariana.id)!.pipelineState).toBe("closed");
    const result = await sendFirstDm(job("send_first_dm", { leadId: camila.id }, camila.id), ctx);
    expect(result).toMatchObject({ kind: "done", note: "dry-run" });
    expect(browser.sent[0]!.text).toMatch(/^¡Hola, Camila! Soy Ana, .*para abogadas\. .*¿Te tinca probarla\?$/);
    expect(listMessages(db, camila.id)[0]!.status).toBe("dry_run");
  });

  it("a Brazilian lead qualified before the switch is closed, not messaged", async () => {
    const before = buildContext();
    const discovered = await discoverProfiles(job("discover_profiles", { funnel: "customers", query: "dentista", limit: 10 }), before.ctx);
    expect(discovered.kind).toBe("done");
    const ana = getLeadByUsername(before.db, "dra.ana.sorriso")!;
    await enrichAndScore(job("enrich_and_score", { leadId: ana.id }, ana.id), before.ctx);
    expect(getLead(before.db, ana.id)!.pipelineState).toBe("qualified");
    const after = buildContext({ db: before.db, config: CHILE_CONFIG });
    const result = await sendFirstDm(job("send_first_dm", { leadId: ana.id }, ana.id), after.ctx);
    expect(result).toMatchObject({ kind: "done", note: "closed: no longer in the audience" });
    expect(after.browser.sent).toHaveLength(0);
    expect(getLead(before.db, ana.id)!.pipelineState).toBe("closed");
  });
});

describe("Chrome 156 with no tab open", () => {
  it("recognizes the refusal that a blank tab fixes", async () => {
    const { isNoPageTargetError } = await import("@/integrations/browser/cdp");
    expect(isNoPageTargetError(new Error("browserType.connectOverCDP: Protocol error (Browser.setDownloadBehavior): Browser context management is not supported."))).toBe(true);
    expect(isNoPageTargetError(new Error("connect ECONNREFUSED 127.0.0.1:9222"))).toBe(false);
  });
});

describe("Chile: only active video creators in the target trades", () => {
  const ACTIVE = { ...CHILE_CONFIG, icp: { ...CHILE_CONFIG.icp, requireKeyword: true, requireReel: true, maxDaysSinceLastPost: 30, excludeTerms: ["gimnasio", "gym", "personal trainer"] } };

  it("a lawyer with recent reels qualifies", () => {
    const camila = scoreProfile(CAMILA, ACTIVE);
    expect(camila.qualified, camila.reasons.join(" | ")).toBe(true);
  });
  it("without a reel among the latest posts she does not, warm or cold", () => {
    const photos = { ...CAMILA, recentPosts: CAMILA.recentPosts!.map((p) => ({ ...p, kind: "post" as const })) };
    const cold = scoreProfile(photos, ACTIVE);
    expect(cold.qualified).toBe(false);
    expect(cold.reasons).toContain("no reel among the latest posts: does not record video now");
    expect(scoreProfile({ ...photos, warm: true }, ACTIVE).qualified).toBe(false);
  });
  it("with the newest post older than 30 days she does not", () => {
    const old = { ...CAMILA, recentPosts: CAMILA.recentPosts!.map((p) => ({ ...p, postedAt: recent(45) })), lastPublicPostAt: recent(45) };
    const scored = scoreProfile(old, ACTIVE);
    expect(scored.qualified).toBe(false);
    expect(scored.reasons).toContain("no post in the last 30 days");
  });
  it("a gym in Santiago is outside the audience", () => {
    const gym = { ...CAMILA, username: "gimnasio.demo", fullName: "Club Santiago Gym", bio: "Gimnasio en Providencia, Santiago 🇨🇱. Clases y entrenamiento.", category: "Gimnasio" };
    expect(scoreProfile(gym, ACTIVE).qualified).toBe(false);
  });
  it("the opening names the creator market and the specialists by what they are", () => {
    expect(professionOf({ fullName: "Lente Sur", bio: "Productora audiovisual en Santiago. Videos para marcas y profesionales.", category: null })).toBe("productoras audiovisuales");
    expect(professionOf({ fullName: "Agencia Norte", bio: "Agencia de marketing para dentistas y clínicas 🇨🇱", category: null })).toBe("agencias de marketing y contenido");
    expect(professionOf({ fullName: "Tomás Vidal", bio: "Videomaker y fotógrafo | Viña del Mar", category: null })).toBe("videomakers");
    expect(professionOf({ fullName: "Dra. Paula Soto", bio: "Médica estética | Vitacura", category: null })).toBe("médicas estéticas");
    expect(professionOf({ fullName: "Dr. Ignacio Mena", bio: "Dermatólogo. Lo Barnechea", category: null })).toBe("dermatólogos");
    expect(professionOf({ fullName: "Fernanda Ruiz", bio: "Asesora inmobiliaria | inversión en Santiago", category: null })).toBe("asesoras inmobiliarias");
    expect(professionOf({ fullName: "Escuela Reel", bio: "Escuela de creadores de contenido. Aprende a grabar tus videos.", category: null })).toBe("escuelas de creadores de contenido");
  });
});

describe("Chile: discovery searches only the city hashtags", () => {
  const queriesScheduled = (searchKeywords: boolean): string[] => {
    const config = { ...CHILE_CONFIG, icp: { ...CHILE_CONFIG.icp, hashtags: ["dentistalascondes", "abogadovitacura"], keywords: ["curso de oratoria", "dentista"], warmQueries: [], searchKeywords } };
    const { ctx, db } = buildContext({ config, env: { DISCOVERY_QUERIES_PER_DAY: 4 } });
    scheduleTick(ctx);
    return db.select().from(jobs).where(eq(jobs.type, "discover_profiles")).all().map((r) => (JSON.parse(r.payload) as { query: string }).query);
  };
  it("with searchKeywords off, the loose keywords are never searched", () => {
    expect(queriesScheduled(false).sort()).toEqual(["#abogadovitacura", "#dentistalascondes"]);
  });
  it("with it on (the default), the keywords join the rotation as before", () => {
    expect(queriesScheduled(true)).toContain("curso de oratoria");
  });
});
