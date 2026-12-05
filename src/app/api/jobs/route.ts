import { dbExecute, dbQuery, dbTransaction } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { badRequest, created, forbidden, ok, serverError } from "@/lib/http";
import { jobSchema } from "@/lib/validation/schemas";
import { requireRole } from "@/lib/auth/guard";

type JobListRow = DbRow & {
  id: number;
  slug: string;
  organization: string;
  location: string;
  employmentType: string;
  applicationDeadline: string;
  officialApplicationUrl: string;
  status: string;
  title: string;
  description: string;
};

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const locale = searchParams.get("locale") ?? "ar";

  try {
    await dbExecute(`UPDATE jobs SET status = 'expired' WHERE application_deadline < CURDATE() AND status <> 'expired'`);

    const rows = await dbQuery<JobListRow[]>(
      `SELECT j.id, j.slug, jt.organization, jt.location, jt.employment_type AS employmentType,
              j.application_deadline AS applicationDeadline, j.official_application_url AS officialApplicationUrl,
              j.status, jt.title, jt.description
       FROM jobs j
       JOIN job_translations jt ON jt.job_id = j.id AND jt.locale = ?
       WHERE j.deleted_at IS NULL
       ORDER BY j.application_deadline ASC`,
      [locale]
    );

    return ok(rows);
  } catch {
    return serverError("Unable to fetch jobs");
  }
}

export async function POST(request: Request) {
  const user = await requireRole("editor");
  if (!user) {
    return forbidden();
  }

  try {
    const body = await request.json();
    const parsed = jobSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Invalid job payload", parsed.error.flatten());
    }

    const jobId = await dbTransaction(async ({ execute }) => {
      const jobResult = await execute(
        `INSERT INTO jobs
         (slug, organization, location, employment_type, application_deadline, official_application_url, status, verification_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'published', 'verified', NOW(), NOW())`,
        [
          parsed.data.slug,
          parsed.data.organization,
          parsed.data.location,
          parsed.data.employmentType,
          parsed.data.applicationDeadline,
          parsed.data.officialApplicationUrl,
        ]
      );

      const createdJobId = jobResult.insertId;

      await execute(
        `INSERT INTO job_translations (job_id, locale, title, description, organization, location, employment_type, created_at, updated_at)
         VALUES (?, 'ar', ?, ?, ?, ?, ?, NOW(), NOW()), (?, 'en', ?, ?, ?, ?, ?, NOW(), NOW())`,
        [
          createdJobId,
          parsed.data.title,
          parsed.data.description,
          parsed.data.organization,
          parsed.data.location,
          parsed.data.employmentType,
          createdJobId,
          parsed.data.englishTitle,
          parsed.data.englishDescription,
          parsed.data.englishOrganization,
          parsed.data.englishLocation,
          parsed.data.englishEmploymentType,
        ]
      );

      await execute(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, created_at)
         VALUES (?, 'job_created', 'job', ?, NOW())`,
        [user.id, createdJobId]
      );

      return createdJobId;
    });

    return created({ id: jobId });
  } catch {
    return serverError("Unable to create job");
  }
}
