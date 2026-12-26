/**
 * RECOGNISED ANSWERS: SPECIFICATION TEST SUITE
 * Runner: Vitest.  Run: npm test
 *
 * The owner's decision, 2026-12-25: a choice on offer is stored as before, anything
 * else is stored as `Other`, and typed text never reaches the model. Every person,
 * number and address below is invented.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    OTHER_ANSWER, foldAnswer, isRecognisedAnswer, storableAnswer, storableOrUnknown,
    storablePerception, storablePreviousId, looksIdentifying, PERCEPTION_STEPS, STORED_IN_ENGLISH,
} from './recognisedAnswers';
import { parseClinicalData } from './clinicalParse';
import { deriveFormClinicalData } from './formClinicalData';
import { calculateRiskScore } from './scoring';
import { selectCTA } from './ctaRouting';
import { copyFor } from '../data/communityChatCopy';
import { DOMAIN_CONFIG, NO_MODEL_STEPS } from '../data/communityDomains';
import { CHIP_LANGUAGES } from '../data/screeningChips';
import serverChips from '../../functions/communityChips.cjs';
import server from '../../functions/communityAck.js';

const chipsOf = (lang, step) => copyFor(lang).quickReplies[step] || [];
const STORED_STEPS = ['ethnicity', 'housing_type', ...Object.values(PERCEPTION_STEPS)];

const TYPED = [
    'My name is Tan Example and I live at Block 1',
    'S1234567D',
    'call me at 9123 4567',
    'someone@example.com',
    'saya tinggal dengan anak saya',
    '我住在女儿家',
    'என் மகளுடன் வசிக்கிறேன்',
];

describe('a choice on offer is stored exactly as it was before', () => {
    CHIP_LANGUAGES.forEach((lang) => STORED_STEPS.filter((step) => !STORED_IN_ENGLISH.includes(step)).forEach((step) => {
        it(`${lang} · ${step}`, () => {
            const chips = chipsOf(lang, step);
            expect(chips.length).toBeGreaterThan(0);
            chips.forEach((chip) => expect(storableAnswer(step, chip)).toBe(chip));
        });
    }));

    it('recognises a choice typed by hand, whatever its case, spacing or dash', () => {
        expect(storableAnswer('housing_type', '  hdb 1–2   room ')).toBe('HDB 1-2 Room');
        expect(storableAnswer('ethnicity', 'malay')).toBe('Malay');
    });

    it('recognises the values only the form stores', () => {
        ['More than adequate', 'Adequate', 'Inadequate'].forEach((v) => expect(storableAnswer('income_adequacy', v)).toBe(v));
        ['1', '2', '3', '4', '5'].forEach((v) => expect(storableAnswer('care_comfort', v)).toBe(v));
    });

    it('leaves a yes/no, an unanswered question and an empty box alone', () => {
        [true, false, null, undefined, ''].forEach((v) => expect(storableAnswer('services_aware', v)).toBe(v));
    });
});

describe('"one thing to change" is nine set choices, stored in English', () => {
    const ENGLISH = [
        'Lower cost', 'Services closer to home', 'Shorter waiting times', 'More evening and weekend hours',
        'Clearer information on what is available', 'More help in my language',
        'More exercise and health activities', 'Other', 'Nothing to change',
    ];

    it.each(CHIP_LANGUAGES)('%s offers nine different choices, each stored as its English one', (lang) => {
        const chips = chipsOf(lang, 'one_change');
        expect(new Set(chips).size).toBe(9);
        expect(chips.map((chip) => storableAnswer('one_change', chip))).toEqual(ENGLISH);
        // The last check before a write runs on the stored value and must not change it.
        expect(ENGLISH.map((chip) => storableAnswer('one_change', chip))).toEqual(ENGLISH);
    });

    it('is stored in English by the chat, whatever the language', () => {
        CHIP_LANGUAGES.forEach((lang) => {
            const record = parseClinicalData({ one_change: chipsOf(lang, 'one_change')[2] });
            expect(record.perception.improve).toBe('Shorter waiting times');
        });
    });

    it('changes no score and no route', () => {
        const base = { pavs_days: '0 days', pavs_mins: 'Less than 20 mins', demographics: 'Female', age_years: '45' };
        const without = parseClinicalData(base);
        ENGLISH.forEach((choice) => {
            const chosen = parseClinicalData({ ...base, one_change: choice });
            expect(calculateRiskScore(chosen)).toBe(calculateRiskScore(without));
            expect(selectCTA(chosen).tier).toBe(selectCTA(without).tier);
        });
    });

    it('is not sent to the AI, even when tapped', () => {
        expect(NO_MODEL_STEPS).toContain('one_change');
        expect(server.validateAckRequest({ domain: 'one_change', answer: 'Lower cost' }).forModel).toBe(false);
    });
});

describe('anything else is stored as Other', () => {
    it.each(STORED_STEPS)('%s keeps none of the typed words', (step) => {
        TYPED.forEach((text) => expect(storableAnswer(step, text)).toBe(OTHER_ANSWER));
    });

    it('a choice with a name added to it is not the choice', () => {
        expect(storableAnswer('ethnicity', 'Malay, Tan Example')).toBe(OTHER_ANSWER);
    });

    it('a list drops what it does not know, because the rule refuses Other in a list', () => {
        expect(storableAnswer('barriers', ['Too expensive', 'S1234567D'])).toEqual(['Too expensive']);
    });

    it('"not given" stays Unknown', () => {
        [undefined, null, '', ' ', 'Unknown', 7].forEach((v) => expect(storableOrUnknown('ethnicity', v)).toBe('Unknown'));
    });

    it('drops a perception field nobody has listed', () => {
        expect(storablePerception({ improve: 'S1234567D', newField: 'x' })).toEqual({ improve: OTHER_ANSWER });
    });
});

describe('the previous assessment ID', () => {
    it('keeps an ID in the shape NEXUS mints, alone or in a sentence', () => {
        expect(storablePreviousId('NX-AB12CD34E')).toBe('NX-AB12CD34E');
        expect(storablePreviousId(' nx-ab12cd ')).toBe('NX-AB12CD');
        expect(storablePreviousId('my ID is NX–AB12CD34E.')).toBe('NX-AB12CD34E');
    });

    it.each([
        'S1234567D', 'NX-S1234567D', '91234567', 'NX-91234567', 'Tan Example', 'NX-', 'NX-ABC',
        'NX-ABCDEFGHIJKLMNOP', '', '   ', null, undefined, 42,
    ])('does not keep %s', (value) => expect(storablePreviousId(value)).toBeNull());

    it('every "no previous ID" choice is no ID', () => {
        CHIP_LANGUAGES.forEach((lang) => chipsOf(lang, 'previous_id')
            .forEach((chip) => expect(storablePreviousId(chip)).toBeNull()));
    });

    it('accepts what the app itself mints', () => {
        const source = readFileSync(join(process.cwd(), 'src/utils/assessmentSession.js'), 'utf8');
        expect(source).toContain('`NX-${Math.random().toString(36).slice(2, 11).toUpperCase()}`');
        expect(storablePreviousId('NX-K3J9X0QWZ')).toBe('NX-K3J9X0QWZ');
    });
});

describe('⚠️ the flags still read the person\'s own words', () => {
    it('a typed housing answer raises the flag and is stored as Other', () => {
        const out = parseClinicalData({ housing_type: 'I rent a 1-2 room HDB, S1234567D' });
        expect(out.sdohHousing).toBe(true);
        expect(out.housingType).toBe(OTHER_ANSWER);
    });

    it('typed barriers, income and symptoms score and route as the choices do', () => {
        const base = { pavs_days: '0 days', pavs_mins: 'Less than 20 mins', demographics: 'Female', age_years: '67' };
        const typed = parseClinicalData({ ...base, barriers: 'it is too expensive for me, Tan Example', medical: 'chest pain when I climb stairs' });
        const tapped = parseClinicalData({ ...base, barriers: 'Too expensive', medical: 'Dizziness or chest pain when active' });
        expect(typed.sdohFinancial).toBe(true);
        expect(typed.symptomFlag).toBe(true);
        expect(calculateRiskScore(typed)).toBe(calculateRiskScore(tapped));
        expect(selectCTA(typed).tier).toBe(selectCTA(tapped).tier);
        expect(typed.perception.barriers).toBe(OTHER_ANSWER);
    });
});

describe('nothing typed survives in either pathway\'s record', () => {
    const secrets = ['Tan Example', 'S1234567D', '91234567'];
    const secret = secrets.join(' ');

    it('the chat', () => {
        const raw = Object.fromEntries(DOMAIN_CONFIG.map(({ key }) => [key, secret]));
        const record = JSON.stringify(parseClinicalData(raw));
        secrets.forEach((s) => expect(record).not.toContain(s));
    });

    it('the form', () => {
        const record = JSON.stringify(deriveFormClinicalData({
            race: secret, housing: secret, previousId: secret, social: secret, wellbeing: secret,
        }));
        secrets.forEach((s) => expect(record).not.toContain(s));
    });

    it('the form passes its opinion answers through storablePerception', () => {
        const source = readFileSync(join(process.cwd(), 'src/components/ConventionalForm.jsx'), 'utf8');
        expect(source).toMatch(/perception: storablePerception\(\{/);
    });
});

describe('the last check spots an identifier in a field nobody listed', () => {
    it.each(['S1234567D', 'ring 9123 4567', '+65 6123-4567', 'someone@example.com'])('%s', (text) => {
        expect(looksIdentifying(text)).toBe(true);
    });
    it.each(['COMMUNITY', 'aura_triage_complete_v2', '60+', 'click_active_health', '182', 'HDB 1-2 Room'])('not %s', (text) => {
        expect(looksIdentifying(text)).toBe(false);
    });
});

describe('the server recognises the same choices as the chat', () => {
    const modelSteps = DOMAIN_CONFIG.map((s) => s.key).filter((key) => !NO_MODEL_STEPS.includes(key));

    it('lists exactly the questions whose answer may reach the model', () => {
        expect(Object.keys(serverChips).sort()).toEqual([...modelSteps].sort());
    });

    it.each(modelSteps)('%s has the same choices in all four languages', (step) => {
        const client = [...new Set(CHIP_LANGUAGES.flatMap((lang) => chipsOf(lang, step)))];
        expect([...serverChips[step]].sort()).toEqual(client.sort());
    });

    it('folds text the same way', () => {
        ['  HDB 1–2   Room ', 'MALAY', '每周 3 天以上', 'வாரத்தில் 3+ நாட்கள்', '', null, undefined]
            .forEach((text) => expect(server.foldAnswer(text)).toBe(foldAnswer(text)));
    });

    it('a typed answer is accepted and not sent; a choice is sent', () => {
        TYPED.forEach((answer) => {
            const checked = server.validateAckRequest({ domain: 'barriers', answer });
            expect(checked.ok).toBe(true);
            expect(checked.forModel).toBe(false);
        });
        expect(server.validateAckRequest({ domain: 'barriers', answer: 'Too expensive' }).forModel).toBe(true);
    });

    it('a step that never goes to the model is not sent even when a choice is tapped', () => {
        expect(server.validateAckRequest({ domain: 'previous_id', answer: 'No previous ID' }).forModel).toBe(false);
        expect(server.validateAckRequest({ domain: 'postal_code', answer: '520123' }).forModel).toBe(false);
    });

    it('the endpoint and the chat both make that check', () => {
        const read = (p) => readFileSync(join(process.cwd(), p), 'utf8');
        expect(read('functions/index.js')).toContain("if (!checked.forModel) return { text: '' };");
        expect(read('src/components/AuraChat.jsx')).toContain('|| !isRecognisedAnswer(stepKey, text)) return;');
        expect(isRecognisedAnswer('barriers', 'Too expensive')).toBe(true);
    });
});
