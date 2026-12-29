import { describe, expect, it } from 'vitest';
import { buildSpecimenRecords, SPECIMEN } from '../data/specimen';
import { deck } from './deck';
import { shareGrid, finalLine } from './share';
import {
  PANEL_SIZE,
  buildMarkMessages,
  buildPanel,
  buildPanelMessages,
  countSashes,
  extractPanelPool,
  judgePanel,
  matchWeight,
  normalizeAnswer,
  odileTierLine,
  parseMark,
  panelSeed,
  parsePanel,
  pointsFor,
  screenAnswer,
  tierFor,
  tierLabel,
  tierSquare,
  totalOf,
} from './game';

import { loadSitting, memoryStore, saveSitting } from './storage';
import type { SittingState } from './types';

function panel24(seed: string, overrides: Record<string, number>): string[] {
  const out: string[] = [];
  for (const [answer, count] of Object.entries(overrides)) {
    for (let i = 0; i < count; i += 1) out.push(answer);
  }
  let i = 0;
  while (out.length < PANEL_SIZE) {
    out.push(`${seed}${i}`);
    i += 1;
  }
  return out.slice(0, PANEL_SIZE);
}

describe('normalizeAnswer', () => {
  it('lowercases, removes punctuation and leading articles', () => {
    expect(normalizeAnswer('  A Pocket-Watch! ')).toBe('pocket watch');
    expect(normalizeAnswer('The The Kettle')).toBe('kettle');
    expect(normalizeAnswer("A sailor's knot")).toBe('sailors knot');
  });
  it('strips diacritics and collapses whitespace', () => {
    expect(normalizeAnswer('Café   au   lait')).toBe('cafe au lait');
    expect(normalizeAnswer('  ')).toBe('');
  });
});

describe('matchWeight', () => {
  it('counts exact normalized answers as full matches', () => {
    expect(matchWeight('A dog', 'dog!')).toBe(1);
    expect(matchWeight('hammer', 'Hammer')).toBe(1);
  });
  it('counts a whole-word phrase inside a longer answer as a partial match', () => {
    expect(matchWeight('watch', 'a pocket watch')).toBe(0.5);
    expect(matchWeight('pocket watch', 'watch')).toBe(0.5);
  });
  it('does not match a word fragment', () => {
    expect(matchWeight('cat', 'catalogue')).toBe(0);
  });
  it('counts a shared content word as half a match', () => {
    expect(matchWeight('porridge with honey', 'porridge')).toBe(0.5);
    expect(matchWeight('lemon', 'lemon tree')).toBe(0.5);
  });
  it('counts unrelated answers as zero', () => {
    expect(matchWeight('hammer', 'saw')).toBe(0);
    expect(matchWeight('', 'hammer')).toBe(0);
  });
});

describe('scoring', () => {
  it('scores a rarest answer with a full 100', () => {
    const panel = panel24('filler', { hammer: 0 });
    const judged = judgePanel('pressed violet', panel, true);
    expect(judged.share).toBe(0);
    expect(judged.points).toBe(100);
    expect(judged.tier).toBe('rarest');
  });
  it('halves partial panellist matches', () => {
    const panel = panel24('filler', { porridge: 16 });
    const judged = judgePanel('porridge with honey', panel, true);
    expect(judged.half).toBe(16);
    expect(judged.full).toBe(0);
    expect(judged.share).toBeCloseTo(8 / 24, 6);
    expect(judged.points).toBe(67);
    expect(judged.tier).toBe('uncommon');
  });
  it('counts 24 dots and marks matches', () => {
    const panel = panel24('filler', { hammer: 14, saw: 4 });
    const judged = judgePanel('hammer', panel, true);
    expect(judged.dots).toHaveLength(24);
    expect(judged.full).toBe(14);
    expect(judged.tier).toBe('ordinary');
    expect(judged.points).toBe(42);
  });
  it('scores invalid answers 0 with all dots empty', () => {
    const judged = judgePanel('bicycle', panel24('filler', { apple: 9 }), false);
    expect(judged.points).toBe(0);
    expect(judged.tier).toBe('invalid');
    expect(judged.dots).toEqual([]);
    expect(judged.full + judged.half).toBe(0);
  });
  it('tier bands follow the documented thresholds', () => {
    expect(tierFor(0.125, true)).toBe('rarest');
    expect(tierFor(0.126, true)).toBe('rare');
    expect(tierFor(0.3, true)).toBe('rare');
    expect(tierFor(0.31, true)).toBe('uncommon');
    expect(tierFor(0.55, true)).toBe('uncommon');
    expect(tierFor(0.56, true)).toBe('ordinary');
    expect(tierFor(0.1, 'partial')).toBe('rarest');
    expect(tierFor(0, false)).toBe('invalid');
  });
  it('points never drop below 10 for a valid answer and are 0 when invalid', () => {
    expect(pointsFor(1, true)).toBe(10);
    expect(pointsFor(0.99, 'partial')).toBe(10);
    expect(pointsFor(0, true)).toBe(100);
    expect(pointsFor(0, false)).toBe(0);
    expect(pointsFor(2, true)).toBe(10);
  });
  it('tier labels and share squares are stable', () => {
    expect(tierLabel('rarest')).toBe('Rarest');
    expect(tierLabel('invalid')).toBe('Not valid');
    expect(tierSquare('rarest')).toBe('◆');
    expect(tierSquare('rare')).toBe('◇');
    expect(tierSquare('uncommon')).toBe('○');
    expect(tierSquare('ordinary')).toBe('□');
    expect(tierSquare('invalid')).toBe('×');
  });
});

