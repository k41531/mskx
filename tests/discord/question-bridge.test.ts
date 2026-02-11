import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("discord.js", () => {
  class MockEmbedBuilder {
    setTitle() { return this; }
    setDescription() { return this; }
    setColor() { return this; }
    setFooter() { return this; }
    setTimestamp() { return this; }
  }
  return { EmbedBuilder: MockEmbedBuilder };
});

import {
  askQuestion,
  handleReply,
  hasPendingQuestion,
  cancelPendingQuestion,
  cancelAllPendingQuestions,
} from "../../discord/question-bridge.ts";

function createMockChannel(id = "ch1") {
  return {
    id,
    send: vi.fn().mockResolvedValue({}),
  } as any;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  // Clean up any leftover pending questions
  cancelAllPendingQuestions();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("askQuestion", () => {
  it("sends an embed to the channel", async () => {
    const channel = createMockChannel();
    const promise = askQuestion(channel, "Which framework?");

    expect(channel.send).toHaveBeenCalledWith(
      expect.objectContaining({ embeds: expect.any(Array) })
    );

    // Resolve by replying
    handleReply("ch1", "React");
    await expect(promise).resolves.toBe("React");
  });

  it("resolves when handleReply is called", async () => {
    const channel = createMockChannel();
    const promise = askQuestion(channel, "Yes or no?");

    handleReply("ch1", "Yes");
    await expect(promise).resolves.toBe("Yes");
  });

  it("resolves with timeout message after QUESTION.TIMEOUT_MS", async () => {
    const channel = createMockChannel();
    const promise = askQuestion(channel, "Will you answer?");

    // Advance past the 2-minute timeout
    vi.advanceTimersByTime(2 * 60 * 1000 + 100);

    await expect(promise).resolves.toBe("（回答なし — タイムアウト）");
  });

  it("rejects if a question is already pending on the channel", async () => {
    const channel = createMockChannel();
    askQuestion(channel, "First question");

    await expect(askQuestion(channel, "Second question")).rejects.toThrow(
      "未回答の質問があります"
    );

    // Clean up
    handleReply("ch1", "answer");
  });

  it("rejects if channel.send fails", async () => {
    const channel = createMockChannel();
    channel.send.mockRejectedValue(new Error("Network error"));

    // Attach rejection handler immediately to avoid unhandled rejection
    await expect(askQuestion(channel, "Will this fail?")).rejects.toThrow(
      "質問の送信に失敗"
    );
  });
});

describe("handleReply", () => {
  it("returns true when pending question exists", async () => {
    const channel = createMockChannel();
    askQuestion(channel, "Question");

    expect(handleReply("ch1", "Answer")).toBe(true);
  });

  it("returns false when no pending question", () => {
    expect(handleReply("nonexistent", "Answer")).toBe(false);
  });

  it("clears the pending question after reply", async () => {
    const channel = createMockChannel();
    askQuestion(channel, "Question");

    handleReply("ch1", "Answer");
    expect(hasPendingQuestion("ch1")).toBe(false);
  });
});

describe("hasPendingQuestion", () => {
  it("returns true when question is pending", () => {
    const channel = createMockChannel();
    askQuestion(channel, "Question");

    expect(hasPendingQuestion("ch1")).toBe(true);

    // Clean up
    handleReply("ch1", "answer");
  });

  it("returns false when no question is pending", () => {
    expect(hasPendingQuestion("ch1")).toBe(false);
  });
});

describe("cancelPendingQuestion", () => {
  it("resolves with cancel message", async () => {
    const channel = createMockChannel();
    const promise = askQuestion(channel, "Question");

    cancelPendingQuestion("ch1");

    await expect(promise).resolves.toBe("（質問がキャンセルされました）");
  });

  it("does nothing if no pending question", () => {
    // Should not throw
    cancelPendingQuestion("nonexistent");
  });

  it("clears the pending question", () => {
    const channel = createMockChannel();
    askQuestion(channel, "Question");

    cancelPendingQuestion("ch1");
    expect(hasPendingQuestion("ch1")).toBe(false);
  });
});

describe("cancelAllPendingQuestions", () => {
  it("resolves all pending questions with cancel message", async () => {
    const ch1 = createMockChannel("ch1");
    const ch2 = createMockChannel("ch2");

    const p1 = askQuestion(ch1, "Q1");
    const p2 = askQuestion(ch2, "Q2");

    cancelAllPendingQuestions();

    await expect(p1).resolves.toBe("（質問がキャンセルされました）");
    await expect(p2).resolves.toBe("（質問がキャンセルされました）");
  });

  it("clears all pending questions", () => {
    const ch1 = createMockChannel("ch1");
    const ch2 = createMockChannel("ch2");

    askQuestion(ch1, "Q1");
    askQuestion(ch2, "Q2");

    cancelAllPendingQuestions();

    expect(hasPendingQuestion("ch1")).toBe(false);
    expect(hasPendingQuestion("ch2")).toBe(false);
  });
});
