// Shows a sample refill reminder and purchase analysis. Sends no SMS.
require('dotenv').config();
const { pool } = require('./config/database');
const AutoRefillService = require('./services/autoRefillService');

async function main() {
    const refill = new AutoRefillService();

    const reminder = await refill.llmService.generateRefillReminder({
        customerName: 'Test Customer', medicineName: 'Paracetamol 500mg', daysUntilRefill: 2
    });
    console.log('Reminder:', reminder);

    const analysis = refill.analyzePurchaseHistory([
        { medicine_name: 'Metformin 500mg', quantity: 60, created_at: '2026-01-15', total_amount: 300 },
        { medicine_name: 'Metformin 500mg', quantity: 60, created_at: '2026-02-14', total_amount: 300 },
        { medicine_name: 'Paracetamol 500mg', quantity: 10, created_at: '2026-02-20', total_amount: 20 }
    ]);
    console.log('Analysis:', JSON.stringify(analysis, null, 2));
}

main().catch(console.error).finally(() => pool.end());
