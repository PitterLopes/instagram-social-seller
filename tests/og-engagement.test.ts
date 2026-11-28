import { describe, expect, it } from "vitest";
import { parseOgEngagement } from "@/integrations/browser/cdp";

describe("parseOgEngagement", () => {
  it("reads the Portuguese and the English og:description", () => {
    expect(parseOgEngagement("1.234 curtidas, 56 comentários - dono.da.conta no October 12, 2026: \"legenda\"")).toEqual({ likes: 1234, comments: 56 });
    expect(parseOgEngagement("12,345 likes, 1,002 comments - someone on October 12, 2026: \"caption\"")).toEqual({ likes: 12345, comments: 1002 });
    expect(parseOgEngagement("3 curtidas, 0 comentários - x no October 1, 2026")).toEqual({ likes: 3, comments: 0 });
    expect(parseOgEngagement("sem números aqui")).toEqual({ likes: null, comments: null });
  });
});
