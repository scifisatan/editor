/**
 * Content generation abstraction (hooks / CTAs).
 * UI components call the provider, never a specific AI vendor.
 */
export interface HookGenerationInput {
  transcript?: string;
  productInfo?: string;
  context?: string;
  count?: number;
}

export interface CTAGenerationInput {
  transcript?: string;
  goal:
    | "follow"
    | "purchase"
    | "visit_website"
    | "download"
    | "comment"
    | "subscribe"
    | "custom";
  customGoal?: string;
  context?: string;
  count?: number;
}

export interface ContentGenerationProvider {
  generateHooks(input: HookGenerationInput): Promise<string[]>;
  generateCTAs(input: CTAGenerationInput): Promise<string[]>;
}

export class ApiContentProvider implements ContentGenerationProvider {
  private async call<T>(body: unknown): Promise<T> {
    const res = await fetch("/api/ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? "AI request failed");
    }
    return (await res.json()) as T;
  }

  async generateHooks(input: HookGenerationInput): Promise<string[]> {
    const data = await this.call<{ suggestions: string[] }>({
      kind: "hooks",
      ...input,
    });
    return data.suggestions;
  }

  async generateCTAs(input: CTAGenerationInput): Promise<string[]> {
    const data = await this.call<{ suggestions: string[] }>({
      kind: "cta",
      ...input,
    });
    return data.suggestions;
  }
}

export const contentProvider: ContentGenerationProvider = new ApiContentProvider();
