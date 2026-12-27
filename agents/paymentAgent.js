const { randomUUID } = require('crypto');

// There is no payment gateway yet, so nothing here can know that money arrived.
// Every order starts as "pending"; mark it paid only after checking the payment.
class PaymentAgent {
    constructor() {
        this.name = 'PaymentAgent';
    }

    processPayment(order) {
        return {
            paymentId: `PAY_${randomUUID()}`,
            amount: order.totalAmount,
            currency: 'INR',
            status: 'pending',
            method: order.paymentMethod,
            agent: this.name,
            timestamp: new Date().toISOString()
        };
    }

    makeDecision(payment) {
        const approved = payment.amount > 0;
        return {
            approved,
            message: !approved
                ? '❌ Order amount is not valid'
                : payment.method === 'COD'
                    ? '✅ COD selected. Payment will be collected on delivery'
                    : '✅ UPI selected. Waiting for payment',
            paymentId: payment.paymentId,
            agent: this.name
        };
    }
}

module.exports = PaymentAgent;