describe('screenAnswer', () => {
  it('refuses empty, too short and too long answers locally', () => {
    expect(screenAnswer('')).toMatch(/Write an answer/);
    expect(screenAnswer('a')).toMatch(/too short/);
    expect(screenAnswer('x'.repeat(141))).toMatch(/under 140/);
    expect(screenAnswer('a pocket watch')).toBeNull();
  });
});

describe('parseMark', () => {
  it('accepts booleans and string forms', () => {
    expect(parseMark({ valid: true, reason: 'Yes.', remark: 'Good.' })).toEqual({ validity: true, reason: 'Yes.', remark: 'Good.' });
    expect(parseMark({ valid: 'partial', reason: 'Half.', remark: 'Hm.' })?.validity).toBe('partial');
    expect(parseMark({ valid: 'false', reason: 'No.' })?.validity).toBe(false);
  });
  it('supplies a fallback remark and rejects broken shapes', () => {
    const mark = parseMark({ valid: true, reason: 'Correct.' });
    expect(mark?.remark).toContain('Correct');
    expect(parseMark({ valid: 'maybe', reason: 'x' })).toBeNull();
    expect(parseMark({ valid: true })).toBeNull();
    expect(parseMark(null)).toBeNull();
    expect(parseMark({ valid: true, reason: 'x'.repeat(400) })?.reason.length).toBe(260);
  });
});

describe('parsePanel', () => {
  it('accepts 24 answers from {answers} or an array', () => {
    const answers = Array.from({ length: 24 }, (_, i) => `answer ${i}`);
    expect(parsePanel({ answers })).toEqual(answers);
    expect(parsePanel(answers)).toEqual(answers);
    expect(parsePanel({ answers: [...answers, 'extra'] })).toHaveLength(24);
  });
  it('rejects panels shorter than 24 after cleaning', () => {
    const answers = Array.from({ length: 23 }, (_, i) => `a${i}`);
    expect(parsePanel({ answers })).toBeNull();
    expect(parsePanel({ answers: [...answers, '   '] })).toBeNull();
    expect(parsePanel({ nope: 'x' })).toBeNull();
  });
});

describe('prompt builders', () => {
  it('mark prompt carries the question, notes and answer', () => {
    const messages = buildMarkMessages('Name a tool.', 'Any hand tool.', ' hammer ');
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('JSON object only');
    expect(messages[0].content).toContain('"valid"');
    expect(messages[1].content).toContain('Question: Name a tool.');
    expect(messages[1].content).toContain('Marking notes: Any hand tool.');
    expect(messages[1].content).toContain('Player answer: hammer');
  });
  it('panel prompt asks for 24 answers', () => {
    const messages = buildPanelMessages('Name a tool.');
    expect(messages[0].content).toContain('24');
    expect(messages[0].content).toContain('"answers"');
    expect(messages[1].content).toContain('Question: Name a tool.');
  });
});

