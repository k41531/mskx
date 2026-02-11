import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("fs", () => ({
  default: {
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
  },
}));

import _fs from "fs";
import projectManager from "../project-manager.ts";

const fs = vi.mocked(_fs);

beforeEach(() => {
  vi.clearAllMocks();
  // Reset internal state between tests
  for (const key of Object.keys(projectManager.projects)) {
    delete projectManager.projects[key];
  }
});

describe("ProjectManager", () => {
  describe("load", () => {
    it("loads from projects.json when file exists", () => {
      const data = { ch1: { name: "app", path: "/app", branch: "main" } };
      fs.existsSync.mockReturnValue(true);
      fs.readFileSync.mockReturnValue(JSON.stringify(data));
      const result = projectManager.load();
      expect(result).toEqual(data);
    });

    it("returns empty object when file does not exist", () => {
      fs.existsSync.mockReturnValue(false);
      const result = projectManager.load();
      expect(result).toEqual({});
    });

    it("returns empty object on corrupt JSON", () => {
      fs.existsSync.mockReturnValue(true);
      fs.readFileSync.mockReturnValue("{invalid json");
      const result = projectManager.load();
      expect(result).toEqual({});
    });
  });

  describe("register", () => {
    it("stores project with name, path, branch", () => {
      fs.existsSync.mockReturnValue(true);
      fs.writeFileSync.mockReturnValue(undefined);
      const result = projectManager.register("ch1", "my-app", "/projects/my-app", "develop");
      expect(result).toEqual({ name: "my-app", path: "/projects/my-app", branch: "develop" });
      expect(projectManager.projects["ch1"]).toEqual(result);
    });

    it("defaults branch to 'main'", () => {
      fs.existsSync.mockReturnValue(true);
      fs.writeFileSync.mockReturnValue(undefined);
      const result = projectManager.register("ch2", "app", "/app");
      expect(result.branch).toBe("main");
    });

    it("throws when path does not exist", () => {
      fs.existsSync.mockReturnValue(false);
      expect(() => projectManager.register("ch1", "app", "/nonexistent")).toThrow(
        "ディレクトリが存在しません"
      );
    });

    it("saves to disk after registering", () => {
      fs.existsSync.mockReturnValue(true);
      fs.writeFileSync.mockReturnValue(undefined);
      projectManager.register("ch1", "app", "/app");
      expect(fs.writeFileSync).toHaveBeenCalledTimes(1);
      const written = JSON.parse(fs.writeFileSync.mock.calls[0][1] as string);
      expect(written["ch1"]).toEqual({ name: "app", path: "/app", branch: "main" });
    });
  });

  describe("get", () => {
    it("returns project for registered channel", () => {
      fs.existsSync.mockReturnValue(true);
      fs.writeFileSync.mockReturnValue(undefined);
      projectManager.register("ch1", "app", "/app");
      const result = projectManager.get("ch1");
      expect(result).toEqual({ name: "app", path: "/app", branch: "main" });
    });

    it("returns null for unregistered channel", () => {
      expect(projectManager.get("unknown")).toBeNull();
    });
  });

  describe("unregister", () => {
    it("removes project for channel", () => {
      fs.existsSync.mockReturnValue(true);
      fs.writeFileSync.mockReturnValue(undefined);
      projectManager.register("ch1", "app", "/app");
      projectManager.unregister("ch1");
      expect(projectManager.get("ch1")).toBeNull();
    });

    it("saves to disk after unregistering", () => {
      fs.existsSync.mockReturnValue(true);
      fs.writeFileSync.mockReturnValue(undefined);
      projectManager.register("ch1", "app", "/app");
      vi.clearAllMocks();
      projectManager.unregister("ch1");
      expect(fs.writeFileSync).toHaveBeenCalledTimes(1);
    });
  });

  describe("list", () => {
    it("returns array of all projects with channelId", () => {
      fs.existsSync.mockReturnValue(true);
      fs.writeFileSync.mockReturnValue(undefined);
      projectManager.register("ch1", "app1", "/app1");
      projectManager.register("ch2", "app2", "/app2");
      const result = projectManager.list();
      expect(result).toHaveLength(2);
      expect(result).toContainEqual({ channelId: "ch1", name: "app1", path: "/app1", branch: "main" });
      expect(result).toContainEqual({ channelId: "ch2", name: "app2", path: "/app2", branch: "main" });
    });

    it("returns empty array when no projects", () => {
      expect(projectManager.list()).toEqual([]);
    });
  });
});
