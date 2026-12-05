import { dbQuery } from "@/lib/db/query";
import type { BankiAiSettings } from "@/lib/ai/config";

/** Approximate OpenAI pricing, USD per 1M tokens (input, output). */
export const MODEL_PRICES: Record<string, [number, number]> = {
  "gpt-4o-mini": [0.15, 0.6],
  "gpt-4o": [2.5, 10],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1": [2, 8],
};

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const price = MODEL_PRICES[model] ?? [2.5, 10];
  return (inputTokens / 1_000_000) * price[0] + (outputTokens / 1_000_000) * price[1];
}

export type BudgetStatus = {
  ok: boolean;
  reason?: string;
  dailySpentUsd: number;
  monthlySpentUsd: number;
};

export async function checkBudget(settings: BankiAiSettings, storyId?: number | null): Promise<BudgetStatus> {
  const daily = await dbQuery<{ total: string | null }[]>(
    `SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total FROM ai_usage_logs WHERE created_at >= CURDATE()`
  );
  const monthly = await dbQuery<{ total: string | null }[]>(
    `SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total FROM ai_usage_logs
     WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 1 MONTH)`
  );
  const dailySpentUsd = Number(daily[0]?.total ?? 0);
  const monthlySpentUsd = Number(monthly[0]?.total ?? 0);
  if (settings.pauseWhenBudgetExceeded) {
    if (dailySpentUsd >= settings.dailyBudgetUsd) {
      return { ok: false, reason: `daily budget reached (${dailySpentUsd.toFixed(4)}/${settings.dailyBudgetUsd} USD)`, dailySpentUsd, monthlySpentUsd };
    }
    if (monthlySpentUsd >= settings.monthlyBudgetUsd) {
      return { ok: false, reason: `monthly budget reached (${monthlySpentUsd.toFixed(4)}/${settings.monthlyBudgetUsd} USD)`, dailySpentUsd, monthlySpentUsd };
    }
  }
  if (storyId) {
    const storySpend = await dbQuery<{ total: string | null }[]>(
      `SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total FROM ai_usage_logs WHERE story_id = ?`,
      [storyId]
    );
    if (Number(storySpend[0]?.total ?? 0) >= settings.perStoryCostLimitUsd) {
      return { ok: false, reason: `per-story cost limit reached for story ${storyId}`, dailySpentUsd, monthlySpentUsd };
    }
    const callCount = await dbQuery<{ count: number }[]>(
      `SELECT COUNT(*) AS count FROM ai_usage_logs WHERE story_id = ?`,
      [storyId]
    );
    if (Number(callCount[0]?.count ?? 0) >= settings.maxCallsPerStory) {
      return { ok: false, reason: `max AI calls per story reached for story ${storyId}`, dailySpentUsd, monthlySpentUsd };
    }
  }
  return { ok: true, dailySpentUsd, monthlySpentUsd };
}

export async function recordUsage(entry: {
  agentName: string;
  task: string;
  storyId?: number | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
}): Promise<number> {
  const cost = estimateCostUsd(entry.model, entry.inputTokens, entry.outputTokens);
  await dbQuery(
    `INSERT INTO ai_usage_logs (agent_name, task, story_id, model, input_tokens, output_tokens, estimated_cost_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [entry.agentName, entry.task, entry.storyId ?? null, entry.model, entry.inputTokens, entry.outputTokens, cost]
  );
  return cost;
}
