import type { AnswerRecord, Mark, PanelResult, Question, RarityTier, Validity } from './types';

export const PANEL_SIZE = 24;
export const QUESTIONS_PER_SITTING = 5;
export const MAX_POINTS_PER_QUESTION = 100;
export const MIN_VALID_POINTS = 10;
export const MAX_ANSWER_CHARS = 140;
export const MIN_ANSWER_CHARS = 2;
export const MAX_TOTAL = QUESTIONS_PER_SITTING * MAX_POINTS_PER_QUESTION;

/** Words that do not count as a shared meaning when two answers are compared. */
const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'and', 'or', 'that', 'this', 'it', 'is', 'are', 'be',
  'as', 'by', 'from', 'your', 'you', 'my', 'some', 'something', 'one', 'very', 'really', 'just', 'like', 'about',
]);

/** Lowercase, drop diacritics and punctuation, drop leading articles, collapse spaces. */
export function normalizeAnswer(raw: string): string {
  let text = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  text = text.toLowerCase().replace(/['’`]/g, '').replace(/[^a-z0-9\s-]/g, ' ').replace(/-/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  let changed = true;
  while (changed) {
    changed = false;
    const stripped = text.replace(/^(a|an|the)\s+/, '');
    if (stripped !== text) {
      text = stripped;
      changed = true;
    }
  }
  return text;
}

/** Content words in a normalized answer (used for partial matches). */
export function contentTokens(normalized: string): string[] {
  return normalized
    .split(' ')
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

/**
 * How much one panellist's answer matches the player's answer:
 *  1   = the same answer after normalization ("a hammer" / "Hammer!")
 *  0.5 = partial: one answer contains the other as a whole-word phrase ("watch" / "pocket watch")
 *        or they share at least one content word ("a lemon" / "lemon tree")
 *  0   = otherwise
 */
export function matchWeight(guess: string, panelAnswer: string): 0 | 0.5 | 1 {
  const g = normalizeAnswer(guess);
  const p = normalizeAnswer(panelAnswer);
  if (!g || !p) return 0;
  if (g === p) return 1;
  const gPad = ` ${g} `;
  const pPad = ` ${p} `;
  if (g.length >= 3 && pPad.includes(gPad)) return 0.5;
  if (p.length >= 3 && gPad.includes(pPad)) return 0.5;
  const gTokens = new Set(contentTokens(g));
  if (gTokens.size === 0) return 0;
  for (const token of contentTokens(p)) {
    if (gTokens.has(token)) return 0.5;
  }
  return 0;
}

/** Tier bands on the weighted share of the panel that matched. */
export function tierFor(share: number, validity: Validity): RarityTier {
  if (validity === false) return 'invalid';
  if (share <= 0.125) return 'rarest';
  if (share <= 0.3) return 'rare';
  if (share <= 0.55) return 'uncommon';
  return 'ordinary';
}

/** Points for a valid answer: round(100 * (1 - share)), never below 10. Invalid answers score 0. */
export function pointsFor(share: number, validity: Validity): number {
  if (validity === false) return 0;
  const clamped = Math.min(1, Math.max(0, share));
  return Math.max(MIN_VALID_POINTS, Math.round(MAX_POINTS_PER_QUESTION * (1 - clamped)));
}

/** Compare the player's answer with the 24 panellists' answers. */
export function judgePanel(guess: string, panelAnswers: string[], validity: Validity): PanelResult {
  if (validity === false) {
    return {
      // An invalid answer never polls the panel, so there are no dots to show.
      dots: [],
      full: 0,
      half: 0,
      share: 0,
      points: 0,
      tier: 'invalid',
    };
  }
  const dots = panelAnswers.map((answer) => matchWeight(guess, answer));
  const full = dots.filter((d) => d === 1).length;
  const half = dots.filter((d) => d === 0.5).length;
  const shared = Math.min(panelAnswers.length, PANEL_SIZE);
  const share = shared > 0 ? Math.min(1, (full + half * 0.5) / shared) : 0;
  return {
    dots,
    full,
    half,
    share,
    points: pointsFor(share, validity),
    tier: tierFor(share, validity),
  };
}

/** Local screen before any model call. Returns a reason when the answer is refused. */
export function screenAnswer(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Write an answer before handing the card to Madame Odile.';
  if (trimmed.length < MIN_ANSWER_CHARS) return 'That is a little too short to mark. Write at least a word.';
  if (trimmed.length > MAX_ANSWER_CHARS) return `Keep it under ${MAX_ANSWER_CHARS} characters. The card has no room for more.`;
  return null;
}

/** Parse the marker's JSON reply. Returns null when the shape is unusable. */
export function parseMark(value: unknown): Mark | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const raw = record.valid;
  let validity: Validity | null = null;
  if (raw === true || raw === false) validity = raw;
  else if (typeof raw === 'string') {
    const v = raw.trim().toLowerCase();
    if (v === 'true' || v === 'yes' || v === 'valid') validity = true;
    else if (v === 'false' || v === 'no' || v === 'invalid') validity = false;
    else if (v === 'partial' || v === 'partly') validity = 'partial';
  }
  if (validity === null) return null;
  const reason = typeof record.reason === 'string' && record.reason.trim() ? record.reason.trim().slice(0, 260) : '';
  const remark = typeof record.remark === 'string' && record.remark.trim() ? record.remark.trim().slice(0, 200) : '';
  if (!reason) return null;
  return {
    validity,
    reason,
    remark: remark || fallbackRemark(validity),
  };
}

/** Parse the crowd panel's JSON reply: 24 short answers. */
export function parsePanel(value: unknown): string[] | null {
  let list: unknown = null;
  if (Array.isArray(value)) list = value;
  else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.answers)) list = record.answers;
    else if (Array.isArray(record.panel)) list = record.panel;
  }
  if (!Array.isArray(list)) return null;
  const answers = (list as unknown[])
    .map((item) => (typeof item === 'string' ? item.trim().replace(/\s+/g, ' ').slice(0, 80) : ''))
    .filter((item) => item.length > 0);
  if (answers.length < PANEL_SIZE) return null;
  return answers.slice(0, PANEL_SIZE);
}

