const { pool } = require('../config/database');

// Saves the order and takes the stock together: either both happen or neither.
// Returns false if someone else bought the last units in the meantime.
async function saveOrder(order) {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        const [update] = await connection.query(
            'UPDATE medicines SET stock = stock - ? WHERE medicine_id = ? AND stock >= ?',
            [order.quantity, order.medicineId, order.quantity]
        );
        if (update.affectedRows === 0) {
            await connection.rollback();
            return false;
        }

        await connection.query(
            `INSERT INTO orders
             (order_id, medicine_name, quantity, price, total_amount, user_name, phone, address,
              status, payment_status, prescription_verified, agent_chain, trace_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?)`,
            [
                order.orderId, order.medicine, order.quantity, order.price, order.totalAmount,
                order.customer.userName, order.customer.phone, order.customer.address,
                order.paymentStatus, order.prescriptionVerified,
                JSON.stringify(order.chainOfThought), order.traceId
            ]
        );
        await connection.commit();
        return true;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

module.exports = { saveOrder };
