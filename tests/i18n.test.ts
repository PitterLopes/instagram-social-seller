import { describe, expect, it } from "vitest";
import { businessLocale, formatsFor, isLocale, labelsFor, noticeIn, type Labels } from "@/lib/i18n";
import { money } from "@/lib/fx";
import { TEST_CONFIG } from "./helpers";

describe("the panel in three languages", () => {
  it("English and Spanish name every stage, state, task and notice Portuguese names", () => {
    const pt = labelsFor("pt");
    for (const locale of ["en", "es"] as const) {
      const other = labelsFor(locale);
      for (const group of Object.keys(pt) as Array<keyof Labels>) {
        const missing = Object.keys(pt[group]).filter((key) => !other[group][key]);
        expect({ locale, group, missing }).toEqual({ locale, group, missing: [] });
      }
    }
  });

  it("opens in the business's own language until someone picks another", () => {
    expect(businessLocale(TEST_CONFIG)).toBe("pt");
    expect(businessLocale({ icp: { ...TEST_CONFIG.icp, languages: ["es"] } })).toBe("es");
    expect(businessLocale({ icp: { ...TEST_CONFIG.icp, languages: ["es-CL", "en"] } })).toBe("es");
    expect(businessLocale({ icp: { ...TEST_CONFIG.icp, languages: ["en"] } })).toBe("en");
    expect(isLocale("en")).toBe(true);
    expect(isLocale("fr")).toBe(false);
  });

  it("the worker's notices, written in Portuguese, read in the panel's language", () => {
    const old = "@ana respondeu enquanto estava em revisão humana";
    expect(noticeIn(old, "pt")).toBe("@ana escreveu de novo, numa conversa que está com você");
    expect(noticeIn(old, "en")).toBe("@ana wrote again, in a conversation that is with you");
    expect(noticeIn('@ana escreveu de novo, numa conversa que está com você: "quanto custa?"', "es")).toBe('@ana escribió de nuevo, en una conversación que está contigo: "quanto custa?"');
    expect(noticeIn("algo que ninguém traduziu", "en")).toBe("algo que ninguém traduziu");
  });

  it("dates, numbers and money are written the reader's way", () => {
    const fx = { rate: 5.5, at: null, source: "fixed" as const };
    expect(money(1.6727, fx, "en").brl).toBe("R$9.20");
    expect(money(1.6727, fx, "pt").brl.replace(/\s/g, " ")).toBe("R$ 9,20");
    expect(formatsFor("en").int(1234)).toBe("1,234");
    expect(formatsFor("pt").int(1234)).toBe("1.234");
  });
});
