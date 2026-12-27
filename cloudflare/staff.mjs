import { betterAuth } from 'better-auth';
import { fail } from '../editorial/http.mjs';

export function staffIdentity(env, request, waitUntil) {
  const db = env.NEWSROOM_DB;
  const headers = request.headers;
  const origin = new URL(request.url).origin;
  const responseHeaders = new Headers();

  function forwardCookies(headers) {
    for (const value of headers?.getSetCookie() ?? []) responseHeaders.append('set-cookie', value);
  }

  const auth = betterAuth({
    secret: env.NEWSROOM_AUTH_SECRET,
    baseURL: origin,
    appName: 'New World Standard Newsroom',
    database: db,
    verification: { storeIdentifier: 'hashed' },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, token }) {
        const account = await db.prepare('SELECT 1 FROM account WHERE userId = ? AND providerId = ?')
          .bind(user.id, 'credential').first();
        const member = await db.prepare('SELECT username FROM staff WHERE user_id = ?').bind(user.id).first();
        if (!member) return;
        const site = env.NEWSROOM_ORIGIN || origin;
        const link = new URL('/admin/', site);
        link.hash = `${account ? 'recovery_token' : 'invite_token'}=${encodeURIComponent(token)}`;
        const subject = account ? 'Reset your newsroom password' : 'Your New World Standard newsroom invitation';
        const text = account
          ? `Reset the password for ${member.username}: ${link.href}\n\nThis link expires in one hour.`
          : `You have been invited to the New World Standard newsroom as ${member.username}.\n\nSet your password: ${link.href}\n\nThis link expires in one hour.`;
        if (!env.NEWSROOM_EMAIL_TOKEN || !env.NEWSROOM_EMAIL_FROM || !env.NEWSROOM_CLOUDFLARE_ACCOUNT) {
          throw new Error('The newsroom email sender is not configured');
        }
        const email = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.NEWSROOM_CLOUDFLARE_ACCOUNT}/email/sending/send`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.NEWSROOM_EMAIL_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ from: env.NEWSROOM_EMAIL_FROM, to: [user.email], subject, text }),
        });
        if (!email.ok) throw new Error(`Newsroom email was rejected (${email.status})`);
        const delivery = await email.json();
        if (!delivery.success || delivery.result?.suppressed_recipients?.length || delivery.result?.permanent_bounces?.length) {
          throw new Error('Newsroom email was not accepted for delivery');
        }
      },
    },
    session: { expiresIn: 43200, updateAge: 3600 },
    advanced: {
      useSecureCookies: origin.startsWith('https:'),
      cookiePrefix: 'nws-newsroom',
      backgroundTasks: { handler: task => waitUntil(Promise.resolve(task).catch(() => console.error('Newsroom email could not be sent.'))) },
    },
    logger: { disabled: true },
  });

  return {
    responseHeaders,
    async resolveAddress(identifier) {
      const login = identifier.trim().toLowerCase();
      const field = login.includes('@') ? 'user.email' : 'staff.username';
      const member = await db.prepare(`SELECT user.email FROM staff JOIN user ON user.id = staff.user_id WHERE ${field} = ?`)
        .bind(login).first();
      return member?.email;
    },
    async login(email, password) {
      const result = await auth.api.signInEmail({ headers, body: { email, password }, returnHeaders: true });
      forwardCookies(result.headers);
    },
    async getUser() {
      const result = await auth.api.getSession({ headers, returnHeaders: true });
      forwardCookies(result.headers);
      const user = result.response?.user;
      if (!user) return null;
      const member = await db.prepare('SELECT role, subscriber_access FROM staff WHERE user_id = ?').bind(user.id).first();
      if (!member) return null;
      const roles = [member.role];
      if (member.subscriber_access) roles.push('newsletter-manager');
      return { id: user.id, email: user.email, app_metadata: { roles } };
    },
    async logout() {
      const result = await auth.api.signOut({ headers, returnHeaders: true });
      forwardCookies(result.headers);
    },
    async requestPasswordRecovery(email) {
      await auth.api.requestPasswordReset({ headers, body: { email } });
    },
    async acceptInvite(token, password) {
      await auth.api.resetPassword({ headers, body: { token, newPassword: password } });
    },
    async recoverPassword(token, password) {
      await auth.api.resetPassword({ headers, body: { token, newPassword: password } });
    },
  };
}
