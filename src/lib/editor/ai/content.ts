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
  goal: "follow" | "purchase" | "visit_website" | "download" | "comment" | "subscribe" | "custom";
  customGoal?: string;
  context?: string;
  count?: number;
}

export interface ContentGenerationProvider {
  generateHooks(input: HookGenerationInput): Promise<string[]>;
  generateCTAs(input: CTAGenerationInput): Promise<string[]>;
}

const MOCK_HOOKS = [
  "Stop scrolling — you're doing this wrong.",
  "Here's the easiest way to improve your videos.",
  "Nobody tells you this about content creation.",
  "I wish I knew this sooner.",
  "This changed the way I create videos forever.",
  "You're 30 seconds away from a better video.",
];

const MOCK_CTAS: Record<string, string[]> = {
  follow: ["Follow for more tips like this.", "Follow so you don't miss part two."],
  purchase: ["Try it yourself today.", "Get yours now — link below."],
  visit_website: ["Click the link to learn more.", "Visit the site to get started free."],
  download: ["Download it free — link in bio.", "Get the app and try it today."],
  comment: ["Tell us your biggest struggle in the comments.", 'Comment "YES" if this helped you.'],
  subscribe: ["Subscribe for weekly video tips.", "Hit subscribe so you don't miss what's next."],
  custom: ["Take the first step today.", "Your move — make it happen."],
};

function keywordsFrom(text: string | undefined): string[] {
  if (!text) return [];
  const stop = new Set(
    "the a an and or but is are was were i you it this that to of in on for with my your".split(
      " ",
    ),
  );
  const frequency = new Map<string, number>();
  for (const word of text.toLowerCase().split(/\W+/)) {
    if (word.length < 4 || stop.has(word)) continue;
    frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }
  return [...frequency.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([word]) => word);
}

/** Browser-local provider used by the static SPA. */
export class MockContentProvider implements ContentGenerationProvider {
  async generateHooks(input: HookGenerationInput): Promise<string[]> {
    const count = Math.min(8, Math.max(3, input.count ?? 5));
    const keywords = keywordsFrom(input.transcript ?? input.productInfo ?? input.context);
    const hooks = [...MOCK_HOOKS];
    if (keywords.length) hooks.unshift(`Everything you know about ${keywords[0]} might be wrong.`);
    return hooks.slice(0, count);
  }

  async generateCTAs(input: CTAGenerationInput): Promise<string[]> {
    const count = Math.min(8, Math.max(3, input.count ?? 5));
    const pool = [...(MOCK_CTAS[input.goal] ?? MOCK_CTAS.follow)];
    if (input.goal === "custom" && input.customGoal) {
      pool.unshift(`Ready to ${input.customGoal.toLowerCase()}? Start now.`);
    }
    return [...new Set(pool)].slice(0, count);
  }
}

export const contentProvider: ContentGenerationProvider = new MockContentProvider();
