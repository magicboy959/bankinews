import { dbTransaction } from "@/lib/db/query";
import type { DbRow } from "@/lib/db/pool";
import { NextResponse } from "next/server";

type DestinationRow = DbRow & { destinationUrl: string };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,14}$/.test(id)) return new Response("Advertisement not found", { status: 404 });
  try {
    const destinationUrl = await dbTransaction(async ({ query, execute }) => {
      const rows = await query<DestinationRow[]>(
        `SELECT destination_url AS destinationUrl FROM advertisements
         WHERE id = ? AND status = 'active' AND start_date <= CURDATE() AND end_date >= CURDATE()
         LIMIT 1 FOR UPDATE`,
        [Number(id)]
      );
      if (!rows[0]) return null;
      await execute(`UPDATE advertisements SET click_count = click_count + 1 WHERE id = ?`, [Number(id)]);
      await execute(`INSERT INTO advertisement_events (advertisement_id, event_type, created_at) VALUES (?, 'click', NOW())`, [Number(id)]);
      return rows[0].destinationUrl;
    });
    if (!destinationUrl) return new Response("Advertisement not found", { status: 404 });
    const destination = new URL(destinationUrl);
    if (destination.protocol !== "https:" && destination.protocol !== "http:") return new Response("Invalid destination", { status: 400 });
    return NextResponse.redirect(destination, { status: 302, headers: { "Cache-Control": "no-store" } });
  } catch {
    return new Response("Unable to open advertisement", { status: 500 });
  }
}
