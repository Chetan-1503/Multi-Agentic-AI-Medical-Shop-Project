// Rules that need no database. Run all tests with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const NLPService = require('../services/nlpService');
const PrescriptionStore = require('../services/prescriptionStore');
const PrescriptionValidator = require('../prescriptionValidator');
const OrderAgent = require('../agents/orderAgent');

const nlp = new NLPService();
nlp.initializeMedicineDatabase([
    'Paracetamol 500mg', 'Ibuprofen 400mg', 'Cetirizine 10mg', 'Omeprazole 20mg',
    'Metformin 500mg', 'Atorvastatin 10mg', 'Amoxicillin 500mg', 'Azithromycin 500mg'
].map(name => ({ name })));

test('ordinary sentences never turn into a medicine', () => {
    const sentences = [
        'something for headache', 'I have fever and cold', 'I met a doctor yesterday', 'where is my order',
        'hello', 'I have a peptic ulcer', 'give me something for my stomach', 'please help me order medicine',
        'what is the time', 'camera', 'I want to order', 'paragraph', 'from the pharmacy', 'thank you'
    ];
    for (const sentence of sentences) {
        assert.equal(nlp.findMedicine(sentence).medicine, null, sentence);
    }
});

test('exact names are certain, everything else must be confirmed', () => {
    assert.deepEqual(nlp.findMedicine('I need 2 Paracetamol 500mg'), { medicine: 'Paracetamol 500mg', certain: true });
    assert.deepEqual(nlp.findMedicine('order metformin'), { medicine: 'Metformin 500mg', certain: true });
    for (const [typed, expected] of [
        ['paracetmol', 'Paracetamol 500mg'], ['dolo 650', 'Paracetamol 500mg'],
        ['azithromicin', 'Azithromycin 500mg'], ['paracetamol 650mg', 'Paracetamol 500mg']
    ]) {
        assert.deepEqual(nlp.findMedicine(typed), { medicine: expected, certain: false }, typed);
    }
});

test('a strength is not read as a quantity', () => {
    assert.equal(nlp.extractQuantity('paracetamol 10 mg'), null);
    assert.equal(nlp.extractQuantity('dolo 650'), null);
    assert.equal(nlp.extractQuantity('2 paracetamol 500mg'), 2);
    assert.equal(nlp.extractQuantity('150 tablets of paracetamol'), 150);
    assert.equal(nlp.extractQuantity('two strips'), 2);
});

test('prescriptions', () => {
    const validator = new PrescriptionValidator();
    const check = (text, medicine = 'Azithromycin 500mg') => validator.analyzePrescription(text, medicine).valid;

    assert.equal(check('City Clinic Dr. A Rao MBBS 12/12/2026 Rx Azithromycin 500 mg once daily'), true);
    assert.equal(check('City Clinic Dr. A Rao 12/12/2026 Rx Streptomycin 500mg'), false, 'similar name');
    assert.equal(check('City Clinic Dr. A Rao 12/12/2026 Rx Azithromycin 250mg'), false, 'other strength');
    assert.equal(check('shopping list: azithromycin'), false, 'no doctor or date');
    assert.equal(check('children 12/12/2026 azithromycin 500mg'), false, '"dr" inside a word');
    assert.equal(check(''), false);
});

test('a prescription check works once, for one medicine', () => {
    const store = new PrescriptionStore();
    const id = store.approve(7);
    assert.equal(store.isValid(id, 7), true);
    assert.equal(store.isValid(id, 8), false);
    assert.equal(store.isValid('made-up', 7), false);
    assert.equal(store.use(id), true);
    assert.equal(store.use(id), false);
});

test('order details are checked', () => {
    const agent = new OrderAgent();
    const order = { medicine: 'x', quantity: 1, userName: 'A', phone: '98765 43210', address: 'Kolhapur' };
    assert.equal(agent.process(order).valid, true);
    for (const bad of [{ quantity: 0 }, { quantity: -5 }, { quantity: 1.5 }, { quantity: 'abc' }, { phone: '123' },
        { phone: 9876543210 }, { userName: ' ' }, { address: '' }, { paymentMethod: 'FREE' }]) {
        assert.equal(agent.process({ ...order, ...bad }).valid, false, JSON.stringify(bad));
    }
});
