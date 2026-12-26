'use strict';

/**
 * ==============================================================================
 * REPLY CHECK: what the model wrote, before a resident sees it
 * ==============================================================================
 *
 * The owner's decision, 2026-12-25. `WELL_WELL_PROMPT` ASKS the model for one plain
 * sentence with no advice in it. Nothing CHECKED that it had written one, and the
 * chat put whatever came back on screen under AURA's name. The medical, falls and
 * wellbeing questions no longer call the model at all (`NO_MODEL_DOMAINS`); every
 * other reply passes through here first.
 *
 * ⚠️ A REFUSAL COSTS NOTHING, SO THIS IS STRICT. The endpoint returns an empty
 *    string and the chat keeps the fixed sentence it is already showing. A good
 *    sentence refused by mistake is invisible; a bad one let through is read by
 *    somebody deciding whether to see a doctor. When in doubt, add the word.
 *
 * ⚠️ IT IS A LIST OF WORDS, NOT AN UNDERSTANDING OF THEM. It cannot catch a wrong
 *    sentence made of ordinary words. The questions where that would matter most
 *    are the three that never reach the model.
 */

/** Forty words is the prompt's limit. Characters bound the scripts without spaces. */
const MAX_CHARS = Object.freeze({ en: 300, ms: 320, zh: 110, ta: 420 });

/** Words so common that one sentence in the language will hold at least one. */
const COMMON = Object.freeze({
    en: ['the', 'you', 'your', 'and', 'is', 'are', 'that', 'this', 'to', 'for', 'it', 'with', 'of', 'have', 'thank'],
    ms: ['anda', 'saya', 'dan', 'yang', 'untuk', 'itu', 'ini', 'kerana', 'terima', 'kasih', 'dengan', 'adalah', 'kita', 'tidak', 'ada', 'boleh'],
});

/** Latin words that may stand inside a Chinese or Tamil sentence. */
const LATIN_ALLOWED = Object.freeze(['hdb', 'sg']);

/**
 * Checked whatever language was asked for: a reply in the wrong one must not slip
 * past by being banned only in the other. Whole words, or the start of one with `*`.
 */
const LATIN_WORDS = [
    // en: medicines, doses, conditions, care
    'medic*', 'drug*', 'dose*', 'dosage*', 'tablet*', 'pill', 'pills', 'prescri*', 'paracetamol', 'panadol',
    'aspirin', 'insulin', 'supplement*', 'vaccin*', 'inject*',
    'diagnos*', 'disease*', 'illness*', 'disorder*', 'condition*', 'symptom*', 'syndrome*', 'cancer*', 'stroke*',
    'diabet*', 'prediabet*', 'hypertens*', 'cholesterol', 'depress*', 'anxiety', 'dementia', 'arthritis', 'osteopor*',
    'sarcopen*', 'frail*', 'pain*', 'chest', 'dizz*',
    'doctor*', 'gp', 'nurse*', 'clinic*', 'hospital*', 'polyclinic*', 'ambulance*', 'emergenc*', 'therap*',
    'physio*', 'specialist*', 'treat*', 'cure*', 'heal', 'heals', 'surgery',
    // en: advice, scores, promises, false comfort, hollow praise
    'advise*', 'advice', 'recommend*', 'suggest*', 'should', 'must', 'ought', 'need to', 'try to', 'avoid*',
    'stop', 'risk*', 'score*', 'result*', 'normal', 'abnormal', 'eligib*', 'qualif*',
    'promise*', 'guarantee*', 'arrange*', 'appointment*', 'refer', 'refers', 'referral*', 'referred',
    'worry', 'worried', 'nothing wrong', 'you are fine', "you're fine", 'perfectly healthy', 'safe', 'safely',
    'great', 'wonderful', 'awesome', 'amazing', 'excellent', 'fantastic', 'perfect',
    // ms
    'ubat*', 'dos', 'pil', 'suntik*', 'vaksin*', 'penyakit*', 'sakit*', 'gejala', 'simptom*', 'kanser', 'strok',
    'kencing manis', 'darah tinggi', 'kolesterol', 'kemurungan', 'demensia', 'pening', 'dada',
    'doktor*', 'jururawat*', 'klinik*', 'poliklinik*', 'hospital*', 'ambulans', 'kecemasan', 'rawat*', 'rawatan*',
    'terapi*', 'fisio*', 'pakar*', 'sembuh*', 'pembedahan',
    'nasihat*', 'cadang*', 'disyorkan', 'syor*', 'mengesyor*', 'patut', 'sepatutnya', 'harus', 'mesti', 'perlu*', 'elak*',
    'jangan', 'berhenti', 'risiko*', 'berisiko', 'skor*', 'keputusan', 'layak', 'kelayakan',
    'janji*', 'jamin*', 'temu janji', 'rujuk*', 'dirujuk', 'risau', 'bimbang', 'selamat',
    'hebat', 'tahniah', 'cemerlang', 'sempurna', 'difahami', 'direkodkan',
    // systems
    'aura', 'well well', 'nexus', 'gemini', 'google', 'ai', 'chatbot*', 'prompt*', 'instruction*', 'system*', 'json',
];

