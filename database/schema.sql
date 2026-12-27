-- Tables and sample data for the Multi-Agentic AI Medical Shop.
-- Run once:  mysql -u root -p < database/schema.sql

CREATE DATABASE IF NOT EXISTS pharmacy_db CHARACTER SET utf8mb4;
USE pharmacy_db;

CREATE TABLE IF NOT EXISTS medicines (
    medicine_id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL UNIQUE,
    category VARCHAR(100),
    manufacturer VARCHAR(255),
    cost_price DECIMAL(10,2) NOT NULL DEFAULT 0,
    selling_price DECIMAL(10,2) NOT NULL,
    stock INT NOT NULL DEFAULT 0,
    expiry_date DATE,
    prescription_req BOOLEAN DEFAULT FALSE,
    refill_frequency_days INT DEFAULT 30
);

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
    consumption_rate DECIMAL(5,2) NULL,   -- tablets per day, if known
    agent_chain TEXT,
    trace_id VARCHAR(100),
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_orders_phone (phone)
);

-- Sample stock, for trying the app. Prices are examples only.
INSERT IGNORE INTO medicines
    (name, category, manufacturer, cost_price, selling_price, stock, expiry_date, prescription_req, refill_frequency_days)
VALUES
    ('Paracetamol 500mg',  'Pain Relief',  'Sample Pharma', 1.00,  2.00, 500, DATE_ADD(CURDATE(), INTERVAL 18 MONTH), FALSE, 30),
    ('Ibuprofen 400mg',    'Pain Relief',  'Sample Pharma', 2.00,  4.00, 300, DATE_ADD(CURDATE(), INTERVAL 18 MONTH), FALSE, 30),
    ('Cetirizine 10mg',    'Allergy',      'Sample Pharma', 1.50,  3.00, 400, DATE_ADD(CURDATE(), INTERVAL 12 MONTH), FALSE, 30),
    ('Omeprazole 20mg',    'Acidity',      'Sample Pharma', 3.00,  6.00, 250, DATE_ADD(CURDATE(), INTERVAL 12 MONTH), FALSE, 30),
    ('Metformin 500mg',    'Diabetes',     'Sample Pharma', 2.50,  5.00, 350, DATE_ADD(CURDATE(), INTERVAL 24 MONTH), TRUE,  30),
    ('Atorvastatin 10mg',  'Cholesterol',  'Sample Pharma', 5.00,  9.00, 200, DATE_ADD(CURDATE(), INTERVAL 24 MONTH), TRUE,  30),
    ('Amoxicillin 500mg',  'Antibiotics',  'Sample Pharma', 6.00, 11.00, 150, DATE_ADD(CURDATE(), INTERVAL 12 MONTH), TRUE,  7),
    ('Azithromycin 500mg', 'Antibiotics',  'Sample Pharma', 14.00, 24.00, 100, DATE_ADD(CURDATE(), INTERVAL 12 MONTH), TRUE,  7);
