// Tab classification and task inference, entirely local: keyword matching
// against page titles. Nothing is sent anywhere.

// Words that say nothing about which task this is: filler, site chrome, and
// generic study/work nouns that would otherwise match unrelated pages.
const STOP = new Set(`
  a an the and or but of for to in on at by with from as is are was be it its this that these those
  my your our their me you we how what why when where who which vs via about into over new
  working work doing studying study reading writing watching learning finishing
  home page tab inbox search results watch video videos official full live free online best top
  youtube google reddit twitter facebook instagram tiktok netflix twitch
  lecture lectures notes note assignment assignments homework course class chapter part episode
  tutorial guide review intro introduction untitled document doc docs sheet sheets slides
  com org net edu www http https html`.trim().split(/\s+/));

// Sites that are almost always drift unless the title says otherwise.
const DISTRACTIONS = [
  'youtube.com', 'reddit.com', 'twitter.com', 'x.com', 'instagram.com', 'facebook.com', 'tiktok.com',
  'netflix.com', 'twitch.tv', 'hulu.com', 'disneyplus.com', 'primevideo.com', 'max.com', 'crunchyroll.com',
  'primevideo.ca', 'peacocktv.com', 'paramountplus.com', 'crave.ca', 'kick.com', 'dailymotion.com', 'hbomax.com',
  'espn.com', 'nba.com', 'nfl.com', 'nhl.com', 'bleacherreport.com', 'theathletic.com', 'tsn.ca', 'sportsnet.ca', 'thescore.com',
  '9gag.com', 'buzzfeed.com', 'pinterest.com', 'tumblr.com', 'snapchat.com', 'threads.net', 'bsky.app',
  'discord.com', 'messenger.com', 'web.whatsapp.com', 'web.telegram.org',
  'amazon.com', 'amazon.ca', 'ebay.com', 'etsy.com', 'aliexpress.com', 'temu.com', 'shein.com',
  'store.steampowered.com', 'roblox.com', 'chess.com', 'lichess.org', 'miniclip.com', 'poki.com',
];

const NEUTRAL_PREFIXES = ['chrome://', 'chrome-extension://', 'chrome-search://', 'edge://', 'about:', 'devtools://', 'view-source:'];

// The site, or for a file opened from disk, its name: a PDF of lecture notes
// has no hostname, and an empty one would match every other local file.
export function domainOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') return decodeURIComponent(u.pathname.split('/').pop() || 'a local file');
    return u.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// Browser pages (new tab, settings, extensions) are neither on nor off task.
export function isNeutralUrl(url) {
  return !url || NEUTRAL_PREFIXES.some((p) => url.startsWith(p));
}

// Strip unread counts like "(3) " so a new notification isn't a new page.
export function cleanTitle(title) {
  return (title || '').replace(/^\(\d+\+?\)\s*/, '').trim();
}

// Titles that differ only in numbers or spacing (a ticking timer, an unread
// count) are the same page.
export const titleShape = (title) => (title || '').replace(/[\d\s:.,()]+/g, ' ').trim().toLowerCase();

// Chinese, Japanese and Thai don't put spaces between words.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

export function tokenize(text) {
  // Accents are dropped so "economie" meets "économie".
  const lower = (text || '').normalize('NFKD').replace(/\p{M}+/gu, '').normalize('NFC').toLowerCase();
  const out = [];
  // Course codes: "CS 246" and "cs246" both become "cs246". The bare number
  // is dropped, or every page with a 246 on it would match.
  const rest = lower.replace(/(?<![\p{L}\p{N}])([a-z]{2,5})[\s-]?(\d{3,4}[a-z]?)(?![\p{L}\p{N}])/gu, (_, dept, number) => {
    out.push(dept + number);
    return ` ${dept} `;
  });
  for (const w of rest.split(/[^\p{L}\p{N}]+/u)) {
    if (!w || STOP.has(w)) continue;
    if (UNSPACED.test(w)) {
      for (const part of segmenter.segment(w)) if (part.isWordLike && (part.segment.length > 1 || /\p{Script=Han}/u.test(part.segment))) out.push(part.segment);
      continue;
    }
    if (w.length < 3) continue;
    out.push(w);
  }
  return out;
}

