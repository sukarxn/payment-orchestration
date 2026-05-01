/**
 * Convert paise to rupees
 */
function paiseToRupees(paise) {
  return (paise / 100).toFixed(2);
}

/**
 * Convert rupees to paise
 * Always use paise for calculations to avoid floating point issues
 */
function rupeesToPaise(rupees) {
  return Math.round(rupees * 100);
}

module.exports = {
  paiseToRupees,
  rupeesToPaise,
};
