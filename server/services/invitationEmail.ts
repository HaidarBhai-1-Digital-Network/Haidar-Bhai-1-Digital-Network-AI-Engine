import nodemailer from 'nodemailer';
import { storage } from '../db.ts';
import type { CompanyProfile, SupportStaffRole } from '../types.ts';

export interface EmailProviderStatus {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'none';
  senderSummary: string;
}

export interface SendInvitationEmailParams {
  toEmail: string;
  fullName: string;
  designation: string;
  assignedRole: Exclude<SupportStaffRole, 'none'>;
  department?: string;
  shortNote?: string;
  invitedByName: string;
  inviteUrl: string;
  expiresAt: string;
  companyProfile: CompanyProfile;
}

export interface SendInvitationEmailResult {
  sent: boolean;
  provider: 'resend' | 'smtp' | 'none';
  sanitizedError?: string;
}

interface ResolvedMailTransport {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'none';
  senderSummary: string;
  from: string;
  resendApiKey?: string;
  smtp?: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
  };
}

const INVITATION_SUBJECT = 'You have been invited to join the Student Support Admin Panel';

const ROLE_DISPLAY_LABELS: Record<Exclude<SupportStaffRole, 'none'>, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  support_officer: 'Support Officer',
  viewer: 'Supervisor / Viewer (Read-Only)',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeDeliveryError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown email error');
  return raw
    .replace(/(re_[A-Za-z0-9_]+|Bearer\s+[A-Za-z0-9._-]+|pass(word)?\s*[:=]\s*\S+)/gi, '[REDACTED]')
    .slice(0, 260);
}

function resolveActiveMailTransport(): ResolvedMailTransport {
  // 1. Check Admin-configured encrypted settings in SQLite first
  const dbConfig = storage.getEmailDeliveryConfigDecrypted();
  if (dbConfig.mode === 'gmail' && dbConfig.gmailUser && dbConfig.gmailAppPassword) {
    const from = dbConfig.fromEmail || dbConfig.gmailUser;
    return {
      configured: true,
      provider: 'smtp',
      senderSummary: `Gmail (${dbConfig.gmailUser})`,
      from,
      smtp: {
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        user: dbConfig.gmailUser,
        pass: dbConfig.gmailAppPassword.replace(/\s+/g, ''),
      },
    };
  }

  if (
    dbConfig.mode === 'smtp' &&
    dbConfig.smtpHost &&
    dbConfig.smtpUser &&
    dbConfig.smtpPass
  ) {
    const from = dbConfig.fromEmail || dbConfig.smtpUser;
    return {
      configured: true,
      provider: 'smtp',
      senderSummary: `SMTP (${from})`,
      from,
      smtp: {
        host: dbConfig.smtpHost,
        port: dbConfig.smtpPort,
        secure: dbConfig.smtpSecure,
        user: dbConfig.smtpUser,
        pass: dbConfig.smtpPass,
      },
    };
  }

  if (dbConfig.mode === 'resend' && dbConfig.resendApiKey) {
    const from = dbConfig.fromEmail || 'onboarding@resend.dev';
    return {
      configured: true,
      provider: 'resend',
      senderSummary: dbConfig.fromEmail ? `Resend (${dbConfig.fromEmail})` : 'Resend API',
      from,
      resendApiKey: dbConfig.resendApiKey,
    };
  }

  // 2. Fallback to environment variables
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const resendFrom =
    process.env.RESEND_FROM_EMAIL?.trim() || process.env.INVITE_FROM_EMAIL?.trim();
  if (resendKey) {
    return {
      configured: true,
      provider: 'resend',
      senderSummary: resendFrom ? `Resend (${resendFrom})` : 'Resend API',
      from: resendFrom || 'onboarding@resend.dev',
      resendApiKey: resendKey,
    };
  }

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpHost && smtpUser && smtpPass) {
    const port = Number(process.env.SMTP_PORT || 587);
    const secure =
      process.env.SMTP_SECURE === 'true' || (Number.isFinite(port) && port === 465);
    const smtpFrom =
      process.env.SMTP_FROM?.trim() || process.env.INVITE_FROM_EMAIL?.trim() || smtpUser;
    return {
      configured: true,
      provider: 'smtp',
      senderSummary: `SMTP (${smtpFrom})`,
      from: smtpFrom,
      smtp: {
        host: smtpHost,
        port: Number.isFinite(port) ? port : 587,
        secure,
        user: smtpUser,
        pass: smtpPass,
      },
    };
  }

  return {
    configured: false,
    provider: 'none',
    senderSummary: 'Not configured (Gmail App Password, SMTP, বা RESEND_API_KEY প্রয়োজন)',
    from: '',
  };
}

