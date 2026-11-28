import { describe, expect, it } from "vitest";
import { normalizeUsername } from "@/features/leads/dedupe";
import { guessRole, scoreProfile } from "@/features/leads/scoring";
import { TEST_CONFIG, SAMPLE_PROFILES } from "./helpers";

describe("normalizeUsername", () => {
  it("strips @, URL and case", () => {
    expect(normalizeUsername("@Dra.Ana_Sorriso")).toBe("dra.ana_sorriso");
    expect(normalizeUsername("https://www.instagram.com/dono.da.conta/?hl=pt")).toBe("dono.da.conta");
  });
  it("rejects garbage", () => {
    expect(() => normalizeUsername("not a handle!")).toThrow();
  });
});

describe("scoreProfile", () => {
  it("qualifies a dentist with council number and content", () => {
    const score = scoreProfile(SAMPLE_PROFILES![0]!, TEST_CONFIG);
    expect(score.qualified).toBe(true);
    expect(score.roleGuess).toBe("owner");
    expect(score.reasons.some((r) => r.includes("reel"))).toBe(true);
    expect(score.score).toBeGreaterThanOrEqual(50);
  });
  const ENGLISH_PROFILE = { ...SAMPLE_PROFILES![0]!, bio: "Personal trainer in Huntington. Book your free session with the link below", recentPosts: [{ caption: "Here is what you get when you train with us: the best coaches and a plan that works for your goals", postedAt: new Date().toISOString(), kind: "reel" as const }] };
  it("never qualifies a profile that writes in English when the business only works in Portuguese", () => {
    const en = scoreProfile(ENGLISH_PROFILE, { ...TEST_CONFIG, icp: { ...TEST_CONFIG.icp, languages: ["pt-BR"] } });
    expect(en.qualified).toBe(false);
    expect(en.reasons).toContain("bio and captions read as English, not Portuguese");
  });
  it("accepts the same English profile when English is one of the configured languages", () => {
    const en = scoreProfile(ENGLISH_PROFILE, { ...TEST_CONFIG, icp: { ...TEST_CONFIG.icp, languages: ["pt-BR", "en"] } });
    expect(en.reasons).toContain("writes in English");
    expect(en.reasons.some((r) => r.includes("not in Portuguese"))).toBe(false);
  });
  it("exclude terms and the keyword requirement let a business define its audience by trade", () => {
    const strict = { ...TEST_CONFIG, icp: { ...TEST_CONFIG.icp, keywords: ["escritório de contabilidade", "software house"], excludeTerms: ["clínica", "dentista", "celular"], requireKeyword: true } };
    const clinic = scoreProfile({ ...SAMPLE_PROFILES![0]!, fullName: "Clínica Sorriso", category: null, bio: "Clínica odontológica. Dentista há 20 anos, equipe de 6 pessoas atendendo pelo WhatsApp." }, strict);
    expect(clinic.qualified).toBe(false);
    expect(clinic.reasons.some((r) => r.startsWith("outside the audience: clinica"))).toBe(true);
    const nobody = scoreProfile({ ...SAMPLE_PROFILES![0]!, fullName: "Ana", username: "ana.empreende", category: null, bio: "Empreendedora. Equipe de atendimento pelo WhatsApp, vários setores." }, strict);
    expect(nobody.qualified).toBe(false);
    expect(nobody.reasons).toContain("none of the ICP keywords in the profile");
    const accountant = scoreProfile({ ...SAMPLE_PROFILES![0]!, fullName: "Contábil Ana", username: "contabil.ana", category: null, bio: "Escritório de contabilidade com 12 colaboradores. Atendemos 300 empresas." }, strict);
    expect(accountant.reasons.some((r) => r.startsWith("outside the audience"))).toBe(false);
    expect(accountant.reasons).not.toContain("none of the ICP keywords in the profile");
  });
  it("never qualifies a competitor, whatever the language", () => {
    const tool = scoreProfile({ ...SAMPLE_PROFILES![0]!, fullName: "PromptPro", bio: "O app de teleprompter que escreve seus roteiros com IA. Baixe grátis na App Store.", externalUrl: "https://apps.apple.com/br/app/id123" }, TEST_CONFIG);
    expect(tool.qualified).toBe(false);
    expect(tool.reasons.some((r) => r.includes("competitor"))).toBe(true);
    // The real case of 2026-10-14: no "app" in the bio, but Instagram files the account as a product and the bio is about scripts and teleprompters.
    const bigvu = scoreProfile({ ...SAMPLE_PROFILES![0]!, fullName: "BIGVU", followers: 5000, category: null, bio: "181 mil seguidores\nProduto/serviço\nYour personal AI TV studio: Script, Style, Shoot and Share.\nTeleprompter 🎬\ncontent planner" }, TEST_CONFIG);
    expect(bigvu.qualified).toBe(false);
    expect(bigvu.reasons.some((r) => r.includes("competitor"))).toBe(true);
    const creator = scoreProfile({ ...SAMPLE_PROFILES![0]!, bio: "Dentista. Gravo meus Reels com um app de teleprompter e ensino sobre alinhadores." }, TEST_CONFIG);
    expect(creator.reasons.some((r) => r.includes("competitor"))).toBe(false);
  });
  it("never qualifies a profile without a readable post, however good the bio", () => {
    const score = scoreProfile({ ...SAMPLE_PROFILES![0]!, recentPosts: [] }, TEST_CONFIG);
    expect(score.qualified).toBe(false);
    expect(score.reasons).toContain("no public post could be read");
  });
  it("rejects a student", () => {
    const score = scoreProfile(SAMPLE_PROFILES![1]!, TEST_CONFIG);
    expect(score.qualified).toBe(false);
    expect(score.roleGuess).toBe("employee");
  });
  it("penalises stale accounts and never qualifies accounts above the follower ceiling", () => {
    const stale = scoreProfile({ username: "x", bio: "Dentista CRO 1", followers: 500, lastPublicPostAt: new Date(Date.now() - 120 * 86_400_000).toISOString() }, TEST_CONFIG);
    expect(stale.reasons).toContain("no public post in 60 days");
    expect(stale.qualified).toBe(false);
    const big = scoreProfile({ ...SAMPLE_PROFILES![0]!, followers: 159_000 }, TEST_CONFIG);
    expect(big.qualified).toBe(false);
    expect(big.reasons.some((r) => r.startsWith("too many followers"))).toBe(true);
  });
  it("guesses roles from bio patterns", () => {
    expect(guessRole("Fundadora da clínica", "")).toBe("decision_maker");
    expect(guessRole("Clínica odontológica com 3 unidades", "")).toBe("store");
    expect(guessRole("Recepcionista na clínica X", "")).toBe("employee");
  });
});

