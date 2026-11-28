import { describe, expect, it } from "vitest";
import { humanReplyDelaySeconds } from "@/features/conversations/timing";

describe("humanReplyDelaySeconds", () => {
  it("waits a random while between the bounds, plus typing time by length", () => {
    const short = humanReplyDelaySeconds("Oi!", 90, 420, () => 0);
    expect(short).toBe(90);
    const long = humanReplyDelaySeconds("x".repeat(250), 90, 420, () => 0.999);
    expect(long).toBe(420 + 30);
    expect(humanReplyDelaySeconds("x".repeat(5000), 0, 0)).toBe(0);
    expect(humanReplyDelaySeconds("x".repeat(5000), 60, 60, () => 0.5)).toBe(60 + 120);
  });
});
