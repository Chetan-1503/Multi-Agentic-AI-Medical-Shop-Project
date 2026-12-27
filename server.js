require('dotenv').config();
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');

const { pool, setupDatabase } = require('./config/database');
const { getTraceUrl } = require('./config/observability');
const AgentOrchestrator = require('./agents');
const PrescriptionValidator = require('./prescriptionValidator');
const AutoRefillService = require('./services/autoRefillService');
const LLMService = require('./services/llmService');
const NLPService = require('./services/nlpService');
const PrescriptionStore = require('./services/prescriptionStore');
const { readText } = require('./services/ocrService');
const { saveOrder } = require('./services/orderStore');
const sms = require('./services/smsService');

const orchestrator = new AgentOrchestrator();
const inventoryAgent = orchestrator.inventoryAgent;
const prescriptionValidator = new PrescriptionValidator();
const prescriptions = new PrescriptionStore();
const autoRefillService = new AutoRefillService();
const llmService = new LLMService();
const nlpService = new NLPService();

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Images stay in memory and are never written to disk.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        const allowed = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
        cb(allowed ? null : Object.assign(new Error('Please upload a JPG, PNG or WEBP image'), { status: 400 }), allowed);
    }
});

// Sends errors from async routes to the error handler at the bottom.
const route = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

// Staff-only routes need the ADMIN_API_KEY from .env in the x-admin-key header.
function requireAdmin(req, res, next) {
    const expected = process.env.ADMIN_API_KEY;
    if (!expected) {
        return res.status(503).json({ success: false, error: 'Set ADMIN_API_KEY in .env to use staff routes' });
    }
    const hash = value => crypto.createHash('sha256').update(String(value)).digest();
    if (!crypto.timingSafeEqual(hash(req.get('x-admin-key') || ''), hash(expected))) {
        return res.status(401).json({ success: false, error: 'Wrong or missing x-admin-key' });
    }
    next();
}

const textFrom = (req, field) => String(req.body?.[field] ?? '').slice(0, 500);

async function loadMedicinesIntoNLP() {
    const [medicines] = await pool.query('SELECT name FROM medicines');
    await nlpService.initializeMedicineDatabase(medicines);
    return medicines.length;
}

// Finds a medicine name in free text: our own matching first, then the LLM.
// An LLM match is always uncertain, so the customer is asked to confirm it.
async function findMedicineInText(text) {
    const match = nlpService.findMedicine(text);
    if (match.medicine) return match;

    const llmMatch = await llmService.matchMedicineFromText({
        message: text,
        candidates: nlpService.medicineNames.map(m => ({ canonical: m.original, aliases: [m.words.join(' ')] }))
    });
    return { medicine: llmMatch.matched ? llmMatch.medicine : null, certain: false };
}

// ==================== CUSTOMER ROUTES ====================

const PUBLIC_COLUMNS = `medicine_id, name, category, manufacturer, selling_price, stock,
    expiry_date, prescription_req, refill_frequency_days`;

app.get('/api/medicines', route(async (req, res) => {
    const [medicines] = await pool.query(`SELECT ${PUBLIC_COLUMNS} FROM medicines ORDER BY name`);
    res.json({ success: true, count: medicines.length, medicines });
}));

app.get('/api/medicines/:id', route(async (req, res) => {
    const [rows] = await pool.query(`SELECT ${PUBLIC_COLUMNS} FROM medicines WHERE medicine_id = ?`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ success: false, message: 'Medicine not found' });
    res.json({ success: true, medicine: rows[0] });
}));

app.post('/api/check-stock', route(async (req, res) => {
    const stock = await inventoryAgent.checkStock(textFrom(req, 'medicine'));
    if (!stock.found) return res.json({ available: false, message: stock.message });
    res.json({ available: stock.stock > 0, message: stock.stock > 0 ? 'In stock' : 'Out of stock', ...stock });
}));

app.post('/api/spell-check', route(async (req, res) => {
    const text = textFrom(req, 'text');
    const { medicine } = nlpService.findMedicine(text);
    res.json({ original: text, detectedMedicine: medicine, suggestions: nlpService.suggestCorrections(text) });
}));

app.post('/api/extract-medicine', route(async (req, res) => {
    const { medicine, certain } = await findMedicineInText(textFrom(req, 'message'));
    res.json({ success: Boolean(medicine), medicine, certain });
}));

app.post('/api/process-message', route(async (req, res) => {
    const message = textFrom(req, 'message');
    const { state } = req.body || {};
    let action = nlpService.processUserMessage(message, state);

    if (action.action === 'processNormally' && (state === 'idle' || state === 'ordering')) {
        const { medicine } = await findMedicineInText(message);
        if (medicine) {
            action = { action: 'confirmMedicine', medicine, quantity: nlpService.extractQuantity(message) };
        }
    }
    res.json(action);
}));

