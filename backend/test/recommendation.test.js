const test = require('node:test');
const assert = require('node:assert/strict');
const { recommendSeats } = require('../src/services/recommendationService');
const { calculateSeatPrice } = require('../src/services/bookingService');

test('seat pricing applies category multipliers', () => {
    assert.equal(calculateSeatPrice(200, 'Silver'), 200);
    assert.equal(calculateSeatPrice(200, 'Gold'), 300);
    assert.equal(calculateSeatPrice(200, 'Platinum'), 400);
});

test('recommendation returns a contiguous group when one exists', () => {
    const seats = Array.from({ length: 8 }, (_, index) => ({
        screen_seat_id: index + 1,
        show_id: 1,
        seat_number: `C${index + 1}`,
        seat_category: 'Gold',
        is_accessible: false,
        status: 'available'
    }));
    const result = recommendSeats(seats, 3, 'viewing,family');
    assert.equal(result.recommended.length, 3);
    const columns = result.recommended.map(seat => Number(seat.seat_number.slice(1)));
    assert.equal(columns[1], columns[0] + 1);
    assert.equal(columns[2], columns[1] + 1);
    assert.match(result.reason, /available together/);
});

test('recommendation handles sold-out shows', () => {
    assert.deepEqual(recommendSeats([], 2, 'viewing').recommended, []);
});
