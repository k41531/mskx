import fs from "fs";
import path from "path";
import createLogger from "./utils/logger.js";

const log = createLogger("project-manager");

const CONFIG_PATH = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "projects.json"
);

/**
 * プロジェクトとDiscordチャンネルのマッピングを管理
 *
 * projects.json の形式:
 * {
 *   "channel_id": {
 *     "name": "my-app",
 *     "path": "/home/user/projects/my-app",
 *     "branch": "main"
 *   }
 * }
 */
class ProjectManager {
  constructor() {
    this.projects = this.load();
  }

  load() {
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
      }
    } catch (e) {
      log.error("failed to load projects.json", { error: e.message });
    }
    return {};
  }

  save() {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(this.projects, null, 2));
  }

  /**
   * チャンネルにプロジェクトを登録
   */
  register(channelId, name, projectPath, branch = "main") {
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
  get(channelId) {
    return this.projects[channelId] || null;
  }

  /**
   * チャンネルのプロジェクト登録を解除
   */
  unregister(channelId) {
    delete this.projects[channelId];
    this.save();
  }

  /**
   * 全プロジェクト一覧
   */
  list() {
    return Object.entries(this.projects).map(([channelId, project]) => ({
      channelId,
      ...project,
    }));
  }
}

export default new ProjectManager();
