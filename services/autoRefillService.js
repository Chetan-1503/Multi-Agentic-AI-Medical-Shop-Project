const { pool } = require('../config/database');
const LLMService = require('./llmService');
const sms = require('./smsService');

const DAY_MS = 24 * 60 * 60 * 1000;
const REMIND_WHEN_DAYS_LEFT = 3;

class AutoRefillService {
    constructor() {
        this.llmService = new LLMService();
        this.isRunning = false;
        this.timers = [];
    }

    start(intervalHours = 24) {
        if (this.isRunning) return;
        this.isRunning = true;
        const check = () => this.checkAndSendRefillReminders();
        this.timers = [setTimeout(check, 5000), setInterval(check, intervalHours * 60 * 60 * 1000)];
        console.log(`🚀 Auto refill started, checking every ${intervalHours} hours`);
    }

    stop() {
        this.timers.forEach(timer => clearTimeout(timer));
        this.timers = [];
        this.isRunning = false;
    }

    // Returns how many reminders were due and how many were sent.
    async checkAndSendRefillReminders() {
        try {
            const due = await this.getCustomersForRefill();
            let sent = 0;
            for (const customer of due) {
                const reminder = await this.llmService.generateRefillReminder(customer);
                const result = await this.sendRefillSMS(reminder.message, customer);
                if (result.success) {
                    sent++;
                    await this.logRefillReminder(customer, reminder, result.sid);
                }
            }
            console.log(`🔍 Auto refill: ${due.length} due, ${sent} SMS sent`);
            return { due: due.length, sent };
        } catch (error) {
            console.error('❌ Auto refill check failed:', error.message);
            return { due: 0, sent: 0, error: error.message };
        }
    }

    // Looks at each customer's latest order of each medicine. Days of supply come
    // from the daily dose if it is known, or else from the medicine's refill frequency.
    async getCustomersForRefill() {
        const [orders] = await pool.query(`
            SELECT o.order_id, o.user_name, o.phone, o.medicine_name, o.quantity, o.consumption_rate,
                   o.created_at, m.refill_frequency_days, DATEDIFF(NOW(), o.created_at) AS days_since_purchase
            FROM orders o
            JOIN medicines m ON LOWER(m.name) = LOWER(o.medicine_name)
            WHERE o.status IN ('approved', 'delivered', 'completed')
              AND NOT EXISTS (
                  SELECT 1 FROM orders newer
                  WHERE newer.phone = o.phone AND newer.medicine_name = o.medicine_name
                    AND newer.status IN ('approved', 'delivered', 'completed')
                    AND (newer.created_at > o.created_at
                         OR (newer.created_at = o.created_at AND newer.order_id > o.order_id))
              )
              AND NOT EXISTS (
                  SELECT 1 FROM refill_reminders r
                  WHERE r.phone = o.phone AND r.medicine_name = o.medicine_name
                    AND r.sent_at > DATE_SUB(NOW(), INTERVAL 7 DAY)
              )
        `);

        return orders
            .map(order => {
                const rate = Number(order.consumption_rate) || null;
                const daysSupply = rate ? Math.floor(order.quantity / rate) : (order.refill_frequency_days || 30);
                return {
                    customerName: order.user_name,
                    phone: order.phone,
                    medicineName: order.medicine_name,
                    lastQuantity: order.quantity,
                    lastOrderId: order.order_id,
                    daysUntilRefill: daysSupply - order.days_since_purchase
                };
            })
            .filter(customer => customer.daysUntilRefill <= REMIND_WHEN_DAYS_LEFT);
    }

    async sendRefillSMS(message, customer) {
        const link = `${process.env.APP_URL || 'http://localhost:3000'}/order`
            + `?medicine=${encodeURIComponent(customer.medicineName)}&quantity=${customer.lastQuantity || 1}`;
        const text = message.replace('[link]', '').trim();
        return sms.sendSms(customer.phone, `${text} Order: ${link}`);
    }

    async logRefillReminder(customer, reminder, smsSid) {
        await pool.query(
            `INSERT INTO refill_reminders
             (customer_name, phone, medicine_name, message, generated_by, days_until_refill, last_order_id, sms_sid)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [customer.customerName, customer.phone, customer.medicineName, reminder.message,
                reminder.generatedBy, customer.daysUntilRefill, customer.lastOrderId, smsSid]
        );
    }

    async getRefillStats() {
        const [[stats]] = await pool.query(`
            SELECT COUNT(*) AS totalReminders,
                   COALESCE(SUM(responded), 0) AS responded,
                   COUNT(DISTINCT phone) AS customers,
                   MAX(sent_at) AS lastSentAt
            FROM refill_reminders
        `);
        return { success: true, ...stats, totalReminders: Number(stats.totalReminders), responded: Number(stats.responded) };
    }

    async analyzeCustomerPatterns(phone) {
        const [orders] = await pool.query(
            `SELECT medicine_name, quantity, total_amount, created_at FROM orders
             WHERE phone = ? AND status IN ('approved', 'delivered', 'completed') ORDER BY created_at`,
            [phone]
        );
        return { success: true, phone, ...this.analyzePurchaseHistory(orders) };
    }

    // Works out how often each medicine is bought and when it is next due.
    analyzePurchaseHistory(orders) {
        const byMedicine = new Map();
        for (const order of orders) {
            const list = byMedicine.get(order.medicine_name) || [];
            list.push(order);
            byMedicine.set(order.medicine_name, list);
        }

        const patterns = [...byMedicine].map(([medicineName, list]) => {
            const dates = list.map(o => new Date(o.created_at).getTime()).sort((a, b) => a - b);
            const last = dates[dates.length - 1];
            const averageIntervalDays = dates.length > 1
                ? Math.round((last - dates[0]) / DAY_MS / (dates.length - 1))
                : null;
            const next = averageIntervalDays ? last + averageIntervalDays * DAY_MS : null;
            return {
                medicineName,
                purchases: list.length,
                averageQuantity: Math.round(list.reduce((sum, o) => sum + Number(o.quantity), 0) / list.length),
                averageIntervalDays,
                lastPurchase: new Date(last).toISOString(),
                nextRefillDate: next ? new Date(next).toISOString().slice(0, 10) : null,
                daysUntilRefill: next ? Math.ceil((next - Date.now()) / DAY_MS) : null
            };
        });

        return {
            totalOrders: orders.length,
            totalSpent: orders.reduce((sum, o) => sum + Number(o.total_amount), 0),
            patterns
        };
    }

    async getCustomerRefillSchedule(phone) {
        const { patterns } = await this.analyzeCustomerPatterns(phone);
        const schedule = patterns
            .filter(p => p.nextRefillDate)
            .sort((a, b) => a.daysUntilRefill - b.daysUntilRefill);
        return { success: true, phone, schedule };
    }

    async markRefillResponded(id) {
        const [result] = await pool.query(
            'UPDATE refill_reminders SET responded = TRUE, responded_at = NOW() WHERE id = ?', [id]
        );
        return result.affectedRows > 0;
    }
}

module.exports = AutoRefillService;
