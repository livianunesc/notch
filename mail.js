export function createMailer(env = process.env, fetchMail = fetch) {
  const { NOTCH_MAIL_URL: endpoint, NOTCH_MAIL_TOKEN: token, NOTCH_MAIL_FROM: from, NOTCH_PUBLIC_ORIGIN: base } = env;
  if (!endpoint || !token || !from || !base) return null;
  let mailUrl, appUrl;
  try {
    mailUrl = new URL(endpoint);
    appUrl = new URL(base);
  } catch {
    return null;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(appUrl.hostname);
  if (mailUrl.protocol !== 'https:' || mailUrl.username || mailUrl.password ||
      appUrl.username || appUrl.password || (appUrl.protocol !== 'https:' && !(local && appUrl.protocol === 'http:'))) return null;

  return {
    origin: appUrl.origin,
    async send({ to, subject, text }) {
      const response = await fetchMail(mailUrl, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ from, to: [to], subject, text })
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error('O serviço de e-mail recusou o envio.');
    }
  };
}
