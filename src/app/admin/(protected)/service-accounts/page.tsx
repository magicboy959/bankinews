import { redirect } from "next/navigation";
import { ServiceAccountsManager } from "@/components/admin/service-accounts-manager";
import { requireRole } from "@/lib/auth/guard";

export default async function ServiceAccountsPage() {
  const admin = await requireRole("super_admin");
  if (!admin) redirect("/admin");
  return <ServiceAccountsManager />;
}
