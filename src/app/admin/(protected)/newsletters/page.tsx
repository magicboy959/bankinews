import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/guard";
import { NewsletterAdminDashboard } from "@/components/admin/newsletter-admin-dashboard";

export default async function AdminNewslettersPage() {
  const user = await requireRole("editor");
  if (!user) redirect("/admin/login");
  return <NewsletterAdminDashboard />;
}
