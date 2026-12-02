const headers = { 'cache-control': 'no-store' };
const roles = new Set(['owner', 'admin']);
const respond = (body, status = 200) => Response.json(body, { status, headers });

export async function lineSupportTopics(request, env, { authenticate, fetcher = fetch }) {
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
  if (!env.LINE_SUPPORT_SUPABASE_URL || !env.LINE_SUPPORT_READ_KEY) {
    return respond({ code: 'support_store_not_configured' }, 503);
  }
  try {
    const configured = new URL(env.LINE_SUPPORT_SUPABASE_URL);
    if (configured.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(configured.hostname) ||
        configured.username || configured.password || configured.port) {
      return respond({ code: 'support_store_not_configured' }, 503);
    }
    const url = new URL('/rest/v1/line_support_topics', configured);
    url.search = new URLSearchParams({
      select: 'category,occurrences,last_seen,review_state',
      order: 'last_seen.desc,category.asc',
      limit: '100',
    });
    const key = env.LINE_SUPPORT_READ_KEY;
    const response = await fetcher(url, {
      headers: { apikey: key, authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return respond({ code: 'support_store_unavailable' }, 503);
    const rows = await response.json();
    if (!Array.isArray(rows)) return respond({ code: 'support_store_unavailable' }, 503);
    const topics = rows.map(({ category, occurrences, last_seen, review_state }) => ({
      category, occurrences, last_seen, review_state,
    }));
    return respond({ topics });
  } catch {
    return respond({ code: 'support_store_unavailable' }, 503);
  }
}
