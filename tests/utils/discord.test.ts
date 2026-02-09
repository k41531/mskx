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

import { sendLong, sendConfirmation, StreamingDisplay } from "../../utils/discord.ts";

function createMockMessage() {
  return {
    edit: vi.fn().mockImplementation(function(this: any) { return Promise.resolve(this); }),
  } as any;
}

function createMockChannel() {
  const msg = createMockMessage();
  return {
    send: vi.fn().mockResolvedValue(msg),
    _msg: msg,
  } as any;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("sendLong", () => {
  it("sends single message when text fits within limit", async () => {
    const channel = createMockChannel();
    await sendLong(channel, "short text");
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it("splits into multiple messages when text exceeds limit", async () => {
    const channel = createMockChannel();
    const longText = "a".repeat(4000);
    await sendLong(channel, longText);
    expect(channel.send.mock.calls.length).toBeGreaterThan(1);
  });

  it("includes chunk headers when splitting", async () => {
    const channel = createMockChannel();
    const longText = "a".repeat(4000);
    await sendLong(channel, longText);
    // First chunk should have [1/N] header
    const firstCall = channel.send.mock.calls[0][0];
    expect(firstCall).toContain("[1/");
  });

  it("includes prefix in length calculation", async () => {
    const channel = createMockChannel();
    await sendLong(channel, "short", "prefix: ");
    expect(channel.send).toHaveBeenCalledTimes(1);
    const sent = channel.send.mock.calls[0][0];
    expect(sent).toContain("prefix: short");
  });
});

describe("sendConfirmation", () => {
  it("sends embed with buttons", async () => {
    const channel = createMockChannel();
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

  it("buffers text and sends on first flush", async () => {
    const channel = createMockChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    streaming.addText("hello ");
    streaming.addText("world");
    expect(channel.send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(channel.send.mock.calls[0][0]).toContain("hello world");

    await streaming.finish();
  });

  it("edits existing message on subsequent flushes instead of sending new one", async () => {
    const channel = createMockChannel();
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
    expect(lastEditCall).toContain("first second");

    await streaming.finish();
  });

  it("appends tool use to the same message", async () => {
    const channel = createMockChannel();
    const streaming = new StreamingDisplay(channel, 2000);
    streaming.addText("some text");
    await streaming.addToolUse("🔧 Read src/index.js");

    // 1つのメッセージにテキストとツール行が統合される
    expect(channel.send).toHaveBeenCalledTimes(1);
    const content = channel.send.mock.calls[0][0];
    expect(content).toContain("some text");
    expect(content).toContain("---");
    expect(content).toContain("🔧 Read src/index.js");

    await streaming.finish();
  });

  it("accumulates multiple tool uses in the same message", async () => {
    const channel = createMockChannel();
    const streaming = new StreamingDisplay(channel, 2000);
    streaming.addText("working");
    await streaming.addToolUse("🔧 Read a.ts");
    await streaming.addToolUse("🔧 Edit b.ts");

    const lastCall = channel._msg.edit.mock.calls.at(-1)?.[0]
      || channel.send.mock.calls.at(-1)![0];
    expect(lastCall).toContain("🔧 Read a.ts");
    expect(lastCall).toContain("🔧 Edit b.ts");

    await streaming.finish();
  });

  it("finish flushes remaining buffer and stops timer", async () => {
    const channel = createMockChannel();
    const streaming = new StreamingDisplay(channel, 2000);
    streaming.addText("remaining");
    await streaming.finish();

    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(channel.send.mock.calls[0][0]).toContain("remaining");

    // After finish, addText should be ignored
    streaming.addText("ignored");
    await vi.advanceTimersByTimeAsync(2000);
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it("creates new message when content exceeds limit", async () => {
    const channel = createMockChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    // 1900 - 8 (codeBlock overhead) = 1892 per chunk
    streaming.addText("x".repeat(4000));
    await streaming.finish();

    // チャンク分割で複数メッセージ
    expect(channel.send.mock.calls.length).toBeGreaterThan(1);
  });

  it("falls back to send when edit fails", async () => {
    const channel = createMockChannel();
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
    const channel = createMockChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(channel.send).not.toHaveBeenCalled();
    await streaming.finish();
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("ignores empty text", async () => {
    const channel = createMockChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    streaming.addText("");
    streaming.addText(null);
    await streaming.finish();
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("finish is idempotent", async () => {
    const channel = createMockChannel();
    const streaming = new StreamingDisplay(channel, 1000);
    streaming.addText("test");
    await streaming.finish();
    await streaming.finish();
    expect(channel.send).toHaveBeenCalledTimes(1);
  });
});
