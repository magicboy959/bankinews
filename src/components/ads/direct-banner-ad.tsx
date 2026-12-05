import Image from "next/image";
import { dbQuery } from "@/lib/db/query";
import { TrackAdImpression } from "@/components/ads/track-ad-impression";

type Placement = "homepage_banner" | "article_top" | "article_middle" | "article_sidebar" | "category_page" | "mobile_banner" | "newsletter_sponsor";
type AdRow = { id: number; advertiserName: string; imageUrl: string; destinationUrl: string };

export async function DirectBannerAd({ placement, locale, className = "" }: { placement: Placement; locale: "ar" | "en"; className?: string }) {
  let ad: AdRow | undefined;
  try {
    const ads = await dbQuery<AdRow[]>(
      `SELECT id, advertiser_name AS advertiserName, image_url AS imageUrl, destination_url AS destinationUrl
       FROM advertisements
       WHERE placement = ? AND status = 'active' AND start_date <= CURDATE() AND end_date >= CURDATE()
       ORDER BY impression_count ASC, id ASC
       LIMIT 1`,
      [placement]
    );
    ad = ads[0];
  } catch {
    return null;
  }
  if (!ad) return null;

  return <aside data-direct-ad-id={ad.id} className={`my-6 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] ${className}`} aria-label={locale === "ar" ? "إعلان" : "Advertisement"}>
    <p className="px-3 pt-2 text-center text-[10px] font-bold uppercase tracking-[0.16em] text-[var(--text-subtle)]">{locale === "ar" ? "إعلان" : "Advertisement"}</p>
    <a href={`/api/advertising/${ad.id}/click`} rel="sponsored nofollow" aria-label={ad.advertiserName}>
      <span className="relative block aspect-[970/250] max-h-64 w-full">
        <Image src={ad.imageUrl} alt={ad.advertiserName} fill unoptimized sizes="(max-width: 768px) 100vw, 970px" className="object-contain" />
      </span>
    </a>
    <TrackAdImpression adId={ad.id} />
  </aside>;
}
