/**
 * Sentinel Grid Feedback -> Medallion XLN Timeline Publisher
 * ==========================================================
 * Formats user feedback about Sentinel Grid (category, rating, active LLM, optional
 * world/showcase title) and posts it directly to Medallion XLN's `/api/posts/create.php`
 * using the signed-in user's `PHPSESSID` cookie.
 *
 * When running locally without an active Medallion XLN session (standalone mode),
 * honestly records the post in the local Sentinel feedback timeline and informs the user.
 */
import { createHash } from 'node:crypto';
import { getLlmProviderConfig } from './llm-provider.mjs';

const ALLOWED_CATEGORIES = new Set(['general', 'great', 'bug', 'idea', 'cinema']);
const CATEGORY_LABELS = Object.freeze({
  general: 'Feedback',
  great: 'Highlight',
  bug: 'Bug / Speed',
  idea: 'Feature Idea',
  cinema: 'Cinema / 3D',
});

const localTimelinePosts = [];

function sanitizeText(raw, maxLen = 4000) {
  return String(raw ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLen);
}

export function formatSentinelFeedbackPost({ message, category = 'general', rating = 5, worldTitle = '', llmLabel = '' }) {
  const cleanMsg = sanitizeText(message, 4200);
  const catKey = ALLOWED_CATEGORIES.has(category) ? category : 'general';
  const catLabel = CATEGORY_LABELS[catKey];
  const starsNum = Math.min(5, Math.max(1, Number.isFinite(Number(rating)) ? Math.round(Number(rating)) : 5));
  const stars = '★'.repeat(starsNum) + '☆'.repeat(5 - starsNum);
  const activeLlm = llmLabel || (() => {
    const cfg = getLlmProviderConfig();
    return `${cfg.provider}:${cfg.model}`;
  })();
  const cleanTitle = sanitizeText(worldTitle, 120);

  const header = `[Sentinel Grid · ${catLabel}] ${stars}`;
  const metaParts = [];
  if (cleanTitle) metaParts.push(`Scene: ${cleanTitle}`);
  if (activeLlm) metaParts.push(`Engine: ${activeLlm}`);
  const metaLine = metaParts.length ? `\n${metaParts.join(' · ')}` : '';
  const body = `${header}\n\n${cleanMsg}${metaLine}\n\n#SentinelGrid #MedallionXLN`;
  return body.slice(0, 5000);
}

export function listLocalFeedbackTimeline(limit = 20) {
  return localTimelinePosts.slice(0, Math.max(1, Math.min(100, Number(limit) || 20)));
}

export async function postFeedbackToTimeline({
  message,
  category = 'general',
  rating = 5,
  worldTitle = '',
  cookie = '',
  member = 'local',
  timelineOrigin = process.env.XLN_INTERNAL_ORIGIN || process.env.XLN_SITE_ORIGIN || 'http://127.0.0.1:8080',
  timeoutMs = 10000,
} = {}) {
  const cleanMsg = sanitizeText(message, 4200);
  if (!cleanMsg) {
    return { ok: false, status: 400, error: 'Feedback message cannot be empty.' };
  }

  const content = formatSentinelFeedbackPost({ message: cleanMsg, category, rating, worldTitle });
  const createdAt = new Date().toISOString();
  const localId = 'sgfb_' + createHash('sha256').update(`${createdAt}:${member}:${content}`).digest('hex').slice(0, 12);

  const baseRecord = {
    id: localId,
    member: String(member || 'local'),
    category: ALLOWED_CATEGORIES.has(category) ? category : 'general',
    rating: Math.min(5, Math.max(1, Number.isFinite(Number(rating)) ? Math.round(Number(rating)) : 5)),
    content,
    createdAt,
    publishedToTimeline: false,
    postId: null,
    timelineUrl: null,
  };

  // Extract only PHPSESSID cookie for the Medallion XLN timeline endpoint
  const phpSession = String(cookie || '').match(/(?:^|;\s*)(PHPSESSID=[a-zA-Z0-9,-]{1,256})(?:;|$)/)?.[1] || '';

  if (phpSession) {
    try {
      const targetUrl = new URL('/api/posts/create.php', timelineOrigin);
      const res = await fetch(targetUrl, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Cookie: phpSession,
        },
        body: JSON.stringify({ content }),
      });
      const data = await res.json().catch(() => ({}));
      if ((res.status === 200 || res.status === 201) && (data.success === true || data.post_id || data.data?.id)) {
        const postId = data.post_id ?? data.data?.id ?? null;
        const siteOrigin = new URL(process.env.XLN_SITE_ORIGIN || timelineOrigin).origin;
        baseRecord.publishedToTimeline = true;
        baseRecord.postId = postId;
        baseRecord.timelineUrl = postId ? `${siteOrigin}/timeline/?post=${postId}` : `${siteOrigin}/timeline/`;
        localTimelinePosts.unshift(baseRecord);
        if (localTimelinePosts.length > 100) localTimelinePosts.length = 100;
        return {
          ok: true,
          status: 201,
          publishedToTimeline: true,
          savedLocally: true,
          postId,
          timelineUrl: baseRecord.timelineUrl,
          record: baseRecord,
          message: postId
            ? `Posted directly to Medallion XLN timeline (Post #${postId}).`
            : 'Posted directly to Medallion XLN timeline.',
        };
      }
      // Unauthenticated or rejected by timeline -> fall back honestly to local timeline
      localTimelinePosts.unshift(baseRecord);
      if (localTimelinePosts.length > 100) localTimelinePosts.length = 100;
      return {
        ok: true,
        status: 200,
        publishedToTimeline: false,
        savedLocally: true,
        timelineStatus: res.status,
        record: baseRecord,
        message: res.status === 401
          ? 'Saved to local feedback log — sign in to Medallion XLN to publish live to the timeline.'
          : `Saved locally (timeline returned HTTP ${res.status}: ${data.message || 'unavailable'}).`,
      };
    } catch (err) {
      localTimelinePosts.unshift(baseRecord);
      if (localTimelinePosts.length > 100) localTimelinePosts.length = 100;
      return {
        ok: true,
        status: 200,
        publishedToTimeline: false,
        savedLocally: true,
        record: baseRecord,
        message: `Saved to local feedback log (Medallion XLN timeline unreachable: ${err.message}).`,
      };
    }
  }

  // Standalone / no PHPSESSID session
  localTimelinePosts.unshift(baseRecord);
  if (localTimelinePosts.length > 100) localTimelinePosts.length = 100;
  return {
    ok: true,
    status: 200,
    publishedToTimeline: false,
    savedLocally: true,
    record: baseRecord,
    message: 'Saved to local Sentinel feedback timeline (sign in to Medallion XLN to post live).',
  };
}
