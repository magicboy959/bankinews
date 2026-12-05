import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/guard";
import { NewsletterSubscribersManager } from "@/components/admin/newsletter-subscribers-manager";

export default async function AdminSubscribersPage() {
  const user = await requireRole("editor");
  if (!user) redirect("/admin/login");
  return <NewsletterSubscribersManager canDelete={user.role === "administrator" || user.role === "super_admin"} />;
}
