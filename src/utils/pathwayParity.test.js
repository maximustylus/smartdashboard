/**
 * ==============================================================================
 * TWO FRONT DOORS, ONE SCREENING — the answers must mean the same thing
 * ==============================================================================
 * Runner: Vitest.  Run: npm test
 *
 * `/individuals/*` can be completed as a chat or as a form. They are separate
 * components with separate copy, separate answer shapes and separate derivation
 * modules (`clinicalParse.js` and `formClinicalData.js`). Nothing structural
 * stops them drifting, and by v2.14.1 they had, in three ways at once:
 *
 *   housing type       six options in the chat, three in the form, so the same
 *                      resident stored a different `housingType` depending on
 *                      which door they used
 *   income adequacy    asked by the form ONLY, and it feeds `sdohFinancial`, so
 *                      a resident whose income did not cover the month was
 *                      flagged for financial strain through one door and not
 *                      the other. This one changed the result.
 *   perception block   five questions asked by the form ONLY, so the rollup
 *                      silently represented form respondents alone
 *
 * ⚠️ THE CHAT STORES CHIP TEXT, THE FORM STORES AN ENGLISH `value`. That is the
 *    root of it: the form can compare against one string whatever language it is
 *    displaying, and the chat cannot, because what it saves is the words the
 *    resident actually tapped. Every chat-side flag therefore needs a matcher
 *    that covers four languages, and `CP26` is what happens when one does not.
 */

import { describe, it, expect } from 'vitest';
import { parseClinicalData } from './clinicalParse';
import { deriveFormClinicalData } from './formClinicalData';
import { copyFor } from '../data/communityChatCopy';
import { PERCEPTION_COPY } from '../data/perceptionCopy';
import { DOMAIN_CONFIG } from '../data/communityDomains';
import { isStepAvailable } from './chatSteps';

const LANGS = ['en', 'ms', 'zh', 'ta'];

describe('income adequacy flags financial strain in both pathways', () => {
    it.each(LANGS)('%s: the negative chip sets sdohFinancial in the chat', (lang) => {
        const chips = PERCEPTION_COPY[lang].incomeChips;
        const notEnough = chips[chips.length - 1];
        const parsed = parseClinicalData({
            barriers: copyFor(lang).quickReplies.barriers.slice(-1)[0], // "no barriers"
            income_adequacy: notEnough,
        });
        expect(parsed.sdohFinancial, `${lang}: "${notEnough}" did not flag`).toBe(true);
    });

    it.each(LANGS)('%s: neither adequate chip sets it', (lang) => {
        /*
          ⚠️ THE ENGLISH PAIR IS THE TRAP AND IT IS WHY THE MATCH IS ON THE
             NEGATION. "Adequate, just enough" and "Not adequate" share the word
             "adequate", so any matcher keyed on the noun flags the resident who
             said they were fine.
        */
        PERCEPTION_COPY[lang].incomeChips.slice(0, -1).forEach((chip) => {
            const parsed = parseClinicalData({
                barriers: copyFor(lang).quickReplies.barriers.slice(-1)[0],
                income_adequacy: chip,
            });
            expect(parsed.sdohFinancial, `${lang}: "${chip}" must not flag`).toBe(false);
        });
    });

    it('agrees with the form for the same person', () => {
        const chat = parseClinicalData({
            barriers: 'No barriers for me',
            income_adequacy: 'Not adequate',
        });
        const form = deriveFormClinicalData({
            barriers: ['No barriers for me'],
            incomeAdequacy: 'Inadequate',
        });
        expect(chat.sdohFinancial).toBe(true);
        expect(form.sdohFinancial).toBe(true);
    });

    it('still leaves it unset when the question was never reached', () => {
        // Somebody who abandons before the question must not be flagged BY the
        // absence of an answer, which is the other way this kind of check fails.
        expect(parseClinicalData({ barriers: 'No barriers for me' }).sdohFinancial).toBe(false);
    });
});

describe('housing type offers the same answers in both pathways', () => {
    it.each(LANGS)('%s: the 1-2 room option flags in the chat', (lang) => {
        const chips = copyFor(lang).quickReplies.housing_type;
        expect(parseClinicalData({ housing_type: chips[0] }).sdohHousing).toBe(true);
    });

    it('agrees with the form for a 4-room resident, which the form could not express', () => {
        const chat = parseClinicalData({ housing_type: 'HDB 4 Room' });
        const form = deriveFormClinicalData({ housing: 'HDB 4 Room' });
        expect(chat.housingType).toBe('HDB 4 Room');
        expect(form.housingType).toBe('HDB 4 Room');
        expect(chat.sdohHousing).toBe(false);
        expect(form.sdohHousing).toBe(false);
    });
});

