import { aiApprovedChannels } from './ai-quality-review.js';
import { serveStoredMedia } from './media-upload.js';
import { matchesBoundMediaSet, resolveOriginalMediaSet } from './post-media-set.js';

const postId = 'XJW-bd571f9e-7cef-46c5-971c-2cdb3b63d2e8';
const fingerprint = '64cbfd3a2fcf3ffb21b9736daf09e1a6fbfb65435a871fa3a4030c8ea3ad471e';
const historicalReceipt = 'HIST-a1ff340f-56a9-4752-897e-42978e011b3c';
const grantId = 'OWNER-CAROUSEL-GAP-' + historicalReceipt;
const channels = ['facebook', 'instagram', 'threads'];

export function isOwnerCarouselGapScope(row, fp) {
  return row.id === postId && fp === fingerprint &&
    JSON.stringify(aiApprovedChannels(row)) === JSON.stringify(channels);
}

async function currentEvidence(env, row, fp, checks) {
  const review = await env.DB.prepare('SELECT * FROM social_post_quality_reviews WHERE post_id=? ORDER BY reviewed_at DESC,created_at DESC,id DESC LIMIT 1').bind(row.id).first();
  const evidence = JSON.parse(review?.evidence_json || '{}');
  if (review?.reviewer_type !== 'AI' || review.decision !== 'NEEDS_HUMAN_REVIEW' ||
      review.content_fingerprint !== fp || review.image_url !== row.image_url ||
      checks.some(key => evidence.checks?.[key]?.result !== (key === 'duplicate' ? 'DEFER' : 'PASS'))) {
    throw Error('現版審核須僅保留歷史去重一項缺件');
  }
  const media = JSON.parse(row.media_set_json);
  if (media?.length !== 4 || media[0].sha256 !== review.image_sha256) throw Error('目前四圖版本不符');
  const original = await resolveOriginalMediaSet(env, media, new URL(row.image_url).origin);
  if (!matchesBoundMediaSet(row, original) ||
      !(await Promise.all(original.map(async item => (await serveStoredMedia(env, item.id)).ok))).every(Boolean)) {
    throw Error('原始四圖內容或順序無法驗證');
  }
  return review;
}

export async function readOwnerCarouselGap(env, row, fp, checks) {
  if (!isOwnerCarouselGapScope(row, fp)) return null;
  const stored = await env.DB.prepare("SELECT after_json FROM audit_logs WHERE id=? AND entity_id=? AND action='歷史缺件授權覆核'").bind(grantId, row.id).first();
  if (!stored) return null;
  const grant = JSON.parse(stored.after_json);
  const review = await currentEvidence(env, row, fp, checks);
  if (grant.fingerprint !== fp || grant.ai_review_id !== review.id || grant.image_sha256 !== review.image_sha256 ||
      grant.authorization_ref !== historicalReceipt || grant.human_approved !== false || grant.auto_publish !== false) {
    throw Error('歷史缺件授權與現版審核證據不符');
  }
  return {id:grantId,...grant};
}

export async function recordOwnerCarouselGap(env, row, fp, owner, checks) {
  if (!isOwnerCarouselGapScope(row, fp) || owner.role !== 'owner' || row.approved_at ||
      Number(row.image_approved || 0)) throw Error('此版本不在指定缺件授權範圍');
  const existing = await readOwnerCarouselGap(env, row, fp, checks);
  if (existing) return existing;
  const note = await env.DB.prepare("SELECT after_json FROM audit_logs WHERE id=? AND entity_id=? AND actor_email=? AND action='人工歷史去重覆核'").bind(historicalReceipt,row.id,owner.email).first();
  const source = JSON.parse(note?.after_json || '{}');
  if (source.fingerprint !== fp || source.image_url !== row.image_url || source.outcome !== 'unresolved') {
    throw Error('找不到此擁有者的現版歷史覆核回執');
  }
  const review = await currentEvidence(env, row, fp, checks);
  const grant = {
    schema:'xjw-owner-delegated-historical-gap-acceptance-v1', outcome:'owner_gap_accepted_for_human_review',
    authorization_ref:historicalReceipt, fingerprint:fp, image_url:row.image_url, image_sha256:review.image_sha256,
    ai_review_id:review.id, historical_media_missing:15, older_carousel_children_may_be_missing:true,
    ai_approved:false, human_approved:false, auto_schedule:false, auto_publish:false
  };
  await env.DB.prepare("INSERT OR IGNORE INTO audit_logs(id,actor_email,action,entity_type,entity_id,after_json,ip) SELECT ?,?,'歷史缺件授權覆核','貼文',?,? ,'' WHERE EXISTS(SELECT 1 FROM social_posts WHERE id=? AND updated_at=? AND status='pending_review' AND scheduled_at IS NULL AND published_at IS NULL AND approved_by IS NULL) AND ?=(SELECT id FROM social_post_quality_reviews WHERE post_id=? ORDER BY reviewed_at DESC,created_at DESC,id DESC LIMIT 1)")
    .bind(grantId,owner.email,row.id,JSON.stringify(grant),row.id,row.updated_at,review.id,row.id).run();
  const saved = await readOwnerCarouselGap(env,row,fp,checks);
  if (!saved) throw Error('授權未寫入，請核對目前版本');
  return saved;
}
