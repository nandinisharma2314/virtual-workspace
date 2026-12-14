type Action = { label: string; url: string };

type MailTemplate = {
  category: 'Account security' | 'Workspace invitation' | 'Channel invitation';
  title: string;
  preheader: string;
  paragraphs: string[];
  note: string;
  primary?: Action;
  secondary?: Action;
  code?: string;
  details?: { label: string; value: string }[];
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

function validAction(action?: Action) {
  if (!action || !URL.canParse(action.url)) return undefined;
  const url = new URL(action.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  return { label: action.label, url: url.href };
}

const font = "Arial, 'Helvetica Neue', sans-serif";
const paragraph =
  'margin:0 0 16px;color:#414663;font-size:16px;line-height:1.55;overflow-wrap:anywhere;word-break:break-word';

export function renderMail(options: MailTemplate): {
  html: string;
  text: string;
} {
  const primary = validAction(options.primary);
  const secondary = validAction(options.secondary);
  const primaryButton = primary
    ? `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 0">
      <tr><td bgcolor="#3028ad" style="border-radius:9px;mso-padding-alt:14px 22px">
        <a href="${escapeHtml(primary.url)}" style="display:inline-block;border-radius:9px;padding:14px 22px;mso-padding-alt:0;color:#ffffff;font-family:${font};font-size:15px;line-height:20px;font-weight:bold;text-decoration:none">${escapeHtml(primary.label)}</a>
      </td></tr>
    </table>`
    : '';
  const secondaryLink = secondary
    ? `<p style="margin:16px 0 0;font-size:14px;line-height:21px"><a href="${escapeHtml(secondary.url)}" style="color:#3028ad;font-weight:bold;text-decoration:underline">${escapeHtml(secondary.label)}</a></p>`
    : '';
  const code = options.code
    ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px">
      <tr><td align="center" bgcolor="#eeedff" style="border:1px solid #dcd9fa;border-radius:12px;padding:18px 10px;color:#222061">
        <p style="margin:0 0 6px;font-family:${font};font-size:12px;line-height:18px;font-weight:bold;color:#494584">Verification code</p>
        <p dir="ltr" style="margin:0;font-family:Consolas, 'Courier New', monospace;font-size:32px;line-height:40px;letter-spacing:4px;font-weight:bold;color:#24206f">${escapeHtml(options.code)}</p>
      </td></tr>
    </table>`
    : '';
  const details = options.details?.length
    ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3f4fd" style="margin:4px 0 8px;border-radius:10px">
      ${options.details.map(({ label, value }) => `<tr><td style="padding:8px 14px;color:#545978;font-size:13px;line-height:20px;vertical-align:top">${escapeHtml(label)}</td><td style="padding:8px 14px;color:#202448;font-size:14px;line-height:20px;font-weight:bold;overflow-wrap:anywhere;word-break:break-word">${escapeHtml(value)}</td></tr>`).join('')}
    </table>`
    : '';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(options.title)}</title>
  <style>
    @media only screen and (max-width: 480px) {
      .mail-outer { padding: 14px 10px !important; }
      .mail-content { padding: 23px 19px !important; }
      .mail-title { font-size: 25px !important; line-height: 30px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#f1f2fa;font-family:${font};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${escapeHtml(options.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1f2fa">
    <tr><td class="mail-outer" align="center" style="padding:32px 14px">
      <!--[if mso]><table role="presentation" width="560" align="center"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:560px;border:1px solid #e0e3f2;border-radius:15px;border-spacing:0">
        <tr><td bgcolor="#181744" style="border-radius:14px 14px 0 0;border-top:4px solid #6559e6;padding:19px 24px;color:#ffffff;font-size:23px;line-height:29px;font-weight:bold;letter-spacing:-.6px">nannex</td></tr>
        <tr><td class="mail-content" style="padding:29px 28px 27px">
          <p style="margin:0 0 8px;color:#4d44a1;font-size:12px;line-height:18px;letter-spacing:.9px;font-weight:bold;text-transform:uppercase">${escapeHtml(options.category)}</p>
          <h1 class="mail-title" style="margin:0 0 14px;color:#181b3b;font-size:30px;line-height:35px;letter-spacing:-.65px;font-weight:bold;overflow-wrap:anywhere;word-break:break-word">${escapeHtml(options.title)}</h1>
          ${code}
          ${options.paragraphs.map((text) => `<p style="${paragraph}">${escapeHtml(text)}</p>`).join('')}
          ${details}
          ${primaryButton}
          ${secondaryLink}
        </td></tr>
        <tr><td bgcolor="#f7f7fd" style="border-top:1px solid #e5e6f2;border-radius:0 0 14px 14px;padding:15px 23px;color:#535879;font-size:13px;line-height:20px;overflow-wrap:anywhere">${escapeHtml(options.note)}</td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    options.title,
    options.code ? `Verification code: ${options.code}` : undefined,
    ...options.paragraphs,
    options.details?.map(({ label, value }) => `${label}: ${value}`).join('\n'),
    primary ? `${primary.label}: ${primary.url}` : undefined,
    secondary ? `${secondary.label}: ${secondary.url}` : undefined,
    options.note,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { html, text };
}
