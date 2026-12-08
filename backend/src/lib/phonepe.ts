/* PhonePe Payment Gateway, Standard Checkout v2 (OAuth client credentials).
   Configure with PHONEPE_CLIENT_ID, PHONEPE_CLIENT_SECRET, PHONEPE_CLIENT_VERSION and PHONEPE_ENV=SANDBOX|PRODUCTION.
   Without keys, online payment is reported as not configured and owners pay by cash (admin confirms). */

const ENV = (process.env.PHONEPE_ENV || 'SANDBOX').toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
const HOSTS = ENV === 'PRODUCTION'
  ? { auth: 'https://api.phonepe.com/apis/identity-manager', pg: 'https://api.phonepe.com/apis/pg' }
  : { auth: 'https://api-preprod.phonepe.com/apis/pg-sandbox', pg: 'https://api-preprod.phonepe.com/apis/pg-sandbox' };

const creds = () => ({
  clientId: process.env.PHONEPE_CLIENT_ID || '',
  clientSecret: process.env.PHONEPE_CLIENT_SECRET || '',
  clientVersion: process.env.PHONEPE_CLIENT_VERSION || '1',
});

export const phonePeConfigured = () => !!(creds().clientId && creds().clientSecret);
export const phonePeEnv = ENV;

let cached: { token: string; expiresAt: number } | null = null;

const getToken = async () => {
  if (cached && cached.expiresAt - 60 > Date.now() / 1000) return cached.token;
  const c = creds();
  const res = await fetch(`${HOSTS.auth}/v1/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, client_version: c.clientVersion, grant_type: 'client_credentials' }),
  });
  const body = await res.json().catch(() => ({})) as { access_token?: string; expires_at?: number };
  if (!res.ok || !body.access_token) throw new Error(`PhonePe auth failed (${res.status})`);
  cached = { token: body.access_token, expiresAt: body.expires_at ?? Date.now() / 1000 + 600 };
  return cached.token;
};

/* Starts a checkout; returns the PhonePe page the owner is sent to */
export const createCheckout = async (merchantOrderId: string, amountPaise: number, redirectUrl: string) => {
  const token = await getToken();
  const res = await fetch(`${HOSTS.pg}/checkout/v2/pay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `O-Bearer ${token}` },
    body: JSON.stringify({
      merchantOrderId,
      amount: amountPaise,
      expireAfter: 1200,
      paymentFlow: { type: 'PG_CHECKOUT', message: 'RajWorthman fleet subscription', merchantUrls: { redirectUrl } },
    }),
  });
  const body = await res.json().catch(() => ({})) as { orderId?: string; redirectUrl?: string; state?: string; message?: string };
  if (!res.ok || !body.redirectUrl) throw new Error(body.message || `PhonePe checkout failed (${res.status})`);
  return { providerOrderId: body.orderId ?? null, redirectUrl: body.redirectUrl, raw: body };
};

/* Authoritative order state: COMPLETED | FAILED | PENDING */
export const getOrderStatus = async (merchantOrderId: string) => {
  const token = await getToken();
  const res = await fetch(`${HOSTS.pg}/checkout/v2/order/${encodeURIComponent(merchantOrderId)}/status`, {
    headers: { 'Content-Type': 'application/json', Authorization: `O-Bearer ${token}` },
  });
  const body = await res.json().catch(() => ({})) as { state?: string; orderId?: string; amount?: number };
  if (!res.ok) throw new Error(`PhonePe status failed (${res.status})`);
  return { state: body.state ?? 'PENDING', amount: body.amount, raw: body };
};
