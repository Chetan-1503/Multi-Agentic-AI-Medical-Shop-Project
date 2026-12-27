const { randomUUID } = require('crypto');

const VALID_FOR_MS = 60 * 60 * 1000; // 1 hour

// Remembers which prescriptions the server itself has checked, so the browser
// cannot simply claim "validated". Kept in memory: cleared when the server restarts.
class PrescriptionStore {
    constructor() {
        this.approved = new Map();
    }

    approve(medicineId) {
        for (const [id, entry] of this.approved) {
            if (entry.expiresAt < Date.now()) this.approved.delete(id);
        }
        const prescriptionId = randomUUID();
        this.approved.set(prescriptionId, { medicineId, expiresAt: Date.now() + VALID_FOR_MS });
        return prescriptionId;
    }

    isValid(prescriptionId, medicineId) {
        const entry = this.approved.get(prescriptionId);
        return Boolean(entry && entry.medicineId === medicineId && entry.expiresAt >= Date.now());
    }

    // One prescription check covers one order. Returns false if it was already used.
    use(prescriptionId) {
        return this.approved.delete(prescriptionId);
    }
}

module.exports = PrescriptionStore;
