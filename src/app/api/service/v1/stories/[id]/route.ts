import { dbQuery } from "@/lib/db/query";
import { badRequest, notFound, ok, serverError } from "@/lib/http";
import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse } from "@/lib/auth/service-account";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  let actor;
  try {
    actor = await authorizeServiceRequest(request, "newsroom:read");
  } catch (error) {
    return serviceAuthErrorResponse(error);
  }
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid story ID.");
  try {
    const stories = await dbQuery<Record<string, unknown>[]>(
      `SELECT s.id, s.title, s.summary, s.external_url AS sourceItemUrl, s.language,
              s.published_at AS publishedAt, s.discovered_at AS discoveredAt,
              s.story_state AS storyState, s.relevance_score AS relevanceScore,
              src.id AS sourceId, src.name AS sourceName, src.url AS registeredSourceUrl
       FROM ai_stories s JOIN ai_sources src ON src.id = s.source_id
       WHERE s.id = ? AND src.verification_status = 'verified' AND src.is_enabled = 1
         AND src.verified_by IS NOT NULL AND src.verified_at IS NOT NULL AND src.robots_allowed = 1
       LIMIT 1`, [id],
    );
    if (!stories[0]) return notFound("Approved-source story not found.");
    const [evidence, reports, drafts] = await Promise.all([
      dbQuery(`SELECT id, source_url AS sourceUrl, source_name AS sourceName, claim, evidence_type AS evidenceType, extracted_at AS extractedAt
               FROM ai_story_evidence WHERE story_id = ? ORDER BY id ASC LIMIT 100`, [id]),
      dbQuery(`SELECT id, confidence, verdict, conflicts, numbers_validated AS numbersValidated,
                      dates_validated AS datesValidated, model, created_at AS createdAt
               FROM ai_research_reports WHERE story_id = ? ORDER BY id DESC LIMIT 10`, [id]),
      dbQuery(`SELECT id, locale, version_no AS version, headline, summary, content_html AS contentHtml,
                      seo_title AS seoTitle, seo_description AS seoDescription, is_current AS isCurrent, created_at AS createdAt
               FROM ai_drafts WHERE story_id = ? ORDER BY locale ASC, version_no DESC LIMIT 20`, [id]),
    ]);
    await logServiceAccountEvent(actor, "newsroom_story_read", { entityType: "ai_stories", entityId: Number(id) });
    return ok({ story: stories[0], evidence, reports, drafts });
  } catch {
    return serverError("Unable to read newsroom evidence.");
  }
}
