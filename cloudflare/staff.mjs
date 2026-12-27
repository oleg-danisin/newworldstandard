import { betterAuth } from 'better-auth';

export function staffIdentity(env, request, waitUntil) {
  const db = env.NEWSROOM_DB;
  const headers = request.headers;
  const origin = new URL(request.url).origin;
  const responseHeaders = new Headers();

  function forwardCookies(headers) {
    for (const value of headers?.getSetCookie() ?? []) responseHeaders.append('set-cookie', value);
  }

  async function sendStaffMail(userId, message) {
    const attemptedAt = new Date().toISOString();
    let outcome = 'unconfigured';
    let status = null;
    let code = null;
    try {
      if (!env.NEWSROOM_EMAIL_TOKEN || !env.NEWSROOM_EMAIL_FROM || !env.NEWSROOM_CLOUDFLARE_ACCOUNT) return;
      outcome = 'transport_error';
      const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.NEWSROOM_CLOUDFLARE_ACCOUNT}/email/sending/send`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.NEWSROOM_EMAIL_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: env.NEWSROOM_EMAIL_FROM, ...message }),
      });
      status = response.status;
      const delivery = await response.json().catch(() => null);
      const errorCode = delivery?.errors?.[0]?.code;
      code = Number.isInteger(errorCode) ? errorCode : null;
      outcome = 'rejected';
      if (response.ok && delivery?.success) {
        const result = delivery.result;
        if (result?.delivered?.length) outcome = 'delivered';
        else if (result?.queued?.length) outcome = 'queued';
        else if (result?.suppressed_recipients?.length) outcome = 'suppressed';
        else if (result?.permanent_bounces?.length) outcome = 'bounced';
        else if (result?.message_id) outcome = 'accepted';
      }
    } finally {
      await db.prepare(`INSERT INTO staff_mail_status (user_id, attempted_at, outcome, provider_status, provider_code)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET attempted_at = excluded.attempted_at,
        outcome = excluded.outcome, provider_status = excluded.provider_status, provider_code = excluded.provider_code
        WHERE excluded.attempted_at >= staff_mail_status.attempted_at`)
        .bind(userId, attemptedAt, outcome, status, code).run();
    }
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
        const member = await db.prepare(`SELECT s.username FROM staff s LEFT JOIN staff_access p ON p.user_id = s.user_id
          WHERE s.user_id = ? AND p.suspended_at IS NULL`).bind(user.id).first();
        if (!member) return;
        const site = env.NEWSROOM_ORIGIN || origin;
        const link = new URL('/admin/', site);
        link.hash = `${account ? 'recovery_token' : 'invite_token'}=${encodeURIComponent(token)}`;
        const subject = account ? 'Reset your newsroom password' : 'Your New World Standard newsroom invitation';
        const text = account
          ? `Reset the password for ${member.username}: ${link.href}\n\nThis link expires in one hour.`
          : `You have been invited to the New World Standard newsroom as ${member.username}.\n\nSet your password: ${link.href}\n\nThis link expires in one hour.`;
        await sendStaffMail(user.id, { to: [user.email], subject, text });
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
      const member = await db.prepare(`SELECT user.email FROM staff JOIN user ON user.id = staff.user_id
        LEFT JOIN staff_access p ON p.user_id = staff.user_id WHERE ${field} = ? AND p.suspended_at IS NULL`)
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
      const member = await db.prepare(`SELECT COALESCE(p.role, s.role) AS role,
        COALESCE(p.subscriber_access, s.subscriber_access) AS subscriber_access
        FROM staff s LEFT JOIN staff_access p ON p.user_id = s.user_id
        WHERE s.user_id = ? AND p.suspended_at IS NULL`).bind(user.id).first();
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
