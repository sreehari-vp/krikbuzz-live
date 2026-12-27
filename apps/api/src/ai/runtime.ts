import type { AppConfig } from "../config/env.js";
import { subscribeToBalls } from "../cricket/events.js";
import type { RedisAiCoordinator } from "../lib/distributedRateLimit.js";
import {
  AskMatchService,
  GeminiAskProvider,
  type AskAiProvider,
} from "./ask.js";
import {
  CommentaryWorker,
  GeminiCommentaryProvider,
  type CommentaryAiProvider,
} from "./commentary.js";
import { GeminiClient } from "./gemini.js";
import {
  createModerationProvider,
  GeminiModerationProvider,
  type ModerationProvider,
} from "./moderation.js";
import {
  AiQuotaManager,
  quotaLimitsFromConfig,
  type DailyQuotaStore,
} from "./quota.js";
import {
  GeminiSummaryProvider,
  InningsSummaryService,
  type SummaryAiProvider,
} from "./summary.js";

export interface AiRuntime {
  quota: AiQuotaManager;
  moderation: ModerationProvider;
  askService: AskMatchService;
  commentaryWorker: CommentaryWorker;
  summaryService: InningsSummaryService;
  startBackgroundWorkers: () => () => void;
}

export interface AiRuntimeOverrides {
  quotaStore?: DailyQuotaStore;
  quota?: AiQuotaManager;
  coordinator?: RedisAiCoordinator | null;
  moderation?: ModerationProvider;
  askProvider?: AskAiProvider | null;
  commentaryProvider?: CommentaryAiProvider | null;
  summaryProvider?: SummaryAiProvider | null;
}

export function createAiRuntime(
  config: AppConfig,
  overrides: AiRuntimeOverrides = {},
): AiRuntime {
  const coordinator = overrides.coordinator ?? null;
  const quota =
    overrides.quota ??
    new AiQuotaManager(
      quotaLimitsFromConfig(config),
      overrides.quotaStore,
      Date.now,
      coordinator,
    );

  const enabled = config.AI_PROVIDER !== "disabled";
  const apiKey = config.GEMINI_API_KEY ?? config.AI_API_KEY;
  const sharedClient = enabled
    ? new GeminiClient({
        apiKey,
        model: config.AI_MODERATION_MODEL,
        timeoutMs: config.AI_REQUEST_TIMEOUT_MS,
      })
    : null;

  const moderation =
    overrides.moderation ??
    (sharedClient
      ? new GeminiModerationProvider(
          new GeminiClient({
            apiKey,
            model: config.AI_MODERATION_MODEL,
            timeoutMs: config.AI_MODERATION_TIMEOUT_MS,
          }),
          quota,
        )
      : createModerationProvider(config, quota));

  const askProvider =
    overrides.askProvider !== undefined
      ? overrides.askProvider
      : sharedClient && sharedClient.hasCredentials
        ? new GeminiAskProvider(
            sharedClient,
            config.AI_ASK_MODEL,
            config.AI_REQUEST_TIMEOUT_MS,
          )
        : null;

  const commentaryProvider =
    overrides.commentaryProvider !== undefined
      ? overrides.commentaryProvider
      : sharedClient && sharedClient.hasCredentials
        ? new GeminiCommentaryProvider(
            sharedClient,
            config.AI_COMMENTARY_MODEL,
            config.AI_REQUEST_TIMEOUT_MS,
          )
        : null;

  const summaryProvider =
    overrides.summaryProvider !== undefined
      ? overrides.summaryProvider
      : sharedClient && sharedClient.hasCredentials
        ? new GeminiSummaryProvider(
            sharedClient,
            config.AI_SUMMARY_MODEL,
            config.AI_REQUEST_TIMEOUT_MS,
          )
        : null;

  const askService = new AskMatchService(
    askProvider,
    quota,
    config.AI_ASK_MODEL,
  );
  const commentaryWorker = new CommentaryWorker(
    commentaryProvider,
    quota,
    {
      enabled: config.AI_COMMENTARY_ENABLED === "true",
      batchSize: config.AI_COMMENTARY_BATCH_SIZE,
      batchWaitMs: config.AI_COMMENTARY_BATCH_WAIT_MS,
      queueMax: config.AI_COMMENTARY_QUEUE_MAX,
    },
    coordinator,
  );
  const summaryService = new InningsSummaryService(
    summaryProvider,
    quota,
    config.AI_SUMMARY_ENABLED === "true",
    coordinator,
  );

  return {
    quota,
    moderation,
    askService,
    commentaryWorker,
    summaryService,
    startBackgroundWorkers() {
      const unsubscribe = subscribeToBalls((event) => {
        commentaryWorker.enqueue(event);
        if (event.inningsComplete) {
          void summaryService
            .generateForCompletedInnings(
              event.matchId,
              event.cycle,
              event.innings,
            )
            .catch(() => {
              process.stderr.write("Innings summary generation failed.\n");
            });
        }
      });
      return () => {
        unsubscribe();
        commentaryWorker.stop();
      };
    },
  };
}