describe('daily deterministic crowd panel', () => {
  const question = deck.sittings[0].questions[0];
  const otherQuestion = deck.sittings[0].questions[1];

  it('gives the same panel and score for the same question on the same day', () => {
    const first = buildPanel('2026-12-23', question);
    const second = buildPanel('2026-12-23', question);
    expect(first).toHaveLength(PANEL_SIZE);
    expect(first).toEqual(second);
    const firstJudged = judgePanel('watch', first, true);
    const secondJudged = judgePanel('watch', second, true);
    expect(firstJudged).toEqual(secondJudged);
    expect(firstJudged.dots).toHaveLength(PANEL_SIZE);
  });

  it('gives a different panel for a different day, with a different seed', () => {
    expect(panelSeed('2026-12-23', question)).not.toBe(panelSeed('2026-12-24', question));
    expect(buildPanel('2026-12-23', question)).not.toEqual(buildPanel('2026-12-24', question));
  });

  it('gives a different panel for a different question on the same day', () => {
    expect(panelSeed('2026-12-23', question)).not.toBe(panelSeed('2026-12-23', otherQuestion));
    expect(buildPanel('2026-12-23', question)).not.toEqual(buildPanel('2026-12-23', otherQuestion));
  });

  it('seeds the panel from the day and question, never from the browser or clock', () => {
    const before = buildPanel('2026-12-23', question);
    const realRandom = Math.random;
    Math.random = () => 0.123456;
    try {
      expect(buildPanel('2026-12-23', question)).toEqual(before);
    } finally {
      Math.random = realRandom;
    }
    expect(panelSeed('2026-12-23', question)).toBe(panelSeed('2026-12-23', question));
  });

  it('keeps every deck question panel-ready with 24 ordinary answers', () => {
    for (const sitting of deck.sittings) {
      for (const item of sitting.questions) {
        expect(extractPanelPool(item).length).toBeGreaterThanOrEqual(2);
        expect(buildPanel('2026-12-23', item)).toHaveLength(PANEL_SIZE);
      }
    }
  });

  it('keeps the same panel and score after a reload with a saved sitting', () => {
    const store = memoryStore();
    const panel = buildPanel('2026-12-23', question);
    const judged = judgePanel('watch', panel, true);
    const record = { ...buildSpecimenRecords()[0], questionId: question.id, answer: 'watch', panel, dots: judged.dots, share: judged.share, points: judged.points, tier: judged.tier };
    const state: SittingState = { dateKey: '2026-12-23', sittingId: 'sitting-01', step: 1, records: [record], startedAt: 1 };
    saveSitting(store, state);
    const restored = loadSitting(store, '2026-12-23');
    expect(restored?.records[0].panel).toEqual(panel);
    expect(restored?.records[0].points).toBe(judged.points);
    expect(buildPanel('2026-12-23', question)).toEqual(restored?.records[0].panel);
    expect(judgePanel('watch', buildPanel('2026-12-23', question), true).points).toBe(restored?.records[0].points);
  });
});

describe('hand-written specimen', () => {
  const records = buildSpecimenRecords();
  it('has five items with panels of 24', () => {
    expect(records).toHaveLength(5);
    expect(SPECIMEN.every((item) => item.panel.length === 24)).toBe(true);
  });
  it('walks all five rarity tiers and totals 292', () => {
    expect(records.map((r) => r.tier)).toEqual(['rarest', 'rare', 'uncommon', 'ordinary', 'invalid']);
    expect(records.map((r) => r.points)).toEqual([100, 83, 67, 42, 0]);
    expect(totalOf(records)).toBe(292);
    expect(countSashes(records)).toBe(1);
  });
  it('share grid lists one square per answer and the total', () => {
    const grid = shareGrid('2026-12-23', records, true);
    expect(grid).toContain('The Rarity Room (specimen) · 23 Dec 2026');
    expect(grid).toContain('◆◇○□× 292/500');
    expect(grid).toContain('◆ rarest');
  });
  it('tier lines and final line return short sentences', () => {
    expect(odileTierLine('rarest', 100)).toContain('100 points');
    expect(odileTierLine('invalid', 0)).toContain('No points');
    expect(finalLine(450, 4)).toContain('sash');
    expect(finalLine(50, 0)).toContain('hook');
  });
});
