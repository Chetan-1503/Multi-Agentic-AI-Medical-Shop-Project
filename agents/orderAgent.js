const { randomUUID } = require('crypto');

const MAX_QUANTITY = 1000;

class OrderAgent {
    constructor() {
        this.name = 'OrderAgent';
    }

    // Checks what the customer sent. Price is never taken from the customer:
    // the orchestrator sets it from the database.
    process(orderData) {
        const error = this.findProblem(orderData);
        if (error) {
            return { valid: false, message: error, agent: this.name };
        }

        return {
            valid: true,
            orderId: `ORD_${randomUUID()}`,
            medicine: orderData.medicine.trim(),
            quantity: Number(orderData.quantity),
            userName: orderData.userName.trim(),
            phone: orderData.phone.replace(/[\s-]/g, ''),
            address: orderData.address.trim(),
            paymentMethod: String(orderData.paymentMethod || 'UPI').toUpperCase(),
            agent: this.name,
            timestamp: new Date().toISOString()
        };
    }

    findProblem(order) {
        const hasText = value => typeof value === 'string' && value.trim() !== '';
        const quantity = Number(order.quantity);

        if (!hasText(order.medicine)) return 'Medicine name is required';
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
            return `Quantity must be a whole number from 1 to ${MAX_QUANTITY}`;
        }
        if (!hasText(order.userName)) return 'Name is required';
        if (!hasText(order.phone) || !/^\+?\d{10,15}$/.test(order.phone.replace(/[\s-]/g, ''))) {
            return 'A valid phone number is required';
        }
        if (!hasText(order.address)) return 'Delivery address is required';
        if (!['UPI', 'COD'].includes(String(order.paymentMethod || 'UPI').toUpperCase())) {
            return 'Payment method must be UPI or COD';
        }
        return null;
    }
}

module.exports = OrderAgent;
