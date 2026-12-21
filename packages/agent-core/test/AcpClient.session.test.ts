import * as path from "path";
import { createLogger, transports } from "winston";
import { AcpClient } from "../src/acp/AcpClient";
import { sessionModelOf } from "../src/acp/AcpSessionOpener";
import type { AcpMcpServer, PlatformSessionEvent } from "../src/acp/types";
import type { AcpUsageProbe } from "../src/acp/AcpSessionTotalsProbe";

const AGENT_SCRIPT = path.join(process.cwd(), "test", "fixtures", "resumingAgent.cjs");

const ASK_SERVER = { name: "viberglass", command: "node", args: ["ask.js"], env: [] };
const HTTP_SERVER = { type: "http" as const, name: "linear", url: "https://mcp.linear.app/mcp", headers: [] };

async function runTurn(
  env: Record<string, string>,
  acpSessionId?: string,
  coldStartMessage?: string,
  compactInstructions?: string,
  mcpServers?: AcpMcpServer[],
  usageProbe?: AcpUsageProbe,
) {
  const events: PlatformSessionEvent[] = [];
  const client = new AcpClient(
    [process.execPath, AGENT_SCRIPT],
    process.cwd(),
    { ...process.env, ...env },
    (event) => events.push(event),
    createLogger({ transports: [new transports.Console({ silent: true })] }),
    10_000,
    undefined,
    usageProbe,
  );
  const result = await client.run({ sessionModel: env.REQUESTED_MODEL, userMessage: "Carry on", acpSessionId, coldStartMessage, compactInstructions, mcpServers });
  const replies = events.filter((event) => event.eventType === "assistant_message").map((event) => String(event.payload.text));
  const progress = events.filter((event) => event.eventType === "progress").map((event) => String(event.payload.text));
  return { result, replies, progress };
}

