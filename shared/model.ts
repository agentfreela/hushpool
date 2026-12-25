export const LEVELS = 16;
export const UNIT = 1_000_000n;
export const MAX_BUDGET = 1_000_000n * UNIT + 15n;

export type Config = { floorRaise: bigint; raiseStep: bigint; saleUnits: bigint };
export type ModelBid = { budget: bigint };
export type Outcome = { tokens: bigint; refund: bigint };
export type Result = { raise: bigint; outcomes: Outcome[] };

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

export const sealBudget = (dollars: bigint, level: number) => ((dollars * UNIT) & ~15n) | BigInt(level);
export const levelOf = (budget: bigint) => Number(budget & 15n);
export const raiseAt = (c: Config, level: number) => c.floorRaise + c.raiseStep * BigInt(level);

export function settle(c: Config, bids: ModelBid[]): Result {
  const budgets = bids.map((b) => (b.budget <= MAX_BUDGET ? b.budget : 0n));
  const demand = Array.from({ length: LEVELS }, (_, level) =>
    budgets.filter((b) => levelOf(b) >= level).reduce((a, b) => a + b, 0n),
  );
  const refundAll = { raise: 0n, outcomes: budgets.map((b) => ({ tokens: 0n, refund: b })) };
  if (demand[0] < c.floorRaise) return refundAll;

  const raise = demand.map((d, level) => min(d, raiseAt(c, level))).reduce(max, 0n);
  const clearing = Number((raise - c.floorRaise) / c.raiseStep);
  const rationed = (raise - c.floorRaise) % c.raiseStep === 0n;
  const above = clearing + 1 < LEVELS ? demand[clearing + 1] : 0n;
  const wanted = demand[clearing] - above;
  const ratio = !rationed ? 0n : wanted === raise - above ? 65535n : ((raise - above) << 16n) / wanted;

  const outcomes = budgets.map((b) => {
    const level = levelOf(b);
    let paid = 0n;
    let credited = 0n;
    if (level > clearing) paid = credited = b;
    else if (level === clearing && rationed) {
      credited = (b * ratio) >> 16n;
      paid = min(b, ((b * ratio + b) >> 16n) + 1n);
    }
    return { tokens: (credited * c.saleUnits) / raise, refund: b - paid };
  });
  return { raise, outcomes };
}
