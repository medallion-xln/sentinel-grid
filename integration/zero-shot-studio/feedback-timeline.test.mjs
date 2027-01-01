import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  formatSentinelFeedbackPost,
  listLocalFeedbackTimeline,
  postFeedbackToTimeline,
} from './feedback-timeline.mjs';

function startMockTimelineServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      handler(req, body ? JSON.parse(body) : {}, res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

test('formatSentinelFeedbackPost includes category, stars, scene title, engine, and #SentinelGrid tags', () => {
  const text = formatSentinelFeedbackPost({
    message: 'Zero-shot rooftop glasshouse cafe rendered cleanly!',
    category: 'great',
    rating: 5,
    worldTitle: 'Glasshouse Rooftop Cafe',
    llmLabel: 'anthropic:claude-sonnet-4-20250514',
  });
  assert.ok(text.includes('[Sentinel Grid · Highlight] ★★★★★'));
  assert.ok(text.includes('Scene: Glasshouse Rooftop Cafe'));
  assert.ok(text.includes('#SentinelGrid #MedallionXLN'));
});

test('postFeedbackToTimeline publishes directly to Medallion XLN /api/posts/create.php when PHPSESSID is present', async () => {
  let captured = null;
  const { server, origin } = await startMockTimelineServer((req, body, res) => {
    captured = { url: req.url, method: req.method, cookie: req.headers.cookie, body };
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, post_id: 4242, data: { id: 4242, content: body.content } }));
  });
  try {
    const out = await postFeedbackToTimeline({
      message: 'MCP stdio and /mcp HTTP worked on the first try!',
      category: 'great',
      rating: 5,
      worldTitle: 'Alpine Cable Car Station',
      cookie: 'PHPSESSID=testsession12345; theme=dark',
      member: '77',
      timelineOrigin: origin,
    });
    assert.equal(out.ok, true);
    assert.equal(out.publishedToTimeline, true);
    assert.equal(out.postId, 4242);
    assert.equal(captured.url, '/api/posts/create.php');
    assert.equal(captured.method, 'POST');
    assert.equal(captured.cookie, 'PHPSESSID=testsession12345');
    assert.ok(captured.body.content.includes('#SentinelGrid'));
    assert.ok(listLocalFeedbackTimeline(5).some((item) => item.postId === 4242));
  } finally {
    server.close();
  }
});

test('postFeedbackToTimeline rejects empty feedback and falls back honestly when unauthenticated', async () => {
  const empty = await postFeedbackToTimeline({ message: '   ' });
  assert.equal(empty.ok, false);
  assert.equal(empty.status, 400);

  const localOnly = await postFeedbackToTimeline({
    message: 'Local standalone test feedback',
    category: 'idea',
    rating: 4,
    cookie: '',
  });
  assert.equal(localOnly.ok, true);
  assert.equal(localOnly.publishedToTimeline, false);
  assert.equal(localOnly.savedLocally, true);
});