describe("AcpClient sessions", () => {
  it("starts a session on the first turn and says so", async () => {
    const { result, progress } = await runTurn({ AGENT_SUPPORTS: "load,resume" });
    expect(result.sessionStart).toEqual({ resumed: false, reason: "first_turn" });
    expect(result.acpSessionId).toBe("sess_new");
    expect(progress).toContain("Started the agent's session");
  });

  it("selects the requested model on resume and again after a fresh start", async () => {
    const { result, replies } = await runTurn({
      AGENT_SUPPORTS: "resume", AGENT_KNOWS: "sess_old", AGENT_FAIL_FIRST_PROMPT: "1", REQUESTED_MODEL: "chosen",
    }, "sess_old");
    expect(result.model).toBe("chosen");
    expect(replies).toEqual(["calls: initialize session/resume session/set_config_option session/prompt session/new session/set_config_option session/prompt"]);
  });

  it("reports the model the harness says the session runs", async () => {
    const started = await runTurn({ AGENT_SUPPORTS: "resume", AGENT_MODEL: "opencode/glm-5" });
    expect(started.result.model).toBe("opencode/glm-5");
    const resumed = await runTurn({ AGENT_SUPPORTS: "resume", AGENT_KNOWS: "sess_old", AGENT_MODEL: "opencode/glm-5" }, "sess_old");
    expect(resumed.result.model).toBe("opencode/glm-5");
    const silent = await runTurn({ AGENT_SUPPORTS: "" });
    expect(silent.result.model).toBeUndefined();
  });

  it("reports the model the replies came from over the session's picker alias", async () => {
    const { result } = await runTurn({ AGENT_SUPPORTS: "", AGENT_MODEL: "haiku", AGENT_USAGE: "1200/200000", AGENT_RESPONSE_MODEL: "claude-haiku-5-5" });
    expect(result.model).toBe("claude-haiku-5-5");
  });

  it("prefers session/resume, which doesn't replay history", async () => {
    const { result, replies } = await runTurn({ AGENT_SUPPORTS: "load,resume", AGENT_KNOWS: "sess_old" }, "sess_old");
    expect(result.sessionStart).toEqual({ resumed: true, via: "resume" });
    expect(result.acpSessionId).toBe("sess_old");
    expect(replies).toEqual(["calls: initialize session/resume session/prompt"]);
  });

  it("loads when that's all the agent offers, and drops the replayed history", async () => {
    const { result, replies, progress } = await runTurn({ AGENT_SUPPORTS: "load", AGENT_KNOWS: "sess_old" }, "sess_old");
    expect(result.sessionStart).toEqual({ resumed: true, via: "load" });
    expect(replies).toEqual(["calls: initialize session/load session/prompt"]);
    expect(progress).toContain("Continued the agent's earlier session");
  });

  it("starts cold, and says why, when the agent can't continue a session", async () => {
    const { result, replies } = await runTurn({ AGENT_SUPPORTS: "" }, "sess_old");
    expect(result.sessionStart).toEqual({ resumed: false, reason: "not_supported" });
    expect(replies).toEqual(["calls: initialize session/new session/prompt"]);
  });

  it("starts cold when the earlier session is gone", async () => {
    const { result, progress } = await runTurn({ AGENT_SUPPORTS: "resume", AGENT_KNOWS: "sess_other" }, "sess_old");
    expect(result.sessionStart).toEqual({ resumed: false, reason: "failed", detail: "Resource not found" });
    expect(result.acpSessionId).toBe("sess_new");
    expect(progress).toContain("Started a fresh agent session: the earlier one couldn't be continued");
  });

  it("starts over cold when a continued session fails its first prompt", async () => {
    const { result, replies } = await runTurn(
      { AGENT_SUPPORTS: "load", AGENT_KNOWS: "sess_old", AGENT_FAIL_FIRST_PROMPT: "1" },
      "sess_old",
    );
    expect(result.sessionStart).toEqual({ resumed: false, reason: "failed", detail: "service failure" });
    expect(result.acpSessionId).toBe("sess_new");
    expect(replies).toEqual(["calls: initialize session/load session/prompt session/new session/prompt"]);
  });

  it("offers the turn's MCP servers to a new session", async () => {
    const { replies } = await runTurn({ AGENT_SUPPORTS: "", AGENT_ECHO_MCP: "1" }, undefined, undefined, undefined, [ASK_SERVER]);
    expect(replies).toEqual(["calls: initialize session/new session/prompt | mcp: viberglass=node"]);
  });

  it("offers them again to a continued session, whose harness starts them anew", async () => {
    const { replies } = await runTurn(
      { AGENT_SUPPORTS: "resume", AGENT_KNOWS: "sess_old", AGENT_ECHO_MCP: "1" },
      "sess_old",
      undefined,
      undefined,
      [ASK_SERVER],
    );
    expect(replies).toEqual(["calls: initialize session/resume session/prompt | mcp: viberglass=node"]);
  });

  it("offers HTTP MCP servers to a harness that advertises them", async () => {
    const { replies } = await runTurn({ AGENT_SUPPORTS: "", AGENT_ECHO_MCP: "1", AGENT_MCP_HTTP: "1" }, undefined, undefined, undefined, [
      ASK_SERVER,
      HTTP_SERVER,
    ]);
    expect(replies).toEqual(["calls: initialize session/new session/prompt | mcp: viberglass=node,linear=https://mcp.linear.app/mcp"]);
  });

  it("leaves HTTP MCP servers out for a harness that doesn't advertise them, and says so", async () => {
    const { replies, progress } = await runTurn({ AGENT_SUPPORTS: "", AGENT_ECHO_MCP: "1" }, undefined, undefined, undefined, [
      ASK_SERVER,
      HTTP_SERVER,
    ]);
    expect(replies).toEqual(["calls: initialize session/new session/prompt | mcp: viberglass=node"]);
    expect(progress).toContain("This agent can't connect to MCP servers over HTTP, so it runs without: linear");
  });

  describe("a turn the harness ended normally but reported as failed", () => {
    it("fails with the harness's error, as codex-acp reports a model provider's 429", async () => {
      await expect(runTurn({ AGENT_SUPPORTS: "", AGENT_TURN_FAILURE: "error:exceeded retry limit, last status: 429 Too Many Requests" })).rejects.toThrow(
        "exceeded retry limit, last status: 429 Too Many Requests",
      );
    });

    it("fails a continued session's turn without starting over cold", async () => {
      await expect(
        runTurn({ AGENT_SUPPORTS: "resume", AGENT_KNOWS: "sess_old", AGENT_TURN_FAILURE: "error:stream disconnected" }, "sess_old"),
      ).rejects.toThrow("stream disconnected");
    });

    it("carries on after a retry warning the harness recovered from", async () => {
      const { result } = await runTurn({ AGENT_SUPPORTS: "", AGENT_TURN_FAILURE: "warning:Reconnecting… 1/5" });
      expect(result.acpSessionId).toBe("sess_new");
    });
  });

  describe("with a prompt for a cold start", () => {
    const COLD = "The task so far, then: Carry on";

    it("sends a continued session only the turn", async () => {
      const { replies } = await runTurn({ AGENT_SUPPORTS: "resume", AGENT_KNOWS: "sess_old", AGENT_ECHO_PROMPT: "1" }, "sess_old", COLD);
      expect(replies).toEqual(["calls: initialize session/resume session/prompt | Carry on"]);
    });

    it("sends a session that couldn't continue the task so far", async () => {
      const { replies } = await runTurn({ AGENT_SUPPORTS: "", AGENT_ECHO_PROMPT: "1" }, "sess_old", COLD);
      expect(replies).toEqual([`calls: initialize session/new session/prompt | ${COLD}`]);
    });

    it("sends it again when a continued session fails its first prompt and starts over", async () => {
      const { replies } = await runTurn(
        { AGENT_SUPPORTS: "load", AGENT_KNOWS: "sess_old", AGENT_FAIL_FIRST_PROMPT: "1", AGENT_ECHO_PROMPT: "1" },
        "sess_old",
        COLD,
      );
      expect(replies).toEqual([`calls: initialize session/load session/prompt session/new session/prompt | ${COLD}`]);
    });
  });

  describe("context and compaction", () => {
    it("reports how full the harness's context is", async () => {
      const { result } = await runTurn({ AGENT_SUPPORTS: "", AGENT_USAGE: "150000/200000" });
      expect(result.contextUsage).toEqual({ used: 150000, size: 200000 });
    });

    it("compacts with our instructions after the turn, using the command the harness announced", async () => {
      const { result, replies } = await runTurn({ AGENT_SUPPORTS: "", AGENT_COMMANDS: "help,compress", AGENT_ECHO_PROMPT: "1" }, undefined, undefined, "Keep the decisions");
      expect(result.compacted).toBe(true);
      expect(replies.at(-1)).toContain("| /compress Keep the decisions");
    });

    it("doesn't compact a harness without a compact command, or when nobody asked", async () => {
      expect((await runTurn({ AGENT_SUPPORTS: "" }, undefined, undefined, "Keep the decisions")).result.compacted).toBe(false);
      expect((await runTurn({ AGENT_SUPPORTS: "", AGENT_COMMANDS: "compact" })).result.compacted).toBe(false);
    });
  });

  describe("a harness that only reports its session's totals", () => {
    const probe: AcpUsageProbe = {
      command: "/session",
      parse: (text) => {
        const tokens = /Tokens: in (\d+), out (\d+)/.exec(text);
        const cost = /Cost: ([\d.]+)/.exec(text);
        return tokens ? { inputTokens: Number(tokens[1]), outputTokens: Number(tokens[2]), costUsd: cost ? Number(cost[1]) : undefined } : null;
      },
    };

    it("records what a fresh session's turn used, without showing the probe as something the agent said", async () => {
      const { result, replies } = await runTurn({ AGENT_STATS: "1000" }, undefined, undefined, undefined, undefined, probe);
      expect(result.usage).toMatchObject({ inputTokens: 100, outputTokens: 10 });
      expect(result.usage?.costUsd).toBeCloseTo(0.001);
      expect(replies.join("")).not.toContain("Tokens:");
    });

    it("counts a continued session's turn from the totals it had before", async () => {
      const { result } = await runTurn({ AGENT_SUPPORTS: "resume", AGENT_KNOWS: "sess_old", AGENT_STATS: "1000" }, "sess_old", undefined, undefined, undefined, probe);
      expect(result.sessionStart.resumed).toBe(true);
      expect(result.usage).toMatchObject({ inputTokens: 100, outputTokens: 10 });
      expect(result.usage?.costUsd).toBeCloseTo(0.001);
    });
  });
});

describe("sessionModelOf", () => {
  it("reads the older models field when a harness has no model config option", () => {
    expect(sessionModelOf({ sessionId: "s", models: { currentModelId: "kimi-k3", availableModels: [] } })).toBe("kimi-k3");
    expect(sessionModelOf({ sessionId: "s" })).toBeUndefined();
  });
});
