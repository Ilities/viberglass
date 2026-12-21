import { AcpExecutor, BaseAgent } from "@viberglass/agent-core";
import type { AgentCLIResult, IAgentGitService, ExecutionContext } from "@viberglass/agent-core";
import { Logger } from "winston";
import * as path from "path";
import type { AntigravityConfig } from "./config";
import { ANTIGRAVITY_STATE_DIR, writeApiKeyAuthSettings } from "./antigravitySettings";

export type AcpTurnRunner = Pick<AcpExecutor, "execute">;

export class AntigravityAgent extends BaseAgent<AntigravityConfig> {
  private readonly acpExecutor: AcpTurnRunner;

  constructor(
    config: AntigravityConfig,
    logger: Logger,
    gitService?: IAgentGitService,
    acpExecutor?: AcpTurnRunner,
  ) {
    super(config, logger, gitService);
    this.acpExecutor = acpExecutor ?? new AcpExecutor(logger);
  }

  protected requiresApiKey(): boolean {
    return true;
  }

  public getAcpServerCommand(): string[] {
    return ["antigravity", "acp", "--process-per-session", "--app-data-dir", path.basename(ANTIGRAVITY_STATE_DIR)];
  }

  public override getAcpSessionModel(): string | undefined {
    return this.config.model?.trim() || process.env.AGY_ACP_DEFAULT_MODEL?.trim() || undefined;
  }

  public override getAcpEnvironment(_harnessConfigDir: string): NodeJS.ProcessEnv {
    writeApiKeyAuthSettings(this.resolveHomeDirectory(process.env.HOME));

    return { GEMINI_API_KEY: this.config.apiKey };
  }

  protected async executeAgentCLI(
    prompt: string,
    context: ExecutionContext,
    workDir: string,
  ): Promise<AgentCLIResult> {
    try {
      await this.cloneRepository(context.repoUrl, context.branch, workDir);
      const repoDir = path.join(workDir, "repo");

      this.logger.info("Executing Antigravity (one-shot ACP turn)", { repoDir });
      await this.acpExecutor.execute(this, prompt, { ...context, repoDir });

      return { success: true };
    } finally {
      await this.cleanup(workDir);
    }
  }
}
