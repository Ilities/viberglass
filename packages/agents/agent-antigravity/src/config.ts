import type { BaseAgentConfig } from "@viberglass/agent-core";

export interface AntigravityConfig extends BaseAgentConfig {
  name: "antigravity";
  apiKey: string; // GEMINI_API_KEY
  model?: string; // Antigravity model id, e.g. "gemini-3.1-pro-high"
}
