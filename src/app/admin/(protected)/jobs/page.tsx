import { dbQuery } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { JobAdminManager } from "@/components/admin/job-admin-manager";

type JobRow = DbRow & {
  id: number;
  title: string | null;
  englishTitle: string | null;
  organization: string;
  englishOrganization: string;
  employmentType: string;
  englishEmploymentType: string;
  status: string;
  applicationDeadline: string;
};

export default async function AdminJobsPage() {
  const rows = await dbQuery<JobRow[]>(
    `SELECT j.id, jt.organization, jte.organization AS englishOrganization,
            jt.employment_type AS employmentType, jte.employment_type AS englishEmploymentType, j.status,
            j.application_deadline AS applicationDeadline, jt.title, jte.title AS englishTitle
     FROM jobs j
     LEFT JOIN job_translations jt ON jt.job_id = j.id AND jt.locale = 'ar'
     LEFT JOIN job_translations jte ON jte.job_id = j.id AND jte.locale = 'en'
     WHERE j.deleted_at IS NULL
     ORDER BY j.application_deadline ASC
     LIMIT 50`
  );

  return <JobAdminManager initialRows={rows} />;
}