describe("scoreProfile for someone who commented on a teleprompter post", () => {
  const stranger = { username: "maria.grava", fullName: "Maria", bio: "Mãe, amante de café e de viagens", category: null, followers: 800, posts: 40, recentPosts: [], isBusiness: false };
  it("does not need to look like the audience: no keyword, no readable post, no segment", () => {
    expect(scoreProfile(stranger, TEST_CONFIG).qualified).toBe(false);
    const warm = scoreProfile({ ...stranger, warm: true }, TEST_CONFIG);
    expect(warm.qualified).toBe(true);
    expect(warm.reasons[0]).toContain("teleprompters");
    expect(warm.priority).toBeGreaterThan(scoreProfile(SAMPLE_PROFILES![0]!, TEST_CONFIG).priority);
  });
  it("is still out when it is a competitor, a giant, an empty account, a page or writes in another language", () => {
    expect(scoreProfile({ ...stranger, warm: true, bio: "App de teleprompter para criadores. Baixe na App Store", externalUrl: "https://apps.apple.com/br/app/x" }, TEST_CONFIG).qualified).toBe(false);
    expect(scoreProfile({ ...stranger, warm: true, followers: 250_000 }, TEST_CONFIG).qualified).toBe(false);
    expect(scoreProfile({ ...stranger, warm: true, posts: 1 }, TEST_CONFIG).qualified).toBe(false);
    expect(scoreProfile({ ...stranger, warm: true, bio: "Equipe de atendimento da loja, unidades em todo o país" }, TEST_CONFIG).qualified).toBe(false);
    expect(scoreProfile({ ...stranger, warm: true, bio: "I love coffee and this is what you get when you follow me for the best travel tips and more" }, { ...TEST_CONFIG, icp: { ...TEST_CONFIG.icp, languages: ["pt-BR"] } }).qualified).toBe(false);
  });
});
