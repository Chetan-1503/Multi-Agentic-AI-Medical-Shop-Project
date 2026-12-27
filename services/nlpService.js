const { WordTokenizer, LevenshteinDistance, Metaphone } = require('natural');
const fuzzball = require('fuzzball');

// Common misspellings, short forms and brand names -> generic name.
const KNOWN_ALIASES = {
    paracetamol: ['pcm', 'paracimal', 'paracitamol', 'paracetemol', 'paracetmole', 'crocin', 'dolo', 'calpol'],
    ibuprofen: ['ibuprofan', 'ibeprufen', 'iboprufen', 'brufen'],
    amoxicillin: ['amox', 'amoxcillin', 'amoxilin', 'amoxiciline'],
    azithromycin: ['azithro', 'azee', 'azithromicin', 'azythromycin'],
    metformin: ['metformine', 'metphormin'],
    atorvastatin: ['atorva', 'atorvastin', 'atorvastan'],
    omeprazole: ['omeprazol', 'omeprazile', 'omez'],
    cetirizine: ['cetrizine', 'ceterizine', 'cetrizene'],
    loratadine: ['loratidine', 'loratadin']
};

const FORM_WORDS = new Set([
    'tablet', 'tablets', 'tab', 'tabs', 'capsule', 'capsules', 'cap', 'caps', 'syrup', 'suspension',
    'injection', 'inj', 'drops', 'drop', 'cream', 'gel', 'ointment', 'powder', 'strip', 'pack', 'bottle'
]);

const NUMBER_WORDS = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10
};

const ORDER_WORDS = /\b(order|buy|purchase|get|need|want|medicines?|give)\b/;
const SCAN_WORDS = /\b(scan|scanner|camera|picture|photo|snap)\b/;
const STATUS_WORDS = /\b(status|track|where|delivery|delivered|shipped)\b/;

const MIN_GUESS_SCORE = 0.75;

class NLPService {
    constructor() {
        this.tokenizer = new WordTokenizer();
        this.metaphone = new Metaphone();
        this.medicineNames = [];
    }

    async initializeMedicineDatabase(medicines) {
        this.medicineNames = medicines.map(m => {
            const name = m.name.toLowerCase();
            return {
                original: m.name,
                name,
                // "Paracetamol 500mg Tablet" -> ["paracetamol"]
                words: this.tokenizer.tokenize(name)
                    .filter(w => !FORM_WORDS.has(w) && !/^\d/.test(w) && !/^(mg|mcg|ml|g)$/.test(w))
            };
        });
    }

    // Returns { medicine, certain }. When certain is false the app must ask the
    // customer first: guessing wrong with medicines is dangerous.
    findMedicine(input) {
        const text = String(input || '').toLowerCase();
        const words = this.tokenizer.tokenize(text);
        const none = { medicine: null, certain: false };
        if (words.length === 0) return none;

        // 1. The full name, as whole words: "paracetamol 500mg"
        const full = this.medicineNames.find(m => ` ${words.join(' ')} `.includes(` ${this.tokenizer.tokenize(m.name).join(' ')} `));
        if (full) return { medicine: full.original, certain: true };

        // 2. The name without its strength: "paracetamol"
        const byWords = this.medicineNames.filter(m => m.words.length > 0 && m.words.every(w => words.includes(w)));
        if (byWords.length > 0) {
            const otherStrength = /\b\d+(\.\d+)?\s*(mg|mcg|ml|g)\b/.test(text);
            return { medicine: byWords[0].original, certain: byWords.length === 1 && !otherStrength };
        }

        // 3. Known misspellings, short forms and brand names
        for (const [generic, aliases] of Object.entries(KNOWN_ALIASES)) {
            if (aliases.some(alias => words.includes(alias))) {
                const medicine = this.medicineNames.find(m => m.words.includes(generic));
                if (medicine) return { medicine: medicine.original, certain: false };
            }
        }

        // 4. The closest spelling
        const [best] = this.rankBySpelling(words);
        return best ? { medicine: best.suggested, certain: false } : none;
    }

    rankBySpelling(words) {
        const ranked = [];
        for (const medicine of this.medicineNames) {
            let best = { score: 0 };
            for (const word of words.filter(w => w.length >= 5)) {
                for (const target of medicine.words.filter(w => w.length >= 5)) {
                    const score = this.spellingScore(word, target);
                    if (score > best.score) best = { score, word };
                }
            }
            if (best.score >= MIN_GUESS_SCORE) {
                ranked.push({ original: best.word, suggested: medicine.original, similarity: best.score });
            }
        }
        return ranked.sort((a, b) => b.similarity - a.similarity);
    }

    spellingScore(a, b) {
        const levenshtein = 1 - LevenshteinDistance(a, b) / Math.max(a.length, b.length);
        const fuzzy = fuzzball.ratio(a, b) / 100;
        const soundsSame = this.metaphone.process(a) === this.metaphone.process(b) ? 0.1 : 0;
        return Math.min(1, (levenshtein + fuzzy) / 2 + soundsSame);
    }

    suggestCorrections(input, maxSuggestions = 3) {
        return this.rankBySpelling(this.tokenizer.tokenize(String(input || '').toLowerCase())).slice(0, maxSuggestions);
    }

    // Understands "2", "two", "20 tablets". Ignores strengths such as "500mg".
    extractQuantity(message) {
        const text = message.toLowerCase().replace(/\b\d+(\.\d+)?\s*(mg|mcg|ml|g)\b/g, ' ');

        const withUnit = text.match(/\b(\d+)\s*(tablets?|tabs?|pills?|units?|strips?|bottles?|boxes|box|capsules?|caps?)\b/);
        if (withUnit) return Number(withUnit[1]) || null;

        // A bare number of 100 or more is probably a strength ("dolo 650").
        const bare = text.match(/\b(\d{1,2})\b/);
        if (bare) return Number(bare[1]) || null;

        const word = text.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/);
        return word ? NUMBER_WORDS[word[1]] : null;
    }

    processUserMessage(message, state) {
        const text = String(message || '').toLowerCase();
        const { medicine, certain } = this.findMedicine(text);
        const quantity = this.extractQuantity(text);

        if (medicine && (state === 'idle' || state === 'ordering')) {
            if (!certain) return { action: 'confirmMedicine', medicine, quantity };
            return state === 'idle'
                ? { action: 'startOrderWithMedicine', medicine, quantity }
                : { action: 'setMedicine', medicine };
        }
        if (state === 'idle') {
            if (SCAN_WORDS.test(text)) return { action: 'openScanner' };
            if (ORDER_WORDS.test(text) && !STATUS_WORDS.test(text) && !/\bfor\b/.test(text)) return { action: 'startOrder' };
        }
        return { action: 'processNormally' };
    }
}

module.exports = NLPService;
