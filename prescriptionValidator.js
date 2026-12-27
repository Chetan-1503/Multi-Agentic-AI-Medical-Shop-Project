const { readText } = require('./services/ocrService');

const DOCTOR = /\b(dr|doctor|physician|mbbs|md|clinic|hospital|practitioner)\b/;
const FORMAT = /\b(rx|prescription|take|dose|dosage|tablets?|capsules?|daily|morning|evening|night|bid|tid|qid|sos|stat)\b/;
const DOSAGE = /\b\d+(\.\d+)?\s*(mg|ml|mcg|g|gram|tablets?|capsules?|drops?|tsp|tabs?|caps)\b/;
const DATE = /\b\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}\b|\b\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}\b/;
const STRENGTH = /(\d+(?:\.\d+)?)\s*(mg|mcg|ml|g)\b/;

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A basic OCR check, not a real verification: it cannot tell a genuine
// prescription from a forged one. A pharmacist must still check it.
class PrescriptionValidator {
    constructor() {
        this.name = 'PrescriptionValidator';
    }

    async validatePrescription(image, medicineName) {
        try {
            return this.analyzePrescription(await readText(image), medicineName);
        } catch (error) {
            console.error('❌ Prescription OCR error:', error.message);
            return this.result(false, 'The prescription could not be read. Please try a clear photo.');
        }
    }

    result(valid, message, confidence = 0, details = {}) {
        return { valid, message, confidence, details, agent: this.name };
    }

    analyzePrescription(rawText, medicineName) {
        const text = String(rawText || '')
            .toLowerCase()
            .replace(/[^a-z0-9\s\-/.]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (!text) {
            return this.result(false, 'No text could be read. Please upload a clear photo.');
        }

        const name = medicineName.toLowerCase().trim();
        const strength = name.match(STRENGTH);
        const baseName = name.replace(STRENGTH, ' ').replace(/\s+/g, ' ').trim();

        // The full medicine name must be there. A similar name is not enough:
        // many different medicines share an ending, such as "-mycin".
        const namePattern = `\\b${escapeRegExp(baseName).replace(/ /g, '\\s+')}\\b`;
        if (!new RegExp(namePattern).test(text)) {
            return this.result(false, `❌ "${medicineName}" was not found on this prescription.`);
        }

        // If strengths are written next to the name, one of them must match.
        if (strength) {
            const written = [...text.matchAll(new RegExp(`${namePattern}[\\s\\-]*(\\d+(?:\\.\\d+)?)\\s*(mg|mcg|ml|g)\\b`, 'g'))];
            const matches = written.some(m => Number(m[1]) === Number(strength[1]) && m[2] === strength[2]);
            if (written.length > 0 && !matches) {
                return this.result(false,
                    `❌ The prescription is for ${baseName} ${written[0][1]}${written[0][2]}, not ${medicineName}.`);
            }
        }

        const details = {
            matchedMedicine: medicineName,
            hasDoctorInfo: DOCTOR.test(text),
            hasPrescriptionFormat: FORMAT.test(text),
            hasDosage: DOSAGE.test(text),
            hasDate: DATE.test(text)
        };
        const checks = [details.hasDoctorInfo, details.hasPrescriptionFormat, details.hasDosage, details.hasDate];
        const confidence = Math.round(((3 + checks.filter(Boolean).length) / 7) * 100);

        const missing = [];
        if (!details.hasDoctorInfo) missing.push("the doctor's or clinic's name");
        if (!details.hasDate) missing.push('the date');
        if (missing.length > 0) {
            return this.result(false,
                `❌ ${medicineName} was found, but ${missing.join(' and ')} could not be read. Please upload a photo of the full prescription.`,
                confidence, details);
        }
        return this.result(true, `✅ Prescription for ${medicineName} accepted (${confidence}% confidence)`, confidence, details);
    }
}

module.exports = PrescriptionValidator;