app.post('/api/chat-assistant', route(async (req, res) => {
    res.json(await llmService.generateChatResponse({
        message: textFrom(req, 'message'),
        state: textFrom(req, 'state'),
        userName: textFrom(req, 'userName'),
        medicine: textFrom(req, 'medicine')
    }));
}));

app.post('/api/scan-medicine', upload.single('image'), route(async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, message: 'No image provided' });

    const text = (await readText(req.file.buffer)).toLowerCase();
    const { medicine } = nlpService.findMedicine(text);
    const stock = medicine ? await inventoryAgent.checkStock(medicine) : { found: false };
    if (!stock.found) {
        return res.json({
            success: false,
            message: 'No medicine detected. Please try again with a clearer image and good lighting.'
        });
    }
    res.json({
        success: true,
        medicine: stock.name,
        details: {
            name: stock.name,
            available: stock.stock > 0,
            price: stock.price,
            stock: stock.stock,
            manufacturer: stock.manufacturer,
            composition: stock.category,
            expiry: stock.expiryDate ? new Date(stock.expiryDate).toLocaleDateString('en-IN') : null,
            prescriptionRequired: stock.prescriptionRequired
        }
    });
}));

app.post('/api/validate-prescription', upload.single('prescription'), route(async (req, res) => {
    if (!req.file) return res.status(400).json({ valid: false, message: 'No prescription image provided' });

    const stock = await inventoryAgent.checkStock(textFrom(req, 'medicineName'));
    if (!stock.found) return res.status(404).json({ valid: false, message: stock.message });

    const result = await prescriptionValidator.validatePrescription(req.file.buffer, stock.name);
    res.json({
        valid: result.valid,
        message: result.message,
        confidence: result.confidence,
        prescriptionId: result.valid ? prescriptions.approve(stock.medicineId) : null
    });
}));

app.post('/api/create-order', route(async (req, res) => {
    const orderData = req.body || {};
    const { prescriptionId } = orderData;

    const result = await orchestrator.processOrder(
        orderData,
        req.get('x-session-id'),
        medicineId => prescriptions.isValid(prescriptionId, medicineId)
    );
    if (!result.success) return res.status(400).json(result);

    // Use up the prescription before saving, so two orders sent at once cannot share it.
    if (result.prescriptionVerified && !prescriptions.use(prescriptionId)) {
        return res.status(409).json({ success: false, message: 'This prescription was already used. Please upload it again.' });
    }
    if (!(await saveOrder(result))) {
        return res.status(409).json({ success: false, message: 'Sorry, this medicine just went out of stock.' });
    }

    const { success: smsSent } = await sms.sendSms(result.customer.phone,
        `PharmacyAI: order received. ${result.medicine} x${result.quantity} = Rs.${result.totalAmount} (${result.paymentMethod}). ID: ${result.orderId}`);

    const { customer, medicineId, ...publicResult } = result;
    res.json({
        ...publicResult,
        smsSent,
        paymentQr: await createPaymentQr(result),
        traceUrl: getTraceUrl(result.traceId)
    });
}));

// Null when UPI_ID is not set, so customers are never shown a stranger's UPI ID.
async function createPaymentQr(order) {
    if (order.paymentMethod !== 'UPI' || !process.env.UPI_ID) return null;
    const params = new URLSearchParams({
        pa: process.env.UPI_ID,
        pn: process.env.SHOP_NAME || 'Medical Shop',
        am: order.totalAmount.toFixed(2),
        cu: 'INR',
        tn: order.orderId
    });
    return QRCode.toDataURL(`upi://pay?${params.toString().replace(/\+/g, '%20')}`, { width: 280 });
}

// The link in refill SMS messages opens the same page.
app.get('/order', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.get('/api/health', route(async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'healthy', database: 'connected', medicines: nlpService.medicineNames.length });
    } catch (error) {
        res.status(500).json({ status: 'unhealthy', database: 'disconnected' });
    }
}));

// ==================== STAFF ROUTES ====================
// These show or change customer and shop data, so they need the admin key.

app.put('/api/medicines/:id/refill-frequency', requireAdmin, route(async (req, res) => {
    const days = Number(req.body?.refill_frequency_days);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
        return res.status(400).json({ success: false, error: 'refill_frequency_days must be from 1 to 365' });
    }
    const [result] = await pool.query(
        'UPDATE medicines SET refill_frequency_days = ? WHERE medicine_id = ?', [days, req.params.id]);
    if (result.affectedRows === 0) return res.status(404).json({ success: false, error: 'Medicine not found' });
    res.json({ success: true });
}));

