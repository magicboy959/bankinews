import { dbQuery } from "@/lib/db/query";
import { badRequest, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse } from "@/lib/auth/service-account";

export async function GET(request: Request) {
  let actor;
  try {
    actor = await authorizeServiceRequest(request, "newsroom:read");
  } catch (error) {
    return serviceAuthErrorResponse(error);
  }
  const url = new URL(request.url);
  const requestedLimit = Number(url.searchParams.get("limit") ?? 50);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) return badRequest("limit must be between 1 and 100.");
  try {
    const stories = await dbQuery(
      `SELECT s.id, s.title, s.summary, s.external_url AS sourceItemUrl,
              s.language, s.published_at AS publishedAt, s.discovered_at AS discoveredAt,
              s.story_state AS storyState, s.relevance_score AS relevanceScore,
              src.id AS sourceId, src.name AS sourceName,
              r.confidence AS researchConfidence, r.verdict AS researchVerdict,
              risk.risk_level AS riskLevel
       FROM ai_stories s
       JOIN ai_sources src ON src.id = s.source_id
       LEFT JOIN ai_research_reports r ON r.id = (
         SELECT MAX(r2.id) FROM ai_research_reports r2 WHERE r2.story_id = s.id
       )
       LEFT JOIN ai_risk_assessments risk ON risk.id = (
         SELECT MAX(r2.id) FROM ai_risk_assessments r2 WHERE r2.story_id = s.id
       )
       WHERE src.verification_status = 'verified' AND src.is_enabled = 1
         AND src.verified_by IS NOT NULL AND src.verified_at IS NOT NULL AND src.robots_allowed = 1
       ORDER BY s.discovered_at DESC, s.id DESC LIMIT ?`,
      [requestedLimit],
    );
    await logServiceAccountEvent(actor, "newsroom_stories_read", { metadata: { count: stories.length } });
    return ok(stories);
  } catch {
    return serverError("Unable to read newsroom stories.");
  }
}
