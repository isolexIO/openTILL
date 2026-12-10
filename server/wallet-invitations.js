import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import pool from './db.js';
import {escapeEmailHtml,invitationLogoHtml} from '../shared/invitation-branding.js';
export const tokenHash = value => crypto.createHash('sha256').update(value).digest('hex');
export async function sendWalletInvitation(to, url) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM } = process.env;
  if (![SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM].every(Boolean)) throw new Error('SMTP configuration incomplete');
  const port = Number(SMTP_PORT);
  const transport = nodemailer.createTransport({host:SMTP_HOST,port,secure:port===465,requireTLS:port!==465,auth:{user:SMTP_USER,pass:SMTP_PASS},connectionTimeout:12000,socketTimeout:20000});
  try {
    const qr = await QRCode.toBuffer(url, {width:320,margin:2});
    await transport.sendMail({from:EMAIL_FROM,to,subject:'Activate your openTILL wallet access',
      text:`Scan the QR code in your wallet browser or open this invitation and connect your Solana wallet. Sign the fee-free message to activate your account. This one-time invitation expires in 24 hours.\n\n${url}\n\nIf you did not expect this invitation, ignore it.`,
      html:`<div style="max-width:600px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#18181b;"><div style="text-align:center;">${invitationLogoHtml()}</div><h1 style="font-size:24px;">Your openTILL invitation</h1><p>Scan this QR code with your wallet browser, connect your Solana wallet, and sign the fee-free activation message.</p><img src="cid:wallet-invitation" width="320" height="320" alt="Wallet activation QR code" style="display:block;max-width:100%;height:auto;"><p><a href="${escapeEmailHtml(url)}">Activate with your wallet</a></p><p>Expires in 24 hours. This invitation does not grant access without a wallet signature.</p></div>`,
      attachments:[{filename:'opentill-wallet-invitation.png',content:qr,cid:'wallet-invitation',contentType:'image/png'}]});
  } finally { transport.close(); }
}
export async function inviteWallet(user) {
  const token=crypto.randomBytes(32).toString('hex'), id=crypto.randomUUID();
  const url=new URL('/Login',process.env.PUBLIC_APP_URL||'https://main.opentill.io');
  url.hash=new URLSearchParams({invite:token}).toString();
  await pool.query('INSERT INTO account_activation_tokens (id,user_id,token_hash,expires_at) VALUES (?,?,?,?)',[id,user.id,tokenHash(token),Date.now()+86400000]);
  try { await sendWalletInvitation(user.email,url.toString()); }
  catch(error) { await pool.query('DELETE FROM account_activation_tokens WHERE id=?',[id]);throw error; }
  await pool.query('DELETE FROM account_activation_tokens WHERE user_id=? AND id<>?',[user.id,id]);
}
