import { choice, score } from '#apps/common/ports/IDecisionGateway.mjs';

const TOPICS = {
  government: 'Government, law and world affairs',
  business: 'Economy, business and finance',
  science: 'Science, climate and nature',
  health: 'Health and medicine',
  technology: 'Technology and engineering',
  culture: 'Culture, art and entertainment',
  sports: 'Sport and competition',
  other: 'Another subject',
};

function topicHint(item) {
  const text = [item.title, ...(item.tags || [])].join(' ');
  if (/\b(election|court|government|war|president|politics)\b/i.test(text)) return 'government';
  if (/\b(stocks?|market|economy|business|inflation|trade)\b/i.test(text)) return 'business';
  if (/\b(science|climate|space|nasa|wildlife)\b/i.test(text)) return 'science';
  if (/\b(health|medicine|doctors?|cancer|vaccine)\b/i.test(text)) return 'health';
  if (/\b(tech|technology|ai|software|semiconductors?|robotics)\b/i.test(text)) return 'technology';
  if (/\b(music|art|culture|film|movie|theater)\b/i.test(text)) return 'culture';
  if (/\b(sports?|football|soccer|baseball|nba|nfl)\b/i.test(text)) return 'sports';
  return item.tags?.[0] || null;
}

function words(title) {
  return new Set(title?.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
}

function similar(a, b) {
  if (!a.size || !b.size) return false;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return (2 * shared) / (a.size + b.size) >= 0.82;
}

function describe(item) {
  return { item, terms: words(item.title), topic: topicHint(item) };
}

// Greedy marginal scores keep a second article from one publication or
// subject behind similarly valuable contributions from a different one.
function takeDiverse(pool, existing, limit) {
  const picked = [...existing];
  while (pool.length && picked.length < existing.length + limit) {
    let best = null;
    let high = -Infinity;
    for (const story of pool) {
      const publication = picked.filter(p => p.item.feedId === story.item.feedId).length;
      if (publication >= 2 || picked.some(p => p.item.stateKey === story.item.stateKey
        || p.item.id === story.item.id || similar(p.terms, story.terms))) continue;
      const repeated = story.topic && picked.some(p => p.topic === story.topic);
      const value = story.rank - publication * 2 - (repeated ? 2 : 0);
      if (value > high) {
        best = story;
        high = value;
      }
    }
    if (!best) break;
    picked.push(best);
    pool.splice(pool.indexOf(best), 1);
  }
  return picked.slice(existing.length);
}

async function judge(candidates, chooseLead, { decisionGateway, scheduler, timeoutMs, logger }) {
  if (!decisionGateway || !candidates.length) return;
  try {
    if (decisionGateway.isConfigured?.() === false) return;
    const stories = {};
    const questions = {};
    for (const [i, { item }] of candidates.entries()) {
      const key = 's' + i;
      stories[key] = { title: item.title.slice(0, 140), excerpt: (item.preview || '').slice(0, 160) };
      questions['value_' + key] = score('How newsworthy is stories.' + key + '?', [
        'Routine, promotional or derivative', 'Useful new reporting', 'Important original or consequential news',
      ]);
      questions['topic_' + key] = choice('Main subject of stories.' + key + '?', TOPICS);
    }
    if (chooseLead && candidates.length > 1) {
      questions.lead = choice('If the reader reads only one story today, which has the highest news priority?',
        Object.fromEntries(Object.keys(stories).map(key => [key, 'stories.' + key])));
    }
    const { answers, model } = await scheduler.withDeadline(
      decisionGateway.evaluate({ stories }, questions, { timeout: timeoutMs }), { milliseconds: timeoutMs },
    );
    for (const [i, story] of candidates.entries()) {
      const value = answers?.['value_s' + i]?.score;
      const topic = answers?.['topic_s' + i]?.choice;
      if (Number.isFinite(value) && value >= 0 && value <= 2) story.rank += value * 2;
      if (Object.hasOwn(TOPICS, topic) && topic !== 'other') story.topic = topic;
      if (questions.lead && answers?.lead?.choice === 's' + i) story.rank += 100;
    }
    logger.info?.('feed.daily.ranked', { model, count: candidates.length });
  } catch {
    logger.warn?.('feed.daily.judge_unavailable', { count: candidates.length });
  }
}

export async function rankDailyStories(items, existing, previous, preferences, limit, deps) {
  const kept = existing.map(describe);
  const pool = items.map(item => ({
    ...describe(item),
    rank: (preferences['reader:' + item.feedId] === 'more' ? 3 : 0)
      - (previous.has(item.stateKey) ? 20 : 0),
  }));
  pool.sort((a, b) => b.item.published - a.item.published);
  // Remove repeats, enforce publication caps and bound the only gateway call.
  const shortlist = takeDiverse(pool, kept, 18);
  // Yesterday's repeats can only fill holes left after new stories.
  const fresh = shortlist.filter(story => !previous.has(story.item.stateKey));
  await judge(fresh.length ? fresh : shortlist, !existing.length, deps);
  return takeDiverse(shortlist, kept, limit).map(story => story.item);
}
