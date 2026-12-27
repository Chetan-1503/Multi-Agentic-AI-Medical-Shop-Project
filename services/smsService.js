const twilio = require('twilio');

let client = null;
if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    try {
        client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
    } catch (error) {
        console.error('❌ Twilio initialization failed:', error.message);
    }
}

const isConfigured = () => Boolean(client && process.env.TWILIO_PHONE_NUMBER);

// 10-digit numbers are treated as Indian numbers.
function formatPhone(phone) {
    const digits = String(phone).replace(/[^\d+]/g, '');
    if (digits.startsWith('+')) return digits;
    return digits.length === 10 ? `+91${digits}` : `+${digits}`;
}

// Never throws: a failed SMS must not break an order.
async function sendSms(phone, body) {
    if (!isConfigured()) return { success: false, error: 'SMS is not configured' };
    try {
        const sms = await client.messages.create({
            body, from: process.env.TWILIO_PHONE_NUMBER, to: formatPhone(phone)
        });
        return { success: true, sid: sms.sid };
    } catch (error) {
        const hint = error.code === 21608 ? ' (trial account: verify this number in the Twilio console)' : '';
        console.error(`❌ SMS failed: ${error.message}${hint}`);
        return { success: false, error: error.message };
    }
}

module.exports = { isConfigured, formatPhone, sendSms };
