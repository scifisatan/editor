/**
 * AI content generation route (hooks + CTAs).
 *
 * - Uses OpenAI when OPENAI_API_KEY is set.
 * - Otherwise returns a curated mock set, seeded by transcript keywords so
 *   results feel contextual during development.
 */
import { NextRequest, NextResponse } from "next/server";
import { bodyTooLarge, clientKey, rateLimit } from "../_rateLimit";

export const runtime = "nodejs";

interface Body {
  kind: "hooks" | "cta";
  transcript?: string;
  productInfo?: string;
  context?: string;
  goal?:
    | "follow"
    | "purchase"
    | "visit_website"
    | "download"
    | "comment"
    | "subscribe"
    | "custom";
  customGoal?: string;
  count?: number;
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
  follow: [
    "Follow for more tips like this.",
    "Follow so you don't miss part two.",
    "Hit follow — more where this came from.",
  ],
  purchase: [
    "Try it yourself today.",
    "Get yours now — link below.",
    "Grab yours before it sells out.",
  ],
  visit_website: [
    "Click the link to learn more.",
    "Visit the site to get started free.",
    "Everything's on the website — go check it out.",
  ],
  download: [
    "Download it free — link in bio.",
    "Get the app and try it today.",
    "Download now, thank yourself later.",
  ],
  comment: [
    "Comment \"GUIDE\" and we'll send it to you.",
    "Tell us your biggest struggle in the comments.",
    "Comment \"YES\" if this helped you.",
  ],
  subscribe: [
    "Subscribe for weekly video tips.",
    "Subscribe — new tutorials every Friday.",
    "Hit subscribe so you don't miss what's next.",
  ],
  custom: ["Take the first step today.", "Your move — make it happen."],
};

export async function POST(req: NextRequest) {
  // M3: cap request size and rate-limit the billed-vendor proxy.
  if (bodyTooLarge(req, 1024 * 1024)) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }
  const limiter = rateLimit(`ai:${clientKey(req)}`, 30, 60_000);
  if (!limiter.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limiter.retryAfterSec) } },
    );
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const count = Math.min(8, Math.max(3, body.count ?? 5));

  try {
    if (process.env.OPENAI_API_KEY) {
      return await generateWithOpenAI(body, count);
    }
    const suggestions = mockSuggestions(body, count);
    return NextResponse.json({ suggestions, mock: true });
  } catch (err) {
    console.error("[ai] error", err);
    return NextResponse.json({ error: "Generation failed" }, { status: 500 });
  }
}

function keywordsFrom(text: string | undefined): string[] {
  if (!text) return [];
  const stop = new Set(
    "the a an and or but is are was were i you it this that to of in on for with my your".split(" "),
  );
  const freq = new Map<string, number>();
  for (const w of text.toLowerCase().split(/\W+/)) {
    if (w.length < 4 || stop.has(w)) continue;
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([w]) => w);
}

function mockSuggestions(body: Body, count: number): string[] {
  if (body.kind === "cta") {
    const pool = [...(MOCK_CTAS[body.goal ?? "follow"] ?? MOCK_CTAS.follow)];
    if (body.goal === "custom" && body.customGoal) {
      pool.unshift(`Ready to ${body.customGoal.toLowerCase()}? Start now.`);
    }
    // Deduplicate + trim.
    return [...new Set(pool)].slice(0, count);
  }

  const kws = keywordsFrom(body.transcript ?? body.productInfo ?? body.context);
  const hooks = [...MOCK_HOOKS];
  if (kws.length >= 2) {
    hooks.unshift(
      `Stop scrolling — this changes how you think about ${kws[0]}.`,
      `The truth about ${kws[0]} that nobody shares.`,
      `${capitalize(kws[1])} is easier than you think. Here's proof.`,
    );
  } else if (kws.length === 1) {
    hooks.unshift(`Everything you know about ${kws[0]} might be wrong.`);
  }
  return hooks.slice(0, count);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

async function generateWithOpenAI(body: Body, count: number): Promise<NextResponse> {
  const system =
    body.kind === "hooks"
      ? `You write scroll-stopping opening hooks for short-form vertical videos (TikTok/Reels/Shorts). Return ${count} hooks as a JSON array of strings. Each hook must be under 12 words, punchy, no hashtags, no emoji.`
      : `You write concise calls-to-action for short-form marketing videos. Return ${count} CTAs as a JSON array of strings. Each CTA must be under 10 words, no hashtags, no emoji.`;

  const user =
    body.kind === "hooks"
      ? [
          body.transcript && `Video transcript:\n${body.transcript.slice(0, 2000)}`,
          body.productInfo && `Product info: ${body.productInfo}`,
          body.context && `Extra context: ${body.context}`,
        ]
          .filter(Boolean)
          .join("\n\n")
      : [
          `Goal: ${body.customGoal ?? body.goal}`,
          body.transcript && `Video transcript:\n${body.transcript.slice(0, 1500)}`,
        ]
          .filter(Boolean)
          .join("\n\n");

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user || "Generic short-form marketing video." },
      ],
      temperature: 0.9,
      response_format: { type: "json_object" },
    }),
  });
  if (!res.ok) {
    console.error("[ai] openai error", (await res.text()).slice(0, 300));
    return NextResponse.json({ error: "Upstream AI failed" }, { status: 502 });
  }
  const data = await res.json();
  const parsed = JSON.parse(data.choices[0].message.content) as {
    suggestions?: string[];
  };
  const suggestions = Array.isArray(parsed.suggestions)
    ? parsed.suggestions.slice(0, count)
    : [];
  return NextResponse.json({ suggestions });
}
