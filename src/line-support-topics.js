const headers = { 'cache-control': 'no-store' };
const roles = new Set(['owner', 'admin']);
const respond = (body, status = 200) => Response.json(body, { status, headers });

export async function lineSupportTopics(request, env, { authenticate, fetcher = (...args) => globalThis.fetch(...args) }) {
  if (request.method !== 'GET') return respond({ code: 'method_not_allowed' }, 405);
  let profile;
  try {
    profile = await authenticate(request, env);
  } catch {
    return respond({ code: 'access_required' }, 401);
  }
  if (!roles.has(profile?.role) || Number(profile.active) !== 1) {
    return respond({ code: 'role_denied' }, 403);
  }
  const secret = env.LINE_SUPPORT_BRIDGE_SECRET;
  if (!env.LINE_SUPPORT_RENDER_URL || !secret || secret.length < 32) {
    return respond({ code: 'support_store_not_configured' }, 503);
  }
  let phase = 'bridge_signing';
  let timeout;
  try {
    const configured = new URL(env.LINE_SUPPORT_RENDER_URL);
    if (configured.protocol !== 'https:' || !/^[a-z0-9-]+\.onrender\.com$/.test(configured.hostname) ||
        configured.username || configured.password || configured.port) {
      return respond({ code: 'support_store_not_configured' }, 503);
    }
    const path = '/internal/erp/line-support-topics';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomUUID();
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signed = await crypto.subtle.sign('HMAC', key,
      encoder.encode(['v1', 'GET', path, timestamp, nonce].join('\n')));
    const signature = Array.from(new Uint8Array(signed), byte => byte.toString(16).padStart(2, '0')).join('');
    phase = 'bridge_transport';
    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), 8000);
    const response = await fetcher(new URL(path, configured).href, {
      headers: { 'x-xjw-timestamp': timestamp, 'x-xjw-nonce': nonce, 'x-xjw-signature': signature },
      // Workers accepts only manual/follow. Never forward the signed request to a redirect target.
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!response.ok) {
      const reason = response.status === 401 ? 'bridge_auth' : response.status === 503 ? 'support_backend' : 'upstream_http';
      return respond({ code: 'support_store_unavailable', reason }, 503);
    }
    phase = 'invalid_aggregate_response';
    const { topics: rows } = await response.json();
    if (!Array.isArray(rows)) return respond({ code: 'support_store_unavailable', reason: 'invalid_aggregate_response' }, 503);
    const topics = rows.map(({ category, occurrences, last_seen, review_state }) => ({
      category, occurrences, last_seen, review_state,
    }));
    return respond({ topics });
  } catch {
    return respond({ code: 'support_store_unavailable', reason: phase }, 503);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
