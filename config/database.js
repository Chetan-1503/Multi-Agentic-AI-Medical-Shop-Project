require('dotenv').config();
const mysql = require('mysql2');

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'pharmacy_db',
    port: process.env.DB_PORT || 3306,
    waitForConnections: true,
    connectionLimit: 10
}).promise();

async function tableExists(table) {
    const [rows] = await pool.query(
        'SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table]
    );
    return rows.length > 0;
}

// Table, column and definition come only from the constants below.
// Returns true when the column had to be added.
async function ensureColumn(table, column, definition) {
    const [rows] = await pool.query(
        'SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [table, column]
    );
    if (rows.length > 0) return false;
    await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    console.log(`✅ Added ${table}.${column}`);
    return true;
}

// Creates missing tables and upgrades databases made by older versions.
async function setupDatabase() {
    if (!(await tableExists('medicines'))) {
        throw new Error("The 'medicines' table is missing. Run database/schema.sql first (see README).");
    }

    if (await ensureColumn('medicines', 'prescription_req', 'BOOLEAN DEFAULT FALSE')) {
        await pool.query(`
            UPDATE medicines SET prescription_req = TRUE
            WHERE category IN ('Antibiotics', 'Antidepressants', 'Antipsychotics', 'Opioids', 'Sedatives', 'Hormones')
        `);
    }
    await ensureColumn('medicines', 'refill_frequency_days', 'INT DEFAULT 30');

    await pool.query(`
        CREATE TABLE IF NOT EXISTS orders (
            order_id VARCHAR(50) PRIMARY KEY,
            medicine_name VARCHAR(255) NOT NULL,
            quantity INT NOT NULL,
            price DECIMAL(10,2) NOT NULL,
            total_amount DECIMAL(10,2) NOT NULL,
            user_name VARCHAR(255) NOT NULL,
            phone VARCHAR(20) NOT NULL,
            address TEXT NOT NULL,
            status VARCHAR(20) DEFAULT 'pending',
            payment_status VARCHAR(20) DEFAULT 'pending',
            prescription_verified BOOLEAN DEFAULT FALSE,
            prescription_path VARCHAR(255),
            consumption_rate DECIMAL(5,2) NULL,
            agent_chain TEXT,
            trace_id VARCHAR(100),
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP
        )
    `);
    await ensureColumn('orders', 'prescription_verified', 'BOOLEAN DEFAULT FALSE');
    await ensureColumn('orders', 'consumption_rate', 'DECIMAL(5,2) NULL');

    await pool.query(`
        CREATE TABLE IF NOT EXISTS refill_reminders (
            id INT AUTO_INCREMENT PRIMARY KEY,
            customer_name VARCHAR(255) NOT NULL,
            phone VARCHAR(20) NOT NULL,
            medicine_name VARCHAR(255) NOT NULL,
            message TEXT,
            generated_by VARCHAR(50),
            days_until_refill INT,
            last_order_id VARCHAR(50),
            responded BOOLEAN DEFAULT FALSE,
            responded_at TIMESTAMP NULL,
            sms_sid VARCHAR(255),
            sent_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_phone (phone)
        ) DEFAULT CHARSET=utf8mb4
    `);
    await ensureColumn('refill_reminders', 'sent_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP');
    await ensureColumn('refill_reminders', 'responded_at', 'TIMESTAMP NULL');
    await ensureColumn('refill_reminders', 'last_order_id', 'VARCHAR(50)');
    await ensureColumn('refill_reminders', 'sms_sid', 'VARCHAR(255)');
}

module.exports = { pool, setupDatabase };
