const { randomUUID } = require('crypto');
const { createTrace, createSpan, endSpan } = require('../config/observability');
const OrderAgent = require('./orderAgent');
const InventoryAgent = require('./inventoryAgent');
const PaymentAgent = require('./paymentAgent');

class AgentOrchestrator {
    constructor() {
        this.orderAgent = new OrderAgent();
        this.inventoryAgent = new InventoryAgent();
        this.paymentAgent = new PaymentAgent();
    }

    // Order -> Inventory -> Payment. Any agent can stop the order.
    // isPrescriptionValid(medicineId) must be answered by the server, not the customer.
    async processOrder(orderData, sessionId, isPrescriptionValid = () => false) {
        const startTime = Date.now();
        sessionId = sessionId || `session_${randomUUID()}`;
        const trace = await createTrace(sessionId);
        const chainOfThought = [];

        const record = (agent, action, output) => {
            const span = createSpan(trace, `${agent}_${action}`);
            endSpan(span, { message: output.message, approved: output.approved });
            chainOfThought.push({ agent, action, output, timestamp: new Date().toISOString() });
            return output;
        };
        const stop = (message, extra = {}) => ({
            success: false, message, chainOfThought, traceId: trace.id, sessionId, ...extra
        });

        try {
            const order = this.orderAgent.process(orderData);
            record('OrderAgent', 'validate_order', {
                message: order.valid ? '✅ Order details are complete' : `❌ ${order.message}`
            });
            if (!order.valid) return stop(order.message);

            const inventory = await this.inventoryAgent.checkStock(order.medicine);
            record('InventoryAgent', 'check_stock', {
                message: inventory.found ? `Found ${inventory.name}` : inventory.message
            });

            const prescriptionVerified = Boolean(
                inventory.found && inventory.prescriptionRequired && isPrescriptionValid(inventory.medicineId)
            );
            const stockDecision = record('InventoryAgent', 'make_decision',
                this.inventoryAgent.makeDecision(inventory, order.quantity, prescriptionVerified));
            if (!stockDecision.approved) {
                return stop(stockDecision.message, { prescriptionRequired: stockDecision.prescriptionRequired || false });
            }

            // From here on, name and price are the ones in the database.
            order.medicineId = inventory.medicineId;
            order.medicine = inventory.name;
            order.price = inventory.price;
            order.totalAmount = Math.round(inventory.price * order.quantity * 100) / 100;

            const payment = this.paymentAgent.processPayment(order);
            const paymentDecision = record('PaymentAgent', 'make_decision', this.paymentAgent.makeDecision(payment));
            if (!paymentDecision.approved) return stop(paymentDecision.message);

            return {
                success: true,
                message: 'Order approved by all agents',
                orderId: order.orderId,
                medicineId: order.medicineId,
                medicine: order.medicine,
                quantity: order.quantity,
                price: order.price,
                totalAmount: order.totalAmount,
                customer: { userName: order.userName, phone: order.phone, address: order.address },
                paymentMethod: payment.method,
                paymentStatus: payment.status,
                prescriptionVerified,
                chainOfThought,
                traceId: trace.id,
                sessionId,
                processingTime: Date.now() - startTime
            };
        } catch (error) {
            console.error('Agent orchestration error:', error);
            return stop('Something went wrong while processing the order. Please try again.');
        }
    }
}

module.exports = AgentOrchestrator;
