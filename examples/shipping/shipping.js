function shippingFee(subtotalCents, discountCents = 0) {
  const netCents = subtotalCents - discountCents;
  return netCents > 5000 ? 0 : 500;
}

module.exports = { shippingFee };
