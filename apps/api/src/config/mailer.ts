import nodemailer from 'nodemailer';
import { env } from './env.js';
import { logger } from './logger.js';

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  provider: 'brevo' | 'smtp' | 'json';
  messageId?: string;
  sentAt: Date;
}

const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
const outbox: OutboundEmail[] = [];

function parseSender(rawFrom: string, fallbackName: string): { name: string; email: string } {
  const trimmed = rawFrom.trim();
  const match = /^(?:"?([^"<]+)"?\s*)?<([^>]+)>$/.exec(trimmed);
  if (match && match[2]) {
    return {
      name: (match[1]?.trim() || fallbackName).trim(),
      email: match[2].trim(),
    };
  }
  return { name: fallbackName, email: trimmed };
}

async function sendViaBrevo(params: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<string | undefined> {
  const apiKey = env.BREVO_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('BREVO_API_KEY is not configured');
  }

  const sender = env.BREVO_SENDER_EMAIL?.trim()
    ? { name: env.BREVO_SENDER_NAME.trim() || 'VitaLedger', email: env.BREVO_SENDER_EMAIL.trim() }
    : parseSender(env.SMTP_FROM, env.BREVO_SENDER_NAME);

  const payload: Record<string, unknown> = {
    sender,
    to: [{ email: params.to }],
    subject: params.subject,
    textContent: params.text,
  };
  if (params.html) {
    payload.htmlContent = params.html;
  }

  const response = await fetch(BREVO_SEND_URL, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = await response.text().catch(() => '');
    logger.error(
      { status: response.status, to: params.to, subject: params.subject, body: errorBody.slice(0, 300) },
      'Brevo transactional email dispatch failed',
    );
    throw new Error(`Brevo API error (${String(response.status)}): ${errorBody.slice(0, 200)}`);
  }

  const data = (await response.json().catch(() => ({}))) as { messageId?: string };
  return data.messageId;
}

function createSmtpTransporter() {
  if (env.NODE_ENV !== 'test' && env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
    return {
      provider: 'smtp' as const,
      transporter: nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: {
          user: env.SMTP_USER,
          pass: env.SMTP_PASS,
        },
      }),
    };
  }
  return {
    provider: 'json' as const,
    transporter: nodemailer.createTransport({ jsonTransport: true }),
  };
}

export async function sendMail(params: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<void> {
  let provider: 'brevo' | 'smtp' | 'json' = 'json';
  let messageId: string | undefined;

  // Use Brevo API whenever BREVO_API_KEY is configured (skipped in NODE_ENV=test to avoid sending real emails during automated suites)
  if (env.BREVO_API_KEY && env.BREVO_API_KEY.trim().length > 0 && env.NODE_ENV !== 'test') {
    provider = 'brevo';
    messageId = await sendViaBrevo(params);
  } else {
    const { provider: smtpProvider, transporter } = createSmtpTransporter();
    provider = smtpProvider;
    const info = await transporter.sendMail({
      from: env.SMTP_FROM,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });
    messageId = typeof info.messageId === 'string' ? info.messageId : undefined;
  }

  if (env.NODE_ENV !== 'production') {
    outbox.push({
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
      provider,
      messageId,
      sentAt: new Date(),
    });
    if (outbox.length > 200) {
      outbox.shift();
    }
  }
  logger.debug({ to: params.to, subject: params.subject, provider, messageId }, 'Dispatched email');
}

export function getMailOutbox(): readonly OutboundEmail[] {
  return outbox;
}

export function clearMailOutbox(): void {
  outbox.length = 0;
}
