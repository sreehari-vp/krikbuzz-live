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

  async generate(options: GeminiGenerateOptions): Promise<string> {
    if (!this.config.apiKey) {
      throw new AiProviderError(
        "MISSING_CREDENTIALS",
        "AI provider credentials are not configured.",
      );
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.config.model)}:generateContent`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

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
      return text;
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