describe('the perception block is carried by both pathways, and scored by neither', () => {
    const answered = {
        services_aware: 'Yes, I have heard of them',
        ever_referred: 'No, never',
        service_rating: 'About the same',
        care_comfort: '4',
        one_change: 'More evening sessions',
        income_adequacy: 'Adequate, just enough',
        barriers: 'No barriers for me',
    };

    it('reaches the record in the same shape the form uses', () => {
        const { perception } = parseClinicalData(answered);
        expect(perception).toMatchObject({
            aware: 'Yes, I have heard of them',
            referred: 'No, never',
            rating: 'About the same',
            trust: '4',
            // Typed, so the words are not kept (owner, 2026-12-25).
            improve: 'Other',
        });
    });

    it('is null per field rather than absent when the questions were not reached', () => {
        const { perception } = parseClinicalData({});
        expect(perception).toEqual({
            aware: null, referred: null, rating: null, trust: null,
            barriers: null, improve: null, incomeAdequacy: null,
        });
    });

    it('changes no score and no flag', () => {
        /*
          ⚠️ THE POINT OF THIS ONE. Five questions were added to a live screening
             flow. If any of them ever starts moving a risk score, it does so
             here first, loudly, rather than in production.
        */
        const withOut = parseClinicalData({ barriers: 'No barriers for me' });
        const withIn = parseClinicalData(answered);
        const scored = (r) => ({
            sdohFinancial: r.sdohFinancial, sdohSocial: r.sdohSocial,
            sdohPsychological: r.sdohPsychological, sdohFoodInsecure: r.sdohFoodInsecure,
            sdohHousing: r.sdohHousing, caregiverStrain: r.caregiverStrain,
            medFlag: r.medFlag, symptomFlag: r.symptomFlag,
            pavsScore: r.pavsScore, fallsRisk: r.fallsRisk,
        });
        expect(scored(withIn)).toEqual(scored(withOut));
    });
});

describe('service_rating is not asked of somebody with nothing to rate', () => {
    /*
      The gate lives in `DOMAIN_CONFIG` and reads two earlier answers. It is
      exercised here with each language's OWN chips, because a gate written
      against the English "No" is `CP26` again: it silently stops applying the
      moment somebody switches language.
    */
    const stepIndex = DOMAIN_CONFIG.findIndex((s) => s.key === 'service_rating');

    it.each(LANGS)('%s: skipped when both earlier answers were the negative chip', (lang) => {
        const { quickReplies, prompts } = copyFor(lang);
        const data = {
            services_aware: quickReplies.services_aware[1],
            ever_referred: quickReplies.ever_referred[1],
        };
        expect(isStepAvailable(DOMAIN_CONFIG, stepIndex, prompts, data)).toBe(false);
    });

    it.each(LANGS)('%s: asked when either earlier answer was the positive chip', (lang) => {
        const { quickReplies, prompts } = copyFor(lang);
        expect(isStepAvailable(DOMAIN_CONFIG, stepIndex, prompts, {
            services_aware: quickReplies.services_aware[0],
            ever_referred: quickReplies.ever_referred[1],
        })).toBe(true);
        expect(isStepAvailable(DOMAIN_CONFIG, stepIndex, prompts, {
            services_aware: quickReplies.services_aware[1],
            ever_referred: quickReplies.ever_referred[0],
        })).toBe(true);
    });

    it('is asked when the earlier answers are simply absent', () => {
        // Nothing answered is not "no". A resident who typed something the chips
        // do not cover must still be asked rather than silently skipped.
        const { prompts } = copyFor('en');
        expect(isStepAvailable(DOMAIN_CONFIG, stepIndex, prompts, {})).toBe(true);
    });
});

describe('the social support chips mean the same thing in every language', () => {
    /*
      ⚠️ FOUND BY THE OWNER'S MALAY REVIEW, 2026-09-17. The third chip, "I mostly
         manage on my own", flagged social isolation in English because the
         matcher knew "on my own". The Malay chip still contained the English word
         "mostly", untranslated, and none of the Malay, Chinese or Tamil chips
         contained a word the matcher knew, so in three languages that answer was
         never flagged. The fourth chip ("quite isolated") did flag everywhere.
    */
    it.each(LANGS)('%s: the two lonelier chips flag, the two supported chips do not', (lang) => {
        const chips = copyFor(lang).quickReplies.social;
        expect(chips).toHaveLength(4);
        expect(parseClinicalData({ social: chips[0] }).sdohSocial, `${lang} chip 1 "${chips[0]}"`).toBe(false);
        expect(parseClinicalData({ social: chips[1] }).sdohSocial, `${lang} chip 2 "${chips[1]}"`).toBe(false);
        expect(parseClinicalData({ social: chips[2] }).sdohSocial, `${lang} chip 3 "${chips[2]}"`).toBe(true);
        expect(parseClinicalData({ social: chips[3] }).sdohSocial, `${lang} chip 4 "${chips[3]}"`).toBe(true);
    });

    it('carries no untranslated English word in the Malay chips', () => {
        copyFor('ms').quickReplies.social.forEach((chip) => {
            expect(chip, chip).not.toMatch(/\b(mostly|manage|own|people|feel)\b/i);
        });
    });
});
