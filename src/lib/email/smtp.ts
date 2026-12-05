import nodemailer from "nodemailer";

type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
};

function getMailerConfig() {
  const host = process.env.EMAIL_OUTGOING_HOST?.trim();
  const port = Number(process.env.EMAIL_SMTP_PORT ?? "465");
  const secure = (process.env.EMAIL_OUTGOING_SSL ?? "true").trim().toLowerCase() === "true";
  const user = process.env.EMAIL_USERNAME?.trim();
  const pass = process.env.EMAIL_PASSWORD?.trim();
  const fromAddress = process.env.EMAIL_FROM_ADDRESS?.trim() || process.env.EMAIL_FROM?.trim() || user;
  const fromName = process.env.EMAIL_FROM_NAME?.trim() || "Banki News";
  const replyTo = process.env.EMAIL_REPLY_TO?.trim() || null;

  if ((process.env.EMAIL_PROVIDER?.trim() && process.env.EMAIL_PROVIDER.trim() !== "smtp") || !host || !user || !pass || !fromAddress) {
    return null;
  }

  return { host, port, secure, user, pass, fromAddress, fromName, replyTo };
}

export function isSmtpConfigured() {
  return getMailerConfig() !== null;
}

export async function sendSmtpEmail(input: SendEmailInput) {
  const config = getMailerConfig();
  if (!config) {
    return { sent: false as const, reason: "missing_smtp_config" as const };
  }

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.pass,
    },
  });

  const info = await transporter.sendMail({
    from: { name: config.fromName, address: config.fromAddress },
    to: input.to,
    replyTo: config.replyTo ?? undefined,
    subject: input.subject,
    html: input.html,
    text: input.text,
    headers: input.headers,
  });

  return {
    sent: true as const,
    provider: "smtp" as const,
    accepted: true as const,
    messageId: info.messageId || null,
  };
}