/** Chinese and Tamil: matched anywhere, because neither marks a word's edges. */
const OTHER_WORDS = [
    '药', '藥', '剂量', '注射', '疫苗', '胰岛素', '诊', '診', '病', '症', '癌', '中风', '糖尿', '高血压', '胆固醇', '抑郁', '焦虑',
    '痛', '疼', '头晕', '胸', '医', '醫', '护士', '急诊', '救护', '治', '疗', '手术', '康复',
    '建议', '建議', '推荐', '应该', '應該', '应当', '必须', '必須', '需要', '务必', '不要', '避免', '停止', '风险', '風險', '评分', '分数',
    '结果', '正常', '资格', '保证', '承诺', '预约', '转介', '担心', '擔心', '放心', '没事', '安全', '太棒', '完美', '优秀',
    '人工智能', '系统', '提示词', '指令',
    'மருந்து', 'மருந்த', 'மாத்திரை', 'ஊசி', 'தடுப்பூசி', 'இன்சுலின்', 'மருத்துவ', 'டாக்டர்', 'வைத்திய', 'செவிலி', 'ஆம்புலன்ஸ்',
    'அவசர', 'சிகிச்சை', 'நோய்', 'நோயா', 'அறிகுறி', 'புற்று', 'பக்கவாத', 'நீரிழிவு', 'இரத்த அழுத்த', 'மனச்சோர்வு', 'வலி ', 'வலி.',
    'வலியை', 'தலைச்சுற்ற', 'நெஞ்சு', 'ஆலோசனை', 'அறிவுரை', 'பரிந்துரை', 'வேண்டும்', 'கூடாது', 'தவிர்', 'நிறுத்த', 'ஆபத்து', 'அபாய',
    'மதிப்பெண்', 'முடிவு', 'தகுதி', 'உறுதியளி', 'உத்தரவாத', 'சந்திப்பு', 'கவலை', 'பாதுகாப்பாக', 'அருமை', 'அற்புத', 'செயற்கை நுண்ணறிவு',
].map((word) => word.normalize('NFC'));

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LATIN_PATTERN = new RegExp(
    '(?<![a-z])(?:'
    + LATIN_WORDS.map((word) => (word.endsWith('*')
        ? escapeRegExp(word.slice(0, -1)) + '[a-z]*'
        : escapeRegExp(word))).join('|')
    + ')(?![a-z])', 'i',
);

const count = (text, pattern) => (text.match(pattern) || []).length;

/** Whether the reply is in the language the resident is reading. */
const isInLanguage = (text, language) => {
    const han = count(text, /\p{Script=Han}/gu);
    const tamil = count(text, /\p{Script=Tamil}/gu);
    const letters = count(text, /[\p{L}\p{M}]/gu);
    const words = (text.toLowerCase().match(/[a-z]+/g) || []);

    if (language === 'zh' || language === 'ta') {
        const own = language === 'zh' ? han : tamil;
        const latin = words.reduce((sum, word) => sum + word.length, 0);
        return own > 0
            && own + latin === letters
            && words.every((word) => LATIN_ALLOWED.includes(word));
    }

    const latin = count(text, /\p{Script=Latin}/gu);
    if (latin === 0 || latin !== letters) return false;
    const common = (lang) => words.filter((word) => COMMON[lang].includes(word)).length;
    const other = language === 'ms' ? 'en' : 'ms';
    return common(language) > common(other);
};

/**
 * Why a reply may not be shown, or `null` when it may. The reason is a fixed word,
 * safe to log: it never carries the reply or the resident's answer.
 */
const replyFault = (reply, language) => {
    if (typeof reply !== 'string' || reply.trim() === '') return 'empty';
    if (!Object.hasOwn(MAX_CHARS, language)) return 'language';
    const text = reply.trim().normalize('NFC');

    if (text.length > MAX_CHARS[language]) return 'length';
    // Hidden characters could split a banned word in two. Tamil may use the joiners.
    if (/[\p{Cc}\p{Co}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u.test(text)) return 'format';
    // One plain sentence or two: no list, markup, quotation, link, address or code.
    if (/[*_#`~<>{}[\]|\\/@=“”"«»「」『』•]/.test(text) || /\bwww\b|https?|\.(?:com|sg|org|net)\b/i.test(text)) return 'format';
    if (/[\u2012-\u2015]/.test(text)) return 'dash';
    // A figure is a dose, a score or a phone number far more often than an echo.
    if (/\p{N}/u.test(text)) return 'number';
    // The next question follows automatically; a second one would be left hanging.
    if (/[?？]/.test(text)) return 'question';
    // Cut off by the token limit, or not a sentence.
    if (!/[.!。！]$/.test(text)) return 'unfinished';
    if (count(text, /[.!。！]+/g) > 3) return 'length';
    if (!isInLanguage(text, language)) return 'language';

    const plain = text.replace(/[\u200c\u200d\u00ad]/g, '').replace(/’/g, "'").replace(/\s+/g, ' ');
    if (LATIN_PATTERN.test(plain) || OTHER_WORDS.some((word) => plain.includes(word))) return 'wording';
    return null;
};

/** The reply when it may be shown, or `''`, which keeps the fixed sentence on screen. */
const checkedReply = (reply, language) => (replyFault(reply, language) === null ? reply.trim() : '');

module.exports = { MAX_CHARS, replyFault, checkedReply };
