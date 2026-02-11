import fs from "fs";
import path from "path";
import createLogger from "./utils/logger.ts";
import type { Project, ProjectWithChannel } from "./types.ts";

const log = createLogger("project-manager");

const CONFIG_PATH = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "projects.json"
);

/**
 * プロジェクトとDiscordチャンネルのマッピングを管理
 */
class ProjectManager {
  projects: Record<string, Project>;

  constructor() {
    this.projects = this.load();
  }

  load(): Record<string, Project> {
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
      }
    } catch (e) {
      log.error("failed to load projects.json", { error: (e as Error).message });
    }
    return {};
  }

  save(): void {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(this.projects, null, 2));
  }

  /**
   * チャンネルにプロジェクトを登録
   */
  register(channelId: string, name: string, projectPath: string, branch = "main"): Project {
    // パスの存在確認
    if (!fs.existsSync(projectPath)) {
      throw new Error(`ディレクトリが存在しません: ${projectPath}`);
    }
    this.projects[channelId] = { name, path: projectPath, branch };
    this.save();
    return this.projects[channelId];
  }

  /**
   * チャンネルIDからプロジェクト情報を取得
   */
  get(channelId: string): Project | null {
    return this.projects[channelId] || null;
  }

  /**
   * チャンネルのプロジェクト登録を解除
   */
  unregister(channelId: string): void {
    delete this.projects[channelId];
    this.save();
  }

  /**
   * 全プロジェクト一覧
   */
  list(): ProjectWithChannel[] {
    return Object.entries(this.projects).map(([channelId, project]) => ({
      channelId,
      ...project,
    }));
  }
}

export default new ProjectManager();
