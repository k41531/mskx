import { describe, it, expect, vi, beforeEach } from "vitest";

describe("permissions", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("returns true for user in ALLOWED_USER_IDS", async () => {
    vi.stubEnv("ALLOWED_USER_IDS", "111,222,333");
    const { isAllowed } = await import("../../utils/permissions.js");
    expect(isAllowed("111")).toBe(true);
    expect(isAllowed("222")).toBe(true);
  });

  it("returns false for user not in list", async () => {
    vi.stubEnv("ALLOWED_USER_IDS", "111,222");
    const { isAllowed } = await import("../../utils/permissions.js");
    expect(isAllowed("999")).toBe(false);
  });

  it("handles empty ALLOWED_USER_IDS gracefully", async () => {
    vi.stubEnv("ALLOWED_USER_IDS", "");
    const { isAllowed } = await import("../../utils/permissions.js");
    expect(isAllowed("111")).toBe(false);
  });

  it("trims whitespace from IDs", async () => {
    vi.stubEnv("ALLOWED_USER_IDS", " 111 , 222 ");
    const { isAllowed } = await import("../../utils/permissions.js");
    expect(isAllowed("111")).toBe(true);
    expect(isAllowed("222")).toBe(true);
  });

  it("getAllowedUsers returns all allowed users", async () => {
    vi.stubEnv("ALLOWED_USER_IDS", "111,222");
    const { getAllowedUsers } = await import("../../utils/permissions.js");
    expect(getAllowedUsers()).toEqual(["111", "222"]);
  });
});