export function fallbackRemark(validity: Validity): string {
  if (validity === true) return 'Correct, and said in your own words. The room approves.';
  if (validity === 'partial') return 'Half right. The room will allow it, with a raised eyebrow.';
  return 'Not quite right, I am afraid. The room hears you, but the sash stays on the hook.';
}

/** Madame Odile's fixed line on the rarity tier (shown beside the model's remark). */
export function odileTierLine(tier: RarityTier, points: number): string {
  switch (tier) {
    case 'rarest':
      return `Nobody else at the table said that. ${points} points and the sash is yours.`;
    case 'rare':
      return `Only a few around the table thought of that. ${points} points.`;
    case 'uncommon':
      return `A fair answer, though not unheard of. ${points} points.`;
    case 'ordinary':
      return `Half the room said the same. Correct, and comfortably common: ${points} points.`;
    default:
      return 'No points tonight, but the room likes your nerve.';
  }
}

export function tierLabel(tier: RarityTier): string {
  switch (tier) {
    case 'rarest':
      return 'Rarest';
    case 'rare':
      return 'Rare';
    case 'uncommon':
      return 'Uncommon';
    case 'ordinary':
      return 'Ordinary';
    default:
      return 'Not valid';
  }
}

export function tierSquare(tier: RarityTier): string {
  switch (tier) {
    case 'rarest':
      return '◆';
    case 'rare':
      return '◇';
    case 'uncommon':
      return '○';
    case 'ordinary':
      return '□';
    default:
      return '×';
  }
}

export interface ChatLikeMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** The marker's system prompt. Shared by the app and the community marking guide. */
export const MARKER_SYSTEM_PROMPT =
  'You are the marker for The Rarity Room, a nightly trivia parlour. You receive one open question, the marking notes and a player answer. Decide whether the answer is VALID (true), PARTLY right ("partial") or NOT valid (false) against the marking notes. Be generous to correct synonyms, spelling slips and playful phrasing; be firm on answers that miss the question or name no real thing. Then give "reason": one short, kind sentence to the player explaining the mark. Then give "remark": one playful one-line remark from Madame Odile, the host, about the answer itself (never about rarity or points). Reply with a JSON object only: {"valid": true | false | "partial", "reason": "...", "remark": "..."}.';