app.get('/api/order-trace/:orderId', requireAdmin, route(async (req, res) => {
    const [[order]] = await pool.query('SELECT * FROM orders WHERE order_id = ?', [req.params.orderId]);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json({
        orderId: order.order_id,
        status: order.status,
        paymentStatus: order.payment_status,
        prescriptionVerified: Boolean(order.prescription_verified),
        agentChain: JSON.parse(order.agent_chain || '[]'),
        traceId: order.trace_id,
        traceUrl: getTraceUrl(order.trace_id)
    });
}));

// Staff call this after checking that the money really arrived.
app.post('/api/admin/orders/:orderId/paid', requireAdmin, route(async (req, res) => {
    const [result] = await pool.query(
        "UPDATE orders SET payment_status = 'completed' WHERE order_id = ?", [req.params.orderId]);
    if (result.affectedRows === 0) return res.status(404).json({ success: false, error: 'Order not found' });
    res.json({ success: true });
}));

app.get('/api/sales-report', requireAdmin, route(async (req, res) => {
    const [sales] = await pool.query(`
        SELECT order_id, medicine_name, quantity, price, total_amount, payment_status, created_at
        FROM orders ORDER BY created_at DESC LIMIT 100`);
    res.json({ success: true, count: sales.length, sales });
}));

app.get('/api/refill-stats', requireAdmin, route(async (req, res) => {
    res.json(await autoRefillService.getRefillStats());
}));

app.get('/api/customer/:phone/patterns', requireAdmin, route(async (req, res) => {
    res.json(await autoRefillService.analyzeCustomerPatterns(req.params.phone));
}));

app.get('/api/customer/:phone/refill-schedule', requireAdmin, route(async (req, res) => {
    res.json(await autoRefillService.getCustomerRefillSchedule(req.params.phone));
}));

app.get('/api/customer/:phone/refill-history', requireAdmin, route(async (req, res) => {
    const [reminders] = await pool.query(
        'SELECT * FROM refill_reminders WHERE phone = ? ORDER BY sent_at DESC', [req.params.phone]);
    res.json({ success: true, count: reminders.length, reminders });
}));

app.post('/api/refill/:id/respond', requireAdmin, route(async (req, res) => {
    const found = await autoRefillService.markRefillResponded(req.params.id);
    res.status(found ? 200 : 404).json({ success: found });
}));

app.get('/api/admin/upcoming-refills', requireAdmin, route(async (req, res) => {
    const candidates = await autoRefillService.getCustomersForRefill();
    res.json({ success: true, total: candidates.length, candidates });
}));

app.post('/api/admin/trigger-refill-check', requireAdmin, route(async (req, res) => {
    const result = await autoRefillService.checkAndSendRefillReminders();
    res.status(result.error ? 500 : 200).json({ success: !result.error, ...result });
}));

app.post('/api/admin/toggle-refill-service', requireAdmin, (req, res) => {
    if (req.body?.enable) autoRefillService.start(Number(process.env.REFILL_CHECK_INTERVAL) || 24);
    else autoRefillService.stop();
    res.json({ success: true, running: autoRefillService.isRunning });
});

// ==================== ERRORS ====================

app.use('/api', (req, res) => res.status(404).json({ success: false, message: 'No such API route' }));

app.use((error, req, res, next) => {
    const status = error instanceof multer.MulterError ? 400 : (error.status || 500);
    if (status >= 500) console.error(`❌ ${req.method} ${req.path}:`, error.message);
    const message = status >= 500 ? 'Something went wrong. Please try again.' : error.message;
    res.status(status).json({ success: false, message });
});

// ==================== START ====================

async function start(port = process.env.PORT || 3000) {
    await setupDatabase();
    const medicines = await loadMedicinesIntoNLP();
    if (process.env.ENABLE_AUTO_REFILL === 'true') {
        autoRefillService.start(Number(process.env.REFILL_CHECK_INTERVAL) || 24);
    }

    return new Promise((resolve, reject) => {
        const server = app.listen(port, () => {
            const on = value => (value ? 'on' : 'off');
            console.log(`🚀 Medical Shop is running: http://localhost:${server.address().port}`);
            console.log(`   Medicines: ${medicines} | OpenAI: ${on(llmService.openai)} | SMS: ${on(sms.isConfigured())}`
                + ` | UPI QR: ${on(process.env.UPI_ID)} | Auto refill: ${on(autoRefillService.isRunning)}`);
            resolve(server);
        });
        server.on('error', reject);
    });
}

if (require.main === module) {
    start().catch(error => {
        console.error('❌ Could not start:', error.message);
        process.exit(1);
    });
}

module.exports = { start };
