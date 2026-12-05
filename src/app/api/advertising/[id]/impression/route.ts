import { dbTransaction } from "@/lib/db/query";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (/^[1-9]\d{0,14}$/.test(id)) {
    try {
      await dbTransaction(async ({ execute }) => {
        const updated = await execute(
          `UPDATE advertisements SET impression_count = impression_count + 1
           WHERE id = ? AND status = 'active' AND start_date <= CURDATE() AND end_date >= CURDATE()`,
          [Number(id)]
        );
        if (updated.affectedRows) {
          await execute(`INSERT INTO advertisement_events (advertisement_id, event_type, created_at) VALUES (?, 'impression', NOW())`, [Number(id)]);
        }
      });
    } catch {
      // The pixel response must not break the page if metrics storage is unavailable.
    }
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
}
