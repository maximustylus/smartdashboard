/**
 * The long grant brief is general: it knows no funder's dates or rules, and says so.
 * Run: npx vitest run src/config/personas.test.js
 */
import { describe, it, expect } from 'vitest';
import { HUGE_GRANT_PROMPT } from './personas';

describe('HUGE_GRANT_PROMPT', () => {
    it('writes for clinical and health-services research in general', () => {
        expect(HUGE_GRANT_PROMPT).toMatch(/for clinical and health-services research/);
    });

    it('asks for the funder\'s rules and dates instead of stating them', () => {
        expect(HUGE_GRANT_PROMPT).toMatch(/You do not know any funder's opening dates, closing dates or funding rules/);
        expect(HUGE_GRANT_PROMPT).toMatch(/Never state one from memory/);
        expect(HUGE_GRANT_PROMPT).toMatch(/check against the funder's current guidelines/);
    });

    it('keeps the general grant-writing guidance', () => {
        expect(HUGE_GRANT_PROMPT.match(/^### \d\. /gm)).toHaveLength(6);
        expect(HUGE_GRANT_PROMPT).toMatch(/BACKWARD SCHEDULING/);
        expect(HUGE_GRANT_PROMPT).toMatch(/Technical Challenges & Contingency Plans/);
        expect(HUGE_GRANT_PROMPT).toMatch(/Amount \(\[Currency\]\)/);
    });
});