// Two-letter subjects ("AI", "ML", "UX") only count when they're written in
// capitals, on both sides, so "is" and "to" never match anything.
const acronyms = (text) => ((text || '').match(/(?<![\p{L}\p{N}])[A-Z]{2}(?![\p{L}\p{N}])/gu) ?? []).filter((a) => !STOP.has(a.toLowerCase())).map((a) => a.toLowerCase());

// Loose match so "algebra" meets "algebraic" and "lecture" meets "lectures",
// without "interview" meeting "international": the shared start has to be most
// of the longer word.
function similar(a, b) {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5) return false;
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared++;
  return shared >= 5 && shared >= Math.max(a.length, b.length) * 0.6;
}

function overlap(needles, hay) {
  return [...new Set(needles)].filter((n) => hay.some((h) => similar(n, h)));
}

export function isDistraction(domain) {
  return DISTRACTIONS.some((d) => domain === d || domain.endsWith('.' + d));
}

export function classifyPage({ task, contextTokens = [], domain, title }) {
  const page = [...tokenize(`${title} ${domain.replace(/[._-]/g, ' ')}`), ...acronyms(title)];
  const wanted = [...tokenize(task), ...acronyms(task)];
  const hits = overlap(wanted, page);
  if (hits.length) return { verdict: 'on', reason: `Mentions “${hits[0]}”` };
  const related = overlap(contextTokens, page);
  if (related.length >= 2) {
    return { verdict: 'on', reason: `Related: ${related.slice(0, 2).join(', ')}` };
  }
  if (isDistraction(domain)) return { verdict: 'off', reason: 'Not related to your task' };
  // "Homework" or "my notes" names no subject, so there's nothing to match
  // against. Only known distractions count as off task then.
  if (!wanted.length) return { verdict: 'on', reason: 'Not a known distraction' };
  // Ambiguous is a real answer: the dwell timer waits twice as long before asking.
  return { verdict: 'ambiguous', reason: 'Can’t tell from the title' };
}

// Guess the task from time-weighted titles, phrased with the user's own words:
// the title segment that covers the most heavily weighted terms.
export function inferTask(observations) {
  const weights = new Map();
  let total = 0;
  // Distractions left open count for little, and never on their own: nobody
  // means to be asked "Are you working on NBA highlights?".
  if (observations.every((o) => isDistraction(o.domain))) return null;
  const pages = observations.map((raw) => {
    const o = isDistraction(raw.domain) ? { ...raw, ms: raw.ms * 0.25 } : raw;
    const domainWords = new Set(tokenize(o.domain.replace(/[._-]/g, ' ')));
    const words = new Set(tokenize(o.title).filter((t) => !domainWords.has(t)));
    for (const w of words) weights.set(w, (weights.get(w) || 0) + o.ms);
    total += o.ms;
    return { ...o, words };
  });
  const workWords = new Set(pages.filter((o) => !isDistraction(o.domain)).flatMap((o) => [...o.words]));
  const ranked = [...weights].filter(([w]) => workWords.has(w)).sort((a, b) => b[1] - a[1]);
  if (!ranked.length || !total) return null;

  const topWeight = ranked[0][1];
  const core = ranked.filter(([, w]) => w >= topWeight * 0.35).slice(0, 4).map(([t]) => t);

  let best = null;
  for (const o of pages) {
    for (const raw of o.title.split(/\s+[-–—|·•]\s+|\s*\|\s*/)) {
      const seg = raw.trim();
      const words = new Set(tokenize(seg));
      const covered = core.filter((t) => words.has(t)).length;
      if (!covered) continue;
      if (!best || covered > best.covered || (covered === best.covered && o.ms > best.ms)) best = { seg, covered, ms: o.ms };
    }
  }
  if (!best) return null;

  const task = best.seg.length > 60 ? best.seg.slice(0, 60).replace(/\s+\S*$/, '') + '…' : best.seg;
  // Vocabulary from pages that share the core terms, so later tabs about the
  // same topic count as on-task even when they don't repeat the guess verbatim.
  const related = new Map();
  for (const o of pages) {
    if (isDistraction(o.domain) || !core.some((t) => o.words.has(t))) continue;
    for (const w of o.words) related.set(w, (related.get(w) || 0) + o.ms);
  }
  const contextTokens = [...related].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t);
  const share = topWeight / total;
  return {
    task,
    contextTokens,
    confidence: share > 0.6 ? 'high' : share > 0.3 ? 'medium' : 'low',
  };
}
