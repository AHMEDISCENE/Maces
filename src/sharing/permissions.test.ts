import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, hiddenFor, needsApprovalPrompt, visibility, type OwnerFacts } from "./permissions.js";

const convo = { id: 1, memberCount: 5 };
const big = { id: 2, memberCount: 51 };
const owner = (o: Partial<OwnerFacts> = {}, s: Partial<OwnerFacts["settings"]> = {}): OwnerFacts => ({
  userId: 10,
  settings: { ...DEFAULT_SETTINGS, ...s },
  decision: null,
  excluded: false,
  isMember: true,
  ...o,
});
const VIEWER = 20;

describe("visibility", () => {
  it("nothing is shared before approval", () => {
    expect(visibility(owner(), VIEWER, true, convo)).toEqual({ visible: false, why: "not_approved" });
  });
  it("an approved chat is visible to its members only", () => {
    expect(visibility(owner({ decision: "approved" }), VIEWER, true, convo).visible).toBe(true);
    expect(visibility(owner({ decision: "approved" }), VIEWER, false, convo)).toEqual({ visible: false, why: "viewer_not_member" });
  });
  it("the owner always sees their own portfolio", () => {
    expect(visibility(owner({}, { paused: true }), 10, true, convo)).toEqual({ visible: true, via: "self" });
  });
  it("pause hides everything, even approved chats", () => {
    expect(visibility(owner({ decision: "approved" }, { paused: true }), VIEWER, true, convo)).toEqual({ visible: false, why: "paused" });
  });
  it("share with all covers chats up to the large-group limit", () => {
    expect(visibility(owner({}, { shareWithAll: true }), VIEWER, true, convo)).toEqual({ visible: true, via: "share_with_all" });
    expect(visibility(owner({}, { shareWithAll: true }), VIEWER, true, big)).toEqual({ visible: false, why: "large_group" });
    expect(visibility(owner({}, { shareWithAll: true, largeGroupLimit: 100 }), VIEWER, true, big).visible).toBe(true);
  });
  it("a large group can still be approved by hand", () => {
    expect(visibility(owner({ decision: "approved" }, { shareWithAll: true }), VIEWER, true, big).visible).toBe(true);
  });
  it("exclusions, stop sharing and not now beat share with all", () => {
    expect(visibility(owner({ excluded: true }, { shareWithAll: true }), VIEWER, true, convo).visible).toBe(false);
    expect(visibility(owner({ decision: "stopped" }, { shareWithAll: true }), VIEWER, true, convo).visible).toBe(false);
    expect(visibility(owner({ decision: "not_now" }, { shareWithAll: true }), VIEWER, true, convo).visible).toBe(false);
  });
  it("an owner who left the chat is no longer visible there", () => {
    expect(visibility(owner({ decision: "approved", isMember: false }), VIEWER, true, convo)).toEqual({ visible: false, why: "not_member" });
  });
});

describe("approval prompt", () => {
  it("asks once per chat", () => {
    expect(needsApprovalPrompt(owner(), convo)).toBe(true);
    expect(needsApprovalPrompt(owner({ decision: "not_now" }), convo)).toBe(false);
  });
  it("does not ask when share with all already covers the chat, but asks for large groups", () => {
    expect(needsApprovalPrompt(owner({}, { shareWithAll: true }), convo)).toBe(false);
    expect(needsApprovalPrompt(owner({}, { shareWithAll: true }), big)).toBe(true);
    expect(needsApprovalPrompt(owner({ excluded: true }, { shareWithAll: true }), convo)).toBe(true);
  });
});

describe("hidden tokens", () => {
  it("applies hidden-from-everyone and hidden-from-this-chat", () => {
    const h = [
      { tokenAddress: "WIF", conversationId: null },
      { tokenAddress: "MEW", conversationId: 3 },
    ];
    expect([...hiddenFor(h, 1)]).toEqual(["WIF"]);
    expect([...hiddenFor(h, 3)].sort()).toEqual(["MEW", "WIF"]);
  });
});
