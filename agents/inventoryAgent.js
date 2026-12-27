const { pool } = require('../config/database');

const MIN_DAYS_TO_EXPIRY = 30;

class InventoryAgent {
    constructor() {
        this.name = 'InventoryAgent';
    }

    // Exact name first. A partial name is accepted only when it can mean
    // one medicine, so a customer never gets a different one by accident.
    async findMedicine(name) {
        const wanted = String(name || '').trim().toLowerCase();
        if (!wanted) return null;

        const [exact] = await pool.query('SELECT * FROM medicines WHERE LOWER(name) = ? LIMIT 1', [wanted]);
        if (exact.length > 0) return exact[0];

        const pattern = `%${wanted.replace(/[\\%_]/g, '\\$&')}%`;
        const [partial] = await pool.query('SELECT * FROM medicines WHERE LOWER(name) LIKE ? LIMIT 2', [pattern]);
        return partial.length === 1 ? partial[0] : null;
    }

    async checkStock(medicineName) {
        try {
            const medicine = await this.findMedicine(medicineName);
            if (!medicine) {
                return { found: false, message: 'Medicine not found in database', agent: this.name };
            }

            return {
                found: true,
                medicineId: medicine.medicine_id,
                name: medicine.name,
                stock: medicine.stock,
                price: Number(medicine.selling_price),
                manufacturer: medicine.manufacturer,
                expiryDate: medicine.expiry_date,
                category: medicine.category,
                prescriptionRequired: Boolean(medicine.prescription_req),
                refillFrequencyDays: medicine.refill_frequency_days || 30,
                agent: this.name
            };
        } catch (error) {
            console.error('InventoryAgent error:', error.message);
            return { found: false, message: 'Could not check stock right now', agent: this.name };
        }
    }

    makeDecision(inventory, requestedQuantity, prescriptionValidated = false) {
        const reject = (message, extra = {}) => ({ approved: false, message: `❌ ${message}`, agent: this.name, ...extra });

        if (!inventory.found) return reject(inventory.message);

        if (inventory.stock < requestedQuantity) {
            return reject(`Insufficient stock. Available: ${inventory.stock}, Requested: ${requestedQuantity}`);
        }

        if (inventory.prescriptionRequired && !prescriptionValidated) {
            return reject(`Prescription required for ${inventory.name}. Please upload a valid prescription.`, {
                prescriptionRequired: true
            });
        }

        if (!inventory.expiryDate) {
            return reject(`${inventory.name} has no expiry date on record, so it cannot be sold.`);
        }
        const daysUntilExpiry = Math.ceil((new Date(inventory.expiryDate) - new Date()) / 86400000);
        if (daysUntilExpiry < MIN_DAYS_TO_EXPIRY) {
            return reject(daysUntilExpiry < 0
                ? `${inventory.name} has expired. Cannot fulfill order.`
                : `${inventory.name} expires in ${daysUntilExpiry} days. Cannot fulfill order.`);
        }

        return {
            approved: true,
            message: `✅ Stock available: ${inventory.stock} units. Price: ₹${inventory.price} per unit`
                + (inventory.prescriptionRequired ? '\n📋 Prescription checked' : ''),
            agent: this.name
        };
    }
}

module.exports = InventoryAgent;
