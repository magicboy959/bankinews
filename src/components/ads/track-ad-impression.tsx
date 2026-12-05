"use client";

import { useEffect } from "react";

export function TrackAdImpression({ adId }: { adId: number }) {
  useEffect(() => {
    const element = document.querySelector<HTMLElement>(`[data-direct-ad-id="${adId}"]`);
    if (!element) return;
    let tracked = false;
    const track = () => {
      if (tracked) return;
      const bounds = element.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      tracked = true;
      void fetch(`/api/advertising/${adId}/impression`, { method: "GET", keepalive: true }).catch(() => undefined);
      observer?.disconnect();
    };
    const observer = typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) track();
        });
    if (observer) observer.observe(element);
    else track();
    return () => observer?.disconnect();
  }, [adId]);

  return null;
}
