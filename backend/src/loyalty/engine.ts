/** Pure loyalty calculations. Money in paise, points as whole numbers. */
export interface Rules {
  earnPoints: number; perPaise: number;
  redeemPoints: number; redeemPaise: number; minRedeemPoints: number;
}
export const DEFAULT_RULES: Rules = {
  earnPoints: 10, perPaise: 10_000, redeemPoints: 100, redeemPaise: 1_000, minRedeemPoints: 100,
};
function whole(...values: number[]) {
  for (const v of values)
    if (!Number.isSafeInteger(v) || v < 0) throw new RangeError(`expected a non-negative whole number, got ${v}`);
}
export function pointsEarned(amountPaise: number, r: Rules = DEFAULT_RULES): number {
  whole(amountPaise, r.earnPoints, r.perPaise);
  if (r.perPaise === 0) throw new RangeError('perPaise must be above zero');
  return Number((BigInt(amountPaise) * BigInt(r.earnPoints)) / BigInt(r.perPaise));
}
/** Redeems whole blocks only and never discounts more than the bill. */
export function redemption(requested: number, balance: number, billPaise: number, r: Rules = DEFAULT_RULES) {
  whole(requested, billPaise, r.redeemPoints, r.redeemPaise);
  if (r.redeemPoints === 0 || r.redeemPaise === 0) throw new RangeError('redeem rule must be above zero');
  if (requested > balance) throw new RangeError('insufficient points');
  if (requested < r.minRedeemPoints) throw new RangeError('below minimum redemption');
  const blocks = Math.min(Math.floor(requested / r.redeemPoints), Math.floor(billPaise / r.redeemPaise));
  const points = blocks * r.redeemPoints;
  if (points < r.minRedeemPoints) throw new RangeError('bill too small to redeem');
  return { points, discountPaise: blocks * r.redeemPaise };
}
/** Points to take back for this refund. Cumulative, so split refunds never drift. */
export function pointsToReverse(earned: number, billPaise: number, refundedBefore: number, refundNow: number): number {
  whole(earned, billPaise, refundedBefore, refundNow);
  if (billPaise === 0 || refundedBefore + refundNow > billPaise) throw new RangeError('refund exceeds bill');
  const upTo = (paise: number) => Number((BigInt(earned) * BigInt(paise)) / BigInt(billPaise));
  return upTo(refundedBefore + refundNow) - upTo(refundedBefore);
}
/** Buy N get 1 free: pass the stamps held and paid items now bought. */
export function stamps(held: number, bought: number, buy = 5) {
  whole(held, bought, buy);
  if (buy === 0) throw new RangeError('buy must be above zero');
  const total = held + bought;
  return { freeItems: Math.floor(total / buy), stampsLeft: total % buy };
}
