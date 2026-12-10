import nodemailer from 'nodemailer';

export async function sendMagicLoginEmail({ to, url }) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM } = process.env;
  if (![SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM].every(Boolean)) {
    throw new Error('SMTP configuration incomplete');
  }
  const port = Number(SMTP_PORT);
  const transport = nodemailer.createTransport({
    host: SMTP_HOST, port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 20000,
  });
  await transport.sendMail({
    from: EMAIL_FROM,
    to,
    subject: 'Your openTILL sign-in link',
    text: `Sign in to openTILL using this link (valid for 15 minutes, one use only):\n\n${url}\n\nIf you did not request this, ignore this email.`,
  });
}
