import { describe, expect, it } from 'vitest';
import { shareText } from '../src/results';

describe('spoiler-free result text', () => {
  it('shares a solo time without adding a Discord streak', () => {
    expect(shareText('2026-12-15', 'easy', 61999)).toBe('Pipsqueak · 2026-12-15\n🟩 Easy · 01:01');
  });

  it('keeps the Discord streak even when it is zero', () => {
    expect(shareText('2026-12-15', 'medium', 60000, 0)).toBe(
      'Pipsqueak · 2026-12-15\n🟨🟨 Medium · 01:00\n🔥 0 day streak',
    );
  });
});
