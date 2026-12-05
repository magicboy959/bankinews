import type { Locale } from "@/lib/i18n/config";

export function getNewsletterConfirmationMessage(locale: Locale, confirmationUrl: string) {
  if (locale === "ar") {
    return {
      subject: "أكد اشتراكك في الخلاصة المصرفية من بنكي نيوز",
      html: `<div dir="rtl" lang="ar" style="font-family:Tahoma,Arial,sans-serif;line-height:1.9;color:#0f172a;max-width:640px;margin:auto"><h1 style="color:#0A2342">الخلاصة المصرفية</h1><p>أُرسل هذا البريد بعد طلب الاشتراك في نشرة بنكي نيوز.</p><p>لتأكيد عنوان بريدك والاشتراك في التحديثات المصرفية والاقتصادية، اضغط الزر أدناه. ينتهي الرابط خلال 24 ساعة.</p><p style="margin:28px 0"><a href="${confirmationUrl}" style="background:#0A2342;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">تأكيد الاشتراك</a></p><p style="font-size:13px;color:#64748b">إذا لم تطلب الاشتراك، فتجاهل هذه الرسالة. لن يتم تفعيل الاشتراك دون تأكيدك.</p></div>`,
      text: `الخلاصة المصرفية\n\nلتأكيد اشتراكك في بنكي نيوز خلال 24 ساعة، افتح الرابط التالي:\n${confirmationUrl}\n\nإذا لم تطلب الاشتراك، فتجاهل هذه الرسالة. لن يتم تفعيل الاشتراك دون تأكيدك.`,
    };
  }
  return {
    subject: "Confirm your Banki Daily subscription",
    html: `<div dir="ltr" lang="en" style="font-family:Arial,sans-serif;line-height:1.8;color:#0f172a;max-width:640px;margin:auto"><h1 style="color:#0A2342">Banki Daily</h1><p>We received a request to subscribe this address to Banki News.</p><p>Confirm your email and subscription by clicking below. This link expires in 24 hours.</p><p style="margin:28px 0"><a href="${confirmationUrl}" style="background:#0A2342;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">Confirm subscription</a></p><p style="font-size:13px;color:#64748b">If you did not request this, ignore this message. The subscription will not activate without confirmation.</p></div>`,
    text: `Banki Daily\n\nConfirm your Banki News subscription within 24 hours:\n${confirmationUrl}\n\nIf you did not request this, ignore this message. The subscription will not activate without confirmation.`,
  };
}
