import { authorizeServiceRequest, logServiceAccountEvent, serviceAuthErrorResponse, serviceIdempotencyErrorResponse, withServiceIdempotency } from "@/lib/auth/service-account";
import { isServiceSideEffectEnabled } from "@/lib/auth/service-operations-policy";
import { dbTransaction } from "@/lib/db/query";
import { badRequest, ok, serverError } from "@/lib/http";

type PublishReadiness = {
  status: string;
  sourceUrl: string | null;
  sourceVerificationStatus: string;
  sourceLastVerifiedAt: string | Date | null;
  translationCount: number;
  riskLevel: string | null;
  sourceChecksPassed: number | boolean | null;
  verificationPassed: number | boolean | null;
  approvedByHuman: number | boolean;
};

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let actor;
  try { actor = await authorizeServiceRequest(request, "articles:publish"); }
  catch (error) { return serviceAuthErrorResponse(error); }
  const { id } = await context.params;
  if (!/^\d{1,20}$/.test(id)) return badRequest("Invalid article id.");
  if (!isServiceSideEffectEnabled("article_publish")) {
    await logServiceAccountEvent(actor, "article_publish_kill_switch_blocked", { entityType: "articles", entityId: Number(id), outcome: "denied" });
    return Response.json({ ok: false, error: { code: "publishing_disabled", message: "Service-account publishing is disabled by the independent server-side kill switch." } }, { status: 503 });
  }
  try {
    return await withServiceIdempotency(actor, request, { articleId: id }, async () => {
      const result = await dbTransaction(async ({ query, execute }) => {
        const rows = await query<PublishReadiness[]>(
          `SELECT a.status, a.source_url AS sourceUrl, a.source_verification_status AS sourceVerificationStatus,
                  a.source_last_verified_at AS sourceLastVerifiedAt,
                  (SELECT COUNT(DISTINCT t.locale) FROM article_translations t
                   WHERE t.article_id = a.id AND t.locale IN ('ar','en') AND TRIM(t.title) <> ''
                     AND TRIM(t.summary) <> '' AND TRIM(t.content_html) <> ''
                     AND TRIM(COALESCE(t.seo_title, '')) <> '' AND TRIM(COALESCE(t.seo_description, '')) <> '') AS translationCount,
                  (SELECT r.risk_level FROM ai_drafts d JOIN ai_risk_assessments r ON r.draft_id = d.id
                   WHERE d.article_id = a.id AND d.is_current = 1 ORDER BY r.evaluated_at DESC, r.id DESC LIMIT 1) AS riskLevel,
                  (SELECT r.source_checks_passed FROM ai_drafts d JOIN ai_risk_assessments r ON r.draft_id = d.id
                   WHERE d.article_id = a.id AND d.is_current = 1 ORDER BY r.evaluated_at DESC, r.id DESC LIMIT 1) AS sourceChecksPassed,
                  (SELECT r.verification_passed FROM ai_drafts d JOIN ai_risk_assessments r ON r.draft_id = d.id
                   WHERE d.article_id = a.id AND d.is_current = 1 ORDER BY r.evaluated_at DESC, r.id DESC LIMIT 1) AS verificationPassed,
                  EXISTS(SELECT 1 FROM ai_drafts d JOIN ai_approvals ap ON ap.draft_id = d.id AND ap.version_no = d.version_no
                         WHERE d.article_id = a.id AND d.is_current = 1 AND ap.decision = 'approved') AS approvedByHuman
           FROM articles a WHERE a.id = ? AND a.deleted_at IS NULL LIMIT 1 FOR UPDATE`, [id],
        );
        const article = rows[0];
        if (!article) return { error: "not_found" as const };
        if (article.status === "published") return { alreadyPublished: true as const };
        if (article.status !== "draft") return { error: "not_draft" as const };
        const verificationDate = article.sourceLastVerifiedAt ? new Date(article.sourceLastVerifiedAt).getTime() : 0;
        const verificationCurrent = verificationDate > 0 && verificationDate >= Date.now() - 180 * 24 * 60 * 60 * 1000;
        if (!article.sourceUrl || !["editorial_review", "official"].includes(article.sourceVerificationStatus) || !verificationCurrent || Number(article.translationCount) !== 2) {
          return { error: "readiness" as const };
        }
        if (!Number(article.sourceChecksPassed) || !Number(article.verificationPassed) || !article.riskLevel || article.riskLevel === "blocked") {
          return { error: "risk" as const };
        }
        if (article.riskLevel !== "low" && !Number(article.approvedByHuman)) return { error: "approval" as const };
        await execute(`UPDATE articles SET status = 'published', published_at = COALESCE(published_at, NOW()), updated_at = NOW() WHERE id = ? AND status = 'draft'`, [id]);
        return { published: true as const };
      });
      if ("error" in result) {
        if (result.error === "not_found") return Response.json({ ok: false, error: { message: "Article not found." } }, { status: 404 });
        return badRequest(result.error === "not_draft" ? "Only draft articles can be published." :
          result.error === "approval" ? "This risk level requires an administrator approval." :
            result.error === "risk" ? "The article has not passed the newsroom risk and source checks." :
              "Publishing requires current source verification and complete Arabic and English SEO-ready content.");
      }
      await logServiceAccountEvent(actor, "article_published_to_website", { entityType: "articles", entityId: Number(id), metadata: { alreadyPublished: "alreadyPublished" in result } });
      return ok({ articleId: Number(id), status: "published", alreadyPublished: "alreadyPublished" in result });
    });
  } catch (error) {
    const idempotencyError = serviceIdempotencyErrorResponse(error);
    if (idempotencyError) return idempotencyError;
    return serverError("Unable to publish article to the website.");
  }
}
