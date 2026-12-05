import { isOpenAiConfigured } from "@/lib/ai/config";

const API_BASE = "https://api.openai.com/v1";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type ChatResult = {
  content: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
};

export class OpenAiNotConfiguredError extends Error {
  constructor() {
    super("OPENAI_API_KEY is not configured on the server.");
  }
}

export async function chat(options: {
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
}): Promise<ChatResult> {
  if (!isOpenAiConfigured()) {
    throw new OpenAiNotConfiguredError();
  }
  const response = await fetch(`${API_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY!.trim()}`,
    },
    body: JSON.stringify({
      model: options.model,
      messages: options.messages,
      max_tokens: options.maxTokens ?? 2000,
      temperature: options.temperature ?? 0.3,
    }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`OpenAI request failed (${response.status}): ${text.slice(0, 300)}`);
  }
  const data = (await response.json()) as {
    model?: string;
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const content = data.choices?.[0]?.message?.content ?? "";
  if (!content) {
    throw new Error("OpenAI returned an empty completion.");
  }
  return {
    content,
    model: data.model ?? options.model,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  };
}

/** Make one low-cost request to verify the configured model and API credentials. */
export async function runOpenAiSmokeTest(model: string): Promise<Omit<ChatResult, "content"> & { passed: boolean }> {
  const result = await chat({
    model,
    messages: [
      { role: "system", content: "You are performing a connectivity check. Follow the user's exact response instruction." },
      { role: "user", content: "Reply with exactly: BANKI_AI_SMOKE_OK" },
    ],
    maxTokens: 16,
    temperature: 0,
  });
  return {
    model: result.model,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    passed: result.content.includes("BANKI_AI_SMOKE_OK"),
  };
}

/** Extract a JSON object from a model response that may wrap it in prose or code fences. */
export function extractJson<T>(content: string): T | null {
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = (fenced ? fenced[1] : content).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
