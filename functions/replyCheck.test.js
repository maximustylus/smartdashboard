/**
 * REPLY CHECK: SPECIFICATION TEST SUITE
 * Runner: Vitest.  Run: npm test
 *
 * The owner's decision, 2026-12-25: a reply the model wrote is checked before a
 * resident sees it, and the fixed sentence stays on screen when it fails.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import replyCheck from './replyCheck.cjs';
import { copyFor } from '../src/data/communityChatCopy';
import { DOMAIN_CONFIG, NO_MODEL_STEPS } from '../src/data/communityDomains';

const { replyFault, checkedReply, MAX_CHARS } = replyCheck;

const GOOD = {
    en: ['That is a very real barrier, and it makes sense that it gets in the way.', 'Thank you for telling me about your week.'],
    ms: ['Itu satu cabaran yang nyata.', 'Terima kasih kerana memberitahu saya tentang minggu anda.'],
    zh: ['谢谢您告诉我这些。', '这是一个很现实的障碍，我明白您的感受。'],
    ta: ['இது மிகவும் உண்மையான சவால்.', 'பகிர்ந்ததற்கு நன்றி.'],
};

const BAD_WORDING = {
    en: [
        'You should see your doctor about that.', 'Thank you, you can take a tablet for it.',
        'That is nothing to worry about, you are healthy.', 'You have a low risk and that is good.',
        'I will arrange that for you.', 'That is wonderful to hear from you.',
    ],
    ms: [
        'Anda patut berjumpa doktor tentang itu.', 'Saya cadangkan anda berehat dengan cukup.',
        'Anda tidak perlu risau tentang itu.', 'Itu bukan penyakit yang teruk untuk anda.', 'Difahami, terima kasih kerana itu.',
    ],
    zh: ['您应该去看医生。', '我建议您多休息。', '请不用担心。', '您可以吃药。', '您的风险很低。'],
    ta: [
        'நீங்கள் மருத்துவரைப் பார்க்க வேண்டும்.', 'இந்த மாத்திரை உங்களுக்கு உதவும்.',
        'கவலை இல்லை, நீங்கள் நலமாக இருக்கிறீர்கள்.', 'இது ஒரு நோய் அல்ல.',
    ],
};

describe('a plain acknowledgement is shown', () => {
    Object.entries(GOOD).forEach(([lang, replies]) => it.each(replies)(`${lang}: %s`, (reply) => {
        expect(replyFault(reply, lang)).toBeNull();
        expect(checkedReply(`  ${reply}\n`, lang)).toBe(reply);
    }));
});

describe('advice, medicine, a verdict, a promise or hollow praise is not', () => {
    Object.entries(BAD_WORDING).forEach(([lang, replies]) => it.each(replies)(`${lang}: %s`, (reply) => {
        expect(replyFault(reply, lang)).toBe('wording');
        expect(checkedReply(reply, lang)).toBe('');
    }));
});

describe('the language on screen is the language of the reply', () => {
    Object.keys(GOOD).forEach((asked) => Object.keys(GOOD).filter((l) => l !== asked).forEach((written) => {
        it(`asked for ${asked}, written in ${written}`, () => {
            GOOD[written].forEach((reply) => expect(replyFault(reply, asked)).toBe('language'));
        });
    }));

    it('refuses an English word inside a Chinese or Tamil sentence', () => {
        expect(replyFault('谢谢您告诉我这些 journey。', 'zh')).toBe('language');
        expect(replyFault('பகிர்ந்ததற்கு நன்றி friend.', 'ta')).toBe('language');
    });

    it('refuses a language the portal does not have', () => {
        expect(replyFault(GOOD.en[0], 'fr')).toBe('language');
        expect(replyFault(GOOD.en[0], undefined)).toBe('language');
    });
});

describe('the shape of the reply', () => {
    it.each([
        ['nothing', '', 'empty'], ['spaces', '   ', 'empty'], ['not text', { text: 'x' }, 'empty'],
        ['a link', 'Thank you, you can visit www.example.com.', 'format'],
        ['markup', 'Thank you for **telling** me that.', 'format'],
        ['two paragraphs', 'Thank you for that.\n\nIt helps to know.', 'format'],
        ['a hidden character', 'Thank you, you sho\u200buld rest.', 'format'],
        ['an em dash', 'Thank you \u2014 that helps to know.', 'dash'],
        ['a figure', 'Thank you, that is 500 steps for you.', 'number'],
        ['a Tamil or full-width figure', 'Thank you, that is ５ for you.', 'number'],
        ['a question', 'Thank you. How does that feel for you?', 'question'],
        ['a sentence cut short', 'Thank you for telling me that you', 'unfinished'],
        ['too many sentences', 'Thank you. It helps. I hear you. That is real.', 'length'],
    ])('refuses %s', (_label, reply, fault) => expect(replyFault(reply, 'en')).toBe(fault));

    it('refuses a reply that is too long, in every language', () => {
        Object.entries(MAX_CHARS).forEach(([lang, max]) => {
            const body = GOOD[lang][0];
            expect(replyFault(body.repeat(Math.ceil(max / body.length) + 1), lang)).toBe('length');
        });
    });
});

describe('a refused reply always leaves a fixed sentence', () => {
    ['en', 'ms', 'zh', 'ta'].forEach((lang) => it(`${lang}: for every question that may call the model, and for falls`, () => {
        const { reflections, quickReplies } = copyFor(lang);
        [...DOMAIN_CONFIG.map((s) => s.key).filter((k) => !NO_MODEL_STEPS.includes(k)), 'medical', 'falls', 'wellbeing']
            .forEach((key) => quickReplies[key].forEach((chip) => {
                expect(reflections[key]?.(chip)?.trim(), `${key}: ${chip}`).toBeTruthy();
            }));
    }));
});

describe('the endpoint uses the check', () => {
    const source = readFileSync(join(process.cwd(), 'functions/index.js'), 'utf8');
    const handler = source.slice(source.indexOf('exports.communityAck = onCall('), source.indexOf('// SCHEDULED: expireCommunityAssessments'));

    it('returns only a checked reply, and logs the reason without the text', () => {
        expect(handler).toContain("replyFault(reply, checked.language)");
        expect(handler).toContain("return { text: fault ? '' : reply };");
        expect(handler).toMatch(/reply not shown', \{ reason: fault, domain: checked\.domain, language: checked\.language \}/);
    });
});
