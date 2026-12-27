// Runs the real server against a separate test database, which it creates and
// deletes itself. Uses DB_HOST, DB_USER and DB_PASSWORD. Skipped without MySQL.
process.env.DB_NAME = 'medical_shop_test';
process.env.ADMIN_API_KEY = 'test-admin-key';
process.env.UPI_ID = 'shop@example';
for (const key of ['OPENAI_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'LANGFUSE_PUBLIC_KEY', 'ENABLE_AUTO_REFILL']) {
    process.env[key] = '';
}
require('dotenv').config();

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

let admin, server, base, pool;
let skip = false;

before(async () => {
    try {
        admin = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost', port: process.env.DB_PORT || 3306,
            user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', multipleStatements: true
        });
    } catch (error) {
        skip = `MySQL is not available (${error.code})`;
        return;
    }
    const schema = fs.readFileSync(path.join(__dirname, '../database/schema.sql'), 'utf8')
        .replaceAll('pharmacy_db', process.env.DB_NAME);
    await admin.query(`DROP DATABASE IF EXISTS ${process.env.DB_NAME}; ${schema}`);

    pool = require('../config/database').pool;
    server = await require('../server').start(0);
    base = `http://localhost:${server.address().port}`;
});

after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (pool) await pool.end();
    if (admin) {
        await admin.query(`DROP DATABASE IF EXISTS ${process.env.DB_NAME}`);
        await admin.end();
    }
});

const dbTest = (name, run) => test(name, async t => (skip ? t.skip(skip) : run()));

async function call(method, url, body, headers = {}) {
    const response = await fetch(base + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body && JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
}
const order = extra => call('POST', '/api/create-order', {
    medicine: 'Paracetamol 500mg', quantity: 5, userName: 'Test', phone: '9876543210', address: 'Kolhapur', ...extra
});
const stockOf = async name => (await pool.query('SELECT stock FROM medicines WHERE name = ?', [name]))[0][0].stock;

dbTest('price comes from the database and stock goes down', async () => {
    const before = await stockOf('Paracetamol 500mg');
    const { body } = await order({ price: 0.01 });
    assert.equal(body.success, true);
    assert.equal(body.totalAmount, 10);
    assert.equal(body.paymentStatus, 'pending');
    assert.equal(body.smsSent, false);
    assert.match(body.paymentQr, /^data:image\/png/);
    assert.equal(JSON.stringify(body).includes('cost'), false);
    assert.equal(await stockOf('Paracetamol 500mg'), before - 5);

    await order({ medicine: 'paracetamol' });
    assert.equal(await stockOf('Paracetamol 500mg'), before - 10, 'a short name also takes stock');
});

dbTest('two customers cannot buy the same last units', async () => {
    await pool.query("UPDATE medicines SET stock = 10 WHERE name = 'Ibuprofen 400mg'");
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => order({ medicine: 'Ibuprofen 400mg', quantity: 4 })));
    assert.equal(results.filter(r => r.body.success).length, 2);
    assert.equal(await stockOf('Ibuprofen 400mg'), 2);
});

dbTest('the browser cannot claim that a prescription is valid', async () => {
    const { status, body } = await order({
        medicine: 'Azithromycin 500mg', prescriptionValidated: true, prescriptionRequired: false, prescriptionId: 'fake'
    });
    assert.equal(status, 400);
    assert.equal(body.prescriptionRequired, true);
});

dbTest('expired medicine is not sold', async () => {
    await pool.query("UPDATE medicines SET expiry_date = '2020-01-01' WHERE name = 'Omeprazole 20mg'");
    const { body } = await order({ medicine: 'Omeprazole 20mg' });
    assert.equal(body.success, false);
    assert.match(body.message, /expired/);
});

dbTest('customer data needs the admin key', async () => {
    for (const url of ['/api/sales-report', '/api/customer/9876543210/patterns', '/api/admin/upcoming-refills', '/api/refill-stats']) {
        assert.equal((await call('GET', url)).status, 401, url);
        const { status, body } = await call('GET', url, null, { 'x-admin-key': 'test-admin-key' });
        assert.equal(status, 200, url);
        assert.equal(body.success, true, url);
    }
});

dbTest('old orders are found for refill reminders', async () => {
    await pool.query(`INSERT INTO orders (order_id, medicine_name, quantity, price, total_amount, user_name, phone, address, status, created_at)
        VALUES ('OLD1', 'Cetirizine 10mg', 30, 3, 90, 'Old', '9000000000', 'x', 'approved', DATE_SUB(NOW(), INTERVAL 28 DAY))`);
    const { body } = await call('GET', '/api/admin/upcoming-refills', null, { 'x-admin-key': 'test-admin-key' });
    assert.deepEqual(body.candidates.map(c => [c.lastOrderId, c.daysUntilRefill]), [['OLD1', 2]]);
});

dbTest('symptoms do not start an order', async () => {
    const { body } = await call('POST', '/api/process-message', { message: 'something for headache', state: 'idle' });
    assert.equal(body.action, 'processNormally');
});
