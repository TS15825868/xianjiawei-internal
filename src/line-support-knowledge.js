const columns = 'category, revision, state, question, answer, actor, changed_at';
const table = 'xjw_line_support_knowledge_versions';
const categoryPattern = /^[a-z][a-z0-9_]{0,63}$/;
const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function lineSupportKnowledge(request, env, authenticate) {
  let profile;
  try {
    profile = await authenticate(request, env);
  } catch {
    return reply({ code: 'access_required' }, 401);
  }
  if (!['owner', 'admin'].includes(profile?.role) || Number(profile.active) !== 1) {
    return reply({ code: 'role_denied' }, 403);
  }

  const url = new URL(request.url);
  const category = url.searchParams.get('category') || '';
  if (!categoryPattern.test(category)) return reply({ code: 'invalid_category' }, 400);

  try {
    if (request.method === 'GET') {
      const views = url.searchParams.getAll('view');
      if (views.length > 1 || (views.length === 1 && views[0] !== 'approved')) {
        return reply({ code: 'invalid_view' }, 400);
      }
      if (views.length === 1) {
        // Staff-only preview of the effective revision. A newer draft or return
        // suppresses the old approval; never fall back to stale approved text.
        const approved = await env.DB.prepare(
          `SELECT category, revision, question, answer
           FROM (SELECT category, revision, state, question, answer
                 FROM ${table} WHERE category = ? ORDER BY revision DESC LIMIT 1)
           WHERE state = 'approved'`
        ).bind(category).first();
        return reply({ approved: approved ? {
          category: approved.category, revision: approved.revision,
          question: approved.question, answer: approved.answer,
        } : null });
      }
      const result = await env.DB.prepare(
        `SELECT ${columns} FROM ${table} WHERE category = ? ORDER BY revision DESC LIMIT 20`
      ).bind(category).all();
      return reply({ versions: result.results });
    }

    if (request.method !== 'POST') return reply({ code: 'method_not_allowed' }, 405);
    if (request.headers.get('origin') !== url.origin ||
        !/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
      return reply({ code: 'same_origin_json_required' }, 403);
    }
    const actor = String(profile.email || '').trim().toLowerCase();
    if (!actor) return reply({ code: 'operator_identity_unavailable' }, 403);

    const reader = request.body?.getReader();
    if (!reader) return reply({ code: 'invalid_body' }, 400);
    let size = 0;
    const decoder = new TextDecoder();
    let body = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return reply({ code: 'body_too_large' }, 413);
      }
      body += decoder.decode(value, { stream: true });
    }
    let data;
    try {
      data = JSON.parse(body + decoder.decode());
    } catch {
      return reply({ code: 'invalid_body' }, 400);
    }
    const { action, revision, question, answer } = data || {};
    if (!Number.isSafeInteger(revision) || revision < 0 ||
        !['save', 'approve', 'return'].includes(action)) {
      return reply({ code: 'invalid_action' }, 400);
    }
    const now = new Date().toISOString();
    let statement;
    if (action === 'save') {
      if (typeof question !== 'string' || typeof answer !== 'string' ||
          !question.trim() || !answer.trim() || question.length > 300 || answer.length > 1500) {
        return reply({ code: 'invalid_content' }, 400);
      }
      statement = env.DB.prepare(
        `INSERT INTO ${table} (${columns})
         SELECT ?, ?, 'draft', ?, ?, ?, ?
         WHERE COALESCE((SELECT MAX(revision) FROM ${table} WHERE category = ?), 0) = ?
         RETURNING revision, state`
      ).bind(category, revision + 1, question.trim(), answer.trim(), actor, now, category, revision);
    } else {
      statement = env.DB.prepare(
        `INSERT INTO ${table} (${columns})
         SELECT category, revision + 1, ?, question, answer, ?, ?
         FROM ${table} WHERE category = ? AND revision = ? AND state = 'draft'
         AND revision = (SELECT MAX(revision) FROM ${table} WHERE category = ?)
         RETURNING revision, state`
      ).bind(action === 'approve' ? 'approved' : 'returned', actor, now, category, revision, category);
    }
    const saved = await statement.first();
    return saved ? reply(saved, 201) : reply({ code: 'revision_conflict' }, 409);
  } catch {
    return reply({ code: 'knowledge_store_unavailable' }, 503);
  }
}
