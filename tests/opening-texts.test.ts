import { describe, expect, it } from "vitest";
import { checkClaims } from "@/features/conversations/claims-guard";
import { audienceOf, fillOpening, firstNameOf, OPENING_TEXTS } from "@/features/experiments/opening-texts";
import { TEST_CONFIG } from "./helpers";

describe("approved opening texts", () => {
  const all = [...OPENING_TEXTS.warm, ...OPENING_TEXTS.cold];
  it("every one passes the claims guard, fits the limit, has no link and says it is an app", () => {
    for (const v of all) {
      for (const name of ["Maria", null]) {
        const text = fillOpening(v.text, name, TEST_CONFIG);
        expect(checkClaims(text, TEST_CONFIG).ok, text).toBe(true);
        expect(text.length, text).toBeLessThanOrEqual(520);
        expect(text).not.toMatch(/https?:\/\/|\{|\}/);
        expect(text).toMatch(/\b(app|aplicativo)\b/i);
        expect(text).not.toMatch(/me peg|me chamou|me tocou|gr[áa]tis/i);
      }
    }
  });
  it("each audience has exactly one control", () => {
    expect(OPENING_TEXTS.warm.filter((v) => v.isControl)).toHaveLength(1);
    expect(OPENING_TEXTS.cold.filter((v) => v.isControl)).toHaveLength(1);
  });
  it("greets naturally with and without a name", () => {
    expect(fillOpening("Oi, {nome}! Sou o {dono}.", "Maria", TEST_CONFIG)).toBe(`Oi, Maria! Sou o ${TEST_CONFIG.owner.name.split(" ")[0]}.`);
    expect(fillOpening("Oi, {nome}! Sou o {dono}.", null, TEST_CONFIG)).toBe(`Oi! Sou o ${TEST_CONFIG.owner.name.split(" ")[0]}.`);
    expect(fillOpening("{nome}, sou o {dono}.", null, TEST_CONFIG)).toBe(`Oi, sou o ${TEST_CONFIG.owner.name.split(" ")[0]}.`);
  });
  it("tells the audience from the source", () => {
    expect(audienceOf({ source: "teleprompter_comments" })).toBe("warm");
    expect(audienceOf({ source: "search" })).toBe("cold");
  });
  it("uses a first name only when the profile name looks like a person", () => {
    expect(firstNameOf({ fullName: "Dra. luana Silva", roleGuess: "owner" })).toBe("Luana");
    expect(firstNameOf({ fullName: "MARIA JOSÉ", roleGuess: "unknown" })).toBe("Maria");
    expect(firstNameOf({ fullName: "Cooperativa Agro", roleGuess: "unknown" })).toBeNull();
    expect(firstNameOf({ fullName: "Studio Bela", roleGuess: "store" })).toBeNull();
    expect(firstNameOf({ fullName: "👑✨", roleGuess: "unknown" })).toBeNull();
    expect(firstNameOf({ fullName: null, roleGuess: "unknown" })).toBeNull();
  });
});
