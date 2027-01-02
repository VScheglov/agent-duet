const test = require('node:test');
const assert = require('node:assert/strict');
const { shippingFee } = require('./shipping');

test('small orders incur a flat shipping fee', () => {
  assert.equal(shippingFee(1300), 500);
});

test('large orders qualify for free shipping', () => {
  assert.equal(shippingFee(6000), 0);
});

test('eligibility is calculated after discounts', () => {
  assert.equal(shippingFee(5200, 400), 500);
});
