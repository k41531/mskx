import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("discord.js", () => {
  class EmbedBuilder {
    setTitle() { return this; }
    setDescription() { return this; }
    addFields() { return this; }
    setColor() { return this; }
    setTimestamp() { return this; }
  }
  class ActionRowBuilder {
    addComponents() { return this; }
  }
  class ButtonBuilder {
    setCustomId() { return this; }
    setLabel() { return this; }
    setStyle() { return this; }
  }
  return {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle: { Success: 1, Danger: 4, Secondary: 2 },
    codeBlock: vi.fn((text: string) => `\`\`\`\n${text}\n\`\`\``),
  };
});

import { sendLong, sendConfirmation, StreamingDisplay } from "../../discord/display.ts";

function createMockMessage() {
  return {
    edit: vi.fn().mockImplementation(function(this: any) { return Promise.resolve(this); }),
  } as any;
}

function createMockChannel() {
  const msg = createMockMessage();
  return {
    send: vi.fn().mockImplementation(() => {
      const newMsg = createMockMessage();
      // 最新メッセージを _msg に保存（edit 追跡用）
      channel._msg = newMsg;
      return Promise.resolve(newMsg);
    }),
    _msg: msg,
  } as any;
  // channel を先に宣言して send 内で参照
  var channel: any;
}