export function getEmailProviderStatus(): EmailProviderStatus {
  const resolved = resolveActiveMailTransport();
  return {
    configured: resolved.configured,
    provider: resolved.provider,
    senderSummary: resolved.senderSummary,
  };
}

async function dispatchEmailMessage(params: {
  toEmail: string;
  subject: string;
  html: string;
  text: string;
  verifySmtpFirst?: boolean;
}): Promise<SendInvitationEmailResult> {
  const transport = resolveActiveMailTransport();
  if (!transport.configured) {
    return {
      sent: false,
      provider: 'none',
      sanitizedError:
        'ইমেইল ডেলিভারি সার্ভিস এখনো সেট করা হয়নি। অ্যাডমিন প্যানেল → পাসওয়ার্ড ও নিরাপত্তা ট্যাব থেকে Gmail App Password অথবা SMTP/Resend সেট করুন।',
    };
  }

  if (transport.provider === 'resend' && transport.resendApiKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${transport.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: transport.from,
          to: [params.toEmail],
          subject: params.subject,
          html: params.html,
          text: params.text,
        }),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        return {
          sent: false,
          provider: 'resend',
          sanitizedError: sanitizeDeliveryError(
            `Resend API returned HTTP ${response.status}: ${errBody}`
          ),
        };
      }

      return { sent: true, provider: 'resend' };
    } catch (err) {
      return {
        sent: false,
        provider: 'resend',
        sanitizedError: sanitizeDeliveryError(err),
      };
    }
  }

  if (transport.provider === 'smtp' && transport.smtp) {
    try {
      const transporter = nodemailer.createTransport({
        host: transport.smtp.host,
        port: transport.smtp.port,
        secure: transport.smtp.secure,
        auth: {
          user: transport.smtp.user,
          pass: transport.smtp.pass,
        },
      });

      if (params.verifySmtpFirst) {
        await transporter.verify();
      }

      await transporter.sendMail({
        from: transport.from,
        to: params.toEmail,
        subject: params.subject,
        html: params.html,
        text: params.text,
      });

      return { sent: true, provider: 'smtp' };
    } catch (err) {
      return {
        sent: false,
        provider: 'smtp',
        sanitizedError: sanitizeDeliveryError(err),
      };
    }
  }

  return {
    sent: false,
    provider: 'none',
    sanitizedError: 'Email transport configuration is incomplete.',
  };
}

