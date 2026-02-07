import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("discord.js", () => {
  function EmbedBuilder() {
    this.setTitle = vi.fn().mockReturnValue(this);
    this.setDescription = vi.fn().mockReturnValue(this);
    this.addFields = vi.fn().mockReturnValue(this);
    this.setColor = vi.fn().mockReturnValue(this);
    this.setTimestamp = vi.fn().mockReturnValue(this);
  }
  function ActionRowBuilder() {
    this.addComponents = vi.fn().mockReturnValue(this);
  }
  function ButtonBuilder() {
    this.setCustomId = vi.fn().mockReturnValue(this);
    this.setLabel = vi.fn().mockReturnValue(this);
    this.setStyle = vi.fn().mockReturnValue(this);
  }
  return {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle: { Success: 1, Danger: 4, Secondary: 2 },
    codeBlock: vi.fn((text) => `\`\`\`\n${text}\n\`\`\``),
  };
});

import { sendLong, sendConfirmation } from "../../utils/discord.js";

function createMockChannel() {
  return {
    send: vi.fn().mockResolvedValue({}),
  };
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
