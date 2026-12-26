import { z } from "zod";

export class AiProviderError extends Error {
  constructor(
    readonly code:
      | "MISSING_CREDENTIALS"
      | "TIMEOUT"
      | "QUOTA_EXCEEDED"
      | "PROVIDER_ERROR"
      | "INVALID_RESPONSE",
    message: string,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

export interface GeminiGenerateOptions {
  systemInstruction: string;
  userContent: string;
  responseMimeType?: "application/json" | "text/plain";
  maxOutputTokens?: number;
  modelOverride?: string;
  timeoutMsOverride?: number;
}

export interface GeminiUsage {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface GeminiGenerateResult {
  text: string;
  model: string;
  latencyMs: number;
  usage: GeminiUsage;
}

const geminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(z.object({ text: z.string().optional() }))
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().int().nonnegative().optional(),
      candidatesTokenCount: z.number().int().nonnegative().optional(),
      totalTokenCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export interface GeminiClientConfig {
  apiKey: string | undefined;
  model: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/**
 * Reusable zero-dependency client for Google Gemini Developer API free-tier
 * Flash / Flash-Lite models. Sends the key via the x-goog-api-key header (never
 * in the URL) and never falls back to paid models.
 */
export class GeminiClient {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: GeminiClientConfig) {
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  get defaultModel(): string {
    return this.config.model;
  }

  get hasCredentials(): boolean {
    return Boolean(this.config.apiKey);
  }

  async generate(options: GeminiGenerateOptions): Promise<string> {
    return (await this.generateWithUsage(options)).text;
  }

  async generateWithUsage(
    options: GeminiGenerateOptions,
  ): Promise<GeminiGenerateResult> {
    if (!this.config.apiKey) {
      throw new AiProviderError(
        "MISSING_CREDENTIALS",
        "AI provider credentials are not configured.",
      );
    }

    const model = options.modelOverride ?? this.config.model;
    const timeoutMs = options.timeoutMsOverride ?? this.config.timeoutMs;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();

    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": this.config.apiKey,
        },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: options.systemInstruction }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: options.userContent }],
            },
          ],
          generationConfig: {
            responseMimeType: options.responseMimeType ?? "text/plain",
            maxOutputTokens: options.maxOutputTokens ?? 128,
            thinkingConfig: { thinkingLevel: "minimal" },
          },
        }),
      });

      if (response.status === 429) {
        throw new AiProviderError(
          "QUOTA_EXCEEDED",
          "Free-tier AI quota is temporarily exhausted.",
        );
      }
      if (!response.ok) {
        throw new AiProviderError(
          "PROVIDER_ERROR",
          "AI provider returned an error response.",
        );
      }

      const raw: unknown = await response.json();
      const parsed = geminiResponseSchema.safeParse(raw);
      const text = parsed.success
        ? parsed.data.candidates?.[0]?.content?.parts
            ?.map((part) => part.text ?? "")
            .join("")
            .trim()
        : "";
      if (!text) {
        throw new AiProviderError(
          "INVALID_RESPONSE",
          "AI provider returned an empty or invalid response.",
        );
      }
      const meta = parsed.success ? parsed.data.usageMetadata : undefined;
      const promptTokens = meta?.promptTokenCount ?? 0;
      const outputTokens = meta?.candidatesTokenCount ?? 0;
      const totalTokens = meta?.totalTokenCount ?? promptTokens + outputTokens;

      return {
        text,
        model,
        latencyMs: Date.now() - started,
        usage: { promptTokens, outputTokens, totalTokens },
      };
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new AiProviderError("TIMEOUT", "AI provider request timed out.");
      }
      throw new AiProviderError(
        "PROVIDER_ERROR",
        "Could not reach the AI provider.",
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