function buildEmailBodies(params: SendInvitationEmailParams): { html: string; text: string } {
  const roleLabel = ROLE_DISPLAY_LABELS[params.assignedRole] || params.assignedRole;
  const expiryFormatted =
    new Date(params.expiresAt).toLocaleString('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }) + ' UTC';
  const orgName = params.companyProfile.companyName || 'Haidar Bhai 1 Digital Network';
  const productName = params.companyProfile.productName || `${orgName} AI Engine`;

  const textLines = [
    INVITATION_SUBJECT,
    '',
    `Hello ${params.fullName},`,
    '',
    `${params.invitedByName} has invited you to join the ${orgName} (${productName}) Student Support Admin Panel.`,
    '',
    `Role: ${roleLabel}`,
    `Designation: ${params.designation}`,
    ...(params.department ? [`Department: ${params.department}`] : []),
    `Email Locked To: ${params.toEmail}`,
    ...(params.shortNote ? ['', `Note from Admin: ${params.shortNote}`] : []),
    '',
    'Complete your onboarding and set your password using this single-use link:',
    params.inviteUrl,
    '',
    `Link Expires: ${expiryFormatted}`,
    '',
    'Security Notice:',
    '- This invitation link works only once and is strictly bound to your email address.',
    '- Do not share or forward this link with anyone else.',
    '- If you did not expect this invitation, please contact the organization administrator.',
    '',
    `Official Contact: ${params.companyProfile.contactPerson} | ${params.companyProfile.contactPhone} | ${params.companyProfile.contactEmail}`,
    `Location: ${params.companyProfile.contactAddress}`,
  ];

  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
    <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 600; color: #0f766e; text-transform: uppercase; letter-spacing: 0.04em;">
        ${escapeHtml(orgName)}
      </p>
      <h1 style="margin: 0 0 16px; font-size: 20px; line-height: 1.35; color: #0f172a;">
        ${escapeHtml(INVITATION_SUBJECT)}
      </h1>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #334155;">
        Hello <strong>${escapeHtml(params.fullName)}</strong>,<br />
        <strong>${escapeHtml(params.invitedByName)}</strong> has invited you to join the official Student Support Admin Panel for <strong>${escapeHtml(productName)}</strong>.
      </p>

      <div style="background: #f1f5f9; border-radius: 8px; padding: 14px 16px; margin-bottom: 18px; font-size: 13px; color: #1e293b;">
        <div><strong>Role:</strong> ${escapeHtml(roleLabel)}</div>
        <div style="margin-top: 4px;"><strong>Designation:</strong> ${escapeHtml(params.designation)}</div>
        ${params.department ? `<div style="margin-top: 4px;"><strong>Department:</strong> ${escapeHtml(params.department)}</div>` : ''}
        <div style="margin-top: 4px;"><strong>Account Email:</strong> ${escapeHtml(params.toEmail)}</div>
        <div style="margin-top: 4px;"><strong>Expires:</strong> ${escapeHtml(expiryFormatted)}</div>
      </div>

      ${
        params.shortNote
          ? `<p style="margin: 0 0 18px; font-size: 13px; color: #334155; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 12px;"><strong>Note:</strong> ${escapeHtml(params.shortNote)}</p>`
          : ''
      }

      <div style="margin: 22px 0;">
        <a href="${escapeHtml(params.inviteUrl)}" style="display: inline-block; background: #0f766e; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 22px; border-radius: 8px;">
          Accept Invitation &amp; Set Password
        </a>
      </div>

      <p style="margin: 0 0 14px; font-size: 12px; color: #475569; word-break: break-all;">
        If the button does not work, open this single-use URL:<br />
        <a href="${escapeHtml(params.inviteUrl)}" style="color: #0f766e;">${escapeHtml(params.inviteUrl)}</a>
      </p>

      <div style="border-top: 1px solid #e2e8f0; margin-top: 20px; padding-top: 14px; font-size: 12px; color: #64748b; line-height: 1.5;">
        <strong>Security Warning:</strong> This is a private single-use onboarding link tied strictly to ${escapeHtml(params.toEmail)}. Never share this link or your password.<br />
        Official Contact: ${escapeHtml(params.companyProfile.contactPerson)} · ${escapeHtml(params.companyProfile.contactPhone)} · ${escapeHtml(params.companyProfile.contactEmail)} · ${escapeHtml(params.companyProfile.contactAddress)}
      </div>
    </div>
  </div>`;

  return {
    html,
    text: textLines.join('\n'),
  };
}

export async function sendStaffInvitationEmail(
  params: SendInvitationEmailParams
): Promise<SendInvitationEmailResult> {
  const { html, text } = buildEmailBodies(params);
  return dispatchEmailMessage({
    toEmail: params.toEmail,
    subject: INVITATION_SUBJECT,
    html,
    text,
  });
}

export interface SendPasswordResetEmailParams {
  toEmail: string;
  fullName: string;
  code: string;
  expiresInMinutes: number;
  companyProfile: CompanyProfile;
}

export async function sendPasswordResetEmail(
  params: SendPasswordResetEmailParams
): Promise<SendInvitationEmailResult> {
  const orgName = params.companyProfile.companyName || 'Haidar Bhai 1 Digital Network';
  const productName = params.companyProfile.productName || `${orgName} AI Engine`;
  const subject = `${orgName} — পাসওয়ার্ড রিসেট OTP কোড (${params.code})`;

  const text = [
    subject,
    '',
    `প্রিয় ${params.fullName},`,
    '',
    `${productName} অ্যাকাউন্ট (${params.toEmail})-এর পাসওয়ার্ড রিসেট করার জন্য আপনার ৬-সংখ্যার OTP কোড নিচে দেওয়া হলো:`,
    '',
    `OTP Code: ${params.code}`,
    `মেয়াদ: ${params.expiresInMinutes} মিনিট (একবার ব্যবহারযোগ্য)`,
    '',
    'ওয়েবসাইটের পাসওয়ার্ড রিসেট পেজে এই কোডটি বসিয়ে যাচাই করুন এবং তারপর আপনার নতুন পাসওয়ার্ড সেট করুন।',
    'আপনি এই অনুরোধ না করে থাকলে ইমেইলটি এড়িয়ে যান — আপনার বর্তমান পাসওয়ার্ড নিরাপদ থাকবে।',
  ].join('\n');

  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 560px; margin: 0 auto; padding: 24px; background: #f8fafc;">
    <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; color: #0f766e; text-transform: uppercase; letter-spacing: 0.04em;">
        ${escapeHtml(orgName)}
      </p>
      <h1 style="margin: 0 0 14px; font-size: 19px; line-height: 1.35; color: #0f172a;">
        পাসওয়ার্ড রিসেট ভেরিফিকেশন কোড (OTP)
      </h1>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.65; color: #334155;">
        প্রিয় <strong>${escapeHtml(params.fullName)}</strong>,<br />
        আপনার <strong>${escapeHtml(productName)}</strong> অ্যাকাউন্ট (<strong>${escapeHtml(params.toEmail)}</strong>)-এর পাসওয়ার্ড পরিবর্তন করার জন্য নিচের ৬-সংখ্যার গোপন কোডটি ব্যবহার করুন:
      </p>
      <div style="background: #f0fdfa; border: 1px solid #99f6e4; border-radius: 10px; padding: 18px; text-align: center; margin: 18px 0;">
        <div style="font-size: 11px; font-weight: 600; color: #0f766e; margin-bottom: 6px; letter-spacing: 0.06em;">
          ONE-TIME PASSWORD (OTP)
        </div>
        <span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 30px; font-weight: 700; letter-spacing: 0.24em; color: #0f172a;">
          ${escapeHtml(params.code)}
        </span>
      </div>
      <p style="margin: 0 0 14px; font-size: 12.5px; line-height: 1.6; color: #475569;">
        এই কোডটির মেয়াদ <strong>${params.expiresInMinutes} মিনিট</strong> এবং এটি মাত্র একবার ব্যবহার করা যাবে। ওয়েবসাইটে কোডটি যাচাই করার পর নতুন পাসওয়ার্ড সেট করার অপশন পাবেন।
      </p>
      <div style="border-top: 1px solid #e2e8f0; margin-top: 18px; padding-top: 12px; font-size: 12px; color: #64748b; line-height: 1.5;">
        আপনি যদি পাসওয়ার্ড রিসেটের অনুরোধ না করে থাকেন, তবে অনুগ্রহ করে এই ইমেইলটি এড়িয়ে যান এবং কোডটি কারো সাথে শেয়ার করবেন না।<br />
        Official Contact: ${escapeHtml(params.companyProfile.contactPerson)} · ${escapeHtml(params.companyProfile.contactPhone)}
      </div>
    </div>
  </div>`;

  return dispatchEmailMessage({
    toEmail: params.toEmail,
    subject,
    html,
    text,
  });
}

export async function sendTestEmail(params: {
  toEmail: string;
  companyProfile: CompanyProfile;
}): Promise<SendInvitationEmailResult> {
  const orgName = params.companyProfile.companyName || 'Haidar Bhai 1 Digital Network';
  const subject = `${orgName} — Gmail / ইমেইল OTP ডেলিভারি টেস্ট সফল`;
  const text = [
    `${orgName} ইমেইল OTP টেস্ট সফল হয়েছে!`,
    '',
    'এখন থেকে আপনার ওয়েবসাইটের সকল ইউজার (অ্যাডমিন ও স্টুডেন্ট) পাসওয়ার্ড ভুলে গেলে Gmail/ইমেইল OTP-এর মাধ্যমে নিরাপদভাবে পাসওয়ার্ড রিসেট করতে পারবেন।',
  ].join('\n');
  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 560px; margin: 0 auto; padding: 24px; background: #f8fafc;">
    <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; color: #0f766e;">${escapeHtml(orgName)}</p>
      <h2 style="margin: 0 0 12px; font-size: 18px; color: #0f172a;">ইমেইল OTP ডেলিভারি টেস্ট সফল!</h2>
      <p style="margin: 0; font-size: 14px; line-height: 1.6; color: #334155;">
        আপনার ওয়েবসাইটের Gmail / ইমেইল সার্ভিস সঠিকভাবে যুক্ত হয়েছে। এখন থেকে যেকোনো সময় লগইন পেজের <strong>“পাসওয়ার্ড ভুলে গেছেন?”</strong> অপশন থেকে ৬-সংখ্যার OTP পাঠিয়ে পাসওয়ার্ড রিসেট করা যাবে।
      </p>
    </div>
  </div>`;

  return dispatchEmailMessage({
    toEmail: params.toEmail,
    subject,
    html,
    text,
    verifySmtpFirst: true,
  });
}

