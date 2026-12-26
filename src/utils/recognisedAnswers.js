/**
 * ==============================================================================
 * RECOGNISED ANSWERS: what a resident TYPES is read, never kept
 * ==============================================================================
 *
 * The owner's decision, 2026-12-25 ("Save recognised choices"). The privacy notice
 * says the portal does not collect a name, an NRIC or contact details, and every
 * text box in it was a way to give us one: a typed answer went into the record word
 * for word, and to Gemini. Now:
 *
 *   · an answer that IS one of the choices on offer, tapped or typed, in any of the
 *     four languages, is stored exactly as before;
 *   · anything else is stored as `Other`, and is not sent to the model;
 *   · a previous assessment ID is stored only when it has the shape NEXUS mints.
 *
 * ⚠️ THIS RUNS AFTER SCORING, NOT BEFORE. The parsers read the person's own words
 *    ("I live in a 1-2 room HDB", "chest pain sometimes") to set the flags, and must
 *    go on doing so: replacing the text first would cost somebody a safety flag to
 *    protect a record. Only what is KEPT goes through here.
 *
 * The choices are read from the chat's own chips, so a reworded chip is recognised
 * the day it changes. `functions/communityChips.cjs` is the server's copy, held to
 * this one by `recognisedAnswers.test.js`.
 */
import { copyFor } from '../data/communityChatCopy';
import { CHIP_LANGUAGES } from '../data/screeningChips';
import { containsNric } from './nric';

/** What is stored in place of anything that is not a choice on offer. */
export const OTHER_ANSWER = 'Other';

/**
 * Values the FORM stores that are not also a chat chip. Its income options are
 * shorter than the chat's, and its comfort scale is a bare number.
 */
const FORM_ONLY = Object.freeze({
    income_adequacy: ['More than adequate', 'Adequate', 'Inadequate'],
    care_comfort: ['1', '2', '3', '4', '5'],
});

/** One spelling per answer: case, spacing and the several dashes do not matter. */
export const foldAnswer = (value) => String(value ?? '')
    .normalize('NFC')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const COPIES = CHIP_LANGUAGES.map((lang) => copyFor(lang).quickReplies);

/**
 * Questions whose choice is stored in ENGLISH whichever language it was tapped in, so
 * one answer counts as one (the owner's decision, 2026-12-26). Choice `n` must mean the
 * same in every language.
 */
export const STORED_IN_ENGLISH = Object.freeze(['one_change']);

/** step key → (folded text → the choice as stored). Built once per step. */
const tables = new Map();
const tableFor = (step) => {
    if (!tables.has(step)) {
        const table = new Map();
        const english = COPIES[CHIP_LANGUAGES.indexOf('en')][step] || [];
        const inEnglish = STORED_IN_ENGLISH.includes(step);
        [
            ...COPIES.flatMap((chips) => (chips[step] || []).map((choice, i) => [choice, inEnglish ? english[i] : choice])),
            ...(FORM_ONLY[step] || []).map((choice) => [choice, choice]),
        ]
            .forEach(([choice, stored]) => {
                // The choice as written comes first, so two languages that differ only
                // in a capital or a dash each keep their own wording.
                table.set(choice, stored);
                const key = foldAnswer(choice);
                if (!table.has(key)) table.set(key, stored);
            });
        tables.set(step, table);
    }
    return tables.get(step);
};

/** Whether this text is one of the choices offered for this question, in any language. */
export const isRecognisedAnswer = (step, text) =>
    typeof text === 'string' && tableFor(step).has(foldAnswer(text));

/**
 * The form of an answer that may be stored: the choice itself, or `Other`.
 *
 * Absent stays absent, and a yes/no from the form stays a yes/no. A LIST keeps its
 * recognised entries and drops the rest, because `firestore.rules` accepts only the
 * six known barriers in a list and would refuse the whole record over an `Other`.
 */
export const storableAnswer = (step, value) => {
    if (value === null || value === undefined || typeof value === 'boolean') return value;
    if (Array.isArray(value)) {
        return value.filter((item) => isRecognisedAnswer(step, item)).map((item) => storableAnswer(step, item));
    }
    if (typeof value !== 'string') return OTHER_ANSWER;
    if (value.trim() === '') return '';
    const table = tableFor(step);
    return table.get(value) ?? table.get(foldAnswer(value)) ?? OTHER_ANSWER;
};

/** Ethnicity and housing: as above, with the parsers' own `Unknown` for "not given". */
export const storableOrUnknown = (step, value) => (
    typeof value !== 'string' || value.trim() === '' || value === 'Unknown'
        ? 'Unknown'
        : storableAnswer(step, value)
);

/** `perception` field → the question it answers. */
export const PERCEPTION_STEPS = Object.freeze({
    aware: 'services_aware',
    referred: 'ever_referred',
    rating: 'service_rating',
    trust: 'care_comfort',
    barriers: 'barriers',
    improve: 'one_change',
    incomeAdequacy: 'income_adequacy',
});

/** The opinion block, every field in its storable form. */
export const storablePerception = (perception) => Object.fromEntries(
    Object.entries(perception || {})
        .filter(([field]) => field in PERCEPTION_STEPS)
        .map(([field, value]) => [field, storableAnswer(PERCEPTION_STEPS[field], value)]),
);

/**
 * A previous assessment ID, or `null`.
 *
 * The shape is the one `assessmentSession.js` mints and `firestore.rules` checks on
 * `sessionId`: `NX-` and six to twelve letters or digits. It may sit inside a
 * sentence ("my ID is NX-AB12CD34E"); only the ID is kept.
 *
 * ⚠️ `NX-` IN FRONT OF AN NRIC OR A PHONE NUMBER IS NOT AN ID. Somebody told to
 *    type "NX-" and their number could do exactly that, and both fit the shape.
 *
 * `null`, not `Other`: this field links two records, and `Other` would link
 * everybody who mistyped to each other.
 */
export const storablePreviousId = (value) => {
    if (typeof value !== 'string') return null;
    const match = value.toUpperCase().replace(/[\u2010-\u2015\u2212]/g, '-')
        .match(/(?<![A-Z0-9])NX-([A-Z0-9]{6,12})(?![A-Z0-9])/);
    if (!match) return null;
    const [id, tail] = match;
    return containsNric(tail) || /^\d+$/.test(tail) ? null : id;
};

/** A Singapore phone number, with or without +65 and a gap in the middle. */
const PHONE_SHAPE = /(?<![A-Za-z0-9])(?:\+?65[\s-]?)?[3689]\d{3}[\s-]?\d{4}(?![A-Za-z0-9])/;
const EMAIL_SHAPE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/**
 * An NRIC, phone number or email address inside a string. The last check, for a
 * field nobody has listed yet. It cannot see a NAME, which is why the fields that
 * hold answers are matched against their choices instead of against this.
 */
export const looksIdentifying = (text) =>
    containsNric(text) || PHONE_SHAPE.test(text) || EMAIL_SHAPE.test(text);
