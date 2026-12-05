import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { isLocale, type Locale } from "@/lib/i18n/config";
import { dictionary } from "@/lib/i18n/dictionary";
import { getArticleBySlug, getArticleCorrectionHistory, getPublishedArticleLocalesBySlug, getPublishedArticles } from "@/services/article-service";
import { ArticleContent } from "@/components/articles/article-content";
import { ArticleCardView } from "@/components/articles/article-card";
import { ArticleReaderExperience } from "@/components/articles/article-reader-experience";
import { AdSenseUnit } from "@/components/ads/adsense-unit";
import { DirectBannerAd } from "@/components/ads/direct-banner-ad";
import { NewsletterForm } from "@/components/ui/newsletter-form";
import { getYouTubeEmbedUrl } from "@/lib/media";
import { buildArticleMetadata } from "@/lib/seo/metadata";
import { formatDate } from "@/lib/utils";
import { getSocialLinks } from "@/services/settings-service";

function countContentWords(html: string | null | undefined): number {
  return (html ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const safeLocale: Locale = isLocale(locale) ? locale : "ar";
  const article = await getArticleBySlug(safeLocale, slug);

  if (!article) {
    return buildArticleMetadata({
      locale: safeLocale,
      title: safeLocale === "ar" ? "المقال غير موجود" : "Article Not Found",
      description: safeLocale === "ar" ? "تعذر العثور على هذه المادة." : "The requested article could not be found.",
      path: `/${safeLocale}/news/${slug}`,
    });
  }

  return buildArticleMetadata({
    locale: safeLocale,
    title: article.title,
    description: article.summary,
    path: `/${safeLocale}/news/${slug}`,
    publishedAt: article.publishedAt,
    updatedAt: article.updatedAt,
    featuredImageUrl: article.featuredImageUrl,
    videoUrl: (article as { videoUrl?: string | null }).videoUrl,
  });
}

export default async function ArticlePage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  const safeLocale: Locale = isLocale(locale) ? locale : "ar";
  const t = dictionary[safeLocale];
  const article = await getArticleBySlug(safeLocale, slug);

  if (!article) {
    if (safeLocale === "en") {
      const availableLocales = await getPublishedArticleLocalesBySlug(slug);
      if (availableLocales.includes("ar")) {
        const relatedArabic = await getPublishedArticles("ar", 6);

        return (
          <div className="article-page-grid grid gap-8 lg:grid-cols-[1fr_320px]">
            <article className="article-shell rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
              <h1 className="text-2xl font-black text-[var(--foreground)]">Arabic Is Our Main Language</h1>
              <p className="mt-3 text-base leading-7 text-slate-600 dark:text-slate-300">
                This content is not available in this language right now.
              </p>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                For the full story, please switch to the Arabic version.
              </p>
              <Link
                href={`/ar/news/${slug}`}
                className="mt-5 inline-flex rounded bg-[#0A2342] px-4 py-2 text-sm font-semibold text-white hover:bg-[#091b35]"
              >
                Open Arabic Version
              </Link>
            </article>

            <aside>
              <h2 className="mb-4 text-xl font-black text-[var(--foreground)]">Latest In Arabic</h2>
              <div className="space-y-3">
                {relatedArabic.map((card) => (
                  <ArticleCardView key={card.id} locale="ar" article={card} />
                ))}
              </div>
            </aside>
          </div>
        );
      }
    }

    notFound();
  }

  const related = (await getPublishedArticles(safeLocale, 6)).filter((a) => a.slug !== slug);
  const correctionHistory = await getArticleCorrectionHistory(article.id);
  const socialLinks = await getSocialLinks();
  const youtubeEmbedUrl = getYouTubeEmbedUrl((article as { videoUrl?: string | null }).videoUrl);
  const isSponsored = article.isSponsored === true || article.isSponsored === 1;
  const isOpinion = article.isOpinion === true || article.isOpinion === 1;
  const isPressRelease = article.isPressRelease === true || article.isPressRelease === 1;
  const hasSubstantialBody = countContentWords(article.contentHtml) >= 450;
  const canShowArticleAds = hasSubstantialBody && !isSponsored && !isPressRelease;

  function historyLabel(action: string): string {
    if (safeLocale === "ar") {
      if (action === "article_created") return "تم النشر";
      if (action === "article_updated") return "تم التحديث";
      if (action === "article_deleted") return "تم الحذف";
      return "تغيير";
    }

    if (action === "article_created") return "Published";
    if (action === "article_updated") return "Updated";
    if (action === "article_deleted") return "Deleted";
    return "Change";
  }

  function historySummary(item: (typeof correctionHistory)[number]): string {
    const changes = item.metadata?.changes as Record<string, { from: unknown; to: unknown }> | undefined;
    if (!changes) {
      return safeLocale === "ar" ? "لا توجد تفاصيل إضافية." : "No additional details.";
    }

    const changedFields = Object.entries(changes)
      .filter(([, value]) => String(value.from ?? "") !== String(value.to ?? ""))
      .slice(0, 3)
      .map(([key]) => key);

    if (!changedFields.length) {
      return safeLocale === "ar" ? "لا توجد حقول متغيرة مهمة." : "No material field changes were recorded.";
    }

    const joined = changedFields.join(", ");
    return safeLocale === "ar" ? `الحقول المعدلة: ${joined}` : `Changed fields: ${joined}`;
  }

  return (
    <div className="article-page-grid grid gap-8 lg:grid-cols-[1fr_320px]">
      <article className="article-shell rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="mb-4 flex flex-wrap gap-2 text-xs font-bold uppercase">
          {isSponsored ? <span className="rounded bg-amber-100 px-2 py-1 text-amber-700">{t.labels.sponsored}</span> : null}
          {isOpinion ? <span className="rounded bg-cyan-100 px-2 py-1 text-cyan-700">{t.labels.opinion}</span> : null}
          {isPressRelease ? <span className="rounded bg-slate-200 px-2 py-1 text-slate-700">{t.labels.pressRelease}</span> : null}
        </div>

        <h1 className="article-headline text-3xl font-black text-[var(--foreground)]">{article.title}</h1>
        <p className="article-summary mt-3 text-lg text-slate-600 dark:text-slate-300">{article.summary}</p>

        {canShowArticleAds ? <DirectBannerAd placement="article_top" locale={safeLocale} /> : null}

        {article.featuredImageUrl ? (
          <div className="article-featured-media mt-5 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]">
            <img
              src={article.featuredImageUrl}
              alt={article.title}
              loading="eager"
              className="h-auto max-h-[480px] w-full object-cover"
            />
          </div>
        ) : null}

        {(article as { videoUrl?: string | null }).videoUrl ? (
          <section className="mt-6 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-3">
            <h2 className="mb-2 text-sm font-black uppercase tracking-wide text-slate-700 dark:text-slate-300">
              {safeLocale === "ar" ? "فيديو مرتبط" : "Related Video"}
            </h2>
            {youtubeEmbedUrl ? (
              <div className="aspect-video overflow-hidden rounded-lg border border-slate-200 bg-black">
                <iframe
                  src={youtubeEmbedUrl}
                  title={safeLocale === "ar" ? "فيديو يوتيوب" : "YouTube video"}
                  loading="lazy"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                  className="h-full w-full"
                />
              </div>
            ) : (
              <a
                href={(article as { videoUrl?: string | null }).videoUrl ?? "#"}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-100"
              >
                {safeLocale === "ar" ? "مشاهدة الفيديو" : "Watch video"}
              </a>
            )}
          </section>
        ) : null}

        <div className="article-meta mt-4 text-sm text-slate-500 dark:text-slate-400">
          {article.publishedAt ? formatDate(article.publishedAt, safeLocale) : "-"}
          <span className="mx-2">•</span>
          {safeLocale === "ar" ? `${article.readingTimeMinutes} دقائق قراءة` : `${article.readingTimeMinutes} min read`}
        </div>

        <div className="mt-8">
          <ArticleReaderExperience
            articleId={article.id}
            locale={safeLocale}
            slug={slug}
            title={article.title}
            readingTimeMinutes={article.readingTimeMinutes}
          >
            <ArticleContent html={article.contentHtml} />
          </ArticleReaderExperience>
        </div>

        {canShowArticleAds ? (
          <AdSenseUnit
            adFormat="fluid"
            adLayout="in-article"
            className="mt-8 rounded-xl border-x"
            label={safeLocale === "ar" ? "إعلان" : "Advertisement"}
            slot="4598694240"
            textAlign="center"
          />
        ) : null}

        {socialLinks.length ? (
          <section className="mt-8 overflow-hidden rounded-xl border border-[#005F73]/25 bg-gradient-to-br from-[#005F73]/10 to-cyan-500/5 p-5 text-center">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-[#005F73]">
              {safeLocale === "ar" ? "ابقَ على اطلاع" : "Stay informed"}
            </p>
            <h2 className="mt-2 text-xl font-black text-[var(--foreground)]">
              {safeLocale === "ar" ? "تابع بنكي نيوز على منصات التواصل" : "Follow Banki News on social media"}
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[var(--text-muted)]">
              {safeLocale === "ar"
                ? "تابع قنواتنا لتصلك آخر الأخبار المصرفية والاقتصادية فور نشرها."
                : "Follow our channels for the latest banking and economic news as soon as it is published."}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {socialLinks.map((link) => (
                <a
                  key={`${link.label}-${link.href}`}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center rounded-full border border-[#005F73]/25 bg-[var(--surface)] px-4 py-2 text-sm font-bold capitalize text-[#005F73] transition hover:-translate-y-0.5 hover:border-[#005F73] hover:bg-[#005F73] hover:text-white"
                >
                  {safeLocale === "ar" ? `تابعنا على ${link.label}` : `Follow on ${link.label}`}
                </a>
              ))}
            </div>
          </section>
        ) : null}

        <section className="mt-8 rounded-xl border border-cyan-500/25 bg-cyan-500/10 p-4">
          <p className="text-sm font-semibold text-[var(--text-muted)]">
            {safeLocale === "ar" ? "لا إزعاج. لا حشو. فقط المهم." : "No noise. No filler. Only what matters."}
          </p>
          <h2 className="mt-1 text-xl font-black text-[var(--foreground)]">
            {safeLocale === "ar" ? "اشترك مجانا" : "Subscribe free"}
          </h2>
          <NewsletterForm
            locale={safeLocale}
            tone="surface"
            showName={false}
            buttonLabel={safeLocale === "ar" ? "اشترك مجانا" : "Subscribe free"}
            emailPlaceholder={safeLocale === "ar" ? "ادخل الايميل" : "Enter your email"}
          />
        </section>

        <section className="article-info-panel mt-8 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4">
          <h2 className="text-lg font-black text-[var(--primary)]">
            {safeLocale === "ar" ? "المصدر والتحقق" : "Source & Verification"}
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-700 dark:text-slate-300">
            {safeLocale === "ar"
              ? "نراجع الأخبار المالية والمصرفية عبر مصادر رسمية أو موثوقة قبل النشر، ونوضح مصدر المادة كلما توفر ذلك."
              : "We verify banking and financial coverage against official or trusted sources before publication and disclose source attribution whenever available."}
          </p>

          <dl className="mt-4 grid gap-3 text-sm md:grid-cols-3">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
              <dt className="font-semibold text-slate-500 dark:text-slate-400">
                {safeLocale === "ar" ? "المصدر" : "Source"}
              </dt>
              <dd className="mt-1 font-medium text-slate-800 dark:text-slate-200">
                {article.relatedBankName || article.sourceAttribution || (safeLocale === "ar" ? "فريق بنكي نيوز" : "Banki News editorial team")}
              </dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
              <dt className="font-semibold text-slate-500 dark:text-slate-400">
                {safeLocale === "ar" ? "مستوى التحقق" : "Verification level"}
              </dt>
              <dd className="mt-1 font-medium text-slate-800 dark:text-slate-200">
                {article.sourceVerificationStatus === "official"
                  ? safeLocale === "ar" ? "✓ مصدر رسمي" : "✓ Official source"
                  : article.sourceVerificationStatus === "editorial_review"
                    ? safeLocale === "ar" ? "✓ مراجعة تحريرية" : "✓ Editorially reviewed"
                    : safeLocale === "ar" ? "لم يكتمل التحقق" : "Verification pending"}
              </dd>
            </div>

            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
              <dt className="font-semibold text-slate-500 dark:text-slate-400">
                {safeLocale === "ar" ? "آخر تحقق" : "Last verified"}
              </dt>
              <dd className="mt-1 font-medium text-slate-800 dark:text-slate-200">
                {article.sourceLastVerifiedAt ? formatDate(article.sourceLastVerifiedAt, safeLocale) : "-"}
              </dd>
            </div>
          </dl>

          {article.sourceAttribution && (
            <p className="mt-4 text-sm leading-6 text-slate-700 dark:text-slate-300">
              <span className="font-semibold text-[var(--foreground)]">
                {safeLocale === "ar" ? "الإسناد: " : "Attribution: "}
              </span>
              {article.sourceAttribution}
            </p>
          )}

          {article.sourceUrl && (
            <p className="mt-3 text-sm leading-6 text-slate-700 dark:text-slate-300">
              <span className="font-semibold text-[var(--foreground)]">
                {safeLocale === "ar" ? "المصدر الأصلي: " : "Original source: "}
              </span>
              <a href={article.sourceUrl} target="_blank" rel="noreferrer" className="text-[#005F73] underline">
                {article.sourceUrl}
              </a>
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold">
            <Link href={`/${safeLocale}/source-verification-policy`} className="text-[#005F73] underline">
              {safeLocale === "ar" ? "سياسة التحقق" : "Verification policy"}
            </Link>
            <Link href={`/${safeLocale}/corrections-policy`} className="text-[#005F73] underline">
              {safeLocale === "ar" ? "سياسة التصحيحات" : "Corrections policy"}
            </Link>
            <Link href={`/${safeLocale}/contact`} className="text-[#005F73] underline">
              {safeLocale === "ar" ? "إبلاغ عن خطأ" : "Report an error"}
            </Link>
          </div>
        </section>

        {correctionHistory.length > 1 && (
          <section className="article-info-panel mt-8 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="text-lg font-black text-[var(--primary)]">
              {safeLocale === "ar" ? "سجل التصحيحات" : "Correction History"}
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-700 dark:text-slate-300">
              {safeLocale === "ar"
                ? "يعرض هذا السجل التغييرات التحريرية الجوهرية المسجلة على المادة."
                : "This log shows the material editorial changes recorded for the article."}
            </p>

            <div className="mt-4 space-y-3">
              {correctionHistory.map((item) => (
                <div key={`${item.action}-${item.createdAt}`} className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <p className="font-semibold text-slate-800 dark:text-slate-200">{historyLabel(item.action)}</p>
                    <p className="text-slate-500 dark:text-slate-400">{formatDate(item.createdAt, safeLocale)}</p>
                  </div>
                  <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">{historySummary(item)}</p>
                </div>
              ))}
            </div>
          </section>
        )}
      </article>

      <aside className="article-related">
        <h2 className="mb-4 text-xl font-black text-[var(--foreground)]">{t.labels.mostRead}</h2>
        {canShowArticleAds ? <DirectBannerAd placement="article_sidebar" locale={safeLocale} /> : null}
        <div className="space-y-3">
          {related.map((card) => (
            <ArticleCardView key={card.id} locale={safeLocale} article={card} compact />
          ))}
        </div>
        {canShowArticleAds && related.length >= 3 ? (
          <AdSenseUnit
            adFormat="autorelaxed"
            className="mt-6 rounded-xl border-x lg:sticky lg:top-28"
            label={safeLocale === "ar" ? "إعلان" : "Advertisement"}
            slot="8154795870"
          />
        ) : null}
      </aside>
    </div>
  );
}