// createMockChannel を修正: send が呼ばれるたびに新しいメッセージを返し _msg を更新
function createTrackedChannel() {
  const messages: any[] = [];
  const channel = {
    send: vi.fn().mockImplementation(() => {
      const msg = createMockMessage();
      messages.push(msg);
      return Promise.resolve(msg);
    }),
    get _msg() { return messages[messages.length - 1]; },
    get _messages() { return messages; },
  } as any;
  return channel;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("sendLong", () => {
  it("sends single message when text fits within limit", async () => {
    const channel = createTrackedChannel();
    await sendLong(channel, "short text");
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it("splits into multiple messages when text exceeds limit", async () => {
    const channel = createTrackedChannel();
    const longText = "a".repeat(4000);
    await sendLong(channel, longText);
    expect(channel.send.mock.calls.length).toBeGreaterThan(1);
  });

  it("includes chunk headers when splitting", async () => {
    const channel = createTrackedChannel();
    const longText = "a".repeat(4000);
    await sendLong(channel, longText);
    // First chunk should have [1/N] header
    const firstCall = channel.send.mock.calls[0][0];
    expect(firstCall).toContain("[1/");
  });

  it("includes prefix in length calculation", async () => {
    const channel = createTrackedChannel();
    await sendLong(channel, "short", "prefix: ");
    expect(channel.send).toHaveBeenCalledTimes(1);
    const sent = channel.send.mock.calls[0][0];
    expect(sent).toContain("prefix: short");
  });
});

describe("sendConfirmation", () => {
  it("sends embed with buttons", async () => {
    const channel = createTrackedChannel();
    await sendConfirmation(channel, "test summary", "1 file changed");
    expect(channel.send).toHaveBeenCalledTimes(1);
    const call = channel.send.mock.calls[0][0];
    expect(call).toHaveProperty("embeds");
    expect(call).toHaveProperty("components");
  });
});

describe("StreamingDisplay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("buffers text and sends raw Markdown on first flush", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    streaming.addText("hello ");
    streaming.addText("world");
    expect(channel.send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(channel.send).toHaveBeenCalledTimes(1);
    // テキストはコードブロックなしで送信される
    const sent = channel.send.mock.calls[0][0];
    expect(sent).toBe("hello world");
    expect(sent).not.toContain("```");

    await streaming.finish();
  });

  it("edits existing message on subsequent flushes instead of sending new one", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);

    streaming.addText("first");
    await vi.advanceTimersByTimeAsync(1000);
    expect(channel.send).toHaveBeenCalledTimes(1);

    streaming.addText(" second");
    await vi.advanceTimersByTimeAsync(1000);
    // edit, not a second send
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(channel._msg.edit).toHaveBeenCalled();
    const lastEditCall = channel._msg.edit.mock.calls.at(-1)![0];
    expect(lastEditCall).toBe("first second");

    await streaming.finish();
  });

  it("sends tool use as a separate code-block message", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 2000);
    streaming.addText("some text");
    await streaming.addToolUse("🔧 Read src/index.js");

    // テキストとツールが別メッセージ
    expect(channel.send).toHaveBeenCalledTimes(2);
    // 1つ目: テキスト（コードブロックなし）
    const textMsg = channel.send.mock.calls[0][0];
    expect(textMsg).toBe("some text");
    expect(textMsg).not.toContain("```");
    // 2つ目: ツール（コードブロック）
    const toolMsg = channel.send.mock.calls[1][0];
    expect(toolMsg).toContain("```");
    expect(toolMsg).toContain("🔧 Read src/index.js");

    await streaming.finish();
  });

  it("accumulates consecutive tool uses in the same message", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 2000);
    await streaming.addToolUse("🔧 Read a.ts");
    await streaming.addToolUse("🔧 Edit b.ts");

    // 最初の send でツールメッセージ作成、2つ目は edit で更新
    expect(channel.send).toHaveBeenCalledTimes(1);
    const lastEdit = channel._msg.edit.mock.calls.at(-1)?.[0];
    expect(lastEdit).toContain("🔧 Read a.ts");
    expect(lastEdit).toContain("🔧 Edit b.ts");
    expect(lastEdit).toContain("```");

    await streaming.finish();
  });

  it("creates new text message after tool use", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);

    // テキスト → ツール → テキスト
    streaming.addText("before tools");
    await streaming.addToolUse("🔧 Read file.ts");
    streaming.addText("after tools");
    await vi.advanceTimersByTimeAsync(1000);

    // 3つのメッセージ: テキスト, ツール, テキスト
    expect(channel.send).toHaveBeenCalledTimes(3);

    const msg1 = channel.send.mock.calls[0][0];
    expect(msg1).toBe("before tools");
    expect(msg1).not.toContain("```");

    const msg2 = channel.send.mock.calls[1][0];
    expect(msg2).toContain("```");
    expect(msg2).toContain("🔧 Read file.ts");

    const msg3 = channel.send.mock.calls[2][0];
    expect(msg3).toBe("after tools");
    expect(msg3).not.toContain("```");

    await streaming.finish();
  });

  it("handles tool use with no preceding text", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 2000);
    await streaming.addToolUse("🔧 Glob *.ts");

    expect(channel.send).toHaveBeenCalledTimes(1);
    const sent = channel.send.mock.calls[0][0];
    expect(sent).toContain("```");
    expect(sent).toContain("🔧 Glob *.ts");

    await streaming.finish();
  });

  it("handles multiple text-tool alternations", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);

    streaming.addText("A");
    await streaming.addToolUse("🔧 T1");
    streaming.addText("B");
    await streaming.addToolUse("🔧 T2");
    streaming.addText("C");
    await vi.advanceTimersByTimeAsync(1000);

    // 5メッセージ: A, T1, B, T2, C
    expect(channel.send).toHaveBeenCalledTimes(5);
    expect(channel.send.mock.calls[0][0]).toBe("A");
    expect(channel.send.mock.calls[1][0]).toContain("🔧 T1");
    expect(channel.send.mock.calls[2][0]).toBe("B");
    expect(channel.send.mock.calls[3][0]).toContain("🔧 T2");
    expect(channel.send.mock.calls[4][0]).toBe("C");

    await streaming.finish();
  });

  it("finish flushes remaining buffer and stops timer", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 2000);
    streaming.addText("remaining");
    await streaming.finish();

    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(channel.send.mock.calls[0][0]).toBe("remaining");

    // After finish, addText should be ignored
    streaming.addText("ignored");
    await vi.advanceTimersByTimeAsync(2000);
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it("creates new message when text content exceeds limit", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    // 1900文字制限で分割される
    streaming.addText("x".repeat(4000));
    await streaming.finish();

    // チャンク分割で複数メッセージ
    expect(channel.send.mock.calls.length).toBeGreaterThan(1);
    // コードブロックなしで送信される
    for (const call of channel.send.mock.calls) {
      expect(call[0]).not.toContain("```");
    }
  });

  it("falls back to send when edit fails", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);

    streaming.addText("first");
    await vi.advanceTimersByTimeAsync(1000);
    expect(channel.send).toHaveBeenCalledTimes(1);

    // edit が失敗するようにする
    channel._msg.edit.mockRejectedValueOnce(new Error("Unknown Message"));

    streaming.addText(" second");
    await vi.advanceTimersByTimeAsync(1000);
    // edit 失敗 → send にフォールバック
    expect(channel.send).toHaveBeenCalledTimes(2);

    await streaming.finish();
  });

  it("does nothing when buffer is empty", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(channel.send).not.toHaveBeenCalled();
    await streaming.finish();
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("ignores empty text", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    streaming.addText("");
    streaming.addText(null);
    await streaming.finish();
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("finish is idempotent", async () => {
    const channel = createTrackedChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    streaming.addText("test");
    await streaming.finish();
    await streaming.finish();
    expect(channel.send).toHaveBeenCalledTimes(1);
  });
});