export function buildMarkMessages(questionPrompt: string, markingNotes: string, answer: string): ChatLikeMessage[] {
  return [
    { role: 'system', content: MARKER_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Question: ${questionPrompt}\nMarking notes: ${markingNotes}\nPlayer answer: ${answer.trim()}\n\nMark the answer.`,
    },
  ];
}

/** The crowd panel's system prompt. Shared by the app and the community marking guide. */
export const PANEL_SYSTEM_PROMPT =
  'You are the crowd panel for The Rarity Room, a trivia game about how common answers are. You receive one open question. Answer it as 24 different ordinary people would on a quick guess: plain, short answers, mostly from the first things that come to mind. Ordinary people often agree, so let some answers repeat exactly. Use lowercase words or short phrases, at most 5 words each. No numbering, no commentary, no proper names of the panellists. Reply with a JSON object only: {"answers": ["...", "... 24 short answers in total ..."]}.';

export function buildPanelMessages(questionPrompt: string): ChatLikeMessage[] {
  return [
    { role: 'system', content: PANEL_SYSTEM_PROMPT },
    { role: 'user', content: `Question: ${questionPrompt}\n\nGive the 24 panellist answers.` },
  ];
}

export type PanelQuestion = Pick<Question, 'id' | 'prompt' | 'markingNotes'> & { panelExamples?: string[] };

/** Deck questions whose marking notes name only one answer, so the panel needs a few ordinary options. */
const FALLBACK_PANEL_EXAMPLES: Record<string, string[]> = {
  s09q2: ['happy birthday', 'twinkle twinkle', 'jingle bells', 'row row row your boat', 'frere jacques', 'amazing grace'],
  s23q1: ['green', 'lime green', 'olive', 'grass green', 'emerald', 'leaf green'],
};

/** FNV-1a hash: a small, stable 32-bit seed for the daily panel. */
function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32: a tiny deterministic PRNG so every browser draws the same panel. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The panel seed comes from the UTC day and the question only, never from the browser or clock. */
export function panelSeed(dateKey: string, question: Pick<PanelQuestion, 'id' | 'prompt'>): number {
  return hashSeed(`${dateKey}|${question.id}|${question.prompt}`);
}

function cleanPanelOption(raw: string): string {
  return raw.toLowerCase().replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim();
}

/** Ordinary answers for a question come from its optional panelExamples or the example list in its marking notes. */
export function extractPanelPool(question: PanelQuestion): string[] {
  const candidates: string[] = [];
  if (Array.isArray(question.panelExamples)) candidates.push(...question.panelExamples);
  for (const match of question.markingNotes.matchAll(/\(([^()]+)\)/g)) {
    const parts = match[1]
      .split(/,|;|\s+or\s+/)
      .map(cleanPanelOption)
      .filter((item) => item.length > 0);
    if (parts.length >= 2) candidates.push(...parts);
  }
  if (candidates.length === 0 && FALLBACK_PANEL_EXAMPLES[question.id]) candidates.push(...FALLBACK_PANEL_EXAMPLES[question.id]);
  if (candidates.length === 0) {
    const firstSentence = question.markingNotes.split(/[.!?]/)[0] ?? '';
    const parts = firstSentence
      .split(/,|\s+or\s+/)
      .map(cleanPanelOption)
      .filter((item) => item.length > 0);
    if (parts.length >= 2) candidates.push(...parts);
  }
  const seen = new Set<string>();
  const pool: string[] = [];
  for (const candidate of candidates) {
    const key = normalizeAnswer(candidate);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    pool.push(cleanPanelOption(candidate));
  }
  return pool.length >= 2 ? pool : ['no idea', 'not sure', 'something else'];
}

/**
 * Build the crowd panel of 24 for one question on one UTC day. Pure and deterministic:
 * the same day and question always give the same answers and counts, so the same reply
 * scores the same for every player. Ordinary answers repeat, with the first examples
 * (the most obvious ones) winning most of the 24 seats.
 */
export function buildPanel(dateKey: string, question: PanelQuestion): string[] {
  const pool = extractPanelPool(question);
  const random = seededRandom(panelSeed(dateKey, question));
  const weights = pool.map((_answer, index) => Math.pow(0.68, index) * (0.35 + random() * 1.3));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const quotas = weights.map((weight) => (weight / totalWeight) * PANEL_SIZE);
  const counts = quotas.map((quota) => Math.floor(quota));
  let remaining = PANEL_SIZE - counts.reduce((sum, count) => sum + count, 0);
  const order = quotas
    .map((quota, index) => ({ index, fraction: quota - Math.floor(quota) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  let cursor = 0;
  while (remaining > 0) {
    counts[order[cursor % order.length].index] += 1;
    remaining -= 1;
    cursor += 1;
  }
  const answers: string[] = [];
  counts.forEach((count, index) => {
    for (let i = 0; i < count; i += 1) answers.push(pool[index]);
  });
  for (let i = answers.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [answers[i], answers[j]] = [answers[j], answers[i]];
  }
  return answers;
}

export function totalOf(records: AnswerRecord[]): number {
  return records.reduce((sum, record) => sum + record.points, 0);
}

export function countSashes(records: AnswerRecord[]): number {
  return records.filter((record) => record.tier === 'rarest').length;
}
