#!/usr/bin/env node
// The player distribution inlines the shared history decoder for standalone use.
// Restrict events to the original controller and NFT before decoding. A transaction
// can include several actions, so match request IDs and pair logs by transaction.
export function cardRequestFromEvents(kind, id, status, events, createdAt) {
  const eq = (a, b) => a != null && b != null && String(a).toLowerCase() === String(b).toLowerCase();
  const requireHistory = (ok, detail) => {
    if (!ok) throw new Error(`Missing or inconsistent ${kind} history for request ${id} (${detail})`);
  };
  status = Number(status);
  if (status === 0) return { status };
  requireHistory(status === 1 || status === 3, "status");
  const controller = kind === "tierUpgrade" ? "upgrade" : kind;
  const one = (rows, field) => {
    requireHistory(rows.length === 1, field);
    return rows[0];
  };
  const actions = events.filter((e) => e.contract === controller && eq(e.args.requestId, id));
  const requested = one(actions.filter((e) => ["ReforgeRequested", "UpgradeRequested", "TierUpgradeRequested", "FusionRequested"].includes(e.name)), "request");
  const { args: r, hash, address } = requested;
  requireHistory(hash && address, "origin");
  const tier = kind === "tierUpgrade";
  if (controller === "upgrade" && (requested.name === "TierUpgradeRequested") !== tier) return { status: 0 };
  const event = (name, txHash) => one(actions.filter((e) =>
    e.name === name && eq(e.address, address) && (!txHash || eq(txHash, e.hash))), name);
  const terms = event({ reforge: "ReforgeTerms", fusion: "FusionTerms", upgrade: "UpgradeTerms" }[controller], hash).args;
  const done = status === 3 ? event("CardSettled") : null;
  requireHistory(done ? done.hash && BigInt(done.args.seed) > 0n : !actions.some((e) => e.name === "CardSettled"), "settlement");
  const result = (name) => event(name, done.hash).args;
  const base = { buyer: r.buyer, status, seed: done ? BigInt(done.args.seed) : 0n, feePolicyVersion: Number(terms.feePolicyVersion) };
  const lock = (tokenId) => one(events.filter((e) => e.contract === "nft" && e.name === "GameplayLockReserved" &&
    eq(e.hash, hash) && eq(e.args.tokenId, tokenId) && eq(e.args.locker, address) && eq(e.args.beneficiary, r.buyer)), "NFT lock").args;
  if (kind !== "fusion") Object.assign(base, {
    fee: BigInt(r.fee), rulesVersion: Number(terms.rulesVersion),
    ...(createdAt == null ? {} : { createdAt: BigInt(createdAt) }),
  });
  if (kind === "reforge") {
    const reserved = lock(r.tokenId);
    requireHistory(eq(reserved.lockKey, r.lockKey) && eq(reserved.revision, r.lockedRevision) && eq(reserved.data, r.mask), "reforge lock");
    if (done) {
      const finish = result("ReforgeFinished");
      requireHistory(eq(finish.tokenId, r.tokenId) && eq(finish.buyer, r.buyer), "reforge result");
    }
    return { ...base, tokenId: BigInt(r.tokenId), mask: Number(r.mask), lockKey: r.lockKey, lockedRevision: BigInt(r.lockedRevision),
      beforeGenes: BigInt(terms.beforeGenes), positiveOnly: terms.positiveOnly, beforeAffixes: terms.beforeAffixes.map((word) => ({
        kind: Number(word.kind), quality: Number(word.quality), bps: Number(word.bps), absolute: word.absolute,
      })) };
  }
  const tokenIds = (tier ? [r.mainTokenId, ...r.materialIds] : r.tokenIds).map(BigInt);
  const locks = tokenIds.map(lock);
  requireHistory(new Set(tokenIds).size === (kind === "fusion" ? 8 : 3) && locks.every((l) => eq(l.data, 0)), "materials");
  Object.assign(base, { tokenIds, lockKeys: locks.map((l) => l.lockKey), lockedRevisions: locks.map((l) => BigInt(l.revision)) });
  if (kind === "fusion") {
    if (done) result("FusionRandomSettled");
    return { ...base, estimate: BigInt(r.estimate), spreadBps: Number(terms.spreadBps), feeBps: Number(terms.feeBps) };
  }
  base.position = Number(r.position);
  if (tier) {
    const finish = done && result("TierUpgradeFinished");
    if (finish) requireHistory(eq(finish.tokenId, tokenIds[0]) && eq(finish.buyer, r.buyer), "tier result");
    return { ...base, quality: Number(r.quality), sourceTier: Number(r.sourceTier), targetTier: Number(r.targetTier),
      successBps: Number(r.successBps), succeeded: finish?.succeeded ?? false,
      mainStateHash: terms.mainStateHash, tierFeeBps: Number(terms.tierFeeBps) };
  }
  const finish = done && result("UpgradeFinished");
  if (finish) requireHistory(eq(finish.buyer, r.buyer), "upgrade result");
  return { ...base, sourceQuality: Number(r.sourceQuality), roundId: Number(r.roundId), bonusBps: Number(terms.bonusBps),
    targetQuality: Number(done ? result("UpgradeQualityRolled").targetQuality : r.targetQuality),
    outputTokenId: finish ? BigInt(finish.tokenId) : 0n };
}

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import {
  createPublicClient,
  http,
  getAddress,
  encodeFunctionData,
  decodeFunctionData,
  decodeEventLog,
  encodeAbiParameters,
  keccak256,
  stringToHex,
  toEventSelector,
  toFunctionSelector,
  formatUnits,
  zeroAddress,
  zeroHash,
} from "viem";

export const DEFAULT_BASE_URL = "http://127.0.0.1:5174";
export const CONTRACT_KEYS = [
  "celery",
  "rules",
  "rulesState",
  "nft",
  "renderer",
  "treasury",
  "gateway",
  "mint",
  "invites",
  "reforge",
  "fusion",
  "market",
  "gate",
  "registry",
  "random",
  "upgrade",
  "controllerGuard",
];
// Identity metadata is optional for ordinary gameplay; the task reads its live adapter.
const GAME_CONTRACT_KEYS = CONTRACT_KEYS.filter((key) => key !== "gate" && key !== "registry");
export const OPTIONAL_CONTRACT_KEYS = ["settlementQueue", "wheel", "wheelStatistics", "attributes", "controllerManager", "coreUpgradeManager", "tasks", "vault", "gameplayRegistry", "celMarket", "arena", "arenaRandom", "arenaVrf", "season", "battleRules", "ladderBook"];
const REGISTRY = "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F";
const MAX = (1n << 256n) - 1n;
const definition = (required, optional = []) => ({ required, optional });
export const OPERATIONS = {
  approveToken: definition(["asset", "spender", "amountUnits"], ["celMarketAddress"]),
  setAdditionalCollectorAllowance: definition(["collector", "amountUnits"]),
  approveNft: definition(["tokenId"], ["approved"]),
  forceReleaseExternalLock: definition(["tokenId"]),
  claimTask: definition(["task"], ["expectedDay"]),
  claimTasks: definition(["taskIds"], ["expectedDay"]),
  buyDrawCredits: definition(["creditQuantity"], ["expectedDay", "maxFeeUnits"]),
  listCelery: definition(["unitCount", "unitPriceWei"], ["expectedBuyerFeeBps", "expectedSellerFeeBps"]),
  buyCelery: definition(["orderId", "unitCount", "expectedUnitPriceWei", "maxTotalWei"], ["expectedSeller", "expectedBuyerFeeBps", "expectedSellerFeeBps"]),
  cancelCelery: definition(["orderId"], ["celMarketAddress"]),
  registerInviteCode: definition(["parentCode"]),
  claimInviteCredits: definition([]),
  syncInvitee: definition(["player"]),
  requestMint: definition(
    ["roundId", "quantity"],
    [
      "expectedDay",
      "expectedRoundVersion",
      "expectedWorkNonce",
      "maxDrawCredits",
      "maxFeeWei",
      "valueWei",
      "maxKeeperFeeWei",
    ],
  ),
  requestUnifiedReforge: definition(["tokenId", "mask", "positiveOnly"], ["expectedRevision", "maxFeeUnits", "expectedRulesVersion", "maxKeeperFeeWei"]),
  requestUpgrade: definition(
    ["tokenIds"],
    ["expectedRevisions", "maxFeeUnits", "expectedBonusBps", "expectedRulesVersion", "maxKeeperFeeWei"],
  ),
  requestTierUpgrade: definition(["tokenIds"], ["expectedRevisions", "maxFeeUnits", "expectedSuccessBps", "expectedRulesVersion", "maxKeeperFeeWei"]),
  recycle: definition(["tokenId", "minOutUnits"], ["expectedRevision"]),
  requestMerge: definition(["tokenIds", "minOutUnits"], ["expectedRevisions", "maxKeeperFeeWei"]),
  list: definition(
    ["tokenId", "asset", "expiry"],
    ["priceUnits", "expectedRevision", "maxFeeUnits"],
  ),
  listBatch: definition(
    ["tokenIds", "expiry"],
    ["asset", "pricesUnits", "expectedRevisions", "maxFeesUnits"],
  ),
  cancelListing: definition(["tokenId"]),
  buy: definition(
    ["tokenId", "asset", "expectedPriceUnits"],
    ["expectedRevision", "expectedOrderNonce", "maxFeeUnits"],
  ),
  buyBatch: definition(
    ["tokenIds", "asset", "expectedPricesUnits"],
    ["expectedRevisions", "expectedOrderNonces", "maxFeeUnits"],
  ),
  transfer: definition(["tokenId", "to"], ["expectedRevision"]),
  spin: definition(["stakeUnits"], ["minBaseRewardUnits", "expectedConfigVersion", "expectedFeePolicyVersion", "maxKeeperFeeWei"]),
  spinBatch: definition(["stakeUnits", "count"], ["minBaseRewardUnits", "expectedConfigVersion", "expectedFeePolicyVersion", "maxKeeperFeeWei"]),
  claimNative: definition([], ["to"]),
  setArenaLockApproval: definition(["approved"]),
  createChallenge: definition(["tokenIds"], ["expectedRevisions", "expiry", "opponent", "expectedTier", "maxFeeUnits"]),
  acceptChallenge: definition(["challengeId", "tokenIds"], ["expectedRevisions", "expectedTier", "maxFeeUnits"]),
  cancelChallenge: definition(["challengeId"]),
  settleMatch: definition(["matchId"]),
  refundMatch: definition(["matchId"]),
  claimCredit: definition(["source"], ["account"]),
  proposeSeasonRoot: definition(["seasonId", "tier", "root", "count"], ["confirmMismatch"]),
  challengeSeasonRoot: definition(["seasonId", "tier", "kind", "index"], ["leaves", "proofs"]),
  finalizeSeason: definition(["seasonId", "tier"]),
  claimSeasonReward: definition(["seasonId", "tier", "index", "xp"], ["player", "proof"]),
  donateSeasonPool: definition(["tier", "amountUnits"]),
};
// Read-only planning commands (no signing, no state change).
export const PLANNERS = ["plan", "queue", "advise"];
const ARENA_OPERATIONS = new Set(["setArenaLockApproval", "createChallenge", "acceptChallenge", "cancelChallenge", "settleMatch", "refundMatch", "claimCredit", "proposeSeasonRoot", "challengeSeasonRoot", "finalizeSeason", "claimSeasonReward", "donateSeasonPool"]);
const QUEUED_FINISH = { requestMint: "finishMint(uint256)", requestUnifiedReforge: "finishReforge(uint256)",
  requestUpgrade: "finishUpgrade(uint256)", requestTierUpgrade: "finishTierUpgrade(uint256)",
  requestMerge: "finishMerge(uint256)", spin: "finishSpin(uint256)", spinBatch: "finishSpin(uint256)" };
const QUEUED_CONTRACT = { requestMint: "mint", requestUnifiedReforge: "reforge", requestUpgrade: "upgrade",
  requestTierUpgrade: "upgrade", requestMerge: "fusion", spin: "wheel", spinBatch: "wheel" };
const QUEUED_OPERATIONS = new Set(Object.keys(QUEUED_FINISH));
const BAW_MAX_GAS_LIMIT = 15_000_000n;

/** Estimates are advisory snapshots; never put a gasLimit in a wallet preview without user authorization. */
export async function stepGasEstimate(ctx, step, op) {
  ctx.gasPricePromise ??= Promise.resolve().then(() => ctx.client.getGasPrice());
  const [estimateResult, priceResult] = await Promise.allSettled([
    Promise.resolve().then(() => ctx.client.estimateGas({ account: ctx.from, to: step.transaction.to, data: step.transaction.data,
      value: BigInt(step.transaction.value), blockNumber: ctx.blockNumber })),
    ctx.gasPricePromise,
  ]);
  let price = null;
  try { if (priceResult.status === "fulfilled" && priceResult.value != null) price = BigInt(priceResult.value); } catch {}
  if (estimateResult.status !== "fulfilled") return {
    status: "unavailable", blockNumber: ctx.blockNumber, gasPriceWei: price,
    reason: "RPC gas estimate unavailable; do not assume zero cost. Reprepare and check the wallet preview.",
  };
  let estimate;
  try { estimate = BigInt(estimateResult.value); } catch {
    return { status: "unavailable", blockNumber: ctx.blockNumber, gasPriceWei: price, reason: "RPC returned an invalid gas estimate." };
  }
  if (estimate <= 0n) return { status: "unavailable", blockNumber: ctx.blockNumber, gasPriceWei: price,
    reason: "RPC returned an invalid gas estimate." };
  const queuedEntry = step.method === op && QUEUED_OPERATIONS.has(op);
  const candidate = queuedEntry ? (estimate * 120n + 99n) / 100n + 50_000n : null;
  const recommended = candidate !== null && candidate <= BAW_MAX_GAS_LIMIT ? candidate : null;
  return { status: "estimated", blockNumber: ctx.blockNumber, estimateGasUnits: estimate,
    gasPriceWei: price, estimatedFeeWei: price === null ? null : estimate * price,
    suggestedGasLimitUnits: recommended, suggestedMaximumFeeWei: price === null || recommended === null ? null : recommended * price,
    ...(estimate > BAW_MAX_GAS_LIMIT ? { warning: "The estimated gas exceeds the wallet's 15,000,000 gas maximum. Reduce the batch and prepare again." }
      : candidate !== null && recommended === null ? { warning: "The suggested limit exceeds the wallet's 15,000,000 gas maximum." } : {}),
    note: queuedEntry
      ? "Queued request: suggested limit is estimate +20% +50,000 gas; it mitigates the observed state-change race, not every possible change. The estimate and price can change; the wallet preview is authoritative. The helper does not set a wallet gas limit."
      : "Gas and price are estimates, not guaranteed costs; dependent steps need a fresh prepare after their prerequisite.",
  };
}
const GATED = new Set([
  // The development-only arena retains its existing admission rule.
  "createChallenge", "acceptChallenge",
]);
export class AgentError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
const must = (ok, code, message, details) => {
  if (!ok) throw new AgentError(code, message, details);
};
export const json = (v) =>
  JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const struct = (v, names) =>
  Array.isArray(v) ? Object.fromEntries(names.map((n, i) => [n, v[i]])) : v;
const listing = (v) =>
  struct(v, [
    "seller",
    "asset",
    "price",
    "expiry",
    "nftRevision",
    "orderNonce",
  ]);
// `fee` / `bnbFee` are BNB wei (USD-priced ordinary draws converted by the on-chain oracle, rounded up).
const mintQuote = (v) => {
  const q = struct(v, ["day", "slots", "usdFee", "bnbFee", "price", "priceRound", "priceUpdatedAt", "nonce", "version", "paidCredits"]);
  must(["number", "bigint"].includes(typeof q?.paidCredits) && Number.isInteger(Number(q.paidCredits)) && Number(q.paidCredits) >= 0 && Number(q.paidCredits) <= 20,
    "ABI", "Mint quote must include paidCredits; update the deployment ABI and Mint before drawing");
  return { ...q, fee: q.bnbFee };
};
const mergeDetails = (v) =>
  struct(v, [
    "base",
    "userOutput",
    "scores",
    "counts",
    "bonuses",
    "revisions",
    "minimum",
    "maximum",
  ]);
const upgradeQuote = (v) =>
  struct(v, ["fee", "sourceQuality", "targetQuality", "position", "revisions", "bonusBps", "rulesVersion"]);
const tierUpgradeQuote = v => struct(v, ["fee", "successBps", "sourceTier", "targetTier", "quality", "position", "revisions", "rulesVersion"]);
const tierUpgradeFee = (base, target, bps = 500) => ((BigInt(base)*BigInt(target)*BigInt(bps)+10000n*10n**16n-1n)/(10000n*10n**16n))*10n**16n;
const tierRoll = (seed,id,p) => BigInt(keccak256(encodeAbiParameters(
  [{type:"uint256"},{type:"uint256"},{type:"uint256"}], [BigInt(seed),BigInt(id),29n]
))) % 10000n < BigInt(p);
function tierMainHash(ctx,n,sourceTier) {
  const output=ctx.abis.nft.find(f=>f.type==="function" && f.name==="getToken").outputs[0];
  const traits=output.components.find(f=>f.name==="traits");
  return keccak256(encodeAbiParameters([traits,{type:"uint8"},{type:"uint32"},{type:"uint64"}],
    [{...n.traits,setTier:Number(sourceTier)},Number(n.rerollsUsed),Number(n.genesChangedAt ?? 0),BigInt(n.recycleUntil ?? 0)]));
}
const TASK_NAMES = [
  "check-in",
  "successful base draw",
  "holding NFTs",
  "successful fusion",
  "completed reforges",
  "different positions of one quality from settled draws",
  "completed Upgrade",
];
const taskDescription = (task) => ({
  task,
  name: TASK_NAMES[task],
  selfAttested: task === 0,
  drawSlots: task >= 3 && task <= 6 ? 2 : 1,
  ...(task === 1 ? { description: "A base slot draw must settle on the same UTC day as its request. A draw that settles after UTC midnight earns no task progress for either day." } : {}),
  ...(task === 5 ? { description: "Count distinct positions per quality from settled draws on their UTC request day. Recycling and transfers preserve progress. Market purchases never count." } : {}),
  verification:
    task === 5
      ? "The on-chain collection records positions from settled draws for each quality"
      : task === 0
        ? "Self-attested daily check-in"
        : task === 2
          ? "Current on-chain NFT ownership"
          : "Completed action recorded by the on-chain controller",
});
async function streakStatus(ctx) {
  if (!ctx.tasks) return null;
  const value = await ctx.read("tasks", "streakStatus", [ctx.from]).catch(() => null);
  if (!value) return null;
  return {
    streak: Number(value[0]),
    rewardCredits: value[1],
    note: "Claim task 0 on seven consecutive UTC days. A missed day resets an incomplete streak. At seven, progress stays locked until you explicitly claim task 41. Claiming resets progress and grants one non-expiring Standard draw; spend it before claiming another.",
  };
}
export async function freeStandardOffer(ctx, checkIn) {
  const [offer, inviteFreeCredits] = await Promise.all([
    ctx.read("tasks", "freeStandardStatus", [ctx.from]).catch(() => null),
    ctx.read("tasks", "inviteFreeCredits", [ctx.from]).catch(() => null),
  ]);
  if (!offer) return null;
  const [day, used, limit, eligible, holderClaimed, automaticUsed, holderCredits] = offer;
  const streakCredits = checkIn?.rewardCredits;
  return {
    day, used: Number(used), limit: Number(limit), eligible, holderClaimed, automaticUsed, holderCredits, streakCredits, inviteFreeCredits,
    holderClaimsRemaining: Math.max(0, Number(limit) - Number(used)),
    nextSource: !eligible ? "none" : holderCredits > 0n ? "holder"
      : streakCredits == null ? null : streakCredits > 0n ? "streak"
      : inviteFreeCredits == null ? null : inviteFreeCredits > 0n ? "invite" : "automatic",
    note: "Used and limit count only global task 40 claims today, even if unused. One Standard card per request can be free. Priority is task 40 (expires at UTC midnight), task 41 (no expiry), invitation (no expiry), then the once-per-address automatic waiver. Only the automatic waiver uses a normal slot or credit. The holder claim cap never blocks an existing reward or the automatic waiver. Keeper fee and gas still apply.",
  };
}
const mayHaveReward = (offer) => offer?.nextSource == null || ["holder", "streak", "invite"].includes(offer.nextSource);
const DRAW_TASKS = {
  40: { name: "CEL holder reward", reward: "One free Standard draw valid until the next UTC midnight",
    verification: "The wallet must meet the CEL threshold and the global daily holder cap must have room. Claiming consumes one place, even if the draw goes unused." },
  41: { name: "Seven consecutive check-ins", reward: "One free Standard draw with no expiry; spend it before claiming another",
    verification: "Seven consecutive UTC days of task 0 are required. Claiming resets the streak" },
};
// The registry skips the independent Agent ID, holder and streak tasks.
function* registryTaskIds(count, selected) {
  if (selected) {
    for (const id of selected) {
      if (id >= 7 && (id < 39 || id >= 42) && (id < 39 ? id : id - 3) < count) yield id;
    }
    return;
  }
  for (let index = 7; index < count; index++) yield index < 39 ? index : index + 3;
}

async function mapTasks(ids, read) {
  const result = [];
  let batch = [];
  for (const id of ids) {
    batch.push(read(id));
    if (batch.length === 8) {
      result.push(...await Promise.all(batch));
      batch = [];
    }
  }
  result.push(...await Promise.all(batch));
  return result;
}

export async function taskEligibility(ctx, day, state, selected) {
  const [progress, balance, taskThresholds, collection] = await Promise.all([
    ctx.read("mint", "taskProgress", [ctx.from, day]),
    ctx.read("nft", "balanceOf", [ctx.from]),
    ctx.read("rules", "taskThresholds", [day]),
    ctx.tasks && (!selected || selected.includes(5)) ? ctx.read("tasks", "collectionProgress", [ctx.from, day]) : null,
  ]);
  const [hold, reforges, listings, spins, positions] = taskThresholds.map(Number);
  const legacy = TASK_NAMES.map((_, task) => {
    const claimed = (Number(state.taskMask) & (1 << task)) !== 0;
    const current = { ...taskDescription(task), claimed, eligible: !claimed && (task === 0 || (Number(progress) & (1 << task)) !== 0) };
    if (task === 2) return { ...current, name: `holding ${hold} NFTs`, eligible: !claimed && BigInt(balance) >= BigInt(hold) };
    if (task === 4) return { ...current, name: `${reforges} completed reforges`, eligible: false, unavailable: true };
    if (task === 5 && collection != null) return { ...current, name: `${positions} distinct positions of one quality from draws`,
      progress: { completed: Number(collection), required: positions }, eligible: !claimed && Number(collection) >= positions };
    return current;
  });
  if (!ctx.tasks) return legacy;
  const checkIn = await streakStatus(ctx);
  if (checkIn) legacy[0].streakStatus = checkIn;
  const counts = await ctx.read("tasks", "taskCounts", [ctx.from, day]).catch(() => null);
  if (counts) {
    legacy[4].progress = { completed: Number(counts[0]), required: reforges };
    legacy[4].eligible = !legacy[4].claimed && Number(counts[0]) >= reforges;
    legacy[4].unavailable = false;
  } else {
    const status = await ctx.read("tasks", "taskStatus", [ctx.from, day, 4]).catch(() => null);
    if (status !== null) {
      const current = struct(status, ["claimed", "eligible"]);
      Object.assign(legacy[4], { claimed: current.claimed, eligible: current.eligible, unavailable: false });
    }
  }
  const count = Number(await ctx.read("tasks", "taskCount"));
  must(Number.isInteger(count) && count >= 7 && count <= 0xfffffffd, "TASKS", "Invalid task registry size");
  const extra = await mapTasks(registryTaskIds(count, selected), async (task) => {
    const [raw, status] = await Promise.all([
      ctx.read("tasks", "extraTask", [task]),
      ctx.read("tasks", "taskStatus", [ctx.from, day, task]),
    ]);
    const item = struct(raw, ["verifier", "codeHash", "startsDay", "countsForAllowance", "enabled", "name", "description"]);
    const state = struct(status, ["claimed", "eligible"]);
    const builtIn = task === 7 || task === 8;
    const selfAttested = !builtIn && same(item.verifier, zeroAddress);
    return { task, name: item.name, description: item.description, claimed: state.claimed, eligible: state.eligible,
      enabled: item.enabled, startsDay: item.startsDay, countsForAllowance: item.countsForAllowance, drawSlots: Number(item.countsForAllowance),
      verifier: item.verifier, verifierCodeHash: item.codeHash, selfAttested,
      ...(builtIn && counts ? { progress: { completed: Number(counts[task === 7 ? 1 : 2]), required: task === 7 ? listings : spins } } : {}),
      verification: builtIn ? "Completed actions are recorded by the bound on-chain market or wheel" : selfAttested ? "Self-attested; the chain does not verify external actions" : "Eligibility is reported by an owner-registered verifier; review its code and authority" };
  });
  const status = async (id) => {
    const value = await ctx.read("tasks", "taskStatus", [ctx.from, day, id]).catch(() => null);
    return value && struct(value, ["claimed", "eligible"]);
  };
  const [agent, holder, streak, holderThreshold] = await Promise.all([
    status(39), status(40), status(41), ctx.read("tasks", "holderThreshold").catch(() => null),
  ]);
  return [...legacy, ...extra, {
    task: 39, name: "Agent ID", description: "Claim one shared draw slot per UTC day. Card and keeper fees still apply.",
    claimed: agent?.claimed ?? false, eligible: agent?.eligible ?? false, unavailable: agent === null,
    selfAttested: false, countsForAllowance: true, drawSlots: 1,
    verification: "The Agent ID registry is checked on chain when this task is claimed",
  }, ...[40, 41].map((task) => {
    const current = task === 40 ? holder : streak;
    return { task, ...DRAW_TASKS[task], claimed: current?.claimed ?? false, eligible: current?.eligible ?? false,
      unavailable: !current, selfAttested: false, countsForAllowance: false,
      ...(task === 40 ? { holderThresholdWei: holderThreshold } : { streakStatus: checkIn }) };
  })];
}
const popcount = (v) => {
  let n = BigInt(v),
    c = 0;
  while (n) {
    n &= n - 1n;
    c++;
  }
  return c;
};
function sharedDrawQuota(ordinaryAllowance, extraAllowance, ordinaryOccupied, extraOccupied) {
  const unlocked = Number(ordinaryAllowance) + Number(extraAllowance);
  const occupied = popcount(Number(ordinaryOccupied) & 0xfff) + popcount(Number(extraOccupied) & 0xff);
  return { unlocked, occupied, remaining: Math.max(0, unlocked - occupied) };
}
function uint(v, k, bits = 256) {
  must(
    (typeof v === "string" && /^(0|[1-9]\d*)$/.test(v)) ||
      (typeof v === "number" && Number.isSafeInteger(v) && v >= 0),
    "INPUT",
    `${k} must be an unsigned decimal integer; large integers require strings`,
  );
  const n = BigInt(v);
  must(n < 1n << BigInt(bits), "INPUT", `${k} exceeds uint${bits}`);
  return n;
}
function raw(v, k, bits = 256) {
  must(
    typeof v === "string",
    "INPUT",
    `${k} must be a decimal string in the specified asset's raw units`,
  );
  return uint(v, k, bits);
}
// Actionable but non-echoing: reports only the length/shape of what was received, never its content.
function addressHint(v) {
  if (typeof v !== "string") return `received a ${v === null ? "null" : Array.isArray(v) ? "array" : typeof v}, not a string`;
  const body = v.startsWith("0x") || v.startsWith("0X") ? v.slice(2) : null;
  if (body === null) return "received a value without the 0x prefix";
  if (!/^[0-9a-fA-F]*$/.test(body)) return `received ${body.length} characters after 0x, some of them not hexadecimal`;
  return `received ${body.length} hex digits`;
}
function address(v, k) {
  try {
    return getAddress(v);
  } catch {
    throw new AgentError(
      "INPUT",
      `${k} must be an EVM address: 0x followed by exactly 40 hexadecimal digits (${addressHint(v)})`,
    );
  }
}
function object(v, k) {
  must(
    v && typeof v === "object" && !Array.isArray(v),
    "INPUT",
    `${k} must be an object`,
  );
}
function array(v, k, max = 50) {
  must(
    Array.isArray(v) && v.length > 0 && v.length <= max,
    "INPUT",
    `${k} requires 1..${max} entries`,
  );
  return v;
}
function url(v, k) {
  let u;
  try {
    u = new URL(v);
  } catch {
    throw new AgentError("INPUT", `${k} must be an absolute HTTP(S) URL`);
  }
  must(
    ["http:", "https:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      !u.hash,
    "INPUT",
    `${k} must be HTTP(S), without credentials or fragments`,
  );
  return u;
}
export function privateHost(h) {
  if (["localhost", "[::1]"].includes(h)) return true;
  const p = h.split(".").map(Number);
  return (
    p.length === 4 &&
    p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    (p[0] === 127 ||
      p[0] === 10 ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168))
  );
}

const SECRET_FIELD = /priv|secret|mnemonic|seed|password|passphrase|credential|signer|sign|broadcast|keystore|^key$|api.?key/i;

export function validateInput(command, input) {
  object(input, "input");
  must(
    ["inspect", "work", "prepare", "receipt", ...PLANNERS].includes(command),
    "INPUT",
    "Command must be inspect, work, prepare, receipt, plan, queue or advise",
  );
  if (command === "prepare")
    must(
      Object.hasOwn(OPERATIONS, input.operation),
      "INPUT",
      "Unknown operation; use --help",
    );
  const fields = {
    inspect: [
      "baseUrl",
      "from",
      "roundId",
      "tokenIds",
      "includeAttributes",
      "includeFeeSources",
      "includeCelMarket", "celMarketAddress", "celMarketCursor", "celMarketSellerCursor", "celMarketLimit",
      "mintRequestIds",
      "reforgeRequestIds",
      "upgradeRequestIds",
      "tierUpgradeRequestIds",
      "fusionRequestIds",
      "wheelRequestIds",
      "cursor",
      "limit",
      "scope",
      "matchIds",
    ],
    plan: [
      "baseUrl",
      "from",
      "roundId",
      "budget",
      "wheelStakeUnits",
      "arena",
      "matchIds",
      "maxTokens",
      "mintRequestIds",
      "reforgeRequestIds",
      "upgradeRequestIds",
      "tierUpgradeRequestIds",
      "fusionRequestIds",
      "wheelRequestIds",
    ],
    queue: [
      "baseUrl",
      "from",
      "roundId",
      "budget",
      "wheelStakeUnits",
      "arena",
      "matchIds",
      "maxSteps",
      "maxTokens",
      "mintRequestIds",
      "reforgeRequestIds",
      "upgradeRequestIds",
      "tierUpgradeRequestIds",
      "fusionRequestIds",
      "wheelRequestIds",
    ],
    advise: ["baseUrl", "from", "maxTokens", "topSets", "topUpgrades", "topReforges"],
    work: [
      "baseUrl",
      "from",
      "roundId",
      "quantity",
    ],
    prepare: [
      "baseUrl",
      "from",
      "operation",
      ...(OPERATIONS[input.operation]?.required || []),
      ...(OPERATIONS[input.operation]?.optional || []),
    ],
    receipt: ["baseUrl", "hash", "confirmations", "expected"],
  }[command];
  for (const k of Object.keys(input))
    must(
      fields.includes(k),
      "INPUT",
      `Unsupported field ${JSON.stringify(k.length > 64 ? `${k.slice(0, 64)}...` : k)} for ${command}; allowed: ${fields.join(", ")}${
        SECRET_FIELD.test(k) ? ". This client never accepts private keys, credentials or broadcast options" : ""
      }`,
    );
  if (input.baseUrl !== undefined) url(input.baseUrl, "baseUrl");
  if (command === "work" || command === "prepare" || PLANNERS.includes(command))
    must(input.from !== undefined, "INPUT", "from is required");
  if (input.budget !== undefined) {
    object(input.budget, "budget");
    for (const k of Object.keys(input.budget)) {
      must(
        ["maxNativeWei", "maxCeleryUnits"].includes(k),
        "INPUT",
        `Unsupported budget field ${k}; use maxNativeWei and maxCeleryUnits (raw decimal strings)`,
      );
      raw(input.budget[k], `budget.${k}`);
    }
  }
  for (const k of ["from", "to", "opponent", "account", "player", "celMarketAddress", "expectedSeller", "collector"])
    if (input[k] !== undefined) address(input[k], k);
  for (const k of ["asset"])
    if (input[k] !== undefined) {
      const marketAsset = k === "asset" && ["list", "listBatch", "buy", "buyBatch"].includes(input.operation);
      const vaultAsset = k === "asset" && input.operation === "withdraw";
      must(
        (marketAsset || vaultAsset ? ["bnb", "celery"] : ["celery"]).includes(input[k]),
        "INPUT",
        `${k} must be ${marketAsset || vaultAsset ? "bnb or celery" : "celery"}`,
      );
    }
  if (input.spender !== undefined)
    must(
      ["gateway", "treasury", "tasks", "market", "celMarket", "wheel"].includes(input.spender),
      "INPUT",
      "spender must be gateway, treasury, tasks, market, celMarket or wheel",
    );
  if (input.operation === "approveToken" && ["market", "celMarket"].includes(input.spender))
    must(input.asset === "celery" && String(input.amountUnits) === "0", "INPUT", "Market allowances may only be revoked. Approve Gateway when listing CEL.");
  if (input.operation === "approveToken" && input.spender === "tasks")
    must(input.asset === "celery", "INPUT", "Tasks only accepts CELERY approvals");
  if (input.operation === "approveToken" && input.spender === "gateway")
    must(input.asset === "celery", "INPUT", "Celery Gateway only accepts CELERY approvals");
  if (input.operation === "approveToken" && input.spender === "wheel")
    must(input.asset === "celery", "INPUT", "Wheel only accepts CELERY approvals");
  const bits = {
    challengeId: 256, matchId: 256, seasonId: 32, index: 32, count: 32, xp: 32,
    tier: 8, expectedTier: 8,
    roundId: 32,
    quantity: 32,
    creditQuantity: 256,
    expectedDay: 64,
    expectedRoundVersion: 32,
    expectedConfigVersion: 32,
    expectedFeePolicyVersion: 32,
    expectedRulesVersion: 32,
    expectedBonusBps: 16,
    expectedSuccessBps: 16,
    expectedWorkNonce: 256,
    maxDrawCredits: 256,
    expectedRevision: 256,
    expectedOrderNonce: 256,
    tokenId: 256,
    requestId: 256,
    orderId: 256, unitCount: 64, unitPriceWei: 128, expectedUnitPriceWei: 128, maxTotalWei: 256,
    maxBuyerFeeBps: 16, maxSellerFeeBps: 16, expectedBuyerFeeBps: 16, expectedSellerFeeBps: 16,
    celMarketCursor: 256, celMarketSellerCursor: 256, celMarketLimit: 8,
    mask: 8,
    packTier: 8,
    task: 32,
    start: 64,
    end: 64,
    expiry: 64,
    deadline: 64,
    supply: 32,
    walletLimit: 32,
    cursor: 256,
    limit: 8,
    confirmations: 16,
    maxIterations: 32,
    maxTokens: 16,
    topSets: 8,
    topUpgrades: 8,
    topReforges: 8,
  };
  for (const [k, b] of Object.entries(bits))
    if (input[k] !== undefined) uint(input[k], k, b);
  for (const k of Object.keys(input).filter(
    (k) => k.endsWith("Units") && !["expectedPricesUnits", "pricesUnits", "maxFeesUnits"].includes(k),
  ))
    raw(
      input[k],
      k,
      ["priceUnits", "expectedPriceUnits"].includes(k) ? 128 : 256,
    );
  for (const k of ["approved", "paused", "positiveOnly", "confirmMismatch", "includeAttributes", "includeFeeSources", "includeCelMarket"])
    if (input[k] !== undefined)
      must(typeof input[k] === "boolean", "INPUT", `${k} must be boolean`);
  for (const k of [
    "requestIds",
    "taskIds",
    "quantities",
    "tokenIds",
    "matchIds",
    "mintRequestIds",
    "reforgeRequestIds",
    "upgradeRequestIds",
      "tierUpgradeRequestIds",
    "fusionRequestIds",
    "wheelRequestIds",
    "expectedRevisions",
    "expectedOrderNonces",
    "expectedPricesUnits",
    "pricesUnits",
    "maxFeesUnits",
    "weights",
  ])
    if (input[k] !== undefined) {
      array(input[k], k, k === "requestIds" ? 64 : k === "taskIds" ? 42 : 50).forEach((v) =>
        k.endsWith("Units")
            ? raw(v, k, k === "maxFeesUnits" ? 256 : 128)
            : uint(v, k, k === "weights" ? 16 : k === "taskIds" ? 32 : 256),
      );
      if (
        [
          "tokenIds",
          "matchIds",
          "mintRequestIds",
          "reforgeRequestIds",
          "upgradeRequestIds",
      "tierUpgradeRequestIds",
          "fusionRequestIds",
          "wheelRequestIds",
        ].includes(k)
      )
        must(
          input[k].every((v) => BigInt(v) > 0n),
          "INPUT",
          `${k} requires positive IDs`,
        );
    }
  if (input.includeAttributes) must(Array.isArray(input.tokenIds) && input.tokenIds.length > 0 && input.tokenIds.length <= 20,
    "INPUT", "includeAttributes requires 1..20 explicitly selected tokenIds");
  if (input.tokenIds)
    must(
      new Set(input.tokenIds.map(String)).size === input.tokenIds.length,
      "INPUT",
      "tokenIds must be unique",
    );
  for (const k of ["tier", "expectedTier"])
    if (input[k] !== undefined) must(Number(input[k]) < 4, "INPUT", `${k} must be 0..3`);
  if (input.maxFeeUnits !== undefined && ARENA_OPERATIONS.has(input.operation))
    must(BigInt(input.maxFeeUnits) > 0n, "INPUT", "maxFeeUnits must be positive");
  if (input.source !== undefined) must(["arena", "season"].includes(input.source), "INPUT", "source must be arena or season");
  const bytes32 = (v) => typeof v === "string" && /^0x[\da-fA-F]{64}$/.test(v);
  const proofShape = (v) => Array.isArray(v) && v.length <= 32 && v.every(bytes32);
  if (input.root !== undefined) must(bytes32(input.root), "INPUT", "root must be bytes32");
  if (input.proof !== undefined) must(proofShape(input.proof), "INPUT", "proof must contain at most 32 bytes32 siblings");
  if (input.kind !== undefined) {
    const sizes = { order: [2, 2], leaf: [1, 1], empty: [0, 1] };
    must(Object.hasOwn(sizes, input.kind), "INPUT", "kind must be order, leaf or empty");
    const [leaves, proofs] = sizes[input.kind];
    must(Array.isArray(input.leaves ?? []) && (input.leaves ?? []).length === leaves &&
      Array.isArray(input.proofs) && input.proofs.length === proofs && input.proofs.every(proofShape),
      "INPUT", "leaves/proofs lengths must match kind");
    for (const row of input.leaves ?? []) {
      object(row, "leaf");
      must(Object.keys(row).length === 2 && Object.hasOwn(row, "player") && Object.hasOwn(row, "xp"), "INPUT", "leaf requires only player and xp");
      address(row.player, "leaf.player"); uint(row.xp, "leaf.xp", 32);
    }
  }
  if (["createChallenge", "acceptChallenge"].includes(input.operation) && input.tokenIds !== undefined)
    must(input.tokenIds.length === 3, "INPUT", "arena requires three distinct tokenIds");
  if (input.arena !== undefined) {
    object(input.arena, "arena");
    for (const [key, value] of Object.entries(input.arena)) {
      must(["create", "accept", "keeper", "maxFeeUnits"].includes(key), "INPUT", `Unsupported arena field ${key}`);
      if (key === "create" || key === "keeper") must(typeof value === "boolean", "INPUT", `arena.${key} must be boolean`);
      if (key === "maxFeeUnits") must(raw(value, "arena.maxFeeUnits") > 0n, "INPUT", "arena.maxFeeUnits must be positive");
      if (key === "accept") array(value, "arena.accept").forEach((id) => must(uint(id, "challengeId") > 0n, "INPUT", "challengeId must be positive"));
    }
  }
  if (input.scope !== undefined)
    must(
      ["owned", "all"].includes(input.scope),
      "INPUT",
      "scope must be owned or all",
    );
  if (input.scope === "owned")
    must(input.from !== undefined, "INPUT", "owned scope requires from");
  if (
    command === "work" ||
    input.operation === "requestMint"
  ) {
    must(
      input.roundId !== undefined && input.quantity !== undefined,
      "INPUT",
      "roundId and quantity are required",
    );
    const maxQuantity = 20n;
    must(
      BigInt(input.quantity) >= 1n && BigInt(input.quantity) <= maxQuantity,
      "INPUT",
      `quantity must be 1..${maxQuantity}`,
    );
    if (input.operation === "requestMint" && input.maxDrawCredits !== undefined)
      must(BigInt(input.maxDrawCredits) <= BigInt(input.quantity), "INPUT", "maxDrawCredits cannot exceed quantity");
  }
  if (command === "prepare") {
    for (const k of OPERATIONS[input.operation].required)
      must(
        input[k] !== undefined,
        "INPUT",
        `${k} is required for ${input.operation}`,
      );
    if (input.operation === "approveToken")
      must(
        BigInt(input.amountUnits) !== MAX,
        "INPUT",
        "Unlimited approval is unsupported",
      );
    if (input.operation === "claimTasks") {
      must(new Set(input.taskIds.map(Number)).size === input.taskIds.length,
        "INPUT", "taskIds must contain unique task IDs");
    }
    if (input.operation === "list" && input.asset === "bnb")
      must(input.priceUnits !== undefined, "INPUT", "BNB listings require an explicit price in wei");
    if (input.operation === "listBatch") {
      must(input.tokenIds.length <= 20 && input.tokenIds.every((id, i) => i === 0 || BigInt(id) > BigInt(input.tokenIds[i - 1])),
        "INPUT", "listBatch requires 1..20 tokenIds in strictly increasing order");
      must(input.asset !== "bnb" || input.pricesUnits !== undefined, "INPUT", "BNB listings require an explicit price in wei for each card");
      if (input.pricesUnits) must(input.pricesUnits.every(p => BigInt(p) > 0n), "INPUT", "Every listing price must be positive");
    }
    if (input.operation === "buyDrawCredits")
      must(BigInt(input.creditQuantity) > 0n, "INPUT", "creditQuantity must be positive");
    if (["spin", "spinBatch"].includes(input.operation))
      must(BigInt(input.stakeUnits) > 0n, "INPUT", "stakeUnits must be positive raw CELERY units");
    if (input.operation === "spinBatch")
      must(BigInt(input.count) >= 2n && BigInt(input.count) <= 100n, "INPUT", "count must be 2..100");
    if (input.operation === "requestUnifiedReforge")
      must(BigInt(input.mask) < 128n, "INPUT", "Unified mask uses bits 0..6 only");
    if (input.operation === "requestMerge")
      must(
        input.tokenIds.length === 8,
        "INPUT",
        "fusion requires eight distinct tokenIds",
      );
    if (input.operation === "requestUpgrade")
      must(
        input.tokenIds.length === 3,
        "INPUT",
        "requestUpgrade requires three distinct tokenIds of the same quality and position",
      );
    if (input.operation === "requestTierUpgrade")
      must(input.tokenIds.length===3 && new Set(input.tokenIds.map(String)).size===3,"INPUT",
        "requestTierUpgrade needs three distinct tokenIds: main first, then two same-quality same-T materials; any positions");
    for (const k of [
      "expectedPricesUnits",
      "pricesUnits",
      "maxFeesUnits",
      "expectedRevisions",
      "expectedOrderNonces",
    ])
      if (input[k])
        must(
          input[k].length === input.tokenIds.length,
          "INPUT",
          `${k} length must match tokenIds`,
        );
  }
  for (const k of [
    "challengeId",
    "matchId",
    "roundId",
    "quantity",
    "tokenId",
    "requestId",
    "expectedRoundVersion",
    "limit",
    "confirmations",
  ])
    if (input[k] !== undefined)
      must(BigInt(input[k]) > 0n, "INPUT", `${k} must be positive`);
  if (input.maxSteps !== undefined) uint(input.maxSteps, "maxSteps");
  if (input.maxKeeperFeeWei !== undefined) uint(input.maxKeeperFeeWei, "maxKeeperFeeWei");
  if (input.limit !== undefined)
    must(BigInt(input.limit) <= 50n, "INPUT", "limit must be 1..50");
  for (const [k, max] of [["maxTokens", 500n], ["maxSteps", 30n], ["topSets", 5n], ["topUpgrades", 20n], ["topReforges", 20n]])
    if (input[k] !== undefined)
      must(BigInt(input[k]) >= 1n && BigInt(input[k]) <= max, "INPUT", `${k} must be 1..${max}`);
  if (input.maxIterations !== undefined)
    must(
      BigInt(input.maxIterations) > 0n &&
        BigInt(input.maxIterations) <= 10000000n,
      "INPUT",
      "maxIterations must be 1..10000000",
    );
  if (input.challenge !== undefined)
    must(
      /^0x[\da-fA-F]{64}$/.test(input.challenge),
      "INPUT",
      "challenge must be bytes32",
    );
  if (input.parentCode !== undefined)
    must(
      typeof input.parentCode === "string" &&
        /^0x[\da-fA-F]{64}$/.test(input.parentCode),
      "INPUT",
      "parentCode must be bytes32; use explicit zero bytes32 to register as a root",
    );
  if (command === "receipt") {
    must(
      typeof input.hash === "string" && /^0x[\da-fA-F]{64}$/.test(input.hash),
      "INPUT",
      "hash must be bytes32",
    );
    if (input.expected !== undefined) {
      object(input.expected, "expected");
      for (const k of Object.keys(input.expected))
        must(
          ["from", "to", "data", "value"].includes(k),
          "INPUT",
          `Unsupported expected field ${k}`,
        );
      for (const k of ["from", "to"])
        address(input.expected[k], `expected.${k}`);
      must(
        /^0x(?:[\da-fA-F]{2})+$/.test(input.expected.data) &&
          /^(?:0|[1-9]\d{0,77})$/.test(String(input.expected.value)),
        "INPUT",
        "expected needs calldata and a decimal wei value (BNB draws carry a non-zero value)",
      );
    }
  }
  return input;
}

export function deploymentTransport(deployment, baseUrl = DEFAULT_BASE_URL) {
  must(
    deployment.schemaVersion === 4,
    "SCHEMA",
    "Expected deployment schemaVersion=4",
  );
  const base = url(baseUrl, "baseUrl"),
    chainId = Number(uint(deployment.chainId, "chainId", 32));
  must(
    chainId === 56 || chainId === 31337,
    "CHAIN",
    "Only chain56 and explicit local31337 are supported",
  );
  must(
    typeof deployment.rpcUrl === "string" && deployment.rpcUrl.length > 0,
    "DEPLOYMENT",
    "rpcUrl is required",
  );
  const rpc = url(new URL(deployment.rpcUrl, base.origin).href, "rpcUrl");
  if (chainId === 31337)
    must(
      deployment.localSimulation === true &&
        privateHost(base.hostname) &&
        privateHost(rpc.hostname),
      "SIMULATION",
      "Local31337 requires explicit simulation and private/loopback base and RPC",
    );
  else
    must(
      deployment.localSimulation !== true,
      "CHAIN",
      "Chain56 cannot be marked localSimulation",
    );
  return { base, rpc, chainId };
}
async function fetchJSON(location) {
  const r = await fetch(location, {
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  must(r.ok, "HTTP", `HTTP ${r.status} loading ${location}`);
  return r.json();
}

// A reviewed deployment snapshot and public ABI can be used without the game site.
// All three settings are explicit so a stale or incomplete configuration cannot
// silently change the source of a transaction plan.
async function directSource(input) {
  const values = [process.env.CELERY_AGENT_DEPLOYMENT_FILE, process.env.CELERY_AGENT_ABI_FILE, process.env.CELERY_AGENT_RPC_URL];
  if (!values.some(Boolean)) return null;
  must(values.every(Boolean), "DIRECT_CONFIG", "Set CELERY_AGENT_DEPLOYMENT_FILE, CELERY_AGENT_ABI_FILE and CELERY_AGENT_RPC_URL together");
  must(input.baseUrl === undefined, "DIRECT_CONFIG", "Do not provide baseUrl when direct RPC mode is configured");
  const [deployment, manifest] = await Promise.all(values.slice(0, 2).map(async (path) => {
    try { return JSON.parse(await readFile(path, "utf8")); }
    catch { throw new AgentError("DIRECT_CONFIG", "Cannot read a configured deployment or ABI JSON file"); }
  }));
  return { deployment, manifest, rpcUrl: url(values[2], "CELERY_AGENT_RPC_URL").href };
}

export async function loadContext(input) {
  const direct = await directSource(input);
  const baseUrl = input.baseUrl || DEFAULT_BASE_URL;
  const deployment = direct?.deployment ?? await fetchJSON(new URL("/deployment.json", url(baseUrl, "baseUrl")));
  const { base, rpc, chainId } = deploymentTransport(direct ? { ...deployment, rpcUrl: direct.rpcUrl } : deployment, baseUrl);
  must(
    deployment.mechanicsVersion === 4,
    "MECHANICS",
    "Expected mechanicsVersion4 for battle ladder and genes",
  );
  const manifest = direct?.manifest ?? await fetchJSON(new URL("/agent/abis.json", base));
  const abis = manifest.abis || manifest;
  must(deployment.fusionRandom === true, "DEPLOYMENT", "Expected queued random fusion");
  for (const k of GAME_CONTRACT_KEYS)
    must(
      Array.isArray(abis[k]),
      "ABI",
      `Missing public ABI ${k}; refresh the ABI for this deployment`,
    );
  const registryGuard = deployment.gameplayRegistry && same(deployment.gameplayRegistry, deployment.controllerGuard);
  for (const [k, name, n] of [
    ["celery", "isMinter", 1],
    ["celery", "maxMint", 0],
    ["celery", "totalMinted", 0],
    ["celery", "totalBurned", 0],
    ["nft", "controllerGuard", 0],
    ...(registryGuard ? [] : [["nft", "CONTROLLER_GUARD_CODEHASH", 0]]),
    ["controllerGuard", "nft", 0],
    ["mint", "requestMint", 7],
    ["mint", "quoteMint", 3],
    ["mint", "feed", 0],
    ["mint", "feedDecimals", 0],
    ["mint", "latest", 0],
    ["mint", "quoteWei", 1],
    ["mint", "createRound", 6],
    ["mint", "packPricing", 1],
    ["mint", "ordinaryPriceBps", 0],
    ["mint", "requestRulesVersion", 1],
    ["mint", "requestRecycleWindow", 1],
    ["rules", "configStore", 0],
    ["rulesState", "rules", 0],
    ["rulesState", "getConfig", 0],
    ["rulesState", "upgradeSetWeights", 0],
    ["rules", "initialConfigHash", 0],
    ["rules", "maxReforges", 0],
    ["rules", "packHoldThreshold", 1],
    ["rules", "configVersion", 0],
    ["rules", "growthBounds", 1],
    ["rules", "affixRollRates", 0],
    ["reforge", "feeDistributionBps", 0],
    ["upgrade", "feeDistributionBps", 0],
    ["upgrade", "DOUBLE_UPGRADE_BPS", 0],
    ["gateway", "currentFeePolicy", 1],
    ["gateway", "feePolicyAt", 2],
    ["gateway", "treasury", 0],
    ["gateway", "gameplayRegistry", 0],
    ["gateway", "celery", 0],
    ["gateway", "implementation", 0],
    ["gateway", "setAdditionalCollectorAllowance", 2],
    ["gateway", "additionalCollectorAllowance", 2],
    ["treasury", "gateway", 0],
    ["treasury", "marketEscrow", 1],
    ["treasury", "routedWheel", 2],
    ["market", "listingFeePolicyVersion", 1],
    ["upgrade", "initialUpgradeFeesHash", 0],
    ["market", "listWithMaxFee", 5],
    ["market", "listingMaxSellerFee", 1],
    ["mint", "taskProgress", 2],
    ["mint", "extraDayState", 2],
    ["mint", "extraAllowance", 2],
    ["mint", "TASK_COUNT", 0],
    ["mint", "MAX_ALLOWANCE", 0],
    ["mint", "EXTRA_ALLOWANCE", 0],
    ["mint", "MAX_EXTRA_CREDITS", 0],
    ["reforge", "requestUnifiedReforge", 6],
    ["reforge", "quoteUnifiedReforge", 3],
    ["reforge", "freeProtectionCount", 0],
    ["reforge", "protectionGrowthBps", 0],
    ["rules", "quoteReforgeBases", 2],
    ["nft", "getToken", 1],
    ["nft", "externalLockApprovals", 2], ["nft", "setExternalLockApproval", 2], ["nft", "externalLockOf", 1], ["nft", "forceReleaseExternalLock", 1],
    ["reforge", "POSITIVE_FEE_MULTIPLIER_BPS", 0],
    ["upgrade", "requestUpgrade", 5],
    ["upgrade", "quoteUpgrade", 1],
    ["upgrade", "finishUpgrade", 1],
    ["upgrade", "feeByQuality", 1],
    ["upgrade", "requestTierUpgrade", 5],
    ["upgrade", "quoteTierUpgrade", 1],
    ["upgrade", "requestStatus", 1],
    ["reforge", "requestStatus", 1],
    ["upgrade", "finishTierUpgrade", 1],
    ["upgrade", "tierSuccessBps", 1],
    ["fusion", "recycle", 3],
    ["fusion", "previewRecycle", 1],
    ["fusion", "recyclePolicy", 0],
    ["fusion", "previewMergeDetails", 1],
    ["invites", "registerInviteCode", 1],
    ["invites", "codeFor", 1],
    ["invites", "inviteCode", 1],
    ["invites", "inviterOf", 1],
    ["invites", "codeOwner", 1],
    ["invites", "drawsAtBinding", 1], ["invites", "isQualified", 1],
    ["invites", "qualifiedInvites", 1], ["invites", "pendingCredits", 1], ["invites", "claimedCredits", 1],
    ["invites", "groupSize", 0], ["invites", "creditsPerGroup", 0], ["invites", "groupProgress", 1],
    ["invites", "claimAllCredits", 0], ["invites", "syncInvitee", 1], ["mint", "lastPaidDraw", 1],
    ["tasks", "inviteFreeCredits", 1],
    ["fusion", "totalBaseOutput", 0],
    ["market", "feeSchedule", 0],
    ["market", "feeScheduleVersion", 0],
    ["market", "listingFeeScheduleVersion", 1],
    ["market", "quoteListingBuyerFee", 2],
    ["market", "buy", 6],
    ["market", "buyBatch", 6],
    ["market", "list", 4], ["market", "buyCel", 4], ["market", "cancel", 1],
    ["market", "escrowedCelery", 0], ["market", "previousMarket", 0], ["market", "retired", 0],
    ["market", "claimNative", 1],
    ["treasury", "claimableNative", 1],
  ])
    must(
      abis[k].some(
        (f) =>
          f.type === "function" && f.name === name && f.inputs.length === n,
      ),
      "ABI",
      `Stale ABI: ${k}.${name}/${n}`,
    );
  for (const [key, name, count] of [["gateway", "FeeDistributed", 8],
    ["treasury", "WheelFeeFunded", 3], ["treasury", "MarketCeleryEscrowed", 3], ["treasury", "MarketCeleryReleased", 3],
    ["gateway", "CeleryPaymentRouted", 3], ["gateway", "NativePaymentRouted", 4],
    ["treasury", "DirectGameFeeRecorded", 7], ["treasury", "FeeReleased", 4],
    ["treasury", "ProtocolIncomeForwarded", 3], ["treasury", "NativeClaimed", 3], ["market", "SaleFees", 5]])
    must(abis[key].some((f) => f.type === "event" && f.name === name && f.inputs.length === count),
      "ABI", `Stale ABI: ${key}.${name} event`);
  const guardEvents = [
    ["ControllerChangeAuthorized", [["role", "uint8", true], ["previous", "address", true], ["target", "address", true], ["codeHash", "bytes32", false]]],
    ["ControllerProposalSet", [["role", "uint8", true], ["target", "address", true], ["proposer", "address", true], ["codeHash", "bytes32", false], ["readyAt", "uint64", false]]],
  ];
  must(guardEvents.some(([eventName, fields]) => abis.controllerGuard.some((event) => event.type === "event" && event.name === eventName &&
    !event.anonymous && Array.isArray(event.inputs) && event.inputs.length === fields.length &&
    fields.every(([name, type, indexed], i) => event.inputs[i].name === name &&
      event.inputs[i].type === type && Boolean(event.inputs[i].indexed) === indexed))),
    "ABI", "Stale ABI: controllerGuard.ControllerChangeAuthorized or ControllerProposalSet event");
  for (const [name, n] of [["requestMerge", 3], ["finishMerge", 1], ["requestStatus", 1]])
    must(abis.fusion.some((f) => f.type === "function" && f.name === name && f.inputs.length === n), "ABI", `Stale random fusion ABI: ${name}/${n}`);
  if (deployment.wheel !== undefined && deployment.wheel !== null)
    for (const [name, n] of [
      ["spin", 3],
      ["spinBatch", 4],
      ["finishSpin", 1],
      ["getRequest", 1],
      ["minStake", 0],
      ["maxBet", 0],
      ["pool", 0],
      ["phi", 0],
      ["baseReward", 1],
      ["payoutFor", 2],
      ["requestConfigVersion", 1],
      ["requestFeePolicyVersion", 1],
      ["currentWheelFeePolicy", 0],
      ["tableAt", 1],
      ["preview", 1],
      ["table", 0],
      ["feeBps", 0],
    ])
      must(
        Array.isArray(abis.wheel) &&
          abis.wheel.some((f) => f.type === "function" && f.name === name && f.inputs.length === n),
        "ABI",
        `Stale wheel ABI: wheel.${name}/${n}`,
      );
  must(abis.mint.find(f => f.type === "function" && f.name === "getRound")?.outputs?.[0]?.components?.some(f => f.name === "packTier" && f.type === "uint8"), "ABI", "Stale Round ABI: packTier required");
  const tokenFields =
    abis.nft.find((f) => f.type === "function" && f.name === "getToken")
      ?.outputs?.[0]?.components || [];
  for (const [field, type] of [["attackMultiplierBps", "uint16"], ["defenseMultiplierBps", "uint16"], ["speedMultiplierBps", "uint16"], ["battleAttackOffset", "int16"], ["battleDefenseOffset", "int16"], ["battleSpeedOffset", "int16"], ["tierChangedAt", "uint32"], ["upgradeLocked", "bool"], ["reforgeLocked", "bool"], ["externalLocked", "bool"], ["lockedAt", "uint40"], ["genesChangedAt", "uint32"], ["recycleUntil", "uint64"]])
    must(tokenFields.some((f) => f.name === field && f.type === type), "ABI", `Stale TokenState ABI: ${field} ${type} required`);
  must(tokenFields[1]?.name === "recycleUntil" && tokenFields.slice(-10).map((f) => f.name).join(",") === "externalLocked,lockedAt,genesChangedAt,attackMultiplierBps,defenseMultiplierBps,speedMultiplierBps,tierChangedAt,battleAttackOffset,battleDefenseOffset,battleSpeedOffset" &&
    tokenFields.find((f) => f.name === "traits")?.components?.some((f) => f.name === "genes" && f.type === "uint64"), "ABI", "Stale mechanicsVersion4 TokenState/Traits layout");
  if (deployment.arena != null) {
    for (const key of ["arena", "season", "battleRules"])
      must(deployment[key] != null && Array.isArray(abis[key]), "ABI", `Arena deployment requires ${key} and its public ABI`);
    for (const [key, name, n] of [
      ["arena", "createChallenge", 6], ["arena", "acceptChallenge", 5], ["arena", "getMatch", 1],
      ["arena", "recordOf", 2], ["arena", "finalRecord", 2], ["arena", "previewPlayer", 2], ["arena", "creditOf", 1],
      ["arena", "currentSeason", 0], ["arena", "isFrozen", 1], ["arena", "ladderOpen", 0], ["arena", "lockKeyOf", 2],
      ["season", "proposeSeasonRoot", 4], ["season", "challengeSeasonRoot", 6], ["season", "finalizeSeason", 2],
      ["season", "claimSeasonReward", 6], ["season", "claimCredit", 1], ["season", "donate", 2], ["season", "seasonInfo", 2], ["season", "pot", 2],
      ["battleRules", "config", 0], ["battleRules", "lineup", 1], ["battleRules", "xpUpdate", 1], ["battleRules", "battleSpecVersion", 0], ["battleRules", "tokenBattleData", 2],
    ]) must(abis[key].some((f) => f.type === "function" && f.name === name && f.inputs.length === n), "ABI", `Stale arena ABI: ${key}.${name}/${n}`);
  }
  const mintRequest = abis.mint.find((f) => f.type === "function" && f.name === "getRequest");
  must(mintRequest?.outputs?.[0]?.components?.some((f) => f.name === "extraMask" && f.type === "uint8"),
    "ABI", "Stale ABI: mint request extraMask");
  const cardEvent = (key, name) => abis[key].find((e) => e.type === "event" && e.name === name);
  for (const [key, name, types] of [
    ["reforge", "ReforgeTerms", "uint256,bool,uint64,tuple[3],uint32,uint32"],
    ["upgrade", "UpgradeTerms", "uint256,uint32,uint32,uint16,uint16,bytes32"],
    ["fusion", "FusionTerms", "uint256,uint16,uint16,uint32"],
  ]) {
    const status = abis[key].find((f) => f.type === "function" && f.name === "requestStatus");
    must(status?.inputs[0].type === "uint256" && status.outputs?.[0]?.type === "uint8", "ABI", `Stale ABI: ${key}.requestStatus`);
    for (const [event, signature] of [[name, types], ["CardSettled", "uint256,uint256"]]) {
      const params = cardEvent(key, event)?.inputs;
      must(params?.[0]?.indexed && params[0].name === "requestId" && params.map((p) => p.type).join(",") === signature,
        "ABI", `Stale ABI: ${key}.${event}`);
    }
  }
  const preview = abis.fusion.find((f) => f.type === "function" && f.name === "previewMergeDetails").outputs;
  must(preview?.length === 8 && ["minimum", "maximum"].every((name, i) => preview[i + 6].name === name && preview[i + 6].type === "uint256"),
    "ABI", "Stale fusion preview: net minimum and maximum required");
  const affix =
    cardEvent("reforge", "ReforgeTerms").inputs.find((f) => f.name === "beforeAffixes")
      ?.components || [];
  must(
    affix.some((f) => f.name === "bps" && f.type === "int16") &&
      affix.some((f) => f.name === "absolute" && f.type === "bool"),
    "ABI",
    "Stale affix ABI: signed bps and absolute required",
  );
  const addresses = Object.fromEntries(
    GAME_CONTRACT_KEYS.map((k) => [k, address(deployment[k], `deployment.${k}`)]),
  );
  must(deployment.randomnessMode === "queued-block" && deployment.drawMode === "queued-draw",
    "DEPLOYMENT", "Expected future-block queued draws and gameplay");
  must(deployment.random && Array.isArray(abis.random), "DEPLOYMENT", "Queued draws require the random-source ABI");
  must(deployment.settlementQueue && Array.isArray(abis.settlementQueue), "DEPLOYMENT", "Queued settlement requires its queue address and ABI");
  must(
    new Set(Object.values(addresses).map((a) => a.toLowerCase())).size ===
      GAME_CONTRACT_KEYS.length,
    "DEPLOYMENT",
    "Contract addresses must be distinct",
  );
  for (const key of OPTIONAL_CONTRACT_KEYS) {
    if (deployment[key] == null) continue;
    must(Array.isArray(abis[key]), "ABI", `Missing public ABI ${key}`);
    const value = address(deployment[key], `deployment.${key}`);
    if (key === "celMarket") {
      must(same(value, addresses.market), "DEPLOYMENT", "CEL and NFT orders must use the same market");
      addresses[key] = value;
      continue;
    }
    if (((key === "controllerManager" || key === "gameplayRegistry") && same(value, addresses.controllerGuard)) ||
        (key === "tasks" && same(value, addresses.invites)) ||
        (key === "settlementQueue" && same(value, addresses.random)) ||
        (key === "wheelStatistics" && addresses.wheel && same(value, addresses.wheel))) {
      addresses[key] = value;
      continue;
    }
    addresses[key] = value;
    must(!same(addresses[key], zeroAddress), "DEPLOYMENT", `Optional ${key} address cannot be zero`);
    must(!Object.entries(addresses).some(([other, addr]) => other !== key && same(addr, value)),
      "DEPLOYMENT", "Optional contract address must differ from every other contract");
  }
  for (const key of ["gate", "registry"]) {
    try {
      const value = address(deployment[key], `deployment.${key}`);
      if (key === "gate" && addresses.tasks && same(value, addresses.tasks)) addresses[key] = value;
      else if (!same(value, zeroAddress) && !Object.values(addresses).some((item) => same(item, value))) addresses[key] = value;
    } catch { /* Missing identity metadata never blocks an ordinary action. */ }
  }
  const client = createPublicClient({
    // Reads and simulations can survive a transient connection loss by repeating
    // the same RPC request. The caller's block pin and transaction preparation stay intact.
    transport: http(rpc.href, { retryCount: 2, retryDelay: 150, timeout: 15000 }),
  });
  must(
    (await client.getChainId()) === chainId,
    "CHAIN",
    "RPC chain differs from deployment",
  );
  const block = await client.getBlock();
  must(typeof block.hash === "string" && /^0x[0-9a-f]{64}$/i.test(block.hash),
    "SNAPSHOT", "RPC did not provide a hash for the selected block");
  must(deployment.gameplayHistory == null || (typeof deployment.gameplayHistory === "object" && !Array.isArray(deployment.gameplayHistory)),
    "DEPLOYMENT", "Invalid gameplay history");
  if (deployment.gameplayHistory) must(Object.keys(deployment.gameplayHistory).every((role) => ["reforge", "upgrade", "fusion"].includes(role)),
    "DEPLOYMENT", "Unknown gameplay history role");
  must(deployment.vaultHistory == null || Array.isArray(deployment.vaultHistory), "DEPLOYMENT", "Invalid vault history");
  must(deployment.marketHistory == null || Array.isArray(deployment.marketHistory), "DEPLOYMENT", "Invalid market history");
  must(deployment.celMarketHistory == null || Array.isArray(deployment.celMarketHistory), "DEPLOYMENT", "Invalid CEL market history");
  must(deployment.randomHistory == null || Array.isArray(deployment.randomHistory), "DEPLOYMENT", "Invalid random history");
  const historicalGameplay = ["reforge", "upgrade", "fusion"].flatMap((role) => {
    const history = deployment.gameplayHistory?.[role] ?? [];
    must(Array.isArray(history), "DEPLOYMENT", `Invalid ${role} history`);
    return history.map((item) => ({ role, address: address(item, `deployment.gameplayHistory.${role}`) }));
  }).concat((deployment.vaultHistory ?? []).map((item) => ({ role: "vault", address: address(item, "deployment.vaultHistory") })));
  const historicalMarkets = (deployment.marketHistory ?? []).map((item) => ({ role: "market", address: address(item, "deployment.marketHistory") }));
  const historicalCelMarkets = [...historicalMarkets].reverse().map((item) => item.address);
  if (deployment.celMarketHistory) must(deployment.celMarketHistory.length === historicalCelMarkets.length &&
    deployment.celMarketHistory.every((item, i) => same(address(item, "deployment.celMarketHistory"), historicalCelMarkets[i])),
    "DEPLOYMENT", "CEL market history must match the unified market history, newest first");
  const historicalRandom = (deployment.randomHistory ?? []).map((item) => ({ role: "random", address: address(item, "deployment.randomHistory") }));
  const seenRandom = new Set([addresses.random.toLowerCase()]);
  for (const item of historicalRandom) {
    must(!seenRandom.has(item.address.toLowerCase()), "DEPLOYMENT", "Random history repeats the current or a prior source");
    seenRandom.add(item.address.toLowerCase());
  }
  const seenMarkets = new Set([addresses.market.toLowerCase()]);
  for (const item of historicalMarkets) {
    must(!seenMarkets.has(item.address.toLowerCase()), "DEPLOYMENT", "Market history repeats the current or a prior market");
    seenMarkets.add(item.address.toLowerCase());
  }
  const owners = new Map(Object.entries(addresses).map(([role, item]) => [item.toLowerCase(), role]));
  for (const item of [...historicalGameplay, ...historicalMarkets, ...historicalRandom]) {
    must(!same(item.address, zeroAddress), "DEPLOYMENT", "Historical contract address cannot be zero");
    const previous = owners.get(item.address.toLowerCase());
    must(!previous || previous === item.role, "DEPLOYMENT", "Historical contract address has another role");
    owners.set(item.address.toLowerCase(), item.role);
  }
  const ctx = {
    client,
    abis,
    addresses,
    marketHistory: historicalMarkets.map((item) => item.address),
    celMarketHistory: historicalCelMarkets,
    randomHistory: historicalRandom.map((item) => item.address),
    historicalGameplay: historicalGameplay.filter((item) => !addresses[item.role] || !same(item.address, addresses[item.role])),
    chainId,
    baseUrl: direct ? null : base.origin,
    connectionMode: direct ? "direct-rpc" : "site",
    mechanicsVersion: deployment.mechanicsVersion,
    candidateVersion: deployment.configVersion,
    invites: addresses.invites,
    // Older deployments expose these two State getters on the Rules proxy.
    rulesConfigAddress: deployment.rulesEngine ? addresses.rules : addresses.rulesState,
    ...Object.fromEntries(OPTIONAL_CONTRACT_KEYS.map((key) => [key, addresses[key] ?? null])),
    rpcUrl: rpc.href,
    blockNumber: block.number,
    blockHash: block.hash,
    timestamp: block.timestamp,
    from: input.from && address(input.from, "from"),
    abiSource: direct ? "configured local ABI file" : new URL("/agent/abis.json", base).href,
  };
  ctx.read = (
    key,
    name,
    args = [],
    at = addresses[key],
    blockNumber = ctx.blockNumber,
  ) =>
    client.readContract({
      address: at,
      abi: abis[key],
      functionName: name,
      args,
      blockNumber,
    });
  const links = [
    ["rules", "configStore", "rulesState"],
    ["rulesState", "rules", "rules"],
    ["renderer", "rules", "rules"],
    ["nft", "renderer", "renderer"],
    ["nft", "rules", "rules"],
    ["nft", "mintController", "mint"],
    ["nft", "reforgeController", "reforge"],
    ["nft", "fusion", "fusion"],
    ["nft", "upgradeController", "upgrade"],
    ["nft", "controllerGuard", "controllerGuard"],
    ["controllerGuard", "nft", "nft"],
    ["treasury", "celery", "celery"],
    ["treasury", "gateway", "gateway"],
    ["gateway", "treasury", "treasury"],
    ["gateway", "celery", "celery"],
    ["treasury", "mintController", "mint"],
    ["treasury", "reforgeController", "reforge"],
    ["treasury", "upgradeController", "upgrade"],
    ["treasury", "market", "market"],
    ["market", "celery", "celery"],
    ["fusion", "celery", "celery"],
    ["mint", "coordinator", "random"],
    ["reforge", "coordinator", "random"],
    ["upgrade", "coordinator", "random"],
  ];
  if (ctx.attributes) {
    for (const [key, name, n] of [["nft", "attributes", 0], ["nft", "getAttributes", 1], ["nft", "attributeEpoch", 0],
      ["nft", "attributeUpgradeReady", 0], ["attributes", "nft", 0], ["attributes", "implementation", 0]])
      must(abis[key]?.some((f) => f.type === "function" && f.name === name && f.inputs.length === n),
        "ABI", `Stale attribute ABI: ${key}.${name}/${n}`);
    links.push(["nft", "attributes", "attributes"], ["attributes", "nft", "nft"]);
  }
  if (ctx.coreUpgradeManager) {
    must(ctx.settlementQueue, "DEPLOYMENT", "Core upgrades require the settlement queue");
    links.push(["coreUpgradeManager", "nft", "nft"], ["coreUpgradeManager", "activeRandom", "random"],
      ["coreUpgradeManager", "settlementQueue", "settlementQueue"]);
  }
  if (registryGuard) {
    must(ctx.coreUpgradeManager && same(addresses.controllerManager, ctx.gameplayRegistry),
      "DEPLOYMENT", "The registry controller must use the configured Core and NFT manager");
    links.push(["gateway", "gameplayRegistry", "gameplayRegistry"], ["gameplayRegistry", "gateway", "gateway"],
      ["gameplayRegistry", "coreUpgradeManager", "coreUpgradeManager"]);
    const [kind, registered] = await Promise.all([
      ctx.read("gameplayRegistry", "coreKind"),
      ctx.read("coreUpgradeManager", "registeredProxy", [ctx.gameplayRegistry]),
    ]);
    must(registered && same(kind, keccak256(stringToHex("celery.core.registry.v1"))),
      "DEPLOYMENT", "ControllerGuard must be the registered gameplay registry");
  }
  if (ctx.tasks) {
    for (const [key, name, n] of [["mint", "tasks", 0], ["tasks", "mint", 0], ["tasks", "nft", 0], ["tasks", "agentGate", 0],
      ["tasks", "taskCount", 0], ["tasks", "extraTask", 1], ["tasks", "taskStatus", 3], ["tasks", "collectionProgress", 2]])
      must(abis[key]?.some((f) => f.type === "function" && f.name === name && f.inputs.length === n),
        "ABI", `Stale task ABI: ${key}.${name}/${n}`);
    links.push(["mint", "tasks", "tasks"], ["tasks", "mint", "mint"], ["tasks", "nft", "nft"]);
  }
  if (ctx.wheel) {
    must(ctx.wheelStatistics, "DEPLOYMENT", "Wheel requires its statistics address");
    for (const [key, name] of [["wheel", "statistics"], ["wheelStatistics", "spinCounts"],
      ["wheelStatistics", "recentWins"], ["wheelStatistics", "hitCounts"]])
      must(abis[key]?.some((f) => f.type === "function" && f.name === name), "ABI", `Stale wheel statistics ABI: ${key}.${name}`);
    links.push(["wheel", "statistics", "wheelStatistics"]);
  }
  if (ctx.addresses.vault) links.push(["treasury", "vault", "vault"]);
  if (deployment.priceFeed != null) {
    const feed = address(deployment.priceFeed, "deployment.priceFeed");
    must(!same(feed, zeroAddress) && same(await ctx.read("mint", "feed"), feed),
      "DEPLOYMENT", "mint.feed does not match priceFeed");
    ctx.priceFeed = feed;
  }
  for (const [key, name, inputs] of [["nft", "marketTreasury", 0], ["treasury", "marketChangeCount", 0], ["treasury", "retiredMarket", 1]])
    must(abis[key]?.some((f) => f.type === "function" && f.name === name && f.inputs.length === inputs),
      "ABI", `Stale market history ABI: ${key}.${name}/${inputs}`);
  links.push(["nft", "marketTreasury", "treasury"], ["nft", "marketController", "market"]);
  if (ctx.addresses.controllerManager)
    links.push(["nft", "controllerManager", "controllerManager"], ["controllerManager", "nft", "nft"]);
  if (ctx.invites) {
    for (const [key, name] of [["mint", "invites"], ["invites", "mint"]])
      must(abis[key]?.some((f) => f.type === "function" && f.name === name && f.inputs.length === 0),
        "ABI", `Stale invitation ABI: ${key}.${name}/0`);
    must(abis.invites.some((f) => f.type === "function" && f.name === "rewardTermsAtBinding" && f.inputs.length === 1),
      "ABI", "Stale invitation ABI: invites.rewardTermsAtBinding/1");
    links.push(["mint", "invites", "invites"], ["invites", "mint", "mint"]);
  }
  ctx.drawReservationsAllowed = await ctx.read("random", "allowedConsumers", [ctx.addresses.mint]);
  links.push(["fusion", "coordinator", "random"]);
  if (ctx.wheel)
    links.push(
      ["wheel", "celery", "celery"],
      ["wheel", "treasury", "treasury"],
      ["wheel", "coordinator", "random"],
    );
  links.push(["random", "settlementQueue", "settlementQueue"], ["settlementQueue", "random", "random"]);
  if (abis.mint.some((f) => f.type === "function" && f.name === "settlementQueue" && f.inputs.length === 0))
    links.push(["mint", "settlementQueue", "settlementQueue"]);
  if (ctx.arena) {
    for (const field of ["celery", "nft", "rules", "treasury", "season", "battleRules"])
      links.push(["arena", field, field]);
    links.push(["arena", "coordinator", ctx.arenaRandom ? "arenaRandom" : "arenaVrf"]);
    for (const field of ["arena", "celery", "treasury", "battleRules"]) links.push(["season", field, field]);
    if (ctx.ladderBook) links.push(["arena", "ladderBook", "ladderBook"], ["ladderBook", "arena", "arena"], ["ladderBook", "battleRules", "battleRules"]);
    must(Number(await ctx.read("battleRules", "battleSpecVersion")) === 2, "MECHANICS", "Expected tiered battleSpecVersion2");
  }

  for (const k of ["mint", "reforge", "fusion", "market", "upgrade"])
    for (const field of [
      "nft",
      "rules",
      "treasury",
    ])
      links.push([k, field, field]);
  await Promise.all(
    links.map(async ([key, fn, target]) =>
      must(
        same(await ctx.read(key, fn), addresses[target]),
        "DEPLOYMENT",
        `${key}.${fn} does not match ${target}`,
      ),
    ),
  );
  // A replacement Random starts with its own history. The optional manifest
  // list is informational; old receipts are not verified against the new source.
  if (!registryGuard) {
    // Legacy standalone guards retain the runtime hash pinned by their NFT.
    const [guardCode, originalGuardCodeHash, currentGuardCodeHash] = await Promise.all([
      client.getBytecode({ address: addresses.controllerGuard, blockNumber: block.number }),
      ctx.read("nft", "CONTROLLER_GUARD_CODEHASH"),
      ctx.read("nft", "controllerGuardCodeHash").catch(() => undefined),
    ]);
    const guardCodeHash = /^0x[0-9a-f]{64}$/i.test(currentGuardCodeHash ?? "") && !/^0x0{64}$/i.test(currentGuardCodeHash)
      ? currentGuardCodeHash : originalGuardCodeHash;
    must(guardCode && guardCode !== "0x" && same(keccak256(guardCode), guardCodeHash),
      "DEPLOYMENT", "controllerGuard runtime code hash does not match NFT");
  }
  // The server's event-derived list must account for every retired market at
  // this same pinned block. A partial list must never silently hide refunds.
  const [marketChanges, currentRetired] = await Promise.all([
    ctx.read("treasury", "marketChangeCount"),
    ctx.read("treasury", "retiredMarket", [addresses.market]),
  ]);
  must(BigInt(marketChanges) === BigInt(ctx.marketHistory.length), "DEPLOYMENT", "Market history count does not match Treasury");
  must(currentRetired === false, "DEPLOYMENT", "Current market is marked retired in Treasury");
  // The deployment lists oldest first. Walk previousMarket back from the current
  // proxy before accepting a seller cancellation against a retired address.
  let marketCursor = addresses.market;
  for (const oldMarket of ctx.celMarketHistory) {
    must(same(await ctx.read("market", "previousMarket", [], marketCursor), oldMarket),
      "DEPLOYMENT", "Market history differs from previousMarket");
    marketCursor = oldMarket;
    must(await ctx.read("treasury", "retiredMarket", [oldMarket]) === true,
      "DEPLOYMENT", "Historical market is not marked retired in Treasury");
    const code = await client.getBytecode({ address: oldMarket, blockNumber: block.number });
    must(code && code !== "0x", "DEPLOYMENT", "A historical market has no code");
    for (const field of ["nft", "rules", "treasury", "celery"])
      must(same(await ctx.read("market", field, [], oldMarket), addresses[field]), "DEPLOYMENT", `Historical market ${field} differs from deployment`);
  }
  must(same(await ctx.read("market", "previousMarket", [], marketCursor), zeroAddress),
    "DEPLOYMENT", "Market history omits an on-chain predecessor");
  {
    const spread = BigInt(await ctx.read("fusion", "spreadBps"));
    const initialSpread = BigInt(await ctx.read("fusion", "initialSpreadBps"));
    must(spread <= 10000n && (deployment.fusionSpreadBps === undefined || BigInt(deployment.fusionSpreadBps) === initialSpread),
      "DEPLOYMENT", "Initial random fusion spread differs from deployment or current spread exceeds 10000 bps");
  }
  must(
    (
      await Promise.all(
        [...new Set(Object.entries(addresses).filter(([key]) => key !== "gate" && key !== "registry")
          .map(([, a]) => a.toLowerCase()))].map((a) => client.getBytecode({ address: a, blockNumber: block.number })),
      )
    ).every((c) => c && c !== "0x"),
    "DEPLOYMENT",
    "A configured contract has no code",
  );
  const gatewayImplementation = address(await ctx.read("gateway", "implementation"), "gateway.implementation");
  const gatewayImplementationCode = await client.getBytecode({ address: gatewayImplementation, blockNumber: block.number });
  must(gatewayImplementationCode && gatewayImplementationCode !== "0x", "DEPLOYMENT", "Celery Gateway implementation has no code");
  const moduleNames = ["mint", "tasks", "nft", "reforge", "upgrade", "fusion", "market", "wheel"];
  must(addresses.gameplayRegistry && Array.isArray(abis.gameplayRegistry), "DEPLOYMENT", "Gameplay registry address and ABI are required");
  must(same(await ctx.read("gateway", "gameplayRegistry"), addresses.gameplayRegistry), "DEPLOYMENT", "Gateway gameplay registry mismatch");
  const modules = struct(await ctx.read("gameplayRegistry", "gameplayModules"), [...moduleNames, "bound"]);
  must(modules.bound && moduleNames.every((name) => same(modules[name], addresses[name] ?? zeroAddress)),
    "DEPLOYMENT", "Celery Gateway gameplay bindings differ from the deployment");
  must(Number(await ctx.read("rules", "mechanicsVersion")) === 4, "MECHANICS", "Expected on-chain mechanicsVersion4");
  ctx.rulesHash = await ctx.read("rules", "configHash");
  ctx.initialRulesHash = await ctx.read("rules", "initialConfigHash");
  ctx.upgradeFees = await Promise.all(
    Array.from({ length: 4 }, (_, q) =>
      ctx.read("upgrade", "feeByQuality", [q]),
    ),
  );
  ctx.doubleUpgradeBps = Number(await ctx.read("upgrade", "DOUBLE_UPGRADE_BPS"));
  must(ctx.doubleUpgradeBps >= 0 && ctx.doubleUpgradeBps <= 10000, "MECHANICS", "Invalid quality-upgrade bonus probability");
  ctx.upgradeOutcomes = Array.from({ length: 4 }, (_, source) => {
    const weights = Array(5).fill(0);
    weights[source + 1] = 10000;
    if (source < 3) {
      weights[source + 1] -= ctx.doubleUpgradeBps;
      weights[source + 2] = ctx.doubleUpgradeBps;
    }
    return weights;
  });
  ctx.upgradeFeesHash = keccak256(
    encodeAbiParameters([{ type: "uint256[4]" }], [ctx.upgradeFees]),
  );
  const initialUpgradeFeesHash = await ctx.read("upgrade", "initialUpgradeFeesHash");
  if (deployment.upgradeFeesHash !== undefined)
    must(same(initialUpgradeFeesHash, deployment.upgradeFeesHash), "DEPLOYMENT", "Initial Upgrade fee table differs from deployment");
  if (deployment.upgradeFeesRaw !== undefined) {
    must(Array.isArray(deployment.upgradeFeesRaw) && deployment.upgradeFeesRaw.length === 4, "DEPLOYMENT", "Invalid initial Upgrade fee table");
    const declaredHash = keccak256(encodeAbiParameters([{ type: "uint256[4]" }], [deployment.upgradeFeesRaw.map(BigInt)]));
    must(same(initialUpgradeFeesHash, declaredHash), "DEPLOYMENT", "Initial Upgrade fee table differs from deployment");
  }
  if (deployment.rulesHash)
    must(same(ctx.initialRulesHash, deployment.rulesHash), "DEPLOYMENT", "Initial Rules configHash differs from deployment");
  ctx.tokens = {};
  ctx.tokens.bnb = { address: zeroAddress, symbol: "BNB", decimals: 18, unit: "wei" };
  for (const asset of ["celery"]) {
    const [decimals, symbol] = await Promise.all([
      ctx.read(asset, "decimals"),
      ctx.read(asset, "symbol"),
    ]);
    ctx.tokens[asset] = {
      address: addresses[asset],
      symbol,
      decimals: Number(decimals),
      unit: "raw smallest token units",
    };
  }
  must(
    ctx.tokens.celery.decimals === 18,
    "DEPLOYMENT",
    "Unsupported token decimals",
  );
  return ctx;
}
function env(ctx) {
  return {
    schemaVersion: 4,
    mechanicsVersion: ctx.mechanicsVersion,
    candidateVersion: ctx.candidateVersion,
    randomnessMode: "queued-block",
    drawMode: "queued-draw",
    chainId: ctx.chainId,
    mode:
      ctx.chainId === 56
        ? "production-user-wallet"
        : "local-simulation-no-binance-service",
    baseUrl: ctx.baseUrl,
    rpcUrl: ctx.connectionMode === "direct-rpc" ? new URL(ctx.rpcUrl).origin : ctx.rpcUrl,
    connectionMode: ctx.connectionMode ?? "site",
    blockNumber: ctx.blockNumber,
    snapshotBlockHash: ctx.blockHash ?? null,
    blockTimestamp: ctx.timestamp,
    contracts: ctx.addresses,
    marketHistory: ctx.marketHistory ?? [],
    celMarketHistory: ctx.celMarketHistory ?? [],
    tokens: ctx.tokens,
    rulesHash: ctx.rulesHash,
    upgradeFeesRaw: ctx.upgradeFees.map(String),
    upgradeFeesHash: ctx.upgradeFeesHash,
    abiSource: ctx.abiSource,
  };
}
const assetKey = (ctx, a) => {
  if (same(a, zeroAddress)) return "bnb";
  const k = ["celery"].find((k) => same(ctx.addresses[k], a));
  must(k, "ASSET", "Unsupported payment asset");
  return k;
};
const celMarketTarget = (ctx, requested) => {
  must(ctx.celMarket, "DEPLOYMENT", "CELERY market is not available on this deployment");
  const target = requested === undefined ? ctx.celMarket : address(requested, "celMarketAddress");
  must([ctx.celMarket, ...(ctx.celMarketHistory ?? [])].some((candidate) => same(candidate, target)),
    "INPUT", "celMarketAddress must be a current or previous CELERY market");
  return target;
};
const celOrder = (v) => struct(v, ["seller", "unitPrice", "remainingUnits", "buyerFeeBps", "sellerFeeBps"]);
const celQuote = (v) => struct(v, ["celeryAmount", "gross", "buyerFee", "sellerFee", "total", "sellerReceives", "vault"]);
const celMarketFee = (gross, bps) => (gross * BigInt(bps) + 9999n) / 10000n;
const money = (ctx, k, amount) => ({
  asset: k,
  address: k === "bnb" ? zeroAddress : ctx.addresses[k],
  amountUnits: String(amount),
  formatted: formatUnits(BigInt(amount), ctx.tokens[k].decimals),
  symbol: ctx.tokens[k].symbol,
});
const marketAsset = (ctx, key) => key === "bnb" ? zeroAddress : ctx.addresses[key];
export function bawPreviewArgv(ctx, tx) {
  return ctx.chainId === 56
    ? [
        "baw",
        "contract-call",
        "preview",
        "--binanceChainId",
        "56",
        "--from",
        tx.from,
        "--to",
        tx.to,
        "--value",
        String(tx.value ?? "0"),
        "--inputData",
        tx.data,
        "--json",
      ]
    : null;
}
function preflight(ctx) {
  return ctx.chainId === 56
    ? {
        status: "not-checked-by-helper",
        commands: [
          ["baw", "wallet", "status", "--json"],
          ["baw", "wallet", "settings", "--json"],
          ["baw", "wallet", "agent-id", "--json"],
          ["baw", "wallet", "address", "--json"],
          ["baw", "wallet", "tx-lock", "--binanceChainId", "56", "--json"],
        ],
        checks: [
          "CONNECTED or complete actual auth signin/verify",
          "Active devMode and unexpired devMode.expiresAt in Unix seconds",
          "Agent ID is optional for core play; read actual claim status when using its daily task",
          "chain56 address must equal from; wallet unlocked",
        ],
        execution:
          "After successful official preview, review parsedTx/risks/authorityChanges and required user confirmation. Execute only its real requestId; complete any App approval. Verify receipt.",
      }
    : {
        status: "not-applicable",
        reason:
          "Explicit local31337 test infrastructure; no real Binance service or production VRF validation",
      };
}
export async function work(ctx, input) {
  const quote = mintQuote(await ctx.read("mint", "quoteMint", [ctx.from, Number(input.roundId), Number(input.quantity)]));
  const bindings = {
    expectedDay: quote.day,
    expectedRoundVersion: quote.version,
    expectedWorkNonce: quote.nonce,
    maxDrawCredits: quote.paidCredits,
  };
  return {
    ...env(ctx),
    from: ctx.from,
    roundId: String(input.roundId),
    quantity: String(input.quantity),
    ...bindings,
    quote,
    ...(BigInt(quote.usdFee) === 0n && BigInt(quote.price) === 0n
      ? { priceSnapshotNote: "Free draw; no price snapshot. Keeper fee and transaction gas remain payable." } : {}),
    prepareFields: {
      ...(ctx.baseUrl ? { baseUrl: ctx.baseUrl } : {}),
      from: ctx.from,
      operation: "requestMint",
      roundId: input.roundId,
      quantity: input.quantity,
      ...Object.fromEntries(
        Object.entries(bindings).map(([k, v]) => [k, String(v)]),
      ),
    },
    purpose: "No proof of work is required. Review the quote and extra-credit maximum before preparing a draw.",
  };
}

const WAD = 10n ** 18n;
const PPB = 1_000_000_000n;
// Advisory fallback for the Market claim when the pinned RPC estimate is unavailable.
const CLAIM_GAS_FALLBACK = 65_000n;
const SMALL_CLAIM_FACTOR = 2n;
const DISCOVERY_WINDOW_BLOCKS = 100_000n;
const REQUEST_EVENTS = {
  mint: "MintRequested",
  reforge: "ReforgeRequested",
  upgrade: "UpgradeRequested",
  tierUpgrade: "TierUpgradeRequested",
  fusion: "FusionRequested",
  wheel: "SpinRequested",
};
// The queue's N+1 target pins the request block even if the keeper settles much later.
// Fetch the two transactions' evidence separately. Receipt verification must use the
// current job's own events, never events from another job in a batch.
async function readCardRequest(ctx, kind, id, at, receipt, pendingOnly = false) {
  const key = kind === "tierUpgrade" ? "upgrade" : kind;
  const controller = ctx.addresses[key];
  const status = Number(await ctx.read(key, "requestStatus", [id], controller, at));
  if (!receipt && (status === 0 || (pendingOnly && status === 3))) return { status };
  must(status === 1 || status === 3, "CARD_HISTORY", `Unexpected ${kind} request status for ${id}`);
  const history = [];
  const append = (entries, tx) => {
    for (const e of entries) {
      if ((e.contract === key || e.contract === "nft") && same(e.address, ctx.addresses[e.contract]))
        history.push({ contract: e.contract, name: e.eventName, args: e.args, address: e.address, hash: tx ?? e.transactionHash });
    }
  };
  const blockLogs = async (contract, block, names) => {
    const address = ctx.addresses[contract];
    const events = ctx.abis[contract].filter((e) => e.type === "event" && names.includes(e.name));
    const logs = await ctx.client.getLogs({ address, events, fromBlock: block, toBlock: block, strict: true });
    append(logs.filter((l) => !l.removed && l.blockNumber === block).map((l) => ({ ...l, contract })));
  };
  if (receipt) append(receipt.events, receipt.hash);
  let createdAt = receipt?.timestamp;
  if (!receipt || status === 3) {
    let block;
    for (const source of [ctx.addresses.random, ...(ctx.randomHistory ?? [])]) {
      const [consumer, target] = await ctx.read("random", "futureRequests", [id], source, at);
      if (same(consumer, controller) && BigInt(target) > 0n) {
        block = BigInt(target) - 1n;
        break;
      }
    }
    must(block != null && block <= at, "CARD_HISTORY", `Cannot locate ${kind} request ${id}`);
    await Promise.all([
      blockLogs(key, block, ["ReforgeRequested", "ReforgeTerms", "FusionRequested", "FusionTerms",
        "TierUpgradeRequested", "UpgradeRequested", "UpgradeTerms"]),
      blockLogs("nft", block, ["GameplayLockReserved"]),
    ]);
    if (!receipt && !pendingOnly && key !== "fusion")
      createdAt = (await ctx.client.getBlock({ blockNumber: block })).timestamp;
    if (status === 3 && !receipt) {
      const event = ctx.abis[key].find((e) => e.type === "event" && e.name === "CardSettled");
      const find = async (fromBlock, toBlock) => (await ctx.client.getLogs({
        address: controller, event, args: { requestId: id }, fromBlock, toBlock, strict: true,
      })).filter((l) => !l.removed && same(l.address, controller) && same(l.args.requestId, id) &&
        l.blockNumber >= fromBlock && l.blockNumber <= toBlock);
      const end = block + 256n < at ? block + 256n : at;
      let logs = await find(block + 2n, end);
      if (!logs.length && end < at) logs = await find(end + 1n, at);
      must(logs.length === 1, "CARD_HISTORY", `Cannot locate settlement for ${kind} request ${id}`);
      await blockLogs(key, logs[0].blockNumber, ["CardSettled", "UpgradeQualityRolled", "UpgradeFinished",
        "TierUpgradeFinished", "ReforgeFinished", "FusionRandomSettled"]);
    }
  }
  try {
    return cardRequestFromEvents(kind, id, status, history, createdAt);
  } catch (e) {
    throw new AgentError("CARD_HISTORY", e.message);
  }
}
function inspectRequest(ctx, kind, id, pendingOnly = false) {
  return kind === "mint" || kind === "wheel" ? ctx.read(kind, "getRequest", [id])
    : readCardRequest(ctx, kind, id, ctx.blockNumber, null, pendingOnly);
}
async function wheelOverview(ctx) {
  const r = (n, a = []) => ctx.read("wheel", n, a);
  const configVersion = await r("configVersion");
  const [pool, escrowed, phi, maxBet, minStake, targetPool, feeBps, policy, gammaBps, maxMult100, tbl, activationThreshold, isOpen, counts] =
    await Promise.all([
      r("pool"),
      r("escrowed"),
      r("phi"),
      r("maxBet"),
      r("minStake"),
      r("targetPool"),
      r("feeBps"),
      r("currentWheelFeePolicy"),
      r("gammaBps"),
      r("maxMult100"),
      r("table"),
      ctx.abis.wheel.some((f) => f.type === "function" && f.name === "activationThreshold") ? r("activationThreshold") : 0n,
      ctx.abis.wheel.some((f) => f.type === "function" && f.name === "isOpen") ? r("isOpen") : true,
      ctx.read("wheelStatistics", "spinCounts").catch(() => null),
    ]);
  must(BigInt(await r("configVersion")) === BigInt(configVersion), "STATE_CHANGED", "Wheel terms changed while loading; inspect again");
  const mult100 = [...tbl[0]].map(Number),
    cum = [...tbl[1]].map(BigInt),
    probPpb = cum.map((c, i) => c - (i ? cum[i - 1] : 0n));
  const sum = mult100.reduce((a, m, i) => a + BigInt(m) * probPpb[i], 0n);
  const [policyVersion, burnBps, wheelBps] = policy;
  return {
    address: ctx.wheel,
    configVersion,
    pool: money(ctx, "celery", pool),
    escrowed: money(ctx, "celery", escrowed),
    minStake: money(ctx, "celery", minStake),
    maxBet: money(ctx, "celery", maxBet),
    targetPool: money(ctx, "celery", targetPool),
    activationThreshold: money(ctx, "celery", activationThreshold),
    isOpen,
    statistics: { address: ctx.wheelStatistics, available: counts !== null,
      spins: counts?.[0] ?? null, payouts: counts?.[1] ?? null, bigWins: counts?.[2] ?? null },
    phi: formatUnits(BigInt(phi), 18),
    feeBps,
    feePolicy: { version: policyVersion, burnBps, wheelBps, treasuryBps: 10000 - Number(burnBps) - Number(wheelBps),
      note: "Shares are fractions of the stake fee; the wheel share stays in the pool. A spin saves this policy at submission." },
    gammaBps,
    maxMultiplier: formatUnits(BigInt(maxMult100), 2),
    table: mult100.map((m, i) => ({ multiplier: formatUnits(BigInt(m), 2), mult100: m, probabilityPpb: probPpb[i] })),
    // Fixed-table expectation (independent of stake and pool) and the same scaled by the live reward factor phi (before the gamma cap).
    expectedMultiplier: formatUnits(sum, 11),
    expectedReturnRatio: formatUnits((sum * BigInt(phi)) / WAD, 11),
    note: "The request sets an earliest eligible block. The keeper triggers settlement, when the queue records the latest completed block. Keeper timing, block producers and reorganizations can affect the hash. Wheel payouts use the pool at settlement. No refund.",
    _raw: { pool, minStake, maxBet, feeBps, burnBps, wheelBps },
  };
}
const publicWheel = ({ _raw, ...rest }) => rest;
async function claimInfo(ctx, account, to, claimable) {
  let gasUnits = CLAIM_GAS_FALLBACK,
    gasSource = `fallback-constant-${CLAIM_GAS_FALLBACK}`,
    rpcEstimate = null;
  try {
    rpcEstimate = BigInt(
      await ctx.client.estimateContractGas({
        account,
        address: ctx.addresses.market,
        abi: ctx.abis.market,
        functionName: "claimNative",
        args: [to],
        blockNumber: ctx.blockNumber,
      }),
    );
    gasUnits = rpcEstimate;
    gasSource = "eth_estimateGas";
  } catch {}
  let gasPrice = null;
  try {
    gasPrice = BigInt(await ctx.client.getGasPrice());
  } catch {}
  const claimableWei = BigInt(claimable);
  const estimatedGasWei = gasPrice === null ? null : gasUnits * gasPrice;
  const thresholdWei = estimatedGasWei === null ? null : estimatedGasWei * SMALL_CLAIM_FACTOR;
  const worthClaiming = thresholdWei === null ? null : claimableWei >= thresholdWei;
  return {
    claimableWei,
    estimatedGasUnits: gasUnits,
    gasEstimateSource: gasSource,
    rpcEstimateGasUnits: rpcEstimate,
    gasPriceWei: gasPrice,
    estimatedGasWei,
    thresholdWei,
    worthClaiming,
    rule: "worthClaiming = claimableWei >= 2 x estimatedGasWei (advisory only; the whole claimable balance is always paid in one call)",
    ...(worthClaiming === true
      ? {}
      : {
          warning:
            worthClaiming === null
              ? "Gas price unavailable: cannot judge whether the claim is worth its gas; waiting to batch more rewards is free"
              : "Claimable BNB is below twice the estimated claim gas cost: the claim is still allowed but may not be worth it; rewards accumulate and one call collects them all",
        }),
  };
}
async function discoverRequests(ctx, kind, account) {
  const module = kind === "tierUpgrade" ? "upgrade" : kind;
  const event = ctx.abis[module]?.find((f) => f.type === "event" && f.name === REQUEST_EVENTS[kind]);
  if (!event || !ctx.addresses[module]) return { status: "unavailable", reason: "no request event", ids: [] };
  const fromBlock = ctx.blockNumber > DISCOVERY_WINDOW_BLOCKS ? ctx.blockNumber - DISCOVERY_WINDOW_BLOCKS : 0n;
  try {
    const logs = await ctx.client.getLogs({
      address: ctx.addresses[module],
      event,
      args: { buyer: account },
      fromBlock,
      toBlock: ctx.blockNumber,
    });
    const ids = [...new Set(logs.map((l) => BigInt(l.args.requestId)))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { status: "ok", fromBlock, toBlock: ctx.blockNumber, windowBlocks: DISCOVERY_WINDOW_BLOCKS, ids: ids.slice(-50) };
  } catch (e) {
    return { status: "unavailable", reason: errorInfo(e).message, ids: [] };
  }
}
export async function queueBlockProgress(ctx, id) {
  try {
    const [, raw] = await ctx.read("random", "futureRequests", [BigInt(id)]);
    const targetBlock = BigInt(raw), currentBlock = BigInt(ctx.blockNumber);
    if (targetBlock <= 0n) throw Error("No target block");
    return { currentBlock, targetBlock, earliestSettlementBlock: targetBlock + 1n,
      state: currentBlock < targetBlock ? "waiting-for-target" : currentBlock === targetBlock ? "waiting-for-next-block" : "awaiting-settlement" };
  } catch {
    return { currentBlock: BigInt(ctx.blockNumber), targetBlock: null, earliestSettlementBlock: null, state: "unavailable" };
  }
}
async function wheelPendingSpins(ctx, ids, progressFor) {
  const rows = await Promise.all(ids.map(async (id) => ({ id, r: await ctx.read("wheel", "getRequest", [BigInt(id)]) })));
  const pending = rows.filter(({ r }) => Number(r.status) === 1).map(({ id, r }) => ({
    requestId: String(id), status: Number(r.status), state: "waiting-for-automatic-settlement",
    stake: money(ctx, "celery", r.stake), createdAt: r.createdAt,
  }));
  for (const row of pending) row.blockProgress = await progressFor(row.requestId);
  return pending;
}
const nftState = async (ctx, id) => ({
  tokenId: id,
  ...(await ctx.read("nft", "getToken", [id])),
});
async function packInfo(ctx, tier) {
  const regularUsd = await ctx.read("mint", "packPricing", [Number(tier)]);
  const [initialSetWeightsBps, holdThreshold] = await Promise.all([
    ctx.read("rules", "initialSetWeights", [Number(tier)]).catch(() => null),
    ctx.read("rules", "packHoldThreshold", [Number(tier)]),
  ]);
  return { tier: Number(tier), name: ["Standard", "Advanced", "Premium"][Number(tier)], regularUsd: { raw: regularUsd, formatted: formatUnits(regularUsd, 18) }, holdThreshold: money(ctx, "celery", holdThreshold), initialSetWeightsBps };
}
export async function treasurySources(ctx) {
  // Treasury's FeeSource enum differs from Gateway policy IDs. Read a bounded
  // list in sequence to avoid issuing every accounting RPC at once.
  const names = ["mint", "reforge", "market", "upgrade", "wheel", "fusion", "drawCredit", "other"];
  const assets = [["bnb", [0, 2, 7]], ["celery", [0, 1, 2, 3, 4, 5, 6, 7]]];
  const rows = [];
  for (const [asset, sources] of assets) for (const source of sources) {
    const at = marketAsset(ctx, asset);
    const [gross, settled, burned = 0n, routedWheel = 0n] = await Promise.all(
      (asset === "bnb" ? ["grossFee", "settledFee"] : ["grossFee", "settledFee", "burnedFee", "routedWheel"])
        .map((fn) => ctx.read("treasury", fn, [at, source])),
    );
    const income = BigInt(settled) - BigInt(burned) - BigInt(routedWheel);
    rows.push({ asset: at, source, sourceName: names[source], gross, settled, burned, routedWheel,
      protocolEarned: income >= 0n ? income : null, ...(income < 0n ? { accountingInconsistent: true } : {}) });
  }
  return rows;
}
async function identityGate(ctx, scope = "task") {
  if (scope === "arena") return ctx.arena ? ctx.read("arena", "gate").catch(() => null) : null;
  if (ctx.tasks) return ctx.read("tasks", "agentGate").catch(() => null);
  return ctx.addresses?.gate ?? null;
}

async function agentEligibility(ctx, scope = "task") {
  if (!ctx.from) return null;
  const source = await identityGate(ctx, scope);
  if (!source || same(source, zeroAddress)) return false;
  return ctx.read("gate", "isEligible", [ctx.from], source).catch(() => null);
}

export async function inspect(ctx, input) {
  const progressCache = new Map();
  const progressFor = async (id) => {
    const key = String(id);
    if (!progressCache.has(key)) progressCache.set(key, await queueBlockProgress(ctx, id));
    return progressCache.get(key);
  };
  const [day, roundCount, totalSupply, config, positiveBps, freeProtectionCount, protectionGrowthBps, maxReforges, ordinaryPriceBps,
    celerySupply, celeryMaxMint, celeryTotalMinted, celeryTotalBurned] =
    await Promise.all([
      ctx.read("mint", "currentDay"),
      ctx.read("mint", "roundCount"),
      ctx.read("nft", "totalSupply"),
      ctx.read("rulesState", "getConfig", [], ctx.rulesConfigAddress),
      ctx.read("reforge", "POSITIVE_FEE_MULTIPLIER_BPS"),
      ctx.read("reforge", "freeProtectionCount"),
      ctx.read("reforge", "protectionGrowthBps"),
      ctx.read("rules", "maxReforges"),
      ctx.read("mint", "ordinaryPriceBps"),
      ctx.read("celery", "totalSupply"),
      ctx.read("celery", "maxMint"),
      ctx.read("celery", "totalMinted"),
      ctx.read("celery", "totalBurned"),
    ]);
  const taskGate = await identityGate(ctx);
  const identityRegistry = taskGate && !same(taskGate, zeroAddress)
    ? await ctx.read("gate", "registry", [], taskGate).catch(() => null) : null;
  const result = {
    ...env(ctx),
    identityRegistry: { address: identityRegistry, gate: taskGate,
      canonicalBscRegistry: Boolean(identityRegistry && ctx.chainId === 56 && same(identityRegistry, REGISTRY)) },
    day,
    roundCount,
    totalSupply,
    celerySupply: { current: celerySupply, maxMint: celeryMaxMint, totalMinted: celeryTotalMinted, totalBurned: celeryTotalBurned },
    rules: config,
    rulesSettings: {
      version: await ctx.read("rules", "configVersion"),
      affixRollRates: await ctx.read("rules", "affixRollRates"),
      genesBaseMultiplierBps: await ctx.read("rules", "genesBaseMultiplierBps"),
      maxReforges,
      initialHash: ctx.initialRulesHash,
      currentConfigHash: ctx.rulesHash,
    },
    mintPayment: {
      ordinaryAsset: "bnb",
      priceFeed: ctx.priceFeed ?? null,
      drawCreditPricing: ctx.tasks ? await ctx.read("tasks", "drawCreditPrices") : null,
      packs: await Promise.all([0, 1, 2].map(tier => packInfo(ctx, tier))),
      sharedDailyDiscountsAndQuota: true,
      ordinaryPriceBps,
    },
    reforge: {
      positiveFeeMultiplierBps: positiveBps,
      positiveFeeMultiplier: formatUnits(BigInt(positiveBps), 4),
      positiveFeeFactor: `${formatUnits(BigInt(positiveBps), 4)}x`,
      freeProtectionCount: Number(freeProtectionCount),
      protectionGrowthBps: Number(protectionGrowthBps),
      feeRule: "Rerolled groups pay their base fees; the first paid protection uses the quality rate and reforge step, and each later one multiplies the previous item by protectionGrowthBps. Positive-only multiplies the affix base. Use a live Reforge quote.",
    },
    bawPreflight: preflight(ctx),
  };
  if (input.includeCelMarket) {
    const target = celMarketTarget(ctx, input.celMarketAddress);
    const cursor = BigInt(input.celMarketCursor ?? 0), sellerCursor = BigInt(input.celMarketSellerCursor ?? 0), limit = BigInt(input.celMarketLimit ?? 50);
    must(limit > 0n && limit <= 100n, "INPUT", "celMarketLimit must be 1..100");
    const page = await ctx.read("celMarket", "activeOrders", [cursor, limit], target);
    const orders = page[0].map((id, i) => ({ id, marketAddress: target, ...celOrder(page[1][i]) }))
      .sort((a, b) => BigInt(a.unitPrice) < BigInt(b.unitPrice) ? -1 : BigInt(a.unitPrice) > BigInt(b.unitPrice) ? 1 : 0);
    const own = [];
    if (ctx.from) for (const marketAddress of (input.celMarketAddress ? [target] : [ctx.celMarket, ...ctx.celMarketHistory])) {
      const page = await ctx.read("celMarket", "sellerOrders", [ctx.from, input.celMarketAddress ? sellerCursor : 0n, limit], marketAddress);
      own.push({ marketAddress, retired: await ctx.read("celMarket", "retired", [], marketAddress),
        orders: page[0].map((id, i) => ({ id, ...celOrder(page[1][i]) })), nextCursor: page[2], morePossible: page[0].length === Number(limit) });
    }
    result.celMarket = { current: ctx.celMarket, marketAddress: target, retired: await ctx.read("celMarket", "retired", [], target), paused: await ctx.read("celMarket", "paused", [], target), unitCeleryRaw: String(1000n * 10n ** 18n),
      buyerFeeBps: await ctx.read("celMarket", "buyerFeeBps", [], target), sellerFeeBps: await ctx.read("celMarket", "sellerFeeBps", [], target),
      orders, nextCursor: page[2], morePossible: page[0].length === Number(limit), own,
      note: "Sort covers this page only. Orders can move between pages; inspect again before preparing. Fees round up per fill; cancel unfilled units at the original market. Claim deferred BNB with the current GameMarket.claimNative(to)." };
  }
  if (ctx.coreUpgradeManager) {
    const legacyDelayAbi = [{ type: "function", name: "CHANGE_DELAY", stateMutability: "view", inputs: [], outputs: [{ type: "uint64" }] }];
    const [owner, delay, implementation, mode] = await Promise.all([
      ctx.read("coreUpgradeManager", "owner"),
      ctx.client.readContract({ address: ctx.coreUpgradeManager, abi: legacyDelayAbi, functionName: "CHANGE_DELAY", blockNumber: ctx.blockNumber }).catch(() => null),
      ctx.read("coreUpgradeManager", "implementation"),
      ctx.abis.coreUpgradeManager.some((entry) => entry.type === "function" && entry.name === "governanceMode")
        ? ctx.read("coreUpgradeManager", "governanceMode").catch(() => null) : null,
    ]);
    result.coreUpgradeSystem = { address: ctx.coreUpgradeManager, owner, implementation, changeDelaySeconds: delay, mode,
      note: "Governance can change core implementations and the renderer. Check the deployed manager's policy; normal implementation upgrades require pending queues and NFT locks to clear." };
  }
  const [groupSize, creditsPerGroup] = await Promise.all([
    ctx.read("invites", "groupSize"), ctx.read("invites", "creditsPerGroup"),
  ]);
  result.referral = { groupSize, creditsPerGroup,
    codeScheme: "keccak256(abi.encode(chainId, invites, account)); usable only after registration",
    note: "Each invitee counts once after a draw settles with at least one paid card after binding. Mixed draws qualify. Keeper fees alone never qualify. The default reward is one free Standard draw per invitee." };
  if (ctx.from) {
    const [
      eligible,
      state,
      allowance,
      nonce,
      gas,
      bCEL,
      extraAllowance,
      extraState,
    ] = await Promise.all([
      agentEligibility(ctx),
      ctx.read("mint", "dayState", [ctx.from, day]),
      ctx.read("mint", "allowance", [ctx.from, day]),
      ctx.read("mint", "workNonce", [ctx.from]),
      ctx.client.getBalance({
        address: ctx.from,
        blockNumber: ctx.blockNumber,
      }),
      ctx.read("celery", "balanceOf", [ctx.from]),
      ctx.read("mint", "extraAllowance", [ctx.from, day]),
      ctx.read("mint", "extraDayState", [ctx.from, day]),
    ]);
    const extra = struct(extraState, ["occupied", "settled"]);
    const shared = sharedDrawQuota(allowance, extraAllowance, state.occupiedMask, extra.occupied);
    const accountTasks = await taskEligibility(ctx, day, state);
    const taskThresholds = (await ctx.read("rules", "taskThresholds", [day])).map(Number);
    const [drawCredits, creditsConsumed] = ctx.tasks
      ? await Promise.all([ctx.read("tasks", "drawCredits", [ctx.from, day]), ctx.read("tasks", "drawCreditsConsumed", [ctx.from, day])])
      : [[0n, 0n], 0n];
    const completedTasks = accountTasks.filter((task) => task.claimed && !DRAW_TASKS[task.task]).length;
    const dailyLimits = ctx.tasks ? await Promise.all([
      ctx.read("tasks", "baseAllowance"), ctx.read("tasks", "MAX_CREDITS"),
      ctx.read("mint", "EXTRA_ALLOWANCE"), ctx.read("mint", "MAX_EXTRA_CREDITS"),
    ]) : null;
    result.account = {
      address: ctx.from,
      isAgent: eligible,
      dayState: state,
      allowance,
      remaining: shared.remaining,
      extraDrawCredits: { bought: drawCredits[0], remaining: drawCredits[1], consumed: creditsConsumed, expiresAt: (BigInt(day) + 1n) * 86400n,
        note: "Purchased credits expire at UTC midnight and still require payment for cards. The consumed counter advances the shared discount sequence and includes holder, streak and invitation draws." },
      tasks: accountTasks,
      extra,
      extraAllowance,
      dailyAllowance: shared.unlocked,
      completedTasks,
      taskThresholds: { hold: taskThresholds[0], reforges: taskThresholds[1], listings: taskThresholds[2], spins: taskThresholds[3], positions: taskThresholds[4] },
      dailyLimit: dailyLimits?.reduce((total, value) => total + Number(value), 0) ?? null,
      dailyOccupied: shared.occupied,
      workNonce: nonce,
      gasBalanceWei: gas,
      balances: [money(ctx, "bnb", gas), money(ctx, "celery", bCEL)],
      normalDraws: { taskSlotsRemaining: shared.remaining, extraCreditsRemaining: drawCredits[1],
        totalBeforeRoundLimit: BigInt(shared.remaining) + BigInt(drawCredits[1]),
        note: "Task slots are also subject to the selected round's wallet limit; supply and availability can change." },
    };
    result.account.streakStatus = accountTasks[0]?.streakStatus;
    result.account.freeStandardOffer = await freeStandardOffer(ctx, result.account.streakStatus);
    const gatewayAllowance = await ctx.read("celery", "allowance", [ctx.from, ctx.addresses.gateway]);
    result.account.celeryGateway = {
      name: "Celery Gateway", address: ctx.addresses.gateway,
      allowance: money(ctx, "celery", gatewayAllowance),
      note: "Gateway approval can be revoked; its upgradeable implementation and governance can change its behavior.",
    };
    const claimableNative = BigInt(await ctx.read("treasury", "claimableNative", [ctx.from]));
    result.account.claimableNative = {
      wei: claimableNative,
      formatted: formatUnits(claimableNative, 18),
      ...(claimableNative > 0n ? await claimInfo(ctx, ctx.from, ctx.from, claimableNative) : { worthClaiming: false }),
      note: "Treasury holds deferred BNB until the credited account calls GameMarket.claimNative(to).",
    };
    if (ctx.wheel) {
      const discovered = await discoverRequests(ctx, "wheel", ctx.from);
      result.account.wheel = {
        pendingSpins: await wheelPendingSpins(ctx, discovered.ids, progressFor),
        discovery: { status: discovered.status, ...(discovered.reason ? { reason: discovered.reason } : {}) },
      };
    }
    const [code, registeredCode, inviter, qualified, pending, claimed, progress, boundTerms] = await Promise.all([
      ctx.read("invites", "codeFor", [ctx.from]), ctx.read("invites", "inviteCode", [ctx.from]),
      ctx.read("invites", "inviterOf", [ctx.from]), ctx.read("invites", "qualifiedInvites", [ctx.from]),
      ctx.read("invites", "pendingCredits", [ctx.from]), ctx.read("invites", "claimedCredits", [ctx.from]),
      ctx.read("invites", "groupProgress", [ctx.from]),
      ctx.read("invites", "rewardTermsAtBinding", [ctx.from]),
    ]);
    result.account.referral = { code, registeredCode, registered: !same(registeredCode, zeroHash),
      shareableCode: same(registeredCode, zeroHash) ? null : registeredCode, inviter,
      qualifiedInvitees: qualified, pendingDrawCredits: pending, claimedDrawCredits: claimed,
      inviteFreeCredits: result.account.freeStandardOffer?.inviteFreeCredits ?? null,
      progress: progress[0], target: progress[1], creditsPerGroup: progress[2],
      bindingTerms: { groupSize: boundTerms[0], creditsPerGroup: boundTerms[1] },
      note: "Pending and claimed rewards never expire. claimedDrawCredits is cumulative. inviteFreeCredits is the spendable balance. A new group uses the first qualifying invitee's saved binding terms." };
  }
  if (input.roundId !== undefined) {
    result.round = {
      roundId: String(input.roundId),
      ...(await ctx.read("mint", "getRound", [Number(input.roundId)])),
    };
    result.round.pack = await packInfo(ctx, result.round.packTier);
    if (ctx.from)
      result.round.attemptsToday = await ctx.read("mint", "roundAttempts", [
        Number(input.roundId),
        ctx.from,
        day,
      ]);
  }
  const scope = input.scope || (ctx.from ? "owned" : "all"),
    cursor = BigInt(input.cursor || 0),
    limit = Number(input.limit || 20);
  const count =
    scope === "owned"
      ? BigInt(await ctx.read("nft", "balanceOf", [ctx.from]))
      : BigInt(totalSupply);
  const length =
    cursor < count
      ? Number(BigInt(limit) < count - cursor ? BigInt(limit) : count - cursor)
      : 0;
  const ids =
    input.tokenIds?.map(BigInt) ||
    (await Promise.all(
      Array.from({ length }, (_, i) =>
        ctx.read(
          "nft",
          scope === "owned" ? "tokenOfOwnerByIndex" : "tokenByIndex",
          scope === "owned"
            ? [ctx.from, cursor + BigInt(i)]
            : [cursor + BigInt(i)],
        ),
      ),
    ));
  result.tokens = await Promise.all(ids.map(async (id) => {
    const n = await nftState(ctx, id);
    if (input.includeAttributes) must(ctx.attributes, "ATTRIBUTES_UNAVAILABLE", "This deployment does not expose the attribute module");
    return { ...n, attributesAvailable: Number(n.traits.roundId) !== 0, ...genesView(n, Number(maxReforges)), battleChangedAt: Math.max(Number(n.genesChangedAt ?? 0), Number(n.tierChangedAt ?? 0)),
      listing: listing(await ctx.read("market", "listings", [id])), isListed: await ctx.read("market", "isListed", [id]),
      ...(input.includeAttributes ? { extraAttributes: await ctx.read("nft", "getAttributes", [id]) } : {}) };
  }));
  if (ctx.attributes) {
    const [reportedImplementation, implementationSlot, owner, changeDelaySeconds, epoch, upgradeReady] = await Promise.all([
      ctx.read("attributes", "implementation"),
      ctx.client.getStorageAt({ address: ctx.attributes, slot: "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc", blockNumber: ctx.blockNumber }),
      ctx.read("nft", "owner"),
      ctx.abis.attributes.some((f) => f.type === "function" && f.name === "CHANGE_DELAY")
        ? ctx.read("attributes", "CHANGE_DELAY").catch(() => null)
        : Promise.resolve(ctx.abis.attributes.some((f) => f.type === "function" && f.name === "setWriter") ? 0n : null),
      ctx.read("nft", "attributeEpoch"), ctx.read("nft", "attributeUpgradeReady"),
    ]);
    must(/^0x[0-9a-fA-F]{64}$/.test(implementationSlot ?? ""), "DEPLOYMENT", "Invalid attribute implementation slot");
    const implementation = getAddress(`0x${implementationSlot.slice(-40)}`);
    must(same(implementation, reportedImplementation), "DEPLOYMENT", "Attribute implementation getter differs from ERC-1967 storage");
    const code = await ctx.client.getCode({ address: implementation, blockNumber: ctx.blockNumber });
    must(code && code !== "0x", "DEPLOYMENT", "Attribute implementation has no code");
    result.attributeSystem = { address: ctx.attributes, implementation, owner, changeDelaySeconds, writerChangeDelaySeconds: changeDelaySeconds, epoch, upgradeReady,
      note: "The NFT owner controls namespace writers. The current candidate uses setWriter without a wait; older deployments may differ. A null delay means it could not be determined. Implementation upgrades can change stored attribute semantics." };
  }
  result.pagination = {
    scope: input.tokenIds ? "explicit-IDs" : scope,
    total: count,
    nextCursor:
      !input.tokenIds && cursor + BigInt(length) < count
        ? cursor + BigInt(length)
        : null,
    note: "Enumeration includes live NFTs; explicit IDs can inspect burned history. Pages are not a complete inventory.",
  };
  if ((input.wheelRequestIds || []).length)
    must(ctx.wheel, "WHEEL_UNAVAILABLE", "This deployment has no CelWheel");
  for (const [key, module] of [
    ["mintRequests", "mint"],
    ["reforgeRequests", "reforge"],
    ["upgradeRequests", "upgrade"],
    ["fusionRequests", "fusion"],
    ...(ctx.wheel ? [["wheelRequests", "wheel"]] : []),
  ]) {
    const ids = input[`${module}RequestIds`] || [];
    result[key] = await Promise.all(
      ids.map(async (id) => ({
        requestId: String(id),
        ...(await inspectRequest(ctx, module, BigInt(id))),
      })),
    );
    for (const row of result[key]) if ([1, 2].includes(Number(row.status))) row.blockProgress = await progressFor(row.requestId);
  }
  result.tierUpgradeRequests = await Promise.all((input.tierUpgradeRequestIds || []).map(async id=>({
    requestId:String(id),...(await inspectRequest(ctx, "tierUpgrade", BigInt(id))),
  })));
  for (const row of result.tierUpgradeRequests) if ([1, 2].includes(Number(row.status))) row.blockProgress = await progressFor(row.requestId);
  result.treasury = {
    owner: await ctx.read("treasury", "owner"),
    vault: ctx.addresses.vault ?? null,
    vaultOwner: ctx.addresses.vault ? await ctx.read("vault", "owner") : null,
    assets: await Promise.all(
      ["bnb", "celery"].map(async (k) => ({
        asset: k,
        protocolBalance: await ctx.read("treasury", "protocolBalance", [
          marketAsset(ctx, k),
        ]),
        escrowLiability: await ctx.read("treasury", "escrowLiability", [
          marketAsset(ctx, k),
        ]),
        surplus: await ctx.read("treasury", "surplus", [marketAsset(ctx, k)]),
        marketEscrow: k === "celery" ? await ctx.read("treasury", "marketEscrow", [ctx.addresses.market]) : 0n,
      })),
    ),
    ...(input.includeFeeSources ? { sources: await treasurySources(ctx) } : {}),
    note: "TreasuryVault receives protocol income, including all settled BNB fees. GameTreasury holds pending escrow and seller claims. CEL escrowLiability already includes marketEscrow for each market. Source numbers are GameTreasury FeeSource values.",
  };
  result.gatewayCeleryBalance = await ctx.read("celery", "balanceOf", [ctx.addresses.gateway]);
  const marketFeeSchedule = await ctx.read("market", "feeSchedule");
  result.marketFees = { version: await ctx.read("market", "feeScheduleVersion"), threshold1: money(ctx, "celery", marketFeeSchedule[0]), threshold2: money(ctx, "celery", marketFeeSchedule[1]),
    baseBps: marketFeeSchedule[2], tier1Bps: marketFeeSchedule[3], tier2Bps: marketFeeSchedule[4],
    note: "NFT market only: each party is charged separately. Orders save the schedule; each party's balance is checked at settlement." };
  result.feePolicies = await Promise.all(Object.entries(ROUTED_FEES).filter(([module]) => module !== "wheel" || ctx.wheel).map(async ([module, spec]) => {
    const [version, burnBps, wheelBps] = await ctx.read("gateway", "currentFeePolicy", [spec.gatewaySource]);
    return { module, gatewaySource: spec.gatewaySource, treasurySource: spec.treasurySource, version, burnBps, wheelBps,
      treasuryBps: 10000 - Number(burnBps) - Number(wheelBps),
      ...(module === "wheel" ? { wheelShare: "retained-in-pool" } : {}) };
  }));
  if (ctx.wheel) result.wheel = publicWheel(await wheelOverview(ctx));
  if (ctx.arena) {
    const view = await arenaOverview(ctx, input);
    result.arena = view.arena;
    result.season = view.season;
    result.matches = view.matches;
    result.arenaDiscovery = view.discovery;
    if (result.account) result.account.arena = view.account;
  } else if (input.matchIds?.length) throw new AgentError("ARENA_UNAVAILABLE", "This deployment has no arena");
  result.upgrade = {
    feeSource: 3,
    feesBySourceQuality: await Promise.all(
      Array.from({ length: 4 }, async (_, quality) => ({
        sourceQuality: quality,
        targetQuality: quality + 1,
        targetQualityMeaning: "guaranteed minimum",
        qualityWeightsBps: ctx.upgradeOutcomes[quality],
        fee: money(ctx, "celery", ctx.upgradeFees[quality]),
      })),
    ),
    treasuryTotals: Object.fromEntries(
      await Promise.all(
        ["grossFee", "settledFee", "burnedFee"].map(
          async (name) => [
            name,
            await ctx.read("treasury", name, [ctx.addresses.celery, 3]),
          ],
        ),
      ),
    ),
    note: "Three matching NFTs and the fee are locked, then the keeper settles after the earliest eligible future block. The recording time, block producers and reorganizations can affect the hash. Requests cannot refund.",
  };
  const tierOdds=await Promise.all(Array.from({length:9},(_,i)=>ctx.read("upgrade","tierSuccessBps",[i+2]))).catch(()=>null);
  const tierFeeBps = await ctx.read("upgrade", "tierFeeBps");
  const rulesVersion = result.rulesSettings.version;
  const growthBounds = (await ctx.read("rules", "growthBounds", [rulesVersion])).map(Number);
  const [celeryFeeBurnBps, celeryFeeWheelBps] = await ctx.read("upgrade", "feeDistributionBps");
  result.tierUpgrade={available:tierOdds!==null,successBpsByTargetT2ToT10:tierOdds,feeSource:3, tierFeeBps, celeryFeeBurnBps, celeryFeeWheelBps, rulesVersion,
    feeFormula:"ceil(main base CELERY * target T * tierFeeBps / 10000, to 0.01 CELERY)",
    materialRule:"tokenIds[0] is the preserved main; two other same-quality same-T cards; any positions",
    settlement:"Both outcomes consume the materials and fee. The queue settles automatically; requests cannot refund.",
    battleGrowth:{stepRangeBps:growthBounds,independentAttributes:["ATK","DEF","SPD"],formula:"Each success adds an independent configured fraction of each base attribute; displayed stat = floor(base * saved cumulative multiplier / 10000) + saved reforge offset. Reforge preserves the current total. Power=floor(baseP * (ATK+DEF+SPD)/1000). Combat normalizes the grown attributes to1000.",onchain:"NFT getToken exposes growth attributes and reforge offsets; experimental battleRules interprets them"},
    requestGetter:"upgrade.requestStatus",requestEvents:["TierUpgradeRequested","UpgradeTerms","CardSettled","TierUpgradeFinished"],qualityUpgradeTWeightsBps:await ctx.read("rulesState", "upgradeSetWeights", [], ctx.rulesConfigAddress).catch(()=>null)};
  return result;
}

function redactDirectRpc(value) {
  if (typeof value !== "string" || !process.env.CELERY_AGENT_RPC_URL) return value;
  try {
    const raw = process.env.CELERY_AGENT_RPC_URL, parsed = new URL(raw);
    let result = value.replaceAll(raw, `${parsed.origin}/[redacted]`).replaceAll(parsed.href, `${parsed.origin}/[redacted]`);
    for (const secret of [...parsed.searchParams.values(), ...parsed.pathname.split("/")])
      if (secret.length >= 16) result = result.replaceAll(secret, "[redacted]");
    return result;
  } catch { return value; }
}

export function errorInfo(error, fallback = "RPC_OR_CONFIGURATION") {
  const d = error.walk?.((e) => e?.data?.errorName)?.data;
  return {
    code: d?.errorName || error.code || fallback,
    message: redactDirectRpc(error.shortMessage || error.message),
    ...(d?.args ? { args: d.args } : {}),
    ...(error.details ? { details: redactDirectRpc(error.details) } : {}),
  };
}

function battleError(error) {
  let decoded = error.walk?.((e) => e?.data?.errorName)?.data;
  const codes = { TierChanged: "STATE_CHANGED", StaleRevision: "STATE_CHANGED", TermsChanged: "STATE_CHANGED", FeeTooHigh: "FEE_TOO_HIGH",
    PlayerBusy: "PLAYER_BUSY", LadderClosed: "LADDER_CLOSED", AgentRequired: "INELIGIBLE_AGENT", NotOwner: "NOT_OWNER",
    InvalidStatus: "MATCH_STATE", Expired: "EXPIRED", WrongTier: "WRONG_TIER", WrongSeason: "WRONG_SEASON", NotDirected: "NOT_DIRECTED",
    CardTooNew: "CARD_TOO_NEW", OutOfWindow: "OUT_OF_WINDOW", OutOfBand: "OUT_OF_BAND", PairCap: "PAIR_CAP", DailyCap: "DAILY_CAP",
    InvalidExpiry: "INVALID_EXPIRY", NotYet: "NOT_YET", NothingToClaim: "NOTHING_TO_CLAIM", InvalidState: "SEASON_STATE", NotFinal: "SEASON_STATE",
    NotFrozen: "NOT_FROZEN", NotEnoughQualified: "NOT_ENOUGH_QUALIFIED", WrongCount: "WRONG_COUNT", NoFraud: "NO_FRAUD",
    InvalidProof: "BAD_PROOF", BadIndex: "BAD_PROOF", ChallengeClosed: "CHALLENGE_CLOSED", ChallengeOpen: "CHALLENGE_OPEN",
    AlreadyClaimed: "ALREADY_CLAIMED", ReforgeExhausted: "REFORGE_EXHAUSTED", SeasonNotBound: "ARENA_UNAVAILABLE" };
  return decoded && codes[decoded.errorName] ? { ...errorInfo(error, "SIMULATION_FAILED"), code: codes[decoded.errorName], errorName: decoded.errorName,
    ...(decoded.args ? { args: decoded.args } : {}) } : null;
}

// Standalone integer battle model (cross-checked against test-model/battle-model.mjs).
// Keep these here so the downloaded client has no repository dependencies.
export function decodeGenes(value, maxPower = 1000) {
  const g = BigInt(value), P = Number(g & 65535n), wA = Number((g >> 16n) & 1023n), wD = Number((g >> 26n) & 1023n);
  must(g >= 0n && g >> 38n === 0n && P >= 1 && P <= maxPower && wA + wD <= 1000, "GENES", "Invalid battle genes");
  const wS = 1000 - wA - wD, element = Number((g >> 36n) & 3n);
  return { P, wA, wD, wS, element, dominant: wA >= wD && wA >= wS ? 0 : wD >= wS ? 1 : 2 };
}
export function initialBattleMultipliers(baseGenes, tier) {
  must(Number.isInteger(tier) && tier >= 1 && tier <= 10, "GENES", "Invalid battle T");
  const m = [10000, 10000, 10000];
  for (let level = 2; level <= tier; level++) for (let stat = 0; stat < 3; stat++)
    m[stat] += 1500 + Number(battleHash(baseGenes, 31, level, stat) % 501n);
  return m;
}
export function battleGrowthSteps(seed, requestId, minimum = 1500, maximum = 2000) {
  return [0, 1, 2].map(stat => Number(minimum) + Number(battleHash(seed, requestId, 30, stat) % BigInt(Number(maximum) - Number(minimum) + 1)));
}
export function tierBattleStats(baseGenes, tier, saved, offsets = [0, 0, 0]) {
  const base = decodeGenes(baseGenes);
  must(Number.isInteger(tier) && tier >= 1 && tier <= 10, "GENES", "Invalid battle T");
  const multipliersBps = saved ?? initialBattleMultipliers(baseGenes, tier);
  must(multipliersBps.length === 3 && multipliersBps.every(m => Number.isInteger(m) && m >= 10000 && m <= 10000 + (tier - 1) * 6170), "GENES", "Invalid saved battle growth");
  must(offsets.length === 3 && offsets.every(v => Number.isInteger(v) && v >= -32768 && v <= 32767), "GENES", "Invalid battle offsets");
  const [attack, defense, speed] = [base.wA, base.wD, base.wS].map((v, i) => Math.floor(v * multipliersBps[i] / 10000) + offsets[i]);
  must([attack, defense, speed].every(v => v >= 0 && v <= 65535), "GENES", "Invalid battle stats");
  const total = attack + defense + speed, power = Math.floor(base.P * total / 1000);
  must(total > 0 && power <= 65535, "GENES", "Invalid battle total");
  const a = Math.floor(attack * 1000 / total), d = Math.floor(defense * 1000 / total);
  return { power, attack, defense, speed, multipliersBps,
    effectiveGenes: BigInt(power) | BigInt(a) << 16n | BigInt(d) << 26n | BigInt(base.element) << 36n };
}
const savedBattleMultipliers = n => n.attackMultiplierBps
  ? [Number(n.attackMultiplierBps), Number(n.defenseMultiplierBps), Number(n.speedMultiplierBps)] : undefined;
const savedBattleOffsets = n => [Number(n.battleAttackOffset ?? 0), Number(n.battleDefenseOffset ?? 0), Number(n.battleSpeedOffset ?? 0)];
const tokenBattleStats = n => tierBattleStats(n.traits.genes, Number(n.traits.setTier), savedBattleMultipliers(n), savedBattleOffsets(n));
export function battleLineup(genes, cfg) {
  const cards = genes.map((g) => decodeGenes(g, 6553));
  const syn = Math.min(Number(cfg.synCap),
    (cards.every((c) => c.element === cards[0].element) ? Number(cfg.resBonus) : 0) +
    (new Set(cards.map((c) => c.dominant)).size === 3 ? Number(cfg.roleBonus) : 0));
  const pEff = cards.map((c) => Math.floor(c.P * (1000 + syn) / 1000));
  return { syn, pEff, R: pEff.reduce((a, b) => a + b, 0) };
}
const battleHash = (...values) => BigInt(keccak256(encodeAbiParameters(values.map(() => ({ type: "uint256" })), values.map(BigInt))));
const elementAdj = (a, b) => ((b - a) & 3) === 1 ? 50 : ((a - b) & 3) === 1 ? -50 : 0;
const tri = (a, b) => a.wS * b.wA + a.wA * b.wD + a.wD * b.wS - a.wA * b.wS - a.wD * b.wA - a.wS * b.wD;
// CeleryArena.sol:69 REFUND_GRACE = 1 hours; no ABI getter exists, so mirror the constant. refundMatch needs
// block.timestamp >= acceptedAt + REFUND_DELAY + REFUND_GRACE (CeleryArena.sol:377).
const ARENA_REFUND_GRACE = 3600n;
const arenaRefundAt = async (ctx, m) => BigInt(m.acceptedAt) + BigInt(await ctx.read("arena", "REFUND_DELAY")) + ARENA_REFUND_GRACE;
export function battleSettle(seed, id, A, B, cfg) {
  const la = battleLineup(A, cfg), lb = battleLineup(B, cfg);
  const permIdx = Number(battleHash(seed, id, 0) % 6n);
  const perm = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]][permIdx];
  const duels = A.map((g, i) => {
    const a = decodeGenes(g, 6553), j = perm[i], b = decodeGenes(B[j], 6553), t = BigInt(tri(a, b));
    const force = (p, delta, el, side) => BigInt(p) * (1000000n + delta / 10n) * BigInt(1000 + el) *
      (1000n + battleHash(seed, id, 1, i, side) % 1201n - BigInt(cfg.sigma));
    const fa = force(la.pEff[i], t, elementAdj(a.element, b.element), 0), fb = force(lb.pEff[j], -t, elementAdj(b.element, a.element), 1);
    return fa > fb ? 1 : fa < fb ? -1 : 0;
  });
  return { sum: duels.reduce((a, b) => a + b, 0), permIdx, duels, synA: la.syn, synB: lb.syn, RA: la.R, RB: lb.R };
}
const battleTier = (xp, cfg) => cfg.tierMinXp.findLastIndex((v) => Number(xp) >= Number(v));
export function battleXP(x, cfg) {
  const table = [5000, 6401, 7597, 8490, 9091, 9468, 9693, 9825, 9901];
  const hand = Math.trunc(2 * Number(cfg.handPoints) * (x.RA - x.RB) / (x.RA + x.RB));
  const D = Math.max(-800, Math.min(800, x.xpA - x.xpB + hand)), abs = Math.abs(D), j = Math.floor(abs / 100);
  const e = j === 8 ? table[8] : table[j] + Math.floor((table[j + 1] - table[j]) * (abs % 100) / 100);
  const EA = BigInt(D >= 0 ? e : 10000 - e), SA = [10000n, 0n, 5000n][x.result], weightBps = [10000, 5000, 2500][x.pairIdx];
  const after = (xp, games, life, actual, expected) => {
    let delta = BigInt(games < Number(cfg.firstGames) ? cfg.kFirst : cfg.kFactor) * BigInt(weightBps) * (actual - expected) / 100000000n;
    if (delta > 0n) delta = delta * BigInt(Math.min(Number(cfg.lowGamesM), life)) / BigInt(cfg.lowGamesM);
    return Math.max(Number(cfg.xpFloor), Math.min(Number(cfg.xpCeiling), xp + Number(delta)));
  };
  const xpA2 = after(x.xpA, x.gamesA, x.lifeB, SA, EA), xpB2 = after(x.xpB, x.gamesB, x.lifeA, 10000n - SA, 10000n - EA);
  return { EA, xpA2, xpB2, dA: xpA2 - x.xpA, dB: xpB2 - x.xpB, tierA2: battleTier(xpA2, cfg), tierB2: battleTier(xpB2, cfg), weightBps };
}
const bandOk = (a, b, cfg) => a * 1000 <= b * Number(cfg.bandPermille) && b * 1000 <= a * Number(cfg.bandPermille);
async function battleConfig(ctx) {
  return ctx.battleConfig ??= await ctx.read("battleRules", "config");
}
async function arenaPlayer(ctx, player = ctx.from) {
  const seasonId = Number(await ctx.read("arena", "currentSeason"));
  const p = struct(await ctx.read("arena", "previewPlayer", [seasonId, player]), ["record", "busy", "recordSeason"]);
  return { ...p.record, seasonId, activeMatch: BigInt(p.busy), recordSeason: Number(p.recordSeason) };
}
const finalRecord = (r) => struct(r, ["xp", "tier", "games", "distinct", "tierGames", "tierDistinct", "qualified", "exists"]);
const seasonReward = (index, n, amount) => n === 0 || index >= n ? 0n : BigInt(amount) / (BigInt(n) * BigInt(n + 1) / 2n) * BigInt(n - index);
const seasonPaid = (n, amount) => n === 0 ? 0n : BigInt(amount) / (BigInt(n) * BigInt(n + 1) / 2n) * (BigInt(n) * BigInt(n + 1) / 2n);
const seasonLeaf = (ctx, s, t, i, player, xp) => keccak256(keccak256(encodeAbiParameters(
  ["uint256", "address", "uint32", "uint8", "uint32", "address", "uint32"].map((type) => ({ type })),
  [BigInt(ctx.chainId), ctx.addresses.season, Number(s), Number(t), Number(i), player, Number(xp)],
)));
const merkleNode = (a, b) => keccak256(`${a}${b.slice(2)}`);
const merkleDepth = (n) => Math.max(1, Math.ceil(Math.log2(Math.max(1, n))));
function seasonProofValid(h, i, proof, root, n) {
  if (i < 0 || i >= n || proof.length !== merkleDepth(n)) return false;
  for (const sibling of proof) { h = i % 2 ? merkleNode(sibling, h) : merkleNode(h, sibling); i = Math.floor(i / 2); }
  return same(h, root);
}
function seasonTree(ctx, s, t, leaves) {
  const depth = merkleDepth(leaves.length), levels = [leaves.map((r, i) => r === null ? zeroHash : seasonLeaf(ctx, s, t, i, r.player, r.xp))];
  while (levels[0].length < 2 ** depth) levels[0].push(zeroHash);
  for (let d = 0; d < depth; d++) {
    const row = levels[d], next = [];
    for (let i = 0; i < row.length; i += 2) next.push(merkleNode(row[i], row[i + 1]));
    levels.push(next);
  }
  return { root: levels.at(-1)[0], leaves, proof: (index) => levels.slice(0, -1).map((level, d) => level[Math.floor(index / 2 ** d) ^ 1]) };
}
async function seasonFile(ctx, s, t) {
  try {
    const file = await fetchJSON(new URL(`/api/arena/seasons/${s}/tiers/${t}`, ctx.baseUrl));
    must(file.schema === "arena-season-v2" && Number(file.chainId) === ctx.chainId && same(file.seasonContract, ctx.addresses.season) &&
      Number(file.seasonId) === s && Number(file.tier) === t && Array.isArray(file.leaves) && file.leaves.length === Number(file.n) && file.leaves.length <= 100000,
      "BAD_PROOF", "Season file domain or count mismatch");
    must(file.leaves.every((r, i) => r === null || (Number(r.index) === i && /^0x[\da-fA-F]{40}$/.test(r.player) && Number.isSafeInteger(Number(r.xp)) && Number(r.xp) >= 0 && Number(r.xp) < 2 ** 32)), "BAD_PROOF", "Malformed season leaves");
    const tree = seasonTree(ctx, s, t, file.leaves);
    must(same(tree.root, file.root), "BAD_PROOF", "Season file root does not match reconstructed leaves");
    return tree;
  } catch (e) {
    if (e instanceof AgentError && e.code === "BAD_PROOF") throw e;
    throw new AgentError("DA_UNAVAILABLE", "Complete season tree data is unavailable; no proof can be inferred from a root", { reason: errorInfo(e).message });
  }
}
async function arenaLogs(ctx, name, args, fromBlock = 0n, key = "arena") {
  return ctx.client.getLogs({ address: ctx.addresses[key], event: ctx.abis[key].find((e) => e.type === "event" && e.name === name), args, fromBlock, toBlock: ctx.blockNumber, strict: true });
}
async function replaySeasonTree(ctx, s, t, count) {
  // Discover participants from initialization events, then anchor final records to the frozen block.
  // A partial event history cannot masquerade as a complete tree: count must equal qualifiedCount.
  const logs = await arenaLogs(ctx, "PlayerSeasonInitialized", { seasonId: s });
  const players = [...new Set(logs.map((e) => e.args.player.toLowerCase()))];
  const leaves = [];
  for (const player of players) {
    const r = finalRecord(await ctx.read("arena", "finalRecord", [s, player]));
    if (r.exists && r.qualified && Number(r.tier) === t && await ctx.read("arena", "isQualified", [s, t, player])) leaves.push({ player, xp: Number(r.xp) });
  }
  must(leaves.length === Number(count), "DA_UNAVAILABLE", "Event history does not cover the qualified player count");
  leaves.sort((a, b) => b.xp - a.xp || sortBig(BigInt(a.player), BigInt(b.player)));
  return seasonTree(ctx, s, t, leaves);
}
async function battleTokenData(ctx, token) {
  return struct(await ctx.read("battleRules", "tokenBattleData", [ctx.addresses.nft, token]), ["effectiveGenes", "changedAt"]);
}
async function matchPreview(ctx, id, m) {
  const cfg = await battleConfig(ctx), feeRaw = BigInt(await ctx.read("arena", "feeOfTier", [Number(m.matchTier)]));
  const locks = await Promise.all(m.tokenIds.map(async (token) => {
    const lock = struct(await ctx.read("nft", "externalLockOf", [token]), ["locked", "lockKey", "revision", "locker"]);
    return lock.locked && same(lock.locker, ctx.addresses.arena) && same(lock.lockKey, await ctx.read("arena", "lockKeyOf", [id, token]));
  }));
  if (!locks.every(Boolean)) return { preview: true, lockLost: true, feeRaw, refunds: [{ account: m.challenger, amount: feeRaw }, { account: m.acceptor, amount: feeRaw }] };
  const genes = await Promise.all(m.tokenIds.map(async (token) => (await battleTokenData(ctx, token)).effectiveGenes));
  const result = battleSettle(await ctx.read("arena", "seedOf", [id]), id, genes.slice(0, 3), genes.slice(3), cfg);
  const [a, b, lifeA, lifeB, fundsOnly] = await Promise.all([
    ctx.read("arena", "recordOf", [Number(m.seasonId), m.challenger]), ctx.read("arena", "recordOf", [Number(m.seasonId), m.acceptor]),
    ctx.read("arena", "lifetimeGames", [m.challenger]), ctx.read("arena", "lifetimeGames", [m.acceptor]), ctx.read("arena", "isFrozen", [Number(m.seasonId)]),
  ]);
  const xp = fundsOnly ? { xpA2: Number(a.xp), xpB2: Number(b.xp), dA: 0, dB: 0, tierA2: Number(a.tier), tierB2: Number(b.tier), weightBps: 10000 >> Number(m.pairIdx) } :
    battleXP({ xpA: Number(a.xp), xpB: Number(b.xp), gamesA: Number(a.games), gamesB: Number(b.games), lifeA: Number(lifeA), lifeB: Number(lifeB),
      RA: result.RA, RB: result.RB, pairIdx: Number(m.pairIdx), result: result.sum > 0 ? 0 : result.sum < 0 ? 1 : 2 }, cfg);
  const payout = 2n * feeRaw * BigInt(result.sum === 0 ? cfg.drawBps : cfg.winnerBps) / 10000n;
  return { preview: true, note: "Snapshot preview; execution state and freezing time may change", ...result, xp, xpBeforeCh: Number(a.xp), xpBeforeAcc: Number(b.xp), feeRaw, fundsOnly,
    poolSeason: fundsOnly ? Number(await ctx.read("arena", "currentSeason")) : Number(m.seasonId),
    winner: result.sum === 0 ? null : result.sum > 0 ? m.challenger : m.acceptor, payout, toPool: 2n * feeRaw - payout * (result.sum === 0 ? 2n : 1n) };
}

async function creditClaimInfo(ctx, source, account, amount) {
  const data = encodeFunctionData({ abi: ctx.abis[source], functionName: "claimCredit", args: [account] });
  let gas = 80000n, gasSource = "fallback";
  try { gas = await ctx.client.estimateGas({ account: ctx.from, to: ctx.addresses[source], data, blockNumber: ctx.blockNumber }); gasSource = "RPC estimate"; } catch {}
  const result = { estimatedGasUnits: String(gas), gasSource, worthClaiming: null };
  try {
    const price = BigInt(await ctx.client.getGasPrice()), gasWei = gas * price;
    result.estimatedGasWei = String(gasWei);
    result.warning = "CELERY/native gas comparison is unavailable without a market price.";
  } catch (e) { result.warning = `Gas estimate unavailable: ${errorInfo(e).message}`; }
  return result;
}

function genesView(n, maximumUses) {
  let genes = null;
  // Burned history and historic mocks can have zero genes; never use them as a lineup.
  if (BigInt(n.traits.genes ?? 0) !== 0n) genes = decodeGenes(n.traits.genes);
  const battleStats = genes ? tokenBattleStats(n) : null;
  return { genes, genesRaw: n.traits.genes ?? 0n, battleStats,
    battleGenes: battleStats ? decodeGenes(battleStats.effectiveGenes, 6553) : null,
    battleGenesRaw: battleStats?.effectiveGenes ?? 0n,
    externalLocked: Boolean(n.externalLocked), genesChangedAt: n.genesChangedAt ?? 0,
    rerollsLeft: Math.max(0, maximumUses - Number(n.rerollsUsed)) };
}
export function arenaLineups(tokens, cfg, opponent = null, topN = 3) {
  const order = (a, b) => b.battleGenes.P - a.battleGenes.P || sortBig(BigInt(a.tokenId), BigInt(b.tokenId));
  const usable = tokens.filter((t) => t.usable && t.battleGenes &&
    (!opponent || t.battleChangedAt !== undefined && BigInt(t.battleChangedAt) < BigInt(opponent.createdAt))).sort(order);
  const selected = new Map(usable.slice(0, 30).map((t) => [String(t.tokenId), t])), protectedIds = new Set();
  for (const [field, count] of [["element", 4], ["dominant", 3]]) for (let value = 0; value < count; value++) {
    const group = usable.filter((t) => t.battleGenes[field] === value);
    group.slice(0, 6).forEach((t) => selected.set(String(t.tokenId), t));
    group.slice(0, 2).forEach((t) => protectedIds.add(String(t.tokenId)));
  }
  for (const t of [...selected.values()].sort(order).reverse()) {
    if (selected.size <= 40) break;
    if (!protectedIds.has(String(t.tokenId))) selected.delete(String(t.tokenId));
  }
  const candidates = [...selected.values()].sort((a, b) => sortBig(BigInt(a.tokenId), BigInt(b.tokenId))), lineups = [];
  const rank = (a, b) => b.R - a.R || b.syn - a.syn || (() => {
    for (let i = 0; i < 3; i++) { const d = sortBig(BigInt(a.tokenIds[i]), BigInt(b.tokenIds[i])); if (d) return d; } return 0;
  })();
  for (let i = 0; i < candidates.length - 2; i++) for (let j = i + 1; j < candidates.length - 1; j++) for (let k = j + 1; k < candidates.length; k++) {
    const cards = [candidates[i], candidates[j], candidates[k]], result = battleLineup(cards.map((t) => t.battleGenesRaw), cfg);
    if (opponent && !bandOk(result.R, opponent.R, cfg)) continue;
    lineups.push({ tokenIds: cards.map((t) => String(t.tokenId)), ...result, elements: cards.map((t) => t.battleGenes.element), dominant: cards.map((t) => t.battleGenes.dominant) });
    lineups.sort(rank);
    if (lineups.length > topN) lineups.pop();
  }
  return { candidateIds: candidates.map((t) => String(t.tokenId)), lineups };
}
async function discoverArena(ctx, explicit = [], all = false) {
  const fromBlock = ctx.blockNumber > DISCOVERY_WINDOW_BLOCKS ? ctx.blockNumber - DISCOVERY_WINDOW_BLOCKS : 0n;
  const found = [], errors = [];
  for (const [name, args] of [["ChallengeCreated", all ? {} : { challenger: ctx.from }], ["MatchRequested", { acceptor: ctx.from }]]) {
    try { found.push(...await arenaLogs(ctx, name, args, fromBlock)); } catch (e) { errors.push(errorInfo(e).message); }
  }
  found.sort((a, b) => sortBig(BigInt(b.blockNumber ?? 0), BigInt(a.blockNumber ?? 0)) || Number(b.logIndex ?? 0) - Number(a.logIndex ?? 0));
  const recent = [...new Set(found.map((e) => String(e.args.id)))].slice(0, 50);
  const active = ctx.from ? BigInt(await ctx.read("arena", "activeMatch", [ctx.from])) : 0n;
  const ids = [...new Set([...recent, ...explicit.map(BigInt), ...(active > 0n ? [active] : [])].map(String))];
  const matches = await Promise.all(ids.map(async (id) => ({ id, ...await ctx.read("arena", "getMatch", [BigInt(id)]) })));
  return { status: errors.length ? "partial" : "available", fromBlock, toBlock: ctx.blockNumber, limit: 50, errors, matches };
}
const qualificationGap = (r, cfg) => ({ games: Math.max(0, Number(cfg.minGames) - Number(r.games)), distinct: Math.max(0, Number(cfg.minDistinct) - Number(r.distinct)),
  tierGames: Math.max(0, Number(cfg.minTierGames) - Number(r.tierGames[Number(r.tier)])), tierDistinct: Math.max(0, Number(cfg.minTierDistinct) - Number(r.tierDistinct[Number(r.tier)])) });
async function arenaOverview(ctx, input) {
  const cfg = await battleConfig(ctx), current = Number(await ctx.read("arena", "currentSeason"));
  const result = { arena: { ...cfg, entryFeesRaw: cfg.entryFees.map(String), xpRange: [cfg.xpFloor, cfg.xpCeiling],
    linearCurve: "floor(distributable / (n*(n+1)/2)) * (n-index)", configHash: await ctx.read("battleRules", "configHash"),
    open: await ctx.read("arena", "ladderOpen"), currentSeason: current, seasonEnd: await ctx.read("arena", "seasonEnd", [current]) }, season: [] };
  for (const s of current === 0 ? [0] : [current, current - 1]) for (let tier = 0; tier < 4; tier++) {
    const info = await ctx.read("season", "seasonInfo", [s, tier]), accrued = BigInt(await ctx.read("arena", "accrued", [s, tier]));
    const row = { seasonId: s, tier, ...info, accrued, effectivePool: BigInt(info.pot) + accrued, qualifiedCount: await ctx.read("arena", "qualifiedCount", [s, tier]),
      challengeDeadline: Number(info.status) === 1 ? BigInt(info.proposedAt) + BigInt(await ctx.read("season", "challengeWindow")) : null,
      claimRecoveryAt: Number(info.status) === 2 && BigInt(info.bond) > 0n ? BigInt(info.finalizedAt) + BigInt(await ctx.read("season", "claimGrace")) : null,
      proposalTimeoutAt: Number(info.status) === 0 ? BigInt(await ctx.read("arena", "seasonEnd", [s])) + BigInt(await ctx.read("arena", "graceWindow")) + BigInt(await ctx.read("season", "proposalTimeout")) : null };
    if (Number(info.status) === 2 && ctx.from) try {
      const tree = await seasonFile(ctx, s, tier);
      must(same(tree.root, info.root) && tree.leaves.length === Number(info.n), "BAD_PROOF", "File does not match finalized root");
      const index = tree.leaves.findIndex((r) => r && same(r.player, ctx.from));
      if (index >= 0) Object.assign(row, { index, claimed: await ctx.read("season", "isClaimed", [s, tier, index]), rewardUnits: String(seasonReward(index, Number(info.n), info.distributable)) });
    } catch (e) { row.rewardDiscovery = errorInfo(e); }
    result.season.push(row);
  }
  const discovery = await discoverArena(ctx, input.matchIds ?? []);
  result.matches = discovery.matches;
  result.discovery = { ...discovery, matches: undefined };
  if (ctx.from) {
    const p = await arenaPlayer(ctx), tier = Number(p.tier);
    result.account = { celeryAllowanceToArena: money(ctx, "celery", await ctx.read("celery", "allowance", [ctx.from, ctx.arena])),
      credit: money(ctx, "celery", await ctx.read("arena", "creditOf", [ctx.from])), seasonCredit: money(ctx, "celery", await ctx.read("season", "credit", [ctx.from])),
      openChallenges: discovery.matches.filter((m) => Number(m.status) === 1 && same(m.challenger, ctx.from)),
      pendingMatches: discovery.matches.filter((m) => [2, 3].includes(Number(m.status))), activeMatch: p.activeMatch,
      season: { id: p.seasonId, ...p, feeRaw: String(await ctx.read("arena", "feeOfTier", [tier])), qualificationGap: qualificationGap(p, cfg),
        nextPromotionXP: tier < 3 ? Number(cfg.tierMinXp[tier + 1]) : null, nextDemotionXP: tier > 0 ? Number(cfg.tierMinXp[tier]) - 1 : null } };
  }
  return result;
}
// An external lock bumps the token revision, invalidating any market listing of that card.
async function listedWarning(ctx, tokenIds) {
  const listed = [];
  for (const id of tokenIds) {
    try { if (await ctx.read("market", "isListed", [BigInt(id)])) listed.push(String(id)); } catch { /* market unreadable: no warning */ }
  }
  return listed.length ? `LISTED_CARD: token ${listed.join(", ")} is listed on the market; entering a match locks it and its revision change invalidates the listing` : null;
}
async function arenaAdvice(ctx, inventory) {
  const cfg = await battleConfig(ctx), player = await arenaPlayer(ctx), open = await ctx.read("arena", "ladderOpen");
  const selected = arenaLineups(inventory.tokens, cfg), discovery = await discoverArena(ctx, [], true), opponents = [];
  const assumptions = ["Model estimates, not outcome guarantees; ratio table from design 3.6 (sigma=600), with average element and archetype corrections",
    "The +/-5 percentage-point range and matchup corrections are heuristic, not statistical confidence intervals; expected XP omits draw probability",
    "Pairing and noise are random; estimates use visible genes and do not predict the VRF seed", "Inventory is limited by maxTokens; candidates are pruned to at most 40 before enumerating triples"];
  if (open && player.activeMatch === 0n) for (const m of discovery.matches.filter((m) => Number(m.status) === 1 && !same(m.challenger, ctx.from))) {
    if (Number(m.seasonId) !== player.seasonId || ctx.timestamp >= BigInt(m.expiry) || Number(m.matchTier) !== Number(player.tier) || ((Number(m.flags) & 1) && !same(m.acceptor, ctx.from))) continue;
    const rival = await ctx.read("arena", "recordOf", [Number(m.seasonId), m.challenger]);
    if (Number(rival.tier) !== Number(player.tier) || Math.abs(Number(rival.xp) - Number(player.xp)) > Number(cfg.ratingWindow)) continue;
    const genes = await Promise.all(m.tokenIds.slice(0, 3).map(async (id) => (await battleTokenData(ctx, id)).effectiveGenes)), R = battleLineup(genes, cfg).R;
    const choices = arenaLineups(inventory.tokens, cfg, { ...m, R }).lineups;
    for (const l of choices) { const w = await listedWarning(ctx, l.tokenIds); if (w) l.warnings = [w]; }
    const lifeA = Number(await ctx.read("arena", "lifetimeGames", [ctx.from])), lifeB = Number(await ctx.read("arena", "lifetimeGames", [m.challenger]));
    const pairIdx = Number(await ctx.read("arena", "pairCount", [player.seasonId, ctx.from, m.challenger]));
    if (pairIdx >= Number(cfg.pairCap)) continue;
    for (const lineup of choices) {
      const ratio = Math.max(lineup.R, R) / Math.min(lineup.R, R);
      const strong = ratio < 1.05 ? 0.522 : ratio < 1.10 ? 0.570 : 0.598;
      const cards = lineup.tokenIds.map((id) => inventory.tokens.find((t) => String(t.tokenId) === id).battleGenes), rivals = genes.map((g) => decodeGenes(g, 6553));
      const correction = cards.reduce((sum, c) => sum + rivals.reduce((v, r) => v + elementAdj(c.element, r.element) / 1000 + tri(c, r) / 10000000, 0), 0) / 9;
      const probability = Math.max(0, Math.min(1, (lineup.R >= R ? strong : 1 - strong) + correction));
      const outcomes = [0, 1, 2].map((result) => battleXP({ xpA: Number(player.xp), xpB: Number(rival.xp), RA: lineup.R, RB: R,
        gamesA: Number(player.games), gamesB: Number(rival.games), lifeA, lifeB, pairIdx, result }, cfg));
      Object.assign(lineup, { modelEstimate: true, winProbabilityRange: [Math.max(0, probability - 0.05), Math.min(1, probability + 0.05)],
        assumptions, xpOutcomes: outcomes.map((x, i) => ({ result: ["win", "loss", "draw"][i], xp: x.xpA2, delta: x.dA, tier: x.tierA2, nextFeeRaw: String(cfg.entryFees[x.tierA2]) })),
        expectedXpDelta: probability * outcomes[0].dA + (1 - probability) * outcomes[1].dA });
    }
    opponents.push({ challengeId: m.id, R, xp: rival.xp, lineups: choices });
  }
  const genesReforge = [];
  const maxReforges = Number(await ctx.read("rules", "maxReforges"));
  for (const token of inventory.tokens.filter((t) => t.usable && t.genes && t.rerollsUsed < maxReforges).slice(0, 3)) {
    genesReforge.push({ tokenId: String(token.tokenId), basePower: token.genes.P, basePowerUnchanged: true, effectivePowerMayChange: true, synRangePermille: [0, Math.min(Number(cfg.synCap), Number(cfg.resBonus) + Number(cfg.roleBonus))],
      quotes: await Promise.all([0, 1, 2].map(async (gmask) => {
        const mask = (1 << Number(token.capacity)) - 1 | (gmask & 1 ? 0x38 : 0) | (gmask & 2 ? 0x40 : 0);
        const [fee, rulesVersion] = await ctx.read("reforge", "quoteUnifiedReforge", [token.tokenId, mask, false]);
        return { mask, fee: money(ctx, "celery", fee), rulesVersion };
      })),
      note: "Base P and saved T growth stay fixed; changing weights may change effective P. Genes and affix reforges share the current limit" });
  }
  for (const l of selected.lineups) { const w = await listedWarning(ctx, l.tokenIds); if (w) l.warnings = [w]; }
  return { ...selected, lineups: open && player.activeMatch === 0n ? selected.lineups : [], opponents, genesReforge, player,
    qualificationGap: qualificationGap(player, cfg), assumptions, modelEstimate: true,
    ...(!open ? { skipped: "LADDER_CLOSED" } : player.activeMatch > 0n ? { skipped: "PLAYER_BUSY" } : {}) };
}

export async function prepare(ctx, input) {
  must(
    ctx.from && same(ctx.from, input.from),
    "SIGNER",
    "from must match the account used to load this snapshot",
  );
  const op = input.operation,
    steps = [],
    details = {};
  if (["requestMerge", "recycle"].includes(op))
    must(await ctx.read("celery", "isMinter", [ctx.addresses.fusion]),
      "MINTER_DISABLED", "Fusion is not currently authorized to mint CELERY");
  if (QUEUED_OPERATIONS.has(op))
    details.randomness = { mode: "queued-block", futureBlockDelay: 1, note: "The request commits first; the target is the next block and the queue can settle after that block. No refund. Block producers can influence the hash." };
  const reprepareInput = {
    ...input,
    ...((input.baseUrl || ctx.baseUrl) ? { baseUrl: input.baseUrl || ctx.baseUrl } : {}),
    from: ctx.from,
  };
  const pin = (key, value) => {
    const normalized = Array.isArray(value) ? value.map(String) : String(value);
    if (input[key] !== undefined)
      must(
        json(
          Array.isArray(input[key])
            ? input[key].map(String)
            : String(input[key]),
        ) === json(normalized),
        "STATE_CHANGED",
        `${key} changed; inspect before changing the authorized expectation`,
      );
    reprepareInput[key] = normalized;
    return value;
  };
  const capFee = (fee, field = "maxFeeUnits", fallback = fee) => {
    const cap = BigInt(input[field] ?? fallback);
    must(fee <= cap, "FEE_EXCEEDED", `Current fee exceeds ${field}`);
    reprepareInput[field] = String(cap);
    return cap;
  };
  const add = (
    key,
    method,
    args,
    role = "main",
    target = ctx.addresses[key],
    value = "0",
  ) => {
    const transaction = {
      from: ctx.from,
      to: target,
      data: encodeFunctionData({
        abi: ctx.abis[key],
        functionName: method,
        args,
      }),
      value: String(value),
    };
    const step = {
      index: steps.length,
      role,
      contract: key,
      method,
      args,
      transaction,
      requiresApproval: steps.length > 0,
      dependsOn: steps.map((s) => s.index),
      bawPreviewArgv: bawPreviewArgv(ctx, transaction),
    };
    steps.push(step);
    return step;
  };
  const payApproval = async (asset, spender, amount, isGateway = false) => {
    if (asset === "bnb") {
      const balance = BigInt(await ctx.client.getBalance({ address: ctx.from, blockNumber: ctx.blockNumber }));
      must(balance >= amount, "INSUFFICIENT_BALANCE", "Insufficient BNB balance; gas is additional");
      (details.payments ||= []).push({ ...money(ctx, asset, amount), spender, note: "Native BNB; gas is additional" });
      return;
    }
    if (isGateway && amount === 0n) return;
    must(
      BigInt(await ctx.read(asset, "balanceOf", [ctx.from])) >= amount,
      "INSUFFICIENT_BALANCE",
      `Insufficient ${asset} balance; ${asset === "celery" && ctx.celMarket ? "inspect CELERY sell orders with includeCelMarket and buy with BNB on Market" : "funding must reach the user's wallet"}`,
    );
    const allowance = BigInt(
      await ctx.read(asset, "allowance", [ctx.from, spender]),
    );
    (details.payments ||= []).push({
      ...money(ctx, asset, amount),
      spender,
      allowanceUnits: allowance,
      ...(isGateway ? { approvalWhenNeeded: "exact", approvalAmountUnits: String(amount), approvalCanBeRevoked: true,
        approvalTarget: "Celery Gateway", note: "A new approval is limited to this payment. Existing sufficient allowances, including unlimited allowances, are reused and remain until spent or separately revoked. Celery Gateway is upgradeable." } : {}),
    });
    if (allowance >= amount) return;
    if (allowance > 0n) add(asset, "approve", [spender, 0n], "reset-approval");
    add(asset, "approve", [spender, amount], "exact-approval");
  };
  const gatewayApproval = (amount) => payApproval("celery", ctx.addresses.gateway, amount, true);
  const requireActiveMarket = async () => {
    const [paused, retired] = await Promise.all([ctx.read("celMarket", "paused"), ctx.read("celMarket", "retired")]);
    must(!retired, "CEL_MARKET_RETIRED", "CELERY market is retired; existing orders can be cancelled and deferred BNB claimed through the current GameMarket");
    must(!paused, "CEL_MARKET_PAUSED", "CELERY market is paused; existing orders can be cancelled and deferred BNB claimed through the current GameMarket");
  };
  const requireNftMarket = async (action) => {
    const checks = [ctx.read("market", "paused")];
    if (action === "buy") checks.push(ctx.read("nft", "paused"), ctx.read("gateway", "paused"));
    const [paused, nftPaused, gatewayPaused] = await Promise.all(checks);
    must(!paused, "NFT_MARKET_PAUSED", "NFT market is paused. Existing orders can still be cancelled");
    must(!nftPaused, "NFT_PAUSED", "NFT transfers are paused");
    must(!gatewayPaused, "GATEWAY_PAUSED", "Market payments are paused");
  };
  const requireQueue = async () => {
    const [paused, retired, randomRetired] = await Promise.all([
      ctx.read("settlementQueue", "paused"), ctx.read("settlementQueue", "retired"),
      ctx.read("random", "retired"),
    ]);
    must(!paused && !retired && !randomRetired, "QUEUE_UNAVAILABLE", "New requests are unavailable; existing requests and claims remain accessible");
  };
  const live = async (id, unlocked = true) => {
    const n = await nftState(ctx, id);
    must(
      n.everMinted && !same(n.owner, zeroAddress),
      "NFT_MISSING",
      "NFT is absent or burned",
    );
    if (unlocked)
      must(
        !n.locked && !n.upgradeLocked && !n.externalLocked,
        "NFT_LOCKED",
        "NFT is locked by a pending reforge, upgrade, fusion or external application",
      );
    return n;
  };
  const owned = async (id, unlocked = true) => {
    const n = await live(id, unlocked);
    must(same(n.owner, ctx.from), "NOT_OWNER", "from does not own the NFT");
    return n;
  };
  const newMarketFee = async (asset, price) => {
    const [charge, bps] = await ctx.read("market", "feeFor", [marketAsset(ctx, asset), price, ctx.from]);
    return { charge: BigInt(charge), bps: Number(bps) };
  };
  const marketSettlement = (asset, price, sellerFee, buyerFee, bps = {}) => ({
    price: money(ctx, asset, price),
    ...(sellerFee === undefined ? {} : { sellerFee: money(ctx, asset, sellerFee), sellerReceives: money(ctx, asset, price - sellerFee) }),
    ...(buyerFee === undefined ? {} : { buyerFee: money(ctx, asset, buyerFee), buyerPays: money(ctx, asset, price + buyerFee) }),
    ...bps,
  });
  const deadline = () => {
    must(
      BigInt(input.deadline) >= ctx.timestamp,
      "EXPIRED",
      "deadline has passed",
    );
    return BigInt(input.deadline);
  };
  const expiry = () => {
    must(
      BigInt(input.expiry) > ctx.timestamp,
      "EXPIRED",
      "expiry must be future Unix seconds",
    );
    return BigInt(input.expiry);
  };
  const enough = (actual, min, label) =>
    must(
      BigInt(actual) >= BigInt(min),
      "SLIPPAGE",
      `${label} is below the user's minimum; do not relax it`,
    );
  // Ordinary operations do not consult an identity adapter.
  const isAgent = GATED.has(op) ? await agentEligibility(ctx, "arena") : null;
  if (ARENA_OPERATIONS.has(op)) must(ctx.arena && ctx.season && ctx.battleRules, "ARENA_UNAVAILABLE", "This deployment has no complete arena");
  if (GATED.has(op))
    must(
      isAgent,
      "INELIGIBLE_AGENT",
      "The deployment gate rejected from for this new business action",
    );
  const id = input.tokenId === undefined ? undefined : BigInt(input.tokenId);
  switch (op) {
    case "listCelery": {
      const target = celMarketTarget(ctx), count = BigInt(input.unitCount), unitPrice = BigInt(input.unitPriceWei);
      await requireActiveMarket();
      const [gatewayPaused, treasuryPaused] = await Promise.all([ctx.read("gateway", "paused"), ctx.read("treasury", "paused")]);
      must(!gatewayPaused, "GATEWAY_PAUSED", "Gateway collections are paused");
      must(!treasuryPaused, "TREASURY_PAUSED", "New Treasury escrow is paused");
      must(count > 0n && unitPrice > 0n, "INPUT", "A positive whole unit count and price are required");
      const [buyerFeeBps, sellerFeeBps] = (await Promise.all([ctx.read("celMarket", "buyerFeeBps"), ctx.read("celMarket", "sellerFeeBps")])).map(BigInt);
      pin("expectedBuyerFeeBps", buyerFeeBps); pin("expectedSellerFeeBps", sellerFeeBps);
      must(celMarketFee(unitPrice, sellerFeeBps) < unitPrice, "INPUT",
        "Increase unitPriceWei so a one-unit fill leaves at least 1 wei after rounding up the seller fee");
      const gross = count * unitPrice, buyerFee = celMarketFee(gross, buyerFeeBps), sellerFee = celMarketFee(gross, sellerFeeBps);
      details.order = { marketAddress: target, count, unitPriceWei: unitPrice, celeryAmount: money(ctx, "celery", count * 1000n * 10n ** 18n),
        buyerFeeBps, sellerFeeBps, buyerPaysWei: gross + buyerFee, sellerReceivesWei: gross - sellerFee, treasuryFeesWei: buyerFee + sellerFee,
        note: "Fees are saved for this listing and rounded up per fill. Gateway transfers CEL directly to Treasury escrow. Treasury pays filled units to buyers and returns cancelled units to the seller." };
      await gatewayApproval(count * 1000n * 10n ** 18n);
      add("celMarket", "list", [count, unitPrice, buyerFeeBps, sellerFeeBps]);
      break;
    }
    case "buyCelery": {
      const target = celMarketTarget(ctx), id = BigInt(input.orderId), count = BigInt(input.unitCount);
      await requireActiveMarket();
      must(count > 0n, "INPUT", "unitCount must be positive");
      const order = celOrder(await ctx.read("celMarket", "orders", [id], target));
      must(!same(order.seller, zeroAddress) && !same(order.seller, ctx.from) && BigInt(order.remainingUnits) >= count &&
        BigInt(order.unitPrice) === BigInt(input.expectedUnitPriceWei), "STATE_CHANGED", "CELERY order changed or is not available");
      pin("expectedSeller", order.seller); pin("expectedBuyerFeeBps", order.buyerFeeBps); pin("expectedSellerFeeBps", order.sellerFeeBps);
      const quote = celQuote(await ctx.read("celMarket", "quote", [id, count], target));
      must(BigInt(quote.total) <= BigInt(input.maxTotalWei), "FEE_EXCEEDED", "Buyer total exceeds maxTotalWei");
      details.order = { id, marketAddress: target, ...order, quote, unitCount: count,
        note: "The price and fee rates are fixed by this order; the current vault receives both BNB fees. Fee rounding is per fill." };
      await payApproval("bnb", target, BigInt(quote.total));
      add("celMarket", "buyCel", [id, count, BigInt(input.expectedUnitPriceWei), BigInt(input.maxTotalWei)], "main", target, quote.total);
      break;
    }
    case "cancelCelery": {
      const target = celMarketTarget(ctx, input.celMarketAddress), id = BigInt(input.orderId);
      const order = celOrder(await ctx.read("celMarket", "orders", [id], target));
      must(same(order.seller, ctx.from) && BigInt(order.remainingUnits) > 0n, "NOT_SELLER", "No open CELERY order owned by this wallet");
      details.order = { id, marketAddress: target, ...order, celeryReturned: money(ctx, "celery", BigInt(order.remainingUnits) * 1000n * 10n ** 18n) };
      add("celMarket", "cancel", [id], "main", target);
      break;
    }
    case "forceReleaseExternalLock": {
      const administrator = await ctx.read("nft", "owner");
      must(same(administrator, ctx.from), "NOT_ADMIN", "Only the NFT administrator can immediately release an external lock");
      const lock = struct(await ctx.read("nft", "externalLockOf", [id]), ["locked", "lockKey", "revision", "locker"]);
      const token = await nftState(ctx, id);
      must(lock.locked && token.externalLocked, "NFT_NOT_EXTERNALLY_LOCKED", "This NFT has no external application lock");
      details.externalLock = { ...lock, tokenId: id, administrator,
        note: "The NFT administrator can release immediately. Removing an active application's lock can affect its pending operation." };
      add("nft", "forceReleaseExternalLock", [id]);
      break;
    }
    case "setArenaLockApproval": {
      const current = await ctx.read("nft", "externalLockApprovals", [ctx.from, ctx.addresses.arena]);
      details.lockApproval = { operator: ctx.addresses.arena, current, approved: input.approved,
        note: "Lock-only permission; it does not authorize NFT transfers. Revoking does not prevent releasing existing locks." };
      if (current !== input.approved) add("nft", "setExternalLockApproval", [ctx.addresses.arena, input.approved]);
      break;
    }
    case "createChallenge":
    case "acceptChallenge": {
      must(await ctx.read("arena", "ladderOpen"), "LADDER_CLOSED", "LADDER is closed to new entries");
      const player = await arenaPlayer(ctx), cfg = await battleConfig(ctx), tier = Number(player.tier);
      pin("expectedTier", tier);
      must(player.activeMatch === 0n, "PLAYER_BUSY", "Exit the active match before entering another season or match");
      const charge = BigInt(await ctx.read("arena", "feeOfTier", [tier])), maximum = BigInt(input.maxFeeUnits ?? charge);
      must(charge <= maximum, "FEE_TOO_HIGH", "Current tier fee exceeds maxFeeUnits; do not silently increase the budget");
      reprepareInput.maxFeeUnits = String(maximum);
      const ids = input.tokenIds.map(BigInt);
      must(ids.length === 3 && new Set(ids.map(String)).size === 3 && ids.every((id) => id > 0n && id < 1n << 40n), "INPUT", "Three distinct uint40 card IDs required");
      const tokens = await Promise.all(ids.map((id) => owned(id))), revisions = tokens.map((n) => BigInt(n.revision));
      pin("expectedRevisions", revisions);
      must(Number(await ctx.read("arena", "dailyCount", [ctx.from, Number(ctx.timestamp / 86400n)])) < Number(await ctx.read("arena", "dailyCap")), "DAILY_CAP", "Daily arena admission cap reached");
      const lineup = battleLineup(tokens.map((n) => tokenBattleStats(n).effectiveGenes), cfg);
      details.arena = { player, ...lineup, fee: money(ctx, "celery", charge), expectedTier: tier, maxFeeUnits: String(maximum) };
      const lockApproved = await ctx.read("nft", "externalLockApprovals", [ctx.from, ctx.addresses.arena]);
      details.arena.lockApproval = { operator: ctx.addresses.arena, approved: lockApproved,
        note: "Lock-only permission; it cannot transfer NFTs and can be revoked independently." };
      if (!lockApproved) add("nft", "setExternalLockApproval", [ctx.addresses.arena, true], "lock-approval");
      if (op === "createChallenge") {
        const opponent = input.opponent === undefined ? zeroAddress : address(input.opponent, "opponent");
        must(!same(opponent, ctx.from), "SELF_MATCH", "Cannot challenge yourself");
        const exp = BigInt(input.expiry ?? 0), end = BigInt(await ctx.read("arena", "seasonEnd", [player.seasonId]));
        must(exp === 0n || (exp > ctx.timestamp && exp <= end && exp <= ctx.timestamp + 7n * 86400n && exp < 1n << 40n), "INVALID_EXPIRY", "expiry must be future, within seven days and this season");
        await payApproval("celery", ctx.addresses.arena, charge);
        add("arena", op, [ids, revisions, exp, opponent, tier, maximum]);
      } else {
        const challengeId = BigInt(input.challengeId), m = await ctx.read("arena", "getMatch", [challengeId]);
        must(Number(m.status) === 1, "MATCH_STATE", "Challenge must be OPEN");
        must(Number(m.seasonId) === player.seasonId, "WRONG_SEASON", "Challenge belongs to another season");
        must(ctx.timestamp < BigInt(m.expiry), "EXPIRED", "Challenge has expired");
        must(!same(m.challenger, ctx.from), "SELF_MATCH", "Cannot accept your own challenge");
        must(!(Number(m.flags) & 1) || same(m.acceptor, ctx.from), "NOT_DIRECTED", "Challenge is directed to another player");
        const rival = await ctx.read("arena", "recordOf", [Number(m.seasonId), m.challenger]);
        must(tier === Number(m.matchTier) && Number(rival.tier) === tier, "WRONG_TIER", "Only the same current tier can match");
        must(BigInt(await ctx.read("arena", "activeMatch", [m.challenger])) === challengeId, "PLAYER_BUSY", "Challenger's active match changed");
        const changedAt = await Promise.all(ids.map(async (id) => (await battleTokenData(ctx, id)).changedAt));
        must(changedAt.every((at) => BigInt(at) < BigInt(m.createdAt)), "CARD_TOO_NEW", "Battle attributes, including T upgrades, must predate the challenge");
        must(Math.abs(Number(player.xp) - Number(rival.xp)) <= Number(cfg.ratingWindow), "OUT_OF_WINDOW", "XP is outside the matching window");
        const rivalGenes = await Promise.all(m.tokenIds.slice(0, 3).map(async (id) => (await battleTokenData(ctx, id)).effectiveGenes));
        must(bandOk(lineup.R, battleLineup(rivalGenes, cfg).R, cfg), "OUT_OF_BAND", "Lineup strength is outside the permitted band");
        must(Number(await ctx.read("arena", "pairCount", [Number(m.seasonId), m.challenger, ctx.from])) < Number(cfg.pairCap), "PAIR_CAP", "Pair cap is shared across tiers");
        details.challenge = m;
        await payApproval("celery", ctx.addresses.arena, charge);
        add("arena", op, [challengeId, ids, revisions, tier, maximum]);
      }
      break;
    }
    case "cancelChallenge":
    case "settleMatch":
    case "refundMatch": {
      const matchId = BigInt(input.challengeId ?? input.matchId), m = await ctx.read("arena", "getMatch", [matchId]);
      const status = op === "cancelChallenge" ? 1 : op === "refundMatch" ? 2 : 3;
      must(Number(m.status) === status, "MATCH_STATE", `Match must have status ${status}`);
      if (op === "cancelChallenge")
        must(same(m.challenger, ctx.from) || ctx.timestamp >= BigInt(m.expiry) || Number(m.seasonId) !== Number(await ctx.read("arena", "currentSeason")) || !await ctx.read("arena", "ladderOpen"), "NOT_YET", "Only the challenger can cancel an unexpired, current-season OPEN match while LADDER is open");
      if (op === "refundMatch") must(ctx.timestamp >= await arenaRefundAt(ctx, m), "NOT_YET", "Refund requires acceptedAt + 24 hours + 1 hour grace (25 hours)");
      if (op === "settleMatch") details.settlementPreview = await matchPreview(ctx, matchId, m);
      details.match = m;
      add("arena", op, [matchId]);
      break;
    }
    case "claimCredit": {
      const source = input.source, account = address(input.account ?? ctx.from, "account");
      const amount = BigInt(await ctx.read(source, source === "arena" ? "creditOf" : "credit", [account]));
      must(amount > 0n, "NOTHING_TO_CLAIM", "No credit to claim");
      details.claim = { account, ...money(ctx, "celery", amount), ...(await creditClaimInfo(ctx, source, account, amount)) };
      add(source, "claimCredit", [account]);
      break;
    }
    case "donateSeasonPool": {
      const amount = BigInt(input.amountUnits), tier = Number(input.tier);
      must(amount > 0n, "INPUT", "Donation must be positive raw CELERY units");
      details.donation = { tier, seasonId: await ctx.read("arena", "currentSeason"), ...money(ctx, "celery", amount) };
      await payApproval("celery", ctx.addresses.season, amount);
      add("season", "donate", [tier, amount]);
      break;
    }
    case "proposeSeasonRoot":
    case "challengeSeasonRoot":
    case "finalizeSeason":
    case "claimSeasonReward": {
      const s = Number(input.seasonId), t = Number(input.tier), info = await ctx.read("season", "seasonInfo", [s, t]);
      const status = Number(info.status);
      details.season = { seasonId: s, tier: t, ...info };
      if (op === "proposeSeasonRoot") {
        must(status === 0, "SEASON_STATE", "Season tier must have no root");
        must(await ctx.read("arena", "isFrozen", [s]), "NOT_FROZEN", "Season must be frozen");
        const count = Number(input.count), actual = Number(await ctx.read("arena", "qualifiedCount", [s, t]));
        must(count === actual, "WRONG_COUNT", "count differs from qualifiedCount for this tier");
        must(count >= Number(await ctx.read("season", "minQualified")), "NOT_ENOUGH_QUALIFIED", "Tier has too few qualified players");
        must(!same(input.root, zeroHash), "INPUT", "root cannot be zero");
        must(BigInt(info.pot) + BigInt(await ctx.read("arena", "accrued", [s, t])) > 0n, "NOTHING_TO_CLAIM", "Tier pool is empty");
        try {
          const tree = await replaySeasonTree(ctx, s, t, count);
          details.rootCheck = { root: tree.root, matches: same(tree.root, input.root), source: "initialization events and frozen finalRecord" };
          if (!details.rootCheck.matches) {
            details.warnings = ["ROOT_MISMATCH: supplied root differs from the reconstructed tier ranking"];
            must(input.confirmMismatch === true, "ROOT_MISMATCH", "Explicit confirmMismatch is required to propose this differing root", details.rootCheck);
          }
        } catch (e) {
          if (e.code === "ROOT_MISMATCH") throw e;
          details.rootCheck = { status: "DA_UNAVAILABLE", reason: errorInfo(e).message };
          details.warnings = ["Local ranking unavailable; supplied root was not independently verified"];
        }
        const bond = BigInt(await ctx.read("season", "proposerBond"));
        await payApproval("celery", ctx.addresses.season, bond);
        add("season", op, [s, t, input.root, count]);
      } else if (op === "challengeSeasonRoot") {
        must(status === 1, "SEASON_STATE", "Tier root must be PROPOSED");
        must(ctx.timestamp < BigInt(info.proposedAt) + BigInt(await ctx.read("season", "challengeWindow")), "CHALLENGE_CLOSED", "Challenge window has closed");
        const kind = { order: 0, leaf: 1, empty: 2 }[input.kind], index = Number(input.index), leaves = input.leaves ?? [], proofs = input.proofs;
        must(index < Number(info.n) && (kind !== 0 || index + 1 < Number(info.n)), "BAD_PROOF", "Index is outside occupied leaves");
        must(proofs.every((proof, j) => seasonProofValid(kind === 2 ? zeroHash : seasonLeaf(ctx, s, t, index + j, leaves[j].player, leaves[j].xp), index + j, proof, info.root, Number(info.n))), "BAD_PROOF", "Proof does not match this tier's proposed root");
        let fraud = kind === 2;
        if (kind === 0) fraud = !(Number(leaves[0].xp) > Number(leaves[1].xp) || (Number(leaves[0].xp) === Number(leaves[1].xp) && BigInt(leaves[0].player) < BigInt(leaves[1].player)));
        if (kind === 1) {
          const row = leaves[0], xp = Number(row.xp);
          fraud = same(row.player, zeroAddress) || xp < 600 || xp > 3000 || battleTier(xp, await battleConfig(ctx)) !== t;
          if (!fraud) {
            const r = finalRecord(await ctx.read("arena", "finalRecord", [s, row.player]));
            fraud = !r.exists || !r.qualified || Number(r.xp) !== xp || Number(r.tier) !== t || !await ctx.read("arena", "isQualified", [s, t, row.player]);
          }
        }
        must(fraud, "NO_FRAUD", "The proven leaves do not establish fraud");
        details.fraudVerified = true;
        add("season", op, [s, t, kind, index, leaves.map((r) => ({ player: r.player, xp: Number(r.xp) })), proofs]);
      } else if (op === "finalizeSeason") {
        must(status === 0 || status === 1 || (status === 2 && BigInt(info.bond) > 0n), "SEASON_STATE", "Tier is void or has already paid a reward");
        if (status === 1) must(ctx.timestamp >= BigInt(info.proposedAt) + BigInt(await ctx.read("season", "challengeWindow")), "CHALLENGE_OPEN", "Wait until the challenge window closes");
        else if (status === 2) must(ctx.timestamp >= BigInt(info.finalizedAt) + BigInt(await ctx.read("season", "claimGrace")), "CLAIM_GRACE_OPEN", "Wait until the unclaimed tier recovery deadline");
        else {
          must(await ctx.read("arena", "isFrozen", [s]), "NOT_FROZEN", "Season must be frozen");
          const count = Number(await ctx.read("arena", "qualifiedCount", [s, t])), effectivePool = BigInt(info.pot) + BigInt(await ctx.read("arena", "accrued", [s, t]));
          const timedOut = ctx.timestamp >= BigInt(await ctx.read("arena", "seasonEnd", [s])) + BigInt(await ctx.read("arena", "graceWindow")) + BigInt(await ctx.read("season", "proposalTimeout"));
          must(count < Number(await ctx.read("season", "minQualified")) || effectivePool === 0n || timedOut, "SEASON_STATE", "Qualified nonempty tier requires a root proposal until its proposal timeout");
        }
        add("season", op, [s, t]);
      } else {
        must(status === 2, "SEASON_STATE", "Tier must be FINAL");
        const index = Number(input.index), xp = Number(input.xp), player = address(input.player ?? ctx.from, "player");
        must(!await ctx.read("season", "isClaimed", [s, t, index]), "ALREADY_CLAIMED", "Tier reward was already claimed");
        let proof = input.proof;
        if (proof === undefined) {
          const tree = await seasonFile(ctx, s, t);
          must(same(tree.root, info.root) && tree.leaves.length === Number(info.n), "BAD_PROOF", "Reconstructed season file differs from the finalized root");
          proof = tree.proof(index);
        }
        must(seasonProofValid(seasonLeaf(ctx, s, t, index, player, xp), index, proof, info.root, Number(info.n)), "BAD_PROOF", "Reward proof does not bind this season, tier, index, player and XP");
        const amount = seasonReward(index, Number(info.n), info.distributable);
        must(amount > 0n, "NOTHING_TO_CLAIM", "Rank reward rounds to zero");
        details.claim = { player, tier: t, ...money(ctx, "celery", amount) };
        reprepareInput.proof = proof;
        reprepareInput.player = player;
        add("season", op, [s, t, index, player, xp, proof]);
      }
      break;
    }
    case "requestUnifiedReforge": {
      const n = await owned(id), mask = Number(input.mask), capacity = Number(n.traits.capacity);
      const allAffixes = (1 << capacity) - 1, weightMask = (mask >> 3) & 7;
      const maxReforges = Number(await ctx.read("rules", "maxReforges"));
      must(Number(n.rerollsUsed) < maxReforges, "PROTECTION", `Maximum ${maxReforges} completed reforges`);
      must(mask >= 0 && mask < 128 && capacity >= 1 && capacity <= 3 && ((mask & 7) & ~allAffixes) === 0 &&
        ![3, 5, 6].includes(weightMask) && !((mask & 7) === allAffixes && (mask & 0x78) === 0x78),
        "PROTECTION", "Protect existing affixes and zero, one or all three battle stats; the current stat total stays fixed and at least one item must reroll");
      pin("expectedRevision", n.revision);
      const [[quote, rulesVersion], free, growth] = await Promise.all([
        ctx.read("reforge", "quoteUnifiedReforge", [id, mask, input.positiveOnly]),
        ctx.read("reforge", "freeProtectionCount"),
        ctx.read("reforge", "protectionGrowthBps"),
      ]);
      pin("expectedRulesVersion", rulesVersion);
      const charge = BigInt(quote), protectedCount = Array.from({ length: 7 }, (_, i) => (mask >> i) & 1).reduce((a, b) => a + b, 0);
      const maximum = capFee(charge), [burnRate, wheelRate] = await ctx.read("reforge", "feeDistributionBps"), burnBps = BigInt(burnRate), wheelBps = BigInt(wheelRate);
      details.token = n;
      details.reforge = { mask, positiveOnly: input.positiveOnly, rulesVersion,
        protectedCount, freeProtectionCount: Number(free), extraProtectionCount: Math.max(0, protectedCount - Number(free)), protectionGrowthBps: Number(growth),
        protectedSlots: [0, 1, 2].filter(i => mask & (1 << i)),
        protectedBattle: ["ATK", "DEF", "SPD", "element"].filter((_, i) => mask & (1 << (i + 3))),
        fee: money(ctx, "celery", charge), burnOnCompletion: money(ctx, "celery", charge * burnBps / 10000n),
        wheelOnCompletion: money(ctx, "celery", charge * wheelBps / 10000n),
        protocolOnCompletion: money(ctx, "celery", charge - charge * burnBps / 10000n - charge * wheelBps / 10000n),
        rerollsLeft: maxReforges - Number(n.rerollsUsed),
        note: "One request rerolls every unprotected affix and battle component and consumes one shared use. The current ATK+DEF+SPD total, protected displayed values, accumulated T growth and base P stay fixed. Results can match or be worse." };
      await gatewayApproval(charge);
      add("reforge", op, [id, mask, BigInt(n.revision), maximum, input.positiveOnly, Number(rulesVersion)]);
      break;
    }
    case "registerInviteCode": {
      const [code, registeredCode, inviter, groupSize, creditsPerGroup] = await Promise.all([
        ctx.read("invites", "codeFor", [ctx.from]),
        ctx.read("invites", "inviteCode", [ctx.from]),
        ctx.read("invites", "inviterOf", [ctx.from]),
        ctx.read("invites", "groupSize"), ctx.read("invites", "creditsPerGroup"),
      ]);
      const parentCode = input.parentCode;
      const parent = same(parentCode, zeroHash)
        ? zeroAddress
        : await ctx.read("invites", "codeOwner", [parentCode]);
      must(
        same(parentCode, zeroHash) || !same(parent, zeroAddress),
        "INVITE_CODE",
        "Parent code must already be registered on this deployment",
      );
      must(
        !same(parent, ctx.from),
        "INVITE_CODE",
        "An account cannot invite itself",
      );
      details.referral = {
        code,
        registeredCode,
        parentCode,
        inviter: parent,
        parentIsPermanent: true,
        currentTerms: { groupSize, creditsPerGroup },
        note: "Registration permanently fixes the parent and snapshots the then-current terms. A group already in progress keeps its own terms; a new group uses its first qualifying member's binding terms. Terms may change before this transaction is mined.",
      };
      if (!same(registeredCode, zeroHash)) {
        must(
          same(inviter, parent),
          "INVITE_FROZEN",
          "This account already has a permanent parent or root registration",
        );
        break;
      }
      add("invites", "registerInviteCode", [parentCode]);
      break;
    }
    case "claimInviteCredits": {
      const [pending, inviteFreeCredits] = await Promise.all([
        ctx.read("invites", "pendingCredits", [ctx.from]), ctx.read("tasks", "inviteFreeCredits", [ctx.from]),
      ]);
      must(pending > 0n, "NOTHING_TO_CLAIM", "No invitation credits are ready to claim");
      details.invitation = { pending, inviteFreeCredits, expiresAt: null,
        note: "Claims all pending free Standard draws. Rewards never expire. One card per request is free and keeper fees and gas still apply." };
      add("invites", "claimAllCredits", []);
      break;
    }
    case "syncInvitee": {
      const [inviter, qualified, baseline, lastPaidDraw] = await Promise.all([
        ctx.read("invites", "inviterOf", [input.player]), ctx.read("invites", "isQualified", [input.player]),
        ctx.read("invites", "drawsAtBinding", [input.player]), ctx.read("mint", "lastPaidDraw", [input.player]),
      ]);
      must(!same(inviter, zeroAddress) && !qualified && BigInt(lastPaidDraw) > BigInt(baseline),
        "INVITE_INELIGIBLE", "This invitee needs an unrecorded draw settled after binding with at least one paid card");
      details.invitation = { player: input.player, inviter, baseline, lastPaidDraw };
      add("invites", "syncInvitee", [input.player]);
      break;
    }
    case "approveToken": {
      must(ctx.addresses[input.asset], "ASSET", `${input.asset} is not configured in this deployment`);
      must(!input.celMarketAddress || input.spender === "celMarket", "INPUT", "celMarketAddress is only valid with the CEL market spender");
      const spender = input.spender === "celMarket" ? celMarketTarget(ctx, input.celMarketAddress) : ctx.addresses[input.spender];
      must(spender, "DEPLOYMENT", `Approval target ${input.spender} is not configured`);
      const current = BigInt(
          await ctx.read(input.asset, "allowance", [ctx.from, spender]),
        ),
        amount = BigInt(input.amountUnits);
      must(!["market", "celMarket"].includes(input.spender) || amount === 0n,
        "INPUT", "Market allowances may only be revoked. Approve Gateway when listing CEL.");
      details.approval = {
        ...money(ctx, input.asset, amount),
        spender,
        currentUnits: current,
      };
      if (current !== amount) {
        if (current > 0n && amount > 0n)
          add(input.asset, "approve", [spender, 0n], "reset-approval");
        add(input.asset, "approve", [spender, amount]);
      }
      break;
    }
    case "setAdditionalCollectorAllowance": {
      const collector = address(input.collector, "collector");
      const amount = BigInt(input.amountUnits);
      const current = BigInt(await ctx.read("gateway", "additionalCollectorAllowance", [ctx.from, collector]));
      const source = BigInt(await ctx.read("gameplayRegistry", "extraSourceOf", [collector]));
      must(amount === 0n || source !== 0n, "COLLECTOR_UNAVAILABLE", "The additional module is not currently registered");
      details.approval = { collector, source, currentUnits: current, amountUnits: amount,
        note: "This is a separate per-module CEL spending budget. Zero revokes it; the Gateway ERC-20 allowance is managed separately." };
      if (current !== amount) add("gateway", "setAdditionalCollectorAllowance", [collector, amount]);
      break;
    }
    case "approveNft": {
      await owned(id, false);
      add("nft", "approve", [
        input.approved === false ? zeroAddress : ctx.addresses.market,
        id,
      ]);
      break;
    }
    case "claimTask":
    case "claimTasks": {
      const single = input.operation === "claimTask";
      const ids = single ? [Number(input.task)] : array(input.taskIds, "taskIds", 42).map((id) => Number(uint(id, "taskIds", 32)));
      must(new Set(ids).size === ids.length, "INPUT", "taskIds must contain unique task IDs");
      const day = pin("expectedDay", await ctx.read("mint", "currentDay"));
      const state = await ctx.read("mint", "dayState", [ctx.from, day]);
      const eligibility = await taskEligibility(ctx, day, state, ids);
      const tasks = ids.map((id) => {
        const task = eligibility.find((entry) => entry.task === id);
        must(task && !task.unavailable, "TASK_UNAVAILABLE", `Task ${id} is not available on this deployment`);
        must(!task.claimed, "TASK_CLAIMED", `Task ${id} is already claimed for this UTC day`);
        must(task.eligible, "TASK_INELIGIBLE", id === 40 ? task.verification : `Task ${id} requires ${task.name} verified for this account`);
        return task;
      });
      if (single) details.task = tasks[0];
      else details.tasks = tasks;
      details.day = day;
      details.note = "Only explicitly listed tasks are claimed. Self-attested tasks declare the user's action; external actions are not verified.";
      add("mint", "claimTasks", [BigInt(day), ids]);
      break;
    }
    case "buyDrawCredits": {
      must(ctx.tasks, "TASKS_UNAVAILABLE", "This deployment does not expose draw-credit pricing");
      must(!await ctx.read("mint", "paused"), "MINT_PAUSED", "Draws and draw-credit purchases are paused; task claims remain available");
      must(!await ctx.read("gateway", "paused"), "GATEWAY_PAUSED", "Draw-credit payments are paused");
      const day = await ctx.read("mint", "currentDay");
      pin("expectedDay", day);
      const quantity = BigInt(input.creditQuantity);
      const fee = BigInt(await ctx.read("tasks", "quoteDrawCredits", [ctx.from, day, quantity]));
      const maximum = capFee(fee);
      const [bought, remaining] = await ctx.read("tasks", "drawCredits", [ctx.from, day]);
      const [version, burnBps, wheelBps] = await ctx.read("gateway", "currentFeePolicy", [0]);
      const burn = fee * BigInt(burnBps) / 10000n, wheel = fee * BigInt(wheelBps) / 10000n;
      details.drawCredits = { day, quantity, bought, remaining, fee: money(ctx, "celery", fee),
        feePolicy: { version, burnBps, wheelBps, burned: money(ctx, "celery", burn),
          wheel: money(ctx, "celery", wheel), treasury: money(ctx, "celery", fee - burn - wheel) },
        note: "Purchased credits expire at the next 00:00 UTC. Card prices and keeper fees are separate. Batches are at most twenty." };
      await gatewayApproval(fee);
      add("mint", "buyDrawCredits", [quantity, BigInt(day), maximum]);
      break;
    }
    case "requestMint": {
      must(!await ctx.read("mint", "paused"), "MINT_PAUSED", "New draws are paused; existing requests and task claims remain available");
      must(await ctx.read("random", "allowedConsumers", [ctx.addresses.mint]), "DRAW_RESERVATIONS_DISABLED", "New draws are disabled; existing requests can still settle");
      await requireQueue();
      const r = await ctx.read("mint", "getRound", [Number(input.roundId)]);
      must(
        !r.paused &&
          ctx.timestamp >= BigInt(r.start) &&
          ctx.timestamp < BigInt(r.end),
        "ROUND_UNAVAILABLE",
        "Round is paused or outside its window",
      );
      details.pack = { tier: Number(r.packTier), name: ["Standard", "Advanced", "Premium"][Number(r.packTier)], qualityWeights: r.qualityWeights };
      const [holdThreshold, holdBalance] = await Promise.all([
        ctx.read("rules", "packHoldThreshold", [Number(r.packTier)]),
        ctx.read("celery", "balanceOf", [ctx.from]),
      ]);
      details.pack.holdThreshold = money(ctx, "celery", holdThreshold);
      details.pack.walletBalance = money(ctx, "celery", holdBalance);
      must(BigInt(holdBalance) >= BigInt(holdThreshold), "PACK_LOCKED", `The wallet does not meet this pack's current CELERY holding requirement${ctx.celMarket ? "; inspect CELERY sell orders with includeCelMarket and buy with BNB on Market" : ""}`, details.pack);
      const day = await ctx.read("mint", "currentDay");
      const [state, allowance, extraState, extraAllowance, attempts, credits] =
        await Promise.all([
          ctx.read("mint", "dayState", [ctx.from, day]),
          ctx.read("mint", "allowance", [ctx.from, day]),
          ctx.read("mint", "extraDayState", [ctx.from, day]),
          ctx.read("mint", "extraAllowance", [ctx.from, day]),
          ctx.read("mint", "roundAttempts", [
            Number(input.roundId),
            ctx.from,
            day,
          ]),
          ctx.tasks ? ctx.read("tasks", "drawCredits", [ctx.from, day]) : [0n, 0n],
        ]);
      const extra = struct(extraState, ["occupied", "settled"]);
      const shared = sharedDrawQuota(allowance, extraAllowance, state.occupiedMask, extra.occupied);
      details.quota = {
        ordinaryAllowance: Number(allowance),
        extraAllowance: Number(extraAllowance),
        dailyAllowance: shared.unlocked,
        dailyOccupied: shared.occupied,
        roundRemaining: Math.max(0, Number(r.walletLimit) - Number(attempts)),
        dailyRemaining: shared.remaining,
        extraCreditsRemaining: String(credits[1]),
      };
      if (Number(r.packTier) === 0) details.freeStandardOffer = await freeStandardOffer(ctx, await streakStatus(ctx));
      // Only the contract quote determines how many extra credits are needed.
      const q = mintQuote(await ctx.read("mint", "quoteMint", [ctx.from, Number(input.roundId), Number(input.quantity)]));
      must(Number(q.paidCredits) <= Number(input.quantity), "QUOTE", "Extra credits cannot exceed the draw quantity");
      pin("expectedDay", q.day);
      pin("expectedRoundVersion", q.version);
      pin("expectedWorkNonce", q.nonce);
      const maxDrawCredits = BigInt(input.maxDrawCredits ?? q.paidCredits);
      must(BigInt(q.paidCredits) <= maxDrawCredits, "DRAW_CREDITS_EXCEEDED", "The draw needs more extra credits than authorized; inspect and decide again");
      reprepareInput.maxDrawCredits = String(maxDrawCredits);
      details.drawCredits = { required: Number(q.paidCredits), maximumAuthorized: String(maxDrawCredits),
        note: "A claimed holder, streak or invitation reward adds one free Standard draw per request. Other cards use ordinary slots before purchased credits. Every card advances the daily discount sequence. Extra credits are consumed only up to the authorized maximum." };
      // Card prices are paid in native BNB (msg.value). The contract re-quotes at execution, rejects if the
      // price moved above maxFeeWei, and refunds any value above the final quote in the same transaction.
      const bnb = BigInt(q.fee);
      if (bnb > 0n) must(!await ctx.read("gateway", "paused"), "GATEWAY_PAUSED", "Paid draws are paused; free draws and task claims remain available");
      const maximum = capFee(bnb, "maxFeeWei", (bnb * 102n) / 100n);
      let value = 0n;
      if (bnb > 0n) {
        // Reserve the quoted card-price guard as well as the keeper reserve. Both
        // charges share msg.value, so a 1% card reserve can consume keeper funds
        // even while the contract's 2% card-price guard still permits the draw.
        const buffered = (bnb * 102n + 99n) / 100n;
        value = input.valueWei !== undefined ? BigInt(input.valueWei) : buffered < maximum ? buffered : maximum;
        must(value >= bnb, "FEE_EXCEEDED", "valueWei is below the current BNB quote");
        reprepareInput.valueWei = String(value);
        const bnbBalance = BigInt(await ctx.client.getBalance({ address: ctx.from, blockNumber: ctx.blockNumber }));
        must(
          bnbBalance > value,
          "INSUFFICIENT_BALANCE",
          "Insufficient native BNB for the draw fee plus gas; fund the wallet with BNB",
        );
        (details.payments ||= []).push({
          asset: "BNB",
          address: zeroAddress,
          amountUnits: String(bnb),
          formatted: formatUnits(bnb, 18),
          symbol: "BNB",
          valueWei: String(value),
          note: "native msg.value, no ERC20 approval; excess above the final quote is refunded in the same transaction",
        });
      }
      details.quote = q;
      details.priceSnapshot = BigInt(q.usdFee) === 0n && BigInt(q.price) === 0n ? null : {
        price: q.price, round: q.priceRound, updatedAt: q.priceUpdatedAt,
      };
      if (!details.priceSnapshot) details.priceSnapshotNote = "Free draw; no price snapshot. Keeper fee and transaction gas remain payable.";
      details.round = r;
      add("mint", op, [
        Number(input.roundId),
        Number(input.quantity),
        BigInt(q.day),
        Number(q.version),
        BigInt(q.nonce),
        maxDrawCredits,
        maximum,
      ], "main", ctx.addresses.mint, value);
      break;
    }
    case "spin":
    case "spinBatch": {
      must(ctx.wheel, "WHEEL_UNAVAILABLE", "This deployment has no CelWheel");
      must(!await ctx.read("wheel", "paused"), "WHEEL_PAUSED", "New spins are paused; existing requests and claims remain available");
      must(!await ctx.read("gateway", "paused"), "GATEWAY_PAUSED", "Wheel payments are paused");
      await requireQueue();
      const [allowed, wheelAllowed] = await Promise.all([
        ctx.read("random", "allowedConsumers", [ctx.wheel]),
        ctx.read("random", "wheelConsumers", [ctx.wheel]),
      ]);
      must(allowed && wheelAllowed, "WHEEL_UNAVAILABLE", "New spins are disabled; existing requests can still settle");
      const stake = BigInt(input.stakeUnits);
      const count = op === "spinBatch" ? BigInt(input.count) : 1n;
      const totalStake = stake * count;
      must(totalStake <= MAX, "INPUT", "Total stake exceeds uint256");
      if (op === "spinBatch") must(ctx.abis.wheel.some((f) => f.type === "function" && f.name === "spinBatch" && f.inputs.length === 4), "ABI", "This wheel ABI does not support protected batch spins");
      const w = await wheelOverview(ctx);
      must(w.isOpen, "WHEEL_WARMING_UP", "The pool is below the current threshold for new spins. New spins reopen automatically when the pool recovers; queued spins can still settle.", { pool: w.pool, activationThreshold: w.activationThreshold });
      must(stake >= BigInt(w._raw.minStake), "STAKE_TOO_SMALL", "stakeUnits is below the wheel minimum stake", { minStake: w._raw.minStake });
      must(stake <= BigInt(w._raw.maxBet), "STAKE_TOO_LARGE", "stakeUnits exceeds the current maximum bet (it follows the prize pool)", { maxBet: w._raw.maxBet });
      const baseReward = BigInt(await ctx.read("wheel", "baseReward", [stake]));
      // Client-side freeze between prepare and reprepare (the contract has no payout slippage input).
      const minBase = BigInt(input.minBaseRewardUnits ?? baseReward);
      must(baseReward >= minBase, "WHEEL_POOL_CHANGED", "The prize pool shrank: the reward of a 1x hit is below minBaseRewardUnits; inspect and re-decide, do not relax silently");
      reprepareInput.minBaseRewardUnits = String(minBase);
      const version = await ctx.read("wheel", "configVersion");
      must(BigInt(version) === BigInt(w.configVersion), "STATE_CHANGED", "Wheel terms changed while preparing; inspect and decide again");
      const preview = await ctx.read("wheel", "preview", [stake]);
      const probs = [...preview[1]].map(BigInt);
      const policyVersion = w.feePolicy.version;
      const payouts = [...preview[2]].map(BigInt);
      const expectedPayout = payouts.reduce((a, v, i) => a + v * probs[i], 0n) / PPB;
      const fee = (stake * BigInt(w._raw.feeBps) + 9999n) / 10000n;
      const burned = fee * BigInt(w._raw.burnBps) / 10000n, retained = fee * BigInt(w._raw.wheelBps) / 10000n;
      const [latestVersion, latestPolicy] = await Promise.all([
        ctx.read("wheel", "configVersion"), ctx.read("wheel", "currentWheelFeePolicy"),
      ]);
      must(BigInt(latestVersion) === BigInt(version) && BigInt(latestPolicy[0]) === BigInt(policyVersion),
        "STATE_CHANGED", "Wheel terms changed while preparing; inspect and decide again");
      pin("expectedConfigVersion", version);
      pin("expectedFeePolicyVersion", policyVersion);
      details.wheel = {
        configVersion: version,
        feePolicyVersion: policyVersion,
        stake: money(ctx, "celery", stake),
        count: Number(count),
        totalStake: money(ctx, "celery", totalStake),
        ...publicWheel(w),
        baseReward: money(ctx, "celery", baseReward),
        settlementFee: money(ctx, "celery", fee),
        settlementBurn: money(ctx, "celery", burned),
        settlementWheelRetained: money(ctx, "celery", retained),
        settlementTreasury: money(ctx, "celery", fee - burned - retained),
        expectedPayout: money(ctx, "celery", expectedPayout),
        expectedPayoutMeaning: "Expected CELERY paid per spin at the current pool; actual settlement uses the live pool.",
        expectedNetUnits: String(expectedPayout - stake),
        outcomes: [...preview[0]].map((m, i) => ({ multiplier: formatUnits(BigInt(m), 2), probabilityPpb: probs[i],
          payout: money(ctx, "celery", payouts[i]) })),
        approvalTarget: "Celery Gateway",
        note: "Each spin settles in FIFO order using the pool at that settlement. Current-pool previews may change; no refund.",
      };
      await gatewayApproval(totalStake);
      add("wheel", op, op === "spinBatch" ? [stake, count, Number(version), Number(policyVersion)] : [stake, Number(version), Number(policyVersion)]);
      break;
    }
    case "claimNative": {
      const to = input.to === undefined ? ctx.from : address(input.to, "to");
      must(!same(to, zeroAddress) && !same(to, ctx.addresses.treasury), "RECIPIENT", "to must be a real receiving address, not zero or the Treasury");
      const claimable = BigInt(await ctx.read("treasury", "claimableNative", [ctx.from]));
      must(
        claimable > 0n,
        "NOTHING_TO_CLAIM",
        "claimableNative is zero for this account: no deferred market payout is waiting. Only the credited account can claim",
      );
      reprepareInput.to = to;
      details.claim = {
        account: ctx.from,
        to,
        source: "market",
        ...(await claimInfo(ctx, ctx.from, to, claimable)),
        note: "GameMarket requests the signer's full deferred BNB balance from Treasury. No approval or attached value is required.",
      };
      add("market", "claimNative", [to]);
      break;
    }
    case "requestTierUpgrade": {
      const ids=input.tokenIds.map(BigInt);
      const tokens=await Promise.all(ids.map(id=>owned(id))), main=tokens[0];
      must(ids.length===3 && new Set(ids.map(String)).size===3 && Number(main.traits.setTier)>=1 && Number(main.traits.setTier)<10
        && tokens.every(n=>Number(n.traits.quality)===Number(main.traits.quality) && Number(n.traits.setTier)===Number(main.traits.setTier)),
        "UPGRADE_INPUTS","Tier upgrades need a main NFT and two distinct same-quality, same-T materials; positions are unrestricted");
      const q=tierUpgradeQuote(await ctx.read("upgrade","quoteTierUpgrade",[ids]));
      const successBps=Number(await ctx.read("upgrade","tierSuccessBps",[Number(q.targetTier)]));
      const tierFeeBps = await ctx.read("upgrade", "tierFeeBps");
      const version = await ctx.read("rules", "configVersion");
      const growthBounds = (await ctx.read("rules", "growthBounds", [version])).map(Number);
      must(Number(q.sourceTier)===Number(main.traits.setTier) && Number(q.targetTier)===Number(main.traits.setTier)+1
        && Number(q.quality)===Number(main.traits.quality) && Number(q.position)===Number(main.traits.position)
        && Number(q.successBps)===successBps && successBps>=0 && successBps<=10000
        && Number(q.rulesVersion)===Number(version) && Number(version)>0
        && BigInt(q.fee)===tierUpgradeFee(main.traits.baseValue,q.targetTier,tierFeeBps),"QUOTE","Tier-upgrade quote does not match the main card and published terms");
      pin("expectedRevisions",q.revisions);
      pin("expectedSuccessBps", q.successBps);
      pin("expectedRulesVersion", q.rulesVersion);
      const maximum=capFee(BigInt(q.fee),"maxFeeUnits");
      const beforeBattle = tokenBattleStats(main);
      const growthRange = growthBounds.map(step => tierBattleStats(main.traits.genes, Number(q.targetTier), beforeBattle.multipliersBps.map(m => m + step), savedBattleOffsets(main)));
      details.tierUpgrade={...q,tokens,mainTokenId:ids[0],burnsOnFinish:ids.slice(1),fee:money(ctx,"celery",q.fee),feeSource:3,
        battleBefore:beforeBattle,battleOnSuccess:{minimum:growthRange[0],maximum:growthRange[1],independentRolls:true,stepRangeBps:growthBounds},
        note:"Main survives both outcomes. The keeper settles after the earliest eligible future block. Both materials and the fee are consumed. No refund."};
      await gatewayApproval(BigInt(q.fee));
      add("upgrade","requestTierUpgrade",[ids,q.revisions.map(BigInt),maximum,Number(q.successBps),Number(q.rulesVersion)]);
      break;
    }
    case "requestUpgrade": {
      const ids = input.tokenIds.map(BigInt);
      const tokens = await Promise.all(ids.map((tokenId) => owned(tokenId)));
      const first = tokens[0];
      must(
        ids.length === 3 &&
          new Set(ids.map(String)).size === 3 &&
          Number(first.traits.quality) < 4 &&
          tokens.every(
            (n) =>
              Number(n.traits.quality) === Number(first.traits.quality) &&
              Number(n.traits.position) === Number(first.traits.position),
          ),
        "UPGRADE_INPUTS",
        "Upgrade needs three distinct owned unlocked NFTs of the same quality below the maximum and the same position",
      );
      const q = upgradeQuote(await ctx.read("upgrade", "quoteUpgrade", [ids]));
      const version = await ctx.read("rules", "configVersion");
      const bonus = Number(q.sourceQuality) < 3 ? ctx.upgradeOutcomes[Number(q.sourceQuality)]?.[Number(q.sourceQuality) + 2] : 0;
      must(Number(q.sourceQuality) === Number(first.traits.quality) && Number(q.position) === Number(first.traits.position)
        && Number(q.targetQuality) === Number(q.sourceQuality) + 1 && Number(q.bonusBps) === bonus
        && Number(q.rulesVersion) === Number(version) && Number(version) > 0,
      "QUOTE", "Upgrade quote does not match the cards and published terms");
      pin("expectedRevisions", q.revisions);
      pin("expectedBonusBps", q.bonusBps);
      pin("expectedRulesVersion", q.rulesVersion);
      const maximum = capFee(BigInt(q.fee), "maxFeeUnits");
      details.upgrade = {
        ...q,
        targetQualityMeaning: "guaranteed minimum",
        qualityWeightsBps: ctx.upgradeOutcomes[Number(q.sourceQuality)],
        tokens,
        fee: money(ctx, "celery", q.fee),
        feeSource: 3,
        burnsOnFinish: ids,
        locksUntilFinish: true,
        outputQuantity: 1,
        note: "Three inputs and fee are locked; the keeper settles after the earliest eligible future block. No refund.",
      };
      await gatewayApproval(BigInt(q.fee));
      add("upgrade", "requestUpgrade", [ids, q.revisions.map(BigInt), maximum, Number(q.bonusBps), Number(q.rulesVersion)]);
      break;
    }
    case "recycle": {
      const [nftPaused, fusionPaused] = await Promise.all([ctx.read("nft", "paused"), ctx.read("fusion", "paused")]);
      must(!nftPaused && !fusionPaused, "RECYCLE_PAUSED", "Recycling is paused; try again when it resumes");
      const n = await owned(id);
      const [[amount, recycleUntil, revision], [early, middle, late, middleSeconds]] = await Promise.all([
        ctx.read("fusion", "previewRecycle", [id]),
        ctx.read("fusion", "recyclePolicy"),
      ]);
      pin("expectedRevision", revision);
      enough(amount, input.minOutUnits, "Single-card recycle output");
      // The quote returns the full saved deadline. Only the current policy defines the middle interval.
      const remaining = recycleUntil - ctx.timestamp;
      const [rateWindow, rateBps, rateUntil] = remaining <= 0n
        ? ["later", Number(late), null]
        : remaining <= BigInt(middleSeconds)
          ? ["middle", Number(middle), recycleUntil]
          : ["early", Number(early), recycleUntil - BigInt(middleSeconds)];
      details.recycle = {
        token: n, output: money(ctx, "celery", amount), recycleUntil, rateWindow, rateBps, rateUntil,
        baseValue: money(ctx, "celery", n.traits.baseValue), burnsTokenId: id,
        note: "Permanently burns this NFT for the quoted fraction of base CELERY. Trading and reforging preserve the deadline. Rates can change before execution. Affixes, sets, referrals and tasks add nothing. Recycling invalidates listings.",
      };
      add("fusion", "recycle", [id, BigInt(revision), BigInt(input.minOutUnits)]);
      break;
    }
    case "requestMerge": {
      const ids = input.tokenIds.map(BigInt),
        tokens = await Promise.all(ids.map((id) => owned(id)));
      must(
        new Set(tokens.map((n) => Number(n.traits.position))).size === 8 &&
          tokens.every(
            (n) =>
              Number(n.traits.position) >= 0 && Number(n.traits.position) < 8,
          ),
        "POSITIONS",
        "Need one NFT in each of the eight positions",
      );
      must(tokens.every((n) => Number(n.traits.quality) === Number(tokens[0].traits.quality)),
        "QUALITY", "All eight NFTs must have the same quality");
      const q = mergeDetails(
        await ctx.read("fusion", "previewMergeDetails", [ids]),
      );
      pin("expectedRevisions", q.revisions);
      const [fusionPolicyVersion, fusionBurnBps, fusionWheelBps] = await ctx.read("gateway", "currentFeePolicy", [4]);
      const fusionFee = BigInt(q.base) - BigInt(q.userOutput);
      enough(q.minimum, input.minOutUnits, "Guaranteed minimum fusion output");
      details.fusion = {
        tokens,
        ...q,
        total: q.userOutput,
        burnsAllEightNFTs: true,
        locksOnRequest: true,
        estimatedOutput: money(ctx, "celery", q.userOutput),
        minimumOutput: money(ctx, "celery", q.minimum),
        maximumOutput: money(ctx, "celery", q.maximum),
        output: money(ctx, "celery", q.userOutput),
        baseOutput: money(ctx, "celery", q.base),
        grossOutput: money(ctx, "celery", q.base),
        fusionFee: money(ctx, "celery", fusionFee),
        feePolicy: { version: fusionPolicyVersion, burnBps: fusionBurnBps, wheelBps: fusionWheelBps,
          note: "This preview uses the current policy; a random fusion saves the policy at request." },
        netSupplyIncrease: money(
          ctx,
          "celery",
          BigInt(q.base) - fusionFee * BigInt(fusionBurnBps) / 10000n,
        ),
        note: "Submitting locks all eight NFTs; successful settlement permanently burns all eight and pays CELERY. Requests are non-cancellable. The request prepays a BNB keeper fee; transaction gas is separate. The quote is an estimate and minOut cannot exceed the guaranteed minimum.",
      };
      add("fusion", op, [
        ids,
        q.revisions.map(BigInt),
        BigInt(input.minOutUnits),
      ]);
      break;
    }
    case "list":
    case "listBatch": {
      const batch = op === "listBatch";
      if (batch) must(ctx.abis.market.some(f => f.type === "function" && f.name === "listBatchWithMaxFees"),
        "ABI", "This market ABI does not support batch listing");
      await requireNftMarket("list");
      const until = expiry(), asset = batch ? input.asset ?? "celery" : input.asset;
      const ids = batch ? input.tokenIds.map(BigInt) : [id];
      const tokens = await Promise.all(ids.map(async tokenId => {
        const token = await owned(tokenId);
        if (batch) must(!await ctx.read("market", "isListed", [tokenId]), "ALREADY_LISTED",
          `NFT ${tokenId} is already listed. Review the existing order separately.`);
        return token;
      }));
      if (batch) pin("expectedRevisions", tokens.map(t => t.revision));
      else pin("expectedRevision", tokens[0].revision);
      const explicit = batch ? input.pricesUnits : input.priceUnits === undefined ? undefined : [input.priceUnits];
      must(explicit || asset === "celery", "INPUT", "BNB listings need explicit prices in wei");
      const prices = explicit ? explicit.map(BigInt) : tokens.map(token => BigInt(token.traits.baseValue));
      must(prices.length === ids.length && prices.every(price => price > 0n && price < (1n << 128n)),
        "INPUT", "Each card needs a positive uint128 price");
      const [feeScheduleVersion, quotes] = await Promise.all([
        ctx.read("market", "feeScheduleVersion"),
        Promise.all(prices.map(price => newMarketFee(asset, price))),
      ]);
      const maxima = quotes.map(({ charge }, i) => {
        if (!batch) return capFee(charge);
        const cap = BigInt(input.maxFeesUnits?.[i] ?? charge);
        must(charge <= cap, "FEE_EXCEEDED", `Current fee for NFT ${ids[i]} exceeds its maximum`);
        return cap;
      });
      const listings = tokens.map((token, i) => {
        const { charge, bps } = quotes[i], price = prices[i], maximum = maxima[i];
        const settlement = marketSettlement(asset, price, charge, undefined, {
          sellerFeeBps: bps, feeScheduleVersion, sellerFeeCap: money(ctx, asset, maximum),
          minimumSellerProceeds: money(ctx, asset, maximum < price ? price - maximum : 1n),
          note: "Seller fee is recalculated at settlement from the saved schedule and current CEL balance. The seller's confirmed maximum protects minimum proceeds.",
        });
        return { token, settlement };
      });
      if (batch) {
        details.listings = listings;
        details.authorization = "Each card can sell independently. Review every price and seller fee cap. Cancel each listing separately; revoking an NFT approval does not cancel it.";
        reprepareInput.asset = asset;
        pin("pricesUnits", prices);
        pin("maxFeesUnits", maxima);
        add("market", "listBatchWithMaxFees", [ids, marketAsset(ctx, asset), prices, until, maxima]);
      } else {
        pin("priceUnits", prices[0]);
        details.authorization = "The listing authorizes this exact sale until it expires or is cancelled; revoking an NFT approval does not cancel it.";
        Object.assign(details, listings[0]);
        add("market", "listWithMaxFee", [id, marketAsset(ctx, asset), prices[0], until, maxima[0]]);
      }
      break;
    }
    case "cancelListing": {
      const l = listing(await ctx.read("market", "listings", [id]));
      must(
        same(l.seller, ctx.from),
        "NOT_SELLER",
        "Only the recorded seller can cancel",
      );
      details.listing = l;
      add("market", "cancelListing", [id]);
      break;
    }
    case "buy":
    case "buyBatch": {
      await requireNftMarket("buy");
      const ids = op === "buy" ? [id] : input.tokenIds.map(BigInt),
        prices = (
          op === "buy" ? [input.expectedPriceUnits] : input.expectedPricesUnits
        ).map(BigInt);
      const revisions = [],
        nonces = [];
      details.purchases = [];
      let buyerFees = 0n;
      for (let i = 0; i < ids.length; i++) {
        const n = await live(ids[i]),
          l = listing(await ctx.read("market", "listings", [ids[i]]));
        must(
          (await ctx.read("market", "isListed", [ids[i]])) &&
            !same(l.seller, ctx.from),
          "INVALID_LISTING",
          "Listing is not live or is a self-purchase",
        );
        must(
          same(l.asset, marketAsset(ctx, input.asset)) &&
            BigInt(l.price) === prices[i] &&
            BigInt(l.nftRevision) === BigInt(n.revision),
          "STATE_CHANGED",
          "Listing asset, price or NFT revision changed",
        );
        revisions.push(BigInt(l.nftRevision));
        nonces.push(BigInt(l.orderNonce));
        const [buyerFeeValue, buyerFeeBps, sellerFeeValue, sellerCap] = await ctx.read("market", "quoteListingBuyerFee", [ids[i], ctx.from]);
        const sellerFee = BigInt(sellerFeeValue);
        must(sellerFee <= BigInt(sellerCap), "FEE_EXCEEDED", "The seller's current fee exceeds their listing cap; the seller must update the order");
        const feeScheduleVersion = await ctx.read("market", "listingFeeScheduleVersion", [ids[i]]);
        const buyerFee = BigInt(buyerFeeValue);
        buyerFees += buyerFee;
        details.purchases.push({
          token: n,
          listing: l,
          settlement: marketSettlement(input.asset, prices[i], sellerFee, buyerFee,
            { buyerFeeBps: Number(buyerFeeBps), sellerFeeCap: money(ctx, input.asset, BigInt(sellerCap)), feeScheduleVersion }),
        });
      }
      if (op === "buy") {
        pin("expectedRevision", revisions[0]);
        pin("expectedOrderNonce", nonces[0]);
      } else {
        pin("expectedRevisions", revisions);
        pin("expectedOrderNonces", nonces);
      }
      const maximum = capFee(buyerFees), totalPayment = prices.reduce((a, b) => a + b, 0n) + buyerFees;
      details.totalBuyerFee = money(ctx, input.asset, buyerFees);
      details.totalBuyerPayment = money(ctx, input.asset, totalPayment);
      if (input.asset === "celery") await gatewayApproval(totalPayment);
      else await payApproval("bnb", ctx.addresses.market, totalPayment);
      add(
        "market",
        op,
        op === "buy"
          ? [id, marketAsset(ctx, input.asset), prices[0], revisions[0], nonces[0], maximum]
          : [marketAsset(ctx, input.asset), ids, prices, revisions, nonces, maximum],
        "main", ctx.addresses.market,
        input.asset === "bnb" ? totalPayment : 0n,
      );
      break;
    }
    case "transfer": {
      must(!await ctx.read("nft", "paused"), "NFT_PAUSED", "NFT transfers are paused");
      const n = await owned(id);
      pin("expectedRevision", n.revision);
      const to = address(input.to, "to");
      must(
        !same(to, zeroAddress),
        "INELIGIBLE_RECIPIENT",
        "NFT recipient must be a nonzero address",
      );
      add("nft", "safeTransferFrom", [ctx.from, to, id]);
      break;
    }
    default:
      throw new AgentError("INPUT", "Unsupported operation");
  }
  if (QUEUED_OPERATIONS.has(op)) {
    const count = op === "requestMint" ? Number(input.quantity) : op === "spinBatch" ? Number(input.count) : 1;
    const selector = toFunctionSelector(QUEUED_FINISH[op]);
    const gasPrice = BigInt(await ctx.client.getGasPrice());
    const fee = BigInt(await ctx.read("settlementQueue", "quoteSettlementFee", [selector, count, gasPrice]));
    // Wallets may choose a higher effective gas price than the RPC quote used
    // here. Reserve three times that quote by default; keep an explicit or
    // previously authorized cap unchanged on reprepare.
    const maximum = capFee(fee, "maxKeeperFeeWei", fee * 3n);
    const recipient = await ctx.read("settlementQueue", "keeperRecipient");
    const main = steps.find((step) => step.role === "main" && step.method === op);
    must(main, "SETTLEMENT_FEE", "The gameplay transaction is unavailable");
    main.transaction.value = String(BigInt(main.transaction.value) + maximum);
    main.bawPreviewArgv = bawPreviewArgv(ctx, main.transaction);
    const balance = BigInt(await ctx.client.getBalance({ address: ctx.from, blockNumber: ctx.blockNumber }));
    must(balance > BigInt(main.transaction.value), "INSUFFICIENT_BALANCE", "Insufficient BNB for gameplay, keeper prepayment and transaction gas");
    details.keeperFee = { recipient, selector, count, gasPriceWei: String(gasPrice), quotedWei: String(fee), maxWei: String(maximum),
      note: "The keeper fee uses the wallet's effective request gas price. The default reserve is three times the RPC quote; a larger price increase may still revert. The reserve is part of the transaction's total value, not a separate on-chain fee cap. Unused value is returned immediately; request gas is separate." };
    if (op === "requestMint") {
      try {
        details.keeperFee.recipientBalanceWei = String(await ctx.client.getBalance({ address: recipient, blockNumber: ctx.blockNumber }));
      } catch {
        details.keeperFee.recipientBalanceWei = null;
      }
    }
  }
  for (const s of steps) {
    if (s.dependsOn.length)
      s.simulation = {
        status: "deferred-until-prerequisites",
        reason:
          "Confirm only the first prerequisite, then prepare with reprepareInput; no state overrides or blind execution of deferred calldata",
      };
    else
      try {
        const response = await ctx.client.simulateContract({
          account: ctx.from,
          address: s.transaction.to,
          abi: ctx.abis[s.contract],
          functionName: s.method,
          args: s.args,
          // Payable BNB draws must simulate with the exact msg.value they will carry; otherwise they revert InsufficientPayment.
          value: BigInt(s.transaction.value),
          blockNumber: ctx.blockNumber,
        });
        must(
          !(
            s.method === "approve" &&
            ["celery"].includes(s.contract) &&
            response.result === false
          ),
          "APPROVAL_FAILED",
          "ERC20 approve returned false",
        );
        s.simulation = { status: "passed", blockNumber: ctx.blockNumber };
        s.gas = await stepGasEstimate(ctx, s, op);
      } catch (e) {
        s.simulation = {
          status: "failed",
          error: ((ARENA_OPERATIONS.has(op) || op === "requestUnifiedReforge") ? battleError(e) : null) ?? errorInfo(e, "SIMULATION_FAILED"),
        };
      }
    s.actionable = s.simulation.status === "passed";
    s.previewAllowedAfterBawPreflight = ctx.chainId === 56 && s.actionable;
    if (op === "requestMint" && s.role === "main") {
      const value = BigInt(s.transaction.value);
      const keeperMax = BigInt(details.keeperFee.maxWei);
      const gasFee = s.gas?.estimatedFeeWei ?? null;
      const quantity = Number(input.quantity);
      const bnb = (wei) => wei === null ? null : formatUnits(BigInt(wei), 18);
      s.drawPreview = {
        action: `Draw ${quantity} ${details.pack.name ?? `tier ${details.pack.tier}`} ${quantity === 1 ? "card" : "cards"}`,
        chainId: ctx.chainId,
        snapshotBlock: ctx.blockNumber,
        simulationStatus: s.simulation.status,
        actionable: s.actionable,
        contract: s.transaction.to,
        calldataKeccak256: keccak256(s.transaction.data),
        cardQuoteWei: String(details.quote.fee),
        cardQuoteBnb: bnb(details.quote.fee),
        extraDrawCreditsRequired: details.drawCredits.required,
        maxDrawCredits: details.drawCredits.maximumAuthorized,
        priceSnapshot: details.priceSnapshot,
        priceSnapshotNote: details.priceSnapshotNote ?? null,
        cardValueWei: String(value - keeperMax),
        cardValueBnb: bnb(value - keeperMax),
        keeperFeeQuoteWei: details.keeperFee.quotedWei,
        keeperFeeQuoteBnb: bnb(details.keeperFee.quotedWei),
        keeperFeeMaxWei: details.keeperFee.maxWei,
        keeperFeeMaxBnb: bnb(details.keeperFee.maxWei),
        keeperRecipient: details.keeperFee.recipient,
        keeperRecipientBalanceWei: details.keeperFee.recipientBalanceWei,
        keeperRecipientBalanceBnb: bnb(details.keeperFee.recipientBalanceWei),
        settlementReadiness: "unknown",
        settlementWarning: "The request prepays the keeper. Settlement depends on the keeper service and gas costs; readiness is not verified, and queued draws cannot be refunded or rerolled.",
        transactionValueWei: String(value),
        transactionValueBnb: bnb(value),
        estimatedGasFeeWei: gasFee === null ? null : String(gasFee),
        estimatedGasFeeBnb: bnb(gasFee),
        estimatedTotalWei: gasFee === null ? null : String(value + BigInt(gasFee)),
        estimatedTotalBnb: gasFee === null ? null : bnb(value + BigInt(gasFee)),
        tokenApprovalRequired: false,
        note: "Estimated total adds the transaction value and estimated gas before immediate refunds. It is not a maximum: gas and price may change. keeperFeeMaxWei is a reserve, not a separate on-chain fee cap. A passed simulation does not establish settlement readiness. The calldata hash covers data only; separately verify the chain, sender, target and value in the wallet. Paid queued draws cannot be refunded or rerolled.",
      };
    }
  }
  const route =
    ctx.chainId === 56
      ? "Use a user-controlled wallet and confirm the transaction. For Binance Agentic Wallet, complete official baw preflight and preview/confirmation/execute with a real requestId"
      : "For explicitly authorized local31337 simulation, use the project's separate test signer";
  return {
    ...env(ctx),
    operation: op,
    from: ctx.from,
    isAgent,
    status: !steps.length
      ? "already-satisfied"
      : steps[0].simulation.status === "failed"
        ? "blocked"
        : steps.length > 1
          ? "approval-required"
          : "prepared",
    requiresApproval: steps.length > 1,
    reprepareInput,
    bawPreflight: preflight(ctx),
    details,
    steps,
    next: !steps.length
      ? "No transaction needed"
      : steps[0].simulation.status === "failed"
        ? "Fix the failed simulation and prepare again; no transaction is actionable"
        : steps.length > 1
          ? `Only the first prerequisite is actionable. ${route} for that step only, verify its receipt, then re-run prepare with reprepareInput. Do not execute deferred calldata. CLI does not broadcast.`
          : `Plan only. ${route}, then verify receipt. CLI does not broadcast; simulation is a snapshot.`,
  };
}

async function arenaReceipt(ctx, { key, fn, a, tx, r, block, events, has, find, transfer }) {
  const read = (k, f, args = [], before = false) => ctx.read(k, f, args, ctx.addresses[k], before ? r.blockNumber - 1n : r.blockNumber);
  const eq = same, arrays = (x, y) => x.length === y.length && x.every((v, i) => eq(v, y[i]));
  const credit = (k, account, amount, source) => BigInt(amount) === 0n || has(k, "CreditAdded", (e) => eq(e.account, account) && eq(e.amount, amount) && Number(e.source) === source);
  // Arena never transfers ownership; cancellation/settlement/refund only release locks and create credit.
  if (events.some((e) => e.contract === "nft" && e.eventName === "Transfer")) return false;
  if (fn === "claimCredit") {
    const e = find(key, "CreditClaimed", (e) => eq(e.account, a[0]));
    return e && BigInt(e.amount) > 0n && transfer("celery", ctx.addresses[key], a[0], e.amount) &&
      BigInt(await read(key, key === "arena" ? "creditOf" : "credit", [a[0]])) === 0n;
  }
  if (key === "arena") {
    const entry = fn === "createChallenge" || fn === "acceptChallenge";
    if (entry) {
      const create = fn === "createChallenge", ids = a[create ? 0 : 1], revisions = a[create ? 1 : 2], tier = Number(a[create ? 4 : 3]);
      const e = find("arena", create ? "ChallengeCreated" : "MatchRequested", (e) => eq(e[create ? "challenger" : "acceptor"], tx.from) && (create || eq(e.id, a[0])));
      if (!e || !arrays(e.tokenIds, ids) || Number(e.tier) !== tier) return false;
      const m = await read("arena", "getMatch", [e.id]), fee = BigInt(await read("arena", "feeOfTier", [tier]));
      // The experimental arena may use its separate local immediate source,
      // while the other games use queued future-block draws.
      // Its accept transaction then includes the ready event and status 3.
      const immediate = !create && await read("arena", "instantRandomness");
      if (Number(m.status) !== (create ? 1 : immediate ? 3 : 2) || Number(m.matchTier) !== tier || !arrays(m.tokenIds.slice(create ? 0 : 3, create ? 3 : 6), ids) ||
        !eq(m[create ? "challenger" : "acceptor"], tx.from) || fee !== BigInt(e.feeRaw) || fee > BigInt(a[create ? 5 : 4]) || !transfer("celery", tx.from, ctx.addresses.arena, fee)) return false;
      if (create && (!eq(e.opponent, a[3]) || !eq(e.seasonId, m.seasonId) || !eq(e.expiry, m.expiry) || (BigInt(a[2]) !== 0n && !eq(e.expiry, a[2])))) return false;
      if (!create && !eq(await read("arena", "matchOfRequest", [e.requestId]), e.id)) return false;
      if (immediate && (!has("arena", "RandomnessReady", (ready) => eq(ready.requestId, e.requestId)) || !eq(await read("arena", "seedOf", [e.id]), e.requestId))) return false;
      const genes = await Promise.all(ids.map(async (id) => struct(await read("battleRules", "tokenBattleData", [ctx.addresses.nft, id]), ["effectiveGenes", "changedAt"]).effectiveGenes));
      const lineup = battleLineup(genes, await read("battleRules", "config"));
      const player = struct(await read("arena", "previewPlayer", [Number(m.seasonId), tx.from], true), ["record", "busy", "recordSeason"]);
      if (!arrays(genes, e.genes) || Number(e.syn) !== lineup.syn || Number(e.R) !== lineup.R || Number(e.xp) !== Number(player.record.xp) || Number(player.record.tier) !== tier) return false;
      for (let i = 0; i < ids.length; i++) {
        const lockKey = await read("arena", "lockKeyOf", [e.id, ids[i]]);
        if (!has("nft", "ExternalLockReserved", (l) => eq(l.tokenId, ids[i]) && eq(l.lockKey, lockKey) && eq(l.beneficiary, tx.from) && eq(l.locker, ctx.addresses.arena) && BigInt(l.revision) === BigInt(revisions[i]) + 1n)) return false;
      }
      return true;
    }
    if (!["cancelChallenge", "settleMatch", "refundMatch"].includes(fn)) return false;
    const id = a[0], before = await read("arena", "getMatch", [id], true), after = await read("arena", "getMatch", [id]);
    const fee = BigInt(await read("arena", "feeOfTier", [Number(before.matchTier)])), cancel = fn === "cancelChallenge", count = cancel ? 3 : 6;
    for (const token of before.tokenIds.slice(0, count)) {
      const key = await read("arena", "lockKeyOf", [id, token]);
      const lock = struct(await read("nft", "externalLockOf", [token], true), ["locked", "lockKey", "revision", "locker"]);
      if (lock.locked && eq(lock.locker, ctx.addresses.arena) && eq(lock.lockKey, key)) {
        if (!has("nft", "ExternalLockReleased", (e) => eq(e.tokenId, token) && eq(e.lockKey, key) && BigInt(e.revision) === BigInt(lock.revision) + 1n)) return false;
      }
      const current = struct(await read("nft", "externalLockOf", [token]), ["locked", "lockKey", "revision", "locker"]);
      if (current.locked && eq(current.locker, ctx.addresses.arena) && eq(current.lockKey, key)) return false;
    }
    if (cancel) {
      const season = Number(await read("arena", "currentSeason")), open = await read("arena", "ladderOpen");
      const reason = eq(tx.from, before.challenger) ? 0 : season !== Number(before.seasonId) ? 2 : block.timestamp >= BigInt(before.expiry) ? 1 : !open ? 3 : -1;
      return Number(before.status) === 1 && Number(after.status) === 6 && reason >= 0 && has("arena", "ChallengeCancelled", (e) => eq(e.id, id) && eq(e.by, tx.from) && Number(e.reason) === reason) && credit("arena", before.challenger, fee, 2);
    }
    const refund = find("arena", "MatchRefunded", (e) => eq(e.id, id));
    if (refund) {
      const reason = fn === "refundMatch" ? 0 : 1;
      if (Number(refund.reason) !== reason || Number(after.status) !== 7 || Number(before.status) !== (reason === 0 ? 2 : 3)) return false;
      if (reason === 0 && block.timestamp < BigInt(before.acceptedAt) + BigInt(await read("arena", "REFUND_DELAY")) + ARENA_REFUND_GRACE) return false;
      if (reason === 1) {
        let lost = false;
        for (const token of before.tokenIds) {
          const lock = struct(await read("nft", "externalLockOf", [token], true), ["locked", "lockKey", "revision", "locker"]);
          if (!lock.locked || !eq(lock.locker, ctx.addresses.arena) || !eq(lock.lockKey, await read("arena", "lockKeyOf", [id, token]))) lost = true;
        }
        if (!lost) return false;
      }
      return credit("arena", before.challenger, fee, 3) && credit("arena", before.acceptor, fee, 3);
    }
    if (fn !== "settleMatch" || Number(before.status) !== 3) return false;
    const previous = { ...ctx, timestamp: block.timestamp, blockNumber: r.blockNumber - 1n, battleConfig: undefined,
      read: (k, f, args = []) => read(k, f, args, !["isFrozen", "currentSeason"].includes(f)) };
    const preview = await matchPreview(previous, id, before);
    if (preview.lockLost) return false;
    const draw = preview.sum === 0, e = find("arena", draw ? "MatchDrawn" : "MatchSettled", (e) => eq(e.id, id));
    if (!e || Number(after.status) !== (draw ? 5 : 4) || !eq(e.seasonId, before.seasonId) || !arrays(e.duels, preview.duels) ||
      Number(e.pairing) !== preview.permIdx || Number(e.matchTier) !== Number(before.matchTier) || !eq(e.feeRaw, fee) ||
      e.fundsOnly !== preview.fundsOnly || Number(e.poolSeason) !== preview.poolSeason || Number(e.weightBps) !== preview.xp.weightBps ||
      Number(e.xpBeforeCh) !== preview.xpBeforeCh || Number(e.xpBeforeAcc) !== preview.xpBeforeAcc ||
      Number(e.xpAfterCh) !== preview.xp.xpA2 || Number(e.xpAfterAcc) !== preview.xp.xpB2 ||
      Number(e.tierAfterCh) !== preview.xp.tierA2 || Number(e.tierAfterAcc) !== preview.xp.tierB2 ||
      BigInt(e[draw ? "drawCredit" : "winnerCredit"]) !== preview.payout || BigInt(e.toPool) !== preview.toPool) return false;
    return has("arena", "PoolAccrued", (p) => Number(p.seasonId) === preview.poolSeason && Number(p.tier) === Number(before.matchTier) && eq(p.amount, preview.toPool)) &&
      (draw ? credit("arena", before.challenger, preview.payout, 1) && credit("arena", before.acceptor, preview.payout, 1) : eq(e.winner, preview.winner) && credit("arena", preview.winner, preview.payout, 0));
  }
  if (key !== "season") return false;
  if (fn === "donate") return has("season", "Donated", (e) => eq(e.t, a[0]) && eq(e.from, tx.from) && eq(e.amount, a[1])) &&
    eq(find("season", "Donated")?.s, await read("arena", "currentSeason")) && transfer("celery", tx.from, ctx.addresses.season, a[1]);
  const [s, t] = a, info = await read("season", "seasonInfo", [s, t]);
  const row = (name) => find("season", name, (e) => eq(e.s, s) && eq(e.t, t));
  const before = await read("season", "seasonInfo", [s, t], true);
  if (fn === "claimSeasonReward") {
    const e = row("SeasonRewardClaimed"), amount = seasonReward(Number(a[2]), Number(info.n), info.distributable);
    return Number(info.status) === 2 && e && amount > 0n && eq(e.index, a[2]) && eq(e.player, a[3]) && eq(e.amount, amount) &&
      seasonProofValid(seasonLeaf(ctx, s, t, a[2], a[3], a[4]), Number(a[2]), a[5], info.root, Number(info.n)) &&
      await read("season", "isClaimed", [s, t, a[2]]) && transfer("celery", ctx.addresses.season, a[3], amount) &&
      BigInt(info.bond) === 0n && BigInt(info.bounty) === 0n &&
      (BigInt(before.bond) === 0n || (credit("season", before.proposer, before.bond, 4) && credit("season", before.proposer, before.bounty, 5)));
  }
  if (fn === "proposeSeasonRoot") {
    const e = row("SeasonRootProposed"), bond = BigInt(await read("season", "proposerBond"));
    const flushed = await read("arena", "flushed", [s, t], true);
    const amount = BigInt(await read("arena", "accrued", [s, t], true));
    return e && Number(info.status) === 1 && eq(info.root, a[2]) && eq(info.n, a[3]) && eq(info.proposer, tx.from) && eq(info.bond, bond) &&
      eq(e.root, a[2]) && eq(e.n, a[3]) && eq(e.proposer, tx.from) && eq(e.bond, bond) && transfer("celery", tx.from, ctx.addresses.season, bond) &&
      (flushed || (has("arena", "PoolFlushed", (p) => eq(p.seasonId, s) && eq(p.tier, t) && eq(p.amount, amount)) && transfer("celery", ctx.addresses.arena, ctx.addresses.season, amount)));
  }
  if (fn === "challengeSeasonRoot") {
    const e = row("SeasonRootChallenged");
    return e && Number(before.status) === 1 && Number(info.status) === 0 && eq(e.challenger, tx.from) && eq(e.kind, a[2]) && eq(e.index, a[3]) && credit("season", tx.from, before.bond, 6);
  }
  if (fn === "finalizeSeason") {
    const current = Number(await read("arena", "currentSeason"));
    const e = row("SeasonFinalized"), v = row("SeasonVoided");
    const pot = BigInt(before.pot) + (Number(before.status) === 0 ? BigInt(await read("arena", "accrued", [s, t], true)) : 0n);
    if (BigInt(info.pot) !== 0n || current <= Number(s)) return false;
    if (v) {
      const recovery = Number(before.status) === 2 && BigInt(before.bond) > 0n;
      const rolled = recovery ? BigInt(before.remaining) + BigInt(before.bond) + BigInt(before.bounty) : pot;
      return Number(info.status) === 3 && (Number(before.status) === 0 || recovery) && BigInt(info.remaining) === 0n &&
        BigInt(info.bond) === 0n && BigInt(info.bounty) === 0n && eq(v.rolled, rolled) && Number(v.rollTargetSeason) === current;
    }
    const bounty = pot / 1000n < 2000n * WAD ? pot / 1000n : 2000n * WAD, distributable = pot - bounty, paid = seasonPaid(Number(before.n), distributable);
    return e && Number(before.status) === 1 && Number(info.status) === 2 && eq(e.root, before.root) && eq(e.n, before.n) && eq(e.distributable, distributable) && eq(e.bounty, bounty) &&
      eq(e.paid, paid) && eq(e.rolled, distributable - paid) && Number(e.rollTargetSeason) === current && eq(info.distributable, distributable) && eq(info.remaining, paid) &&
      eq(info.bond, before.bond) && eq(info.bounty, bounty) && eq(info.finalizedAt, block.timestamp) &&
      !has("season", "CreditAdded", (x) => Number(x.source) === 4 || Number(x.source) === 5);
  }
  return false;
}

/** Verify that a paid draw registered the expected immutable request and queue target. */
export function queuedDrawRegistrationMatches({ request, job, consumer, target, requestId, buyer, mint, quantity, receiptBlock }) {
  const offset = BigInt(target) - BigInt(receiptBlock);
  return same(consumer, mint) && offset === 1n &&
    same(job.consumer, mint) && BigInt(job.targetBlock) === BigInt(target) &&
    same(job.selector, toFunctionSelector("finishMint(uint256)")) && same(job.requestId, requestId) &&
    same(request.buyer, buyer) && same(request.quantity, quantity) && Number(request.status) === 1;
}

// Celery Gateway and Treasury intentionally have different source enumerations.
const ROUTED_FEES = {
  tasks: { gatewaySource: 0, treasurySource: 6 },
  reforge: { gatewaySource: 1, treasurySource: 1, escrowed: true },
  upgrade: { gatewaySource: 2, treasurySource: 3, escrowed: true },
  market: { gatewaySource: 3, treasurySource: 2 },
  fusion: { gatewaySource: 4, treasurySource: 5 },
  wheel: { gatewaySource: 5, treasurySource: 4, retainedInPool: true },
};
const knownVault = (ctx, vault) => !!vault && !same(vault, zeroAddress) && (!ctx.addresses.vault ||
  same(vault, ctx.addresses.vault) || (ctx.historicalGameplay ?? []).some((item) => item.role === "vault" && same(item.address, vault)));

// Each receipt segment covers one queued draw or one market sale. BNB has no ERC20
// transfer log, so match the complete Treasury charge to its single vault payment.
export function verifyNativeVaultFee(ctx, events, { module, id, amount }) {
  const collector = ctx.addresses[module], total = BigInt(amount);
  if (!collector || total <= 0n || (module !== "mint" && module !== "market")) return { verified: false };
  const records = events.filter((e) => e.contract === "treasury" && same(e.args.asset, zeroAddress) &&
    (module === "mint" ? e.eventName === "FeeSettled" : e.eventName === "FeeCollected"));
  const payments = events.filter((e) => e.contract === "treasury" && e.eventName === "ProtocolIncomeForwarded" &&
    same(e.args.asset, zeroAddress));
  const vault = payments[0]?.args.vault, charge = records[0]?.args;
  const verified = payments.length === 1 && records.length === 1 && knownVault(ctx, vault) &&
    same(payments[0].args.amount, total) && same(charge.collector, collector) && same(charge.protocol, total) &&
    (module === "mint" ? same(charge.id, id) && same(charge.amount, total) && same(charge.burned, 0) : same(charge.source, 2));
  return { verified, collector, id, amount: total, vault };
}

// Transfers from earlier Gateway collections and distributions are unrelated to this fee.
export async function verifyRoutedFee(ctx, events, { module, id, amount, expectedVersion }, blockNumber) {
  const spec = ROUTED_FEES[module], collector = ctx.addresses[module], feeGateway = ctx.addresses.gateway;
  if (!spec || !collector || !feeGateway || BigInt(amount) <= 0n) return { verified: false };
  const matching = events.filter((e) => e.contract === "gateway" && e.eventName === "FeeDistributed" &&
    same(e.args.source, spec.gatewaySource) && same(e.args.collector, collector) && same(e.args.id, id));
  if (matching.length !== 1) return { verified: false };
  const event = matching[0], d = event.args, index = events.indexOf(event);
  let previous = index - 1;
  while (previous >= 0 && !(events[previous].contract === "gateway" &&
    ["FeeDistributed", "CeleryPaymentRouted"].includes(events[previous].eventName))) previous--;
  const section = events.slice(previous + 1, index + 1);
  const count = (items, contract, name, predicate) => items.filter((e) => e.contract === contract && e.eventName === name && predicate(e.args)).length;
  const treasury = ctx.addresses.treasury;
  const transfers = section.filter((e) => e.contract === "celery" && e.eventName === "Transfer").map(e => e.args);
  if (!treasury || transfers.some(t => same(t.from, feeGateway) || same(t.to, feeGateway))) return { verified: false };
  let rates;
  try { rates = await ctx.read("gateway", "feePolicyAt", [spec.gatewaySource, d.version], feeGateway, blockNumber); }
  catch (e) { if (historicalStateUnavailable(e)) throw e; return { verified: false }; }
  const burnBps = BigInt(rates[0]), wheelBps = BigInt(rates[1]), total = BigInt(amount);
  const burned = total * burnBps / 10000n, wheel = total * wheelBps / 10000n, protocol = total - burned - wheel;
  const expected = (e) => same(e.collector, collector) && same(e.id, id) && same(e.asset, ctx.addresses.celery);
  const treasuryMatch = (e) => expected(e) && same(e.source, spec.treasurySource) && same(e.protocol, protocol) &&
    same(e.burned, burned) && same(e.wheelAmount, wheel);
  // Credit purchases arrive before CeleryPaymentRouted. Escrowed fees are already in Treasury.
  const incoming = spec.escrowed || module === "tasks" ? 0n : total - (spec.retainedInPool ? wheel : 0n);
  const deposits = transfers.filter(t => same(t.to, treasury));
  const depositValid = incoming === 0n ? deposits.length === 0 : deposits.length === 1 &&
    same(deposits[0].from, module === "fusion" ? zeroAddress : collector) && same(deposits[0].value, incoming);
  const payouts = transfers.filter(t => same(t.from, treasury));
  const forwards = section.filter((e) => e.contract === "treasury" && e.eventName === "ProtocolIncomeForwarded" &&
    same(e.args.asset, ctx.addresses.celery));
  const vault = forwards[0]?.args.vault;
  const vaultFlowValid = protocol === 0n ? forwards.length === 0 :
    forwards.length === 1 && knownVault(ctx, vault) && same(forwards[0].args.amount, protocol);
  const shares = [[zeroAddress, burned], [vault, protocol], [ctx.addresses.wheel, spec.retainedInPool ? 0n : wheel]]
    .filter(([, value]) => value > 0n);
  const payoutsValid = payouts.length === shares.length && shares.every(([to, value]) =>
    payouts.filter(t => same(t.to, to) && same(t.value, value)).length === 1);
  const funding = section.filter((e) => e.contract === "treasury" && e.eventName === "WheelFeeFunded" && same(e.args.source, spec.gatewaySource));
  const wheelFunding = spec.retainedInPool ? "retained-in-pool" : wheel === 0n ? "none" : "funded";
  const fundingValid = wheelFunding !== "funded" ? funding.length === 0 :
    funding.length === 1 && same(funding[0].args.amount, wheel) && !!ctx.addresses.wheel && same(funding[0].args.wheel, ctx.addresses.wheel) &&
    count(section, "wheel", "Seeded", (e) => same(e.from, ctx.addresses.treasury) && same(e.amount, wheel)) === 1;
  const escrowValid = spec.escrowed
    ? count(section, "treasury", "FeeReleased", (e) => expected(e) && same(e.amount, total)) === 1 &&
      count(section, "treasury", "FeeSettled", (e) => expected(e) && same(e.amount, total) && same(e.burned, burned) && same(e.protocol, protocol)) === 1
    : count(section, "treasury", "FeeCollected", (e) => same(e.collector, collector) && same(e.asset, ctx.addresses.celery) &&
      same(e.source, spec.treasurySource) && same(e.protocol, protocol)) === 1;
  const verified = burnBps + wheelBps <= 10000n && BigInt(d.version) > 0n &&
    (expectedVersion === undefined || same(d.version, expectedVersion)) && same(d.amount, total) &&
    same(d.burned, burned) && same(d.wheelAmount, wheel) && same(d.protocolAmount, protocol) &&
    depositValid && payoutsValid && vaultFlowValid &&
    count(section, "treasury", "DirectGameFeeRecorded", treasuryMatch) === 1 && escrowValid && fundingValid;
  return { verified, source: spec.gatewaySource, collector, id, version: d.version, amount: total,
    burnBps, wheelBps, burned, wheelAmount: wheel, protocolAmount: protocol, wheelFunding };
}

// Some RPCs expose a receipt but have pruned the state at its block. Match
// specific underlying causes, not viem's generic "invalid parameters" text:
// the latter can also indicate a genuine caller or ABI error.
function historicalStateUnavailable(error) {
  const seen = new Set();
  for (let cause = error; cause && typeof cause === "object" && !seen.has(cause); cause = cause.cause) {
    seen.add(cause);
    const message = [cause.name, cause.message, cause.shortMessage, cause.details].filter((x) => typeof x === "string").join(" ");
    if (/BlockOutOfRangeError|BlockNotFoundError|missing trie node|no historical (?:state|data)|(?:history|historical (?:state|data)).{0,80}(?:pruned|unavailable|not available)|(?:pruned|unavailable) historical (?:state|data)|state (?:has been )?pruned|archive node required/i.test(message)) return true;
  }
  return false;
}
const historicalReceiptProblem = (blockNumber) => ({
  code: "HISTORICAL_STATE_UNAVAILABLE",
  message: `The RPC cannot provide the historical block data or state needed at block ${blockNumber}.`,
  next: "Use an archival RPC for the same chain and canonical block, then verify this hash again. Missing history does not prove failure; do not resubmit.",
});

export function batchListingsMatch([ids, asset, prices, expiry, maxima], seller, market, events) {
  const listed = events.filter(e => e.contract === "market" && same(e.address, market) && e.eventName === "Listed");
  return ids.length >= 1 && ids.length <= 20 && prices.length === ids.length && maxima.length === ids.length &&
    listed.length === ids.length && listed.every(({ args }, i) =>
      (i === 0 || ids[i] > ids[i - 1]) && same(args.tokenId, ids[i]) && same(args.seller, seller) &&
      same(args.asset, asset) && same(args.price, prices[i]) && same(args.expiry, expiry));
}

export async function receipt(ctx, input) {
  let r;
  try {
    r = await ctx.client.getTransactionReceipt({ hash: input.hash });
  } catch (e) {
    if (e.name === "TransactionReceiptNotFoundError")
      return {
        ...env(ctx),
        hash: input.hash,
        status: "pending-or-unknown",
        verified: false,
        next:
          ctx.chainId === 56
            ? "Check official order/transaction status and retry receipt later; do not resubmit"
            : "Check the local transaction receipt later; do not duplicate the simulated-chain transaction",
      };
    throw e;
  }
  const tx = await ctx.client.getTransaction({ hash: input.hash });
  const confirmations =
    ctx.blockNumber >= r.blockNumber
      ? ctx.blockNumber - r.blockNumber + 1n
      : 0n;
  let block;
  try { block = await ctx.client.getBlock({ blockNumber: r.blockNumber }); }
  catch (e) {
    if (!historicalStateUnavailable(e)) throw e;
    const problem = historicalReceiptProblem(r.blockNumber);
    return { ...env(ctx), hash: input.hash, status: r.status === "reverted" ? "reverted" : "unverified", verified: false,
      confirmations, receiptBlock: r.blockNumber, blockHash: r.blockHash, gasUsed: r.gasUsed,
      transaction: { from: tx.from, to: tx.to, data: tx.input, value: tx.value },
      checks: [{ name: "receipt-success", passed: r.status === "success" }, { name: "canonical-block", passed: false }],
      historicalStateProblem: problem, next: problem.next };
  }
  // Verification below binds request reads and accounting checks to the *current*
  // module addresses. Never silently substitute those for an earlier controller,
  // including a historical job in a settlement-queue batch.
  const old = (ctx.historicalGameplay ?? []).find((item) =>
    (tx.to && same(tx.to, item.address)) || r.logs.some((log) => same(log.address, item.address)));
  if (old) {
    const problem = { code: "HISTORICAL_GAMEPLAY_UNSUPPORTED", role: old.role, address: old.address,
      message: "This receipt involves a previous contract version. Current-address verification is not applicable.",
      next: "Inspect the original transaction and contract on an archival RPC or block explorer; do not resubmit it." };
    return { ...env(ctx), hash: input.hash, status: r.status === "reverted" ? "reverted" : "unverified", verified: false,
      confirmations, receiptBlock: r.blockNumber, blockHash: r.blockHash, gasUsed: r.gasUsed,
      transaction: { from: tx.from, to: tx.to, data: tx.input, value: tx.value },
      checks: [{ name: "receipt-success", passed: r.status === "success" },
        { name: "canonical-block", passed: same(block.hash, r.blockHash) },
        { name: "historical-source-verification", passed: false }], historicalSourceProblem: problem, next: problem.next };
  }
  const receiptRandom = ctx.addresses.random, receiptQueue = ctx.addresses.settlementQueue;
  const unsupportedRandom = (code, role, target, reason) => {
    const problem = { code, role, ...(target ? { address: target } : {}), message: reason,
      next: "Inspect the original source, queue and transaction on an archival RPC or block explorer; do not resubmit it." };
    return { ...env(ctx), hash: input.hash, status: r.status === "reverted" ? "reverted" : "unverified", verified: false,
      confirmations, receiptBlock: r.blockNumber, blockHash: r.blockHash, gasUsed: r.gasUsed,
      transaction: { from: tx.from, to: tx.to, data: tx.input, value: tx.value },
      checks: [{ name: "receipt-success", passed: r.status === "success" },
        { name: "canonical-block", passed: same(block.hash, r.blockHash) },
        { name: "historical-source-verification", passed: false }], historicalSourceProblem: problem, next: problem.next };
  };
  const topicSet = (key, names) => new Set((ctx.abis[key] ?? [])
    .filter((item) => item.type === "event" && names.includes(item.name))
    .map((item) => toEventSelector(item).toLowerCase()));
  const randomTopics = topicSet("random", ["EntropyRequested", "EntropyBlockSelected"]);
  const queueTopics = topicSet("settlementQueue", ["Enqueued", "Completed", "AttemptFailed", "GasFeePaid"]);
  const hasTopic = (log, topics) => log.topics?.[0] && topics.has(log.topics[0].toLowerCase());
  const previousSource = (ctx.randomHistory ?? []).find((oldRandom) =>
    (tx.to && same(tx.to, oldRandom)) || r.logs.some((log) => same(log.address, oldRandom)));
  const oldRandomLog = r.logs.find((log) => hasTopic(log, randomTopics) && !same(log.address, receiptRandom));
  if (previousSource || oldRandomLog) return unsupportedRandom("HISTORICAL_RANDOM_UNSUPPORTED", "random",
    previousSource ?? oldRandomLog.address, "This receipt involves a previous random source and cannot be verified using the current one.");
  const oldQueueLog = r.logs.find((log) => hasTopic(log, queueTopics) && !same(log.address, receiptQueue));
  if (oldQueueLog) return unsupportedRandom("HISTORICAL_QUEUE_UNSUPPORTED", "settlementQueue", oldQueueLog.address,
    "This receipt involves a previous settlement queue and cannot be verified using the current one.");

  const gameplayKey = ["mint", "reforge", "upgrade", "fusion", "wheel"].find((key) =>
    tx.to && ctx.addresses[key] && same(tx.to, ctx.addresses[key]));
  let gameplayCall;
  if (gameplayKey) try { gameplayCall = decodeFunctionData({ abi: ctx.abis[gameplayKey], data: tx.input }); } catch {}
  const name = gameplayCall?.functionName;
  const queuedCall = name && (QUEUED_CONTRACT[name] === gameplayKey || Object.entries(QUEUED_FINISH).some(([request, signature]) =>
    QUEUED_CONTRACT[request] === gameplayKey && signature.startsWith(`${name}(`)));
  const usesRandom = queuedCall || (tx.to && (same(tx.to, receiptRandom) || same(tx.to, receiptQueue))) ||
    r.logs.some((log) => hasTopic(log, randomTopics) || hasTopic(log, queueTopics));
  if (usesRandom) {
    const previousBlock = r.blockNumber > 0n ? r.blockNumber - 1n : r.blockNumber;
    try {
      const sources = await Promise.all([previousBlock, r.blockNumber].map((at) =>
        ctx.read("mint", "coordinator", [], ctx.addresses.mint, at)));
      const priorSource = sources.find((source) => !same(source, receiptRandom));
      if (priorSource) return unsupportedRandom("HISTORICAL_RANDOM_UNSUPPORTED", "random", priorSource,
        "The receipt's random source differs from the current source or changed in the same block.");
      const queues = await Promise.all([previousBlock, r.blockNumber].map((at) =>
        ctx.read("random", "settlementQueue", [], receiptRandom, at)));
      const priorQueue = queues.find((queue) => !same(queue, receiptQueue));
      if (priorQueue) return unsupportedRandom("HISTORICAL_QUEUE_UNSUPPORTED", "settlementQueue", priorQueue,
        "The receipt's settlement queue differs from the current queue or changed in the same block.");
    } catch (e) {
      if (historicalStateUnavailable(e)) {
        const problem = historicalReceiptProblem(r.blockNumber);
        return { ...env(ctx), hash: input.hash, status: r.status === "reverted" ? "reverted" : "unverified", verified: false,
          confirmations, receiptBlock: r.blockNumber, blockHash: r.blockHash, gasUsed: r.gasUsed,
          transaction: { from: tx.from, to: tx.to, data: tx.input, value: tx.value },
          checks: [{ name: "receipt-success", passed: r.status === "success" }, { name: "historical-source-verification", passed: false }],
          historicalStateProblem: problem, next: problem.next };
      }
      return unsupportedRandom("HISTORICAL_RANDOM_UNSUPPORTED", "random", undefined,
        "The random source or queue at the receipt block could not be established.");
    }
  }
  const recognized = new Map(
    Object.entries(ctx.addresses).map(([k, a]) => [a.toLowerCase(), k]),
  );
  // Use one ABI for the shared proxy. NFT listings and CEL sell orders have distinct selectors and events.
  for (const market of [ctx.addresses.market, ...(ctx.marketHistory ?? []), ...(ctx.celMarketHistory ?? [])])
    if (market) recognized.set(market.toLowerCase(), "market");
  if (ctx.wheel) recognized.set(ctx.wheel.toLowerCase(), "wheel");
  const sharedTasks = ctx.tasks && same(ctx.tasks, ctx.invites);
  if (sharedTasks) recognized.set(ctx.tasks.toLowerCase(), "tasks");
  const inviteTopics = topicSet("invites", ["InviteCodeRegistered", "InviteCreditsClaimed", "InviteQualified", "InviteRewardConfigSet"]);
  const guardTopics = topicSet("controllerGuard", ["ControllerChangeAuthorized", "GameplayControllerChanged"]);
  recognized.set(receiptRandom.toLowerCase(), "random");
  recognized.set(receiptQueue.toLowerCase(), "settlementQueue");
  const decode = (log) => {
    // Group logs by logical operation when two roles share the emitter.
    let contract = recognized.get(log.address.toLowerCase());
    if (same(log.address, receiptRandom) && hasTopic(log, randomTopics)) contract = "random";
    if (sharedTasks && same(log.address, ctx.tasks) && hasTopic(log, inviteTopics)) contract = "invites";
    if (same(log.address, ctx.addresses.controllerGuard) && hasTopic(log, guardTopics)) contract = "controllerGuard";
    if (!contract) return null;
    try {
      return {
        contract,
        address: log.address,
        logIndex: log.logIndex,
        ...decodeEventLog({
          abi: ctx.abis[contract],
          topics: log.topics,
          data: log.data,
          strict: true,
        }),
      };
    } catch {
      return null;
    }
  };
  let key = tx.to && recognized.get(tx.to.toLowerCase());
  // Keep the original log for each decoded event. Queue verification can then
  // reuse the direct finish verifier on this job's exact receipt segment.
  const eventEntries = r.logs.map((raw) => ({ raw, decoded: decode(raw) })).filter((entry) => entry.decoded);
  const events = eventEntries.map((entry) => entry.decoded);
  const rawEvent = new Map(eventEntries.map((entry) => [entry.decoded, entry.raw]));
  const receiptRequest = (kind, id, section = events) => readCardRequest(ctx, kind, id, r.blockNumber, {
    events: section, hash: input.hash, timestamp: block.timestamp,
  });
  let call;
  if (key)
    try {
      call = decodeFunctionData({ abi: ctx.abis[key], data: tx.input });
      if (key === "tasks" && sharedTasks && ["registerInviteCode", "claimAllCredits", "syncInvitee"].includes(call.functionName))
        key = "invites";
    } catch {}
  const historicalMarket = key === "market" && !same(tx.to, ctx.addresses.market);
  // Only a CEL order cancellation is currently verifiable against the old same-ABI market.
  if (historicalMarket && call?.functionName !== "cancel") {
    const problem = { code: "HISTORICAL_MARKET_UNSUPPORTED", role: "market", address: tx.to,
      message: "Only a historical CEL order cancellation can be verified here.",
      next: "Inspect the original transaction on an archival RPC or block explorer; do not resubmit it." };
    return { ...env(ctx), hash: input.hash, status: r.status === "reverted" ? "reverted" : "unverified", verified: false,
      confirmations, receiptBlock: r.blockNumber, blockHash: r.blockHash, gasUsed: r.gasUsed,
      transaction: { from: tx.from, to: tx.to, data: tx.input, value: tx.value },
      checks: [{ name: "receipt-success", passed: r.status === "success" },
        { name: "canonical-block", passed: same(block.hash, r.blockHash) },
        { name: "historical-source-verification", passed: false }], historicalSourceProblem: problem, next: problem.next };
  }
  const checks = [],
    check = (name, passed) => checks.push({ name, passed: Boolean(passed) });
  check("receipt-success", r.status === "success");
  check("canonical-block", same(block.hash, r.blockHash));
  check("confirmations", confirmations >= BigInt(input.confirmations || 1));
  check("known-contract-and-call", key && call);
  // Queued requests and native-market entries may carry BNB; operation effects check the payment.
  check(
    "zero-native-value",
    (key && QUEUED_CONTRACT[call?.functionName] === key)
      || (key === "market" && call?.functionName === "buy" && same(call.args[1], zeroAddress))
      || (key === "market" && call?.functionName === "buyBatch" && same(call.args[0], zeroAddress))
      || (key === "market" && call?.functionName === "buyCel")
      ? true
      : tx.value === 0n,
  );
  if (input.expected)
    for (const field of ["from", "to", "data", "value"])
      check(
        `matches-${field}`,
        same(input.expected[field], field === "data" ? tx.input : tx[field]),
      );
  const has = (
    contract,
    name,
    predicate = () => true,
    at = ctx.addresses[contract],
  ) =>
    events.some(
      (e) =>
        e.contract === contract &&
        (!at || same(e.address, at)) &&
        e.eventName === name &&
        predicate(e.args),
    );
  const find = (contract, name, predicate = () => true) =>
    events.find(
      (e) =>
        e.contract === contract && e.eventName === name && predicate(e.args),
    )?.args;
  const eq = same;
  const transfer = (asset, from, to, amount) =>
    BigInt(amount) === 0n || has(asset, "Transfer", (e) => eq(e.from, from) && eq(e.to, to) && eq(e.value, amount));
  // Market batches provide one sale segment at a time. Gateway spends the allowance
  // but CEL moves directly to the recipient, including Treasury for draw credits.
  const gatewayCeleryPayment = (collector, payer, amount, section = events, recipient = collector) => {
    const value = BigInt(amount);
    if (value === 0n) return true;
    const routed = section.filter((e) => e.contract === "gateway" && e.eventName === "CeleryPaymentRouted" &&
      eq(e.args.collector, collector) && eq(e.args.payer, payer));
    if (routed.length !== 1 || !eq(routed[0].args.amount, value)) return false;
    const transfers = section.filter(e => e.contract === "celery" && e.eventName === "Transfer");
    if (transfers.some(e => eq(e.args.from, ctx.addresses.gateway) || eq(e.args.to, ctx.addresses.gateway))) return false;
    const paid = transfers.filter(e => eq(e.args.from, payer));
    return paid.length === 1 && eq(paid[0].args.to, recipient) && eq(paid[0].args.value, value) &&
      section.indexOf(paid[0]) < section.indexOf(routed[0]);
  };
  const gatewayNativePayment = (source, payer, id, amount, section = events) => {
    if (BigInt(amount) === 0n) return true;
    return section.filter((e) => e.contract === "gateway" && e.eventName === "NativePaymentRouted" &&
      eq(e.args.source, source) && eq(e.args.payer, payer) && eq(e.args.id, id) && eq(e.args.amount, amount)).length === 1;
  };
  const nftTransfer = (id, from, to) =>
    has(
      "nft",
      "Transfer",
      (e) => eq(e.tokenId, id) && eq(e.from, from) && eq(e.to, to),
    );
  // "native" is BNB, keyed as address(0) in Treasury accounting; it moves as msg.value, not as an ERC20 Transfer.
  const assetAddress = (asset) =>
    asset === "native" ? zeroAddress : ctx.addresses[asset];
  const escrow = (module, id, buyer, asset, amount) =>
    has(
      "treasury",
      "FeeEscrowed",
      (e) =>
        eq(e.collector, ctx.addresses[module]) &&
        eq(e.id, id) &&
        eq(e.payer, buyer) &&
        eq(e.asset, assetAddress(asset)) &&
        eq(e.amount, amount),
    ) &&
    (asset === "native"
      ? BigInt(tx.value) >= BigInt(amount) && gatewayNativePayment(0, buyer, id, amount)
      : gatewayCeleryPayment(ctx.addresses.treasury, buyer, amount));
  const feeDistributions = [];
  const nativeVaultPayments = [];
  const policyReads = new Map();
  const feeContext = { ...ctx, read: (key, name, args, at, blockNumber) => {
    if (key !== "gateway" || name !== "feePolicyAt") return ctx.read(key, name, args, at, blockNumber);
    const cacheKey = `${args[0]}:${args[1]}:${blockNumber}`;
    if (!policyReads.has(cacheKey)) policyReads.set(cacheKey, ctx.read(key, name, args, at, blockNumber));
    return policyReads.get(cacheKey);
  } };
  const routed = async (module, id, amount, expectedVersion, section = events) => {
    const result = await verifyRoutedFee(feeContext, section, { module, id, amount, expectedVersion }, r.blockNumber);
    feeDistributions.push(result);
    return result;
  };
  const paidToVault = (module, id, amount, section) => {
    const result = verifyNativeVaultFee(ctx, section, { module, id, amount });
    nativeVaultPayments.push(result);
    return result.verified;
  };
  // Native transfers do not emit ERC20 events. The market emits Sale or Filled only after
  // successful payment or recording a Treasury claim; verify the latter whenever it is deferred.
  const nativeDelivered = (recipient, amount, segment = events) => {
    const matching = (contract, name) => segment.filter((entry) => entry.contract === contract && entry.eventName === name &&
      (contract !== "market" || same(entry.address, ctx.addresses.market)) &&
      eq(entry.args.recipient, recipient) && eq(entry.args.amount, amount)).length;
    // Treasury logs its credit before Market reports a deferred payout. A
    // direct BNB transfer emits neither event; either both records exist or none do.
    const deferred = matching("market", "NativePaymentDeferred");
    const credited = matching("treasury", "MarketNativeDeferred");
    return deferred <= 1 && credited === deferred;
  };
  const sale = async (id, buyer, asset, price, order) => {
    const sales = events.filter((record) => {
      const e = record.args;
      return record.contract === "market" && record.eventName === "Sale" && eq(e.tokenId, id) &&
        eq(e.buyer, buyer) && eq(e.asset, asset) && eq(e.price, price) && eq(e.seller, order.seller);
    });
    if (sales.length !== 1) return false;
    const e = sales[0].args;
    const fees = find("market", "SaleFees", (f) => eq(f.tokenId, id) && eq(f.seller, e.seller) && eq(f.buyer, buyer));
    if (!fees || !eq(e.fee, BigInt(fees.sellerFee) + BigInt(fees.buyerFee)) ||
        BigInt(fees.sellerFee) > BigInt(order.maxFee)) return false;
    const wheelEvent = find("market", "MarketWheelFee", (w) => eq(w.tokenId, id));
    const saleIndex = events.indexOf(sales[0]);
    let previousSale = saleIndex - 1;
    while (previousSale >= 0 && !(events[previousSale].contract === "market" && events[previousSale].eventName === "Sale")) previousSale--;
    const segment = events.slice(previousSale + 1, saleIndex);
    let feeValid;
    if (BigInt(e.fee) === 0n) feeValid = !!wheelEvent && eq(wheelEvent.wheelShareBps, 0) && eq(wheelEvent.amount, 0);
    else if (same(asset, zeroAddress)) {
      feeValid = paidToVault("market", id, e.fee, segment) && !!wheelEvent && eq(wheelEvent.wheelShareBps, 0) && eq(wheelEvent.amount, 0);
    }
    else {
      const split = await routed("market", id, e.fee, order.version, segment);
      feeValid = !!order.version && split.verified && !!wheelEvent && eq(wheelEvent.wheelShareBps, split.wheelBps) && eq(wheelEvent.amount, split.wheelAmount);
    }
    const principalValid = same(asset, zeroAddress)
        ? gatewayNativePayment(1, buyer, id, BigInt(price) + BigInt(fees.buyerFee), segment)
        : gatewayCeleryPayment(ctx.addresses.market, buyer, BigInt(price) + BigInt(fees.buyerFee), segment);
    return (
      BigInt(fees.sellerFee) < BigInt(price) && BigInt(fees.buyerFee) < BigInt(price) &&
      nftTransfer(id, e.seller, buyer) &&
      feeValid && principalValid &&
      (same(asset, zeroAddress) ? nativeDelivered(e.seller, BigInt(price) - BigInt(fees.sellerFee), segment) :
        segment.filter((record) => record.contract === assetKey(ctx, asset) && record.eventName === "Transfer" &&
          eq(record.args.from, ctx.addresses.market) && eq(record.args.to, e.seller) && eq(record.args.value, BigInt(price) - BigInt(fees.sellerFee))).length === 1)
    );
  };
  // A successful purchase deletes its listing and fee snapshot. Read the prior
  // block and bind it to the exact listing nonce/revision supplied by the buyer.
  // If the listing was created or replaced in this same block, do not claim that
  // a block-level RPC read proved its snapshot.
  const listingSnapshot = async (id, asset, price, revision, nonce) => {
    try {
      const at = r.blockNumber - 1n;
      const [raw, maxFee, version] = await Promise.all([
        ctx.read("market", "listings", [id], ctx.addresses.market, at),
        ctx.read("market", "listingMaxSellerFee", [id], ctx.addresses.market, at),
        ctx.read("market", "listingFeePolicyVersion", [id], ctx.addresses.market, at),
      ]);
      const l = listing(raw);
      if (!eq(l.asset, asset) || !eq(l.price, price) || !eq(l.nftRevision, revision) || !eq(l.orderNonce, nonce)) return null;
      if (same(asset, zeroAddress) && !eq(version, 0)) return null;
      return { seller: l.seller, maxFee, version };
    } catch (e) { if (historicalStateUnavailable(e)) throw e; return null; }
  };
  const wheelPayoutAccounting = (req, paid, terms, wheelAmount) => {
    // Recover the pre-settlement pool from the event, including the retained fee.
    const netStake = BigInt(req.stake) - BigInt(paid.fee) + BigInt(wheelAmount);
    const poolBefore = BigInt(paid.pool) + BigInt(paid.payout) - netStake;
    const target = BigInt(terms[0]), gamma = BigInt(terms[4]);
    if (poolBefore < 0n || target === 0n) return { verified: false };
    const factor = poolBefore < target ? poolBefore * WAD / target : WAD;
    const uncapped = BigInt(req.stake) * BigInt(paid.mult100) * factor / (100n * WAD);
    const cap = poolBefore * gamma / 10000n, expectedPayout = uncapped < cap ? uncapped : cap;
    return { verified: eq(poolBefore + netStake - expectedPayout, paid.pool) && eq(expectedPayout, paid.payout),
      poolBefore, expectedPayout };
  };
  const wheelConfigs = new Map();
  const wheelConfigAt = (version) => {
    const key = String(version);
    if (!wheelConfigs.has(key)) wheelConfigs.set(key, Promise.all([
      ctx.read("wheel", "wheelTermsAt", [version], ctx.addresses.wheel, r.blockNumber),
      ctx.read("wheel", "tableAt", [version], ctx.addresses.wheel, r.blockNumber),
    ]));
    return wheelConfigs.get(key);
  };
  // Use the source bound at the receipt, including records made before a settlement retry.
  const matchesRecordedSeed = async (module, id, requestSeed) => {
    const [[consumer, target], seed] = await Promise.all([
      ctx.read("random", "futureRequests", [id], receiptRandom, r.blockNumber),
      ctx.read("random", "seedOf", [id], receiptRandom, r.blockNumber),
    ]);
    return eq(consumer, ctx.addresses[module]) && BigInt(target) > 0n && BigInt(target) < r.blockNumber &&
      BigInt(seed) > 0n && eq(seed, requestSeed);
  };
  const settlementChecks = async (module, id, requestSeed, businessVerified) => {
    try {
      const seedVerified = await matchesRecordedSeed(module, id, requestSeed);
      return { businessVerified, seedVerified, verified: businessVerified && seedVerified };
    } catch (error) {
      return { businessVerified, seedVerified: false, verified: false, reason: queueFailureReason(error) };
    }
  };
  const verifyWheelSettlement = async (id, req, completion) => {
    const spinEvents = events.filter((e) => e.contract === "wheel" && e.eventName === "SpinSettled" && eq(e.args.requestId, id));
    if (spinEvents.length !== 1) return { verified: false };
    const paidEvent = spinEvents[0], paid = paidEvent.args;
    const [configVersion, feeVersion] = await Promise.all([
      ctx.read("wheel", "requestConfigVersion", [id], ctx.addresses.wheel, r.blockNumber),
      ctx.read("wheel", "requestFeePolicyVersion", [id], ctx.addresses.wheel, r.blockNumber),
    ]);
    const [terms, table] = await wheelConfigAt(configVersion);
    const values = [...table[0]], cumulative = [...table[1]];
    const roll = BigInt(req.seed) % PPB;
    const hit = cumulative.findIndex((value) => roll < BigInt(value));
    if (!values.length || values.length > 32 || values.length !== cumulative.length || hit < 0 ||
      BigInt(cumulative.at(-1)) !== PPB || cumulative.some((value, i) => BigInt(value) <= (i ? BigInt(cumulative[i - 1]) : 0n)))
      return { verified: false };
    const fee = (BigInt(req.stake) * BigInt(terms[3]) + 9999n) / 10000n;
    const split = await routed("wheel", id, fee, feeVersion);
    if (!split.verified) return { verified: false, split, configVersion, feeVersion };
    const accounting = wheelPayoutAccounting(req, paid, terms, split.wheelAmount);
    // Payout precedes this spin's distribution. No CEL moves between distribution and settlement.
    const distributionIndex = events.findIndex((e) => e.contract === "gateway" && e.eventName === "FeeDistributed" &&
      eq(e.args.source, 5) && eq(e.args.collector, ctx.addresses.wheel) && eq(e.args.id, id));
    const paidIndex = events.indexOf(paidEvent);
    let previous = distributionIndex - 1;
    while (previous >= 0 && !(events[previous].contract === "gateway" && events[previous].eventName === "FeeDistributed")) previous--;
    const before = events.slice(previous + 1, distributionIndex), after = events.slice(distributionIndex + 1, paidIndex);
    const out = before.filter((e) => e.contract === "celery" && e.eventName === "Transfer" && eq(e.args.from, ctx.addresses.wheel));
    const payouts = BigInt(paid.payout) > 0n ? 1 : 0;
    const feeTransfers = fee > split.wheelAmount ? 1 : 0;
    const payoutValid = out.length === payouts + feeTransfers &&
      (!payouts || (eq(out[0].args.to, req.buyer) && eq(out[0].args.value, paid.payout))) &&
      (!feeTransfers || eq(out[payouts].args.to, ctx.addresses.treasury));
    const businessVerified = distributionIndex >= 0 && paidIndex > distributionIndex &&
      (!completion || paidIndex < events.indexOf(completion)) &&
      !after.some((e) => (e.contract === "gateway" && e.eventName === "FeeDistributed") ||
        (e.contract === "celery" && e.eventName === "Transfer")) &&
      Number(req.status) === 3 && eq(paid.buyer, req.buyer) && eq(paid.stake, req.stake) &&
      eq(paid.mult100, req.mult100) && eq(paid.mult100, values[hit]) && eq(paid.payout, req.payout) &&
      eq(paid.fee, fee) && eq(paid.burned, split.burned) && accounting.verified &&
      payoutValid;
    const checks = await settlementChecks("wheel", id, req.seed, businessVerified);
    return { ...checks, configVersion, feePolicyVersion: feeVersion, fee: split, accounting };
  };
  // Direct and queued reforge settlements share the same event, fee and NFT checks.
  // A queue batch supplies only the events for this job, never another job's logs.
  const verifyReforgeFinish = async (id, req, section = events, queued = false) => {
    const matching = (contract, name, predicate = () => true) => section.filter((e) =>
      e.contract === contract && e.eventName === name && predicate(e.args));
    const has = (contract, name, predicate) => matching(contract, name, predicate).length > 0;
    const find = (contract, name, predicate) => matching(contract, name, predicate)[0]?.args;
    let effects =
      has("reforge", "ReforgeFinished", (e) => eq(e.requestId, id) && eq(e.tokenId, req.tokenId) && eq(e.buyer, req.buyer)) &&
      has("attributes", "ReforgeFinished", (e) =>
        eq(e.tokenId, req.tokenId) && eq(e.lockKey, req.lockKey) && eq(e.revision, BigInt(req.lockedRevision) + 1n) &&
        Number(e.used) >= 1 && Number(e.used) <= 255) &&
      (await routed("reforge", id, req.fee, req.feePolicyVersion, section)).verified;
    let before, token;
    if (effects) {
      token = await ctx.read(
        "nft",
        "getToken",
        [req.tokenId],
        ctx.addresses.nft,
        r.blockNumber,
      );
      before = await ctx.read("nft", "getToken", [req.tokenId], ctx.addresses.nft, r.blockNumber - 1n);
      {
        const mask = Number(req.mask);
        const e = find("attributes", "ReforgeFinished", (x) => eq(x.tokenId, req.tokenId) && eq(x.lockKey, req.lockKey));
        const geneEvent = find("attributes", "GenesReforged", (x) => eq(x.tokenId, req.tokenId) && eq(x.lockKey, req.lockKey));
        let oldGenes, newGenes, oldBattle, newBattle;
        try {
          oldGenes = decodeGenes(req.beforeGenes); newGenes = decodeGenes(token.traits.genes);
          oldBattle = tokenBattleStats(before); newBattle = tokenBattleStats(token);
        } catch {}
        const geneChanged = (mask & 0x78) !== 0x78;
        effects = Boolean(oldGenes && newGenes && e && oldBattle && newBattle && newGenes.P === oldGenes.P &&
          oldBattle.attack + oldBattle.defense + oldBattle.speed === newBattle.attack + newBattle.defense + newBattle.speed &&
          (!(mask & 8) || newBattle.attack === oldBattle.attack) && (!(mask & 16) || newBattle.defense === oldBattle.defense) &&
          (!(mask & 32) || newBattle.speed === oldBattle.speed) && (!(mask & 64) || newGenes.element === oldGenes.element) &&
          (geneChanged ? geneEvent && eq(geneEvent.oldGenes, req.beforeGenes) && eq(geneEvent.newGenes, token.traits.genes) &&
            eq(geneEvent.used, e.used) && eq(geneEvent.revision, e.revision) : !geneEvent) &&
          json(oldBattle.multipliersBps) === json(newBattle.multipliersBps) && ["quality", "position", "capacity", "setTier", "roundId", "baseValue"].every(f => eq(before.traits[f], token.traits[f])) &&
          token.traits.affixes.slice(0, Number(token.traits.capacity)).every((word, index) => mask & (1 << index)
            ? ["kind", "quality", "bps", "absolute"].every(field => word[field] === req.beforeAffixes[index][field])
            : !req.positiveOnly || Number(word.bps) >= 0) &&
          Number(token.rerollsUsed) === Number(before.rerollsUsed) + 1 && Number(e.used) === Number(token.rerollsUsed) &&
          Number(token.genesChangedAt) === Number(geneChanged ? block.timestamp : before.genesChangedAt) &&
          !token.locked && !token.reforgeLocked && !token.externalLocked && eq(token.owner, req.buyer) &&
          BigInt(token.revision) === BigInt(req.lockedRevision) + 1n);
      }
    }
    if (queued && effects) {
      // Reads at block boundaries cannot distinguish intermediate states in the
      // same block. Require the request's exact lock before, and its exact final
      // revision after, otherwise report the batch as unverified.
      const finishName = "ReforgeFinished";
      const finishes = matching("reforge", "ReforgeFinished", (e) => eq(e.requestId, id));
      const nftFinishes = matching("attributes", finishName, (e) => eq(e.tokenId, req.tokenId) && eq(e.lockKey, req.lockKey));
      const genesEvents = matching("attributes", "GenesReforged", (e) => eq(e.tokenId, req.tokenId) && eq(e.lockKey, req.lockKey));
      const expectedGenesEvents = (Number(req.mask) & 0x78) !== 0x78 ? 1 : 0;
      const unchanged = ["quality", "position", "capacity", "setTier", "roundId", "baseValue"];
      effects = Number(req.status) === 3 && await matchesRecordedSeed("reforge", id, req.seed) &&
        finishes.length === 1 && nftFinishes.length === 1 && genesEvents.length === expectedGenesEvents &&
        before.locked && !before.upgradeLocked && !before.externalLocked &&
        before.reforgeLocked && eq(before.owner, req.buyer) &&
        eq(before.lockBeneficiary, req.buyer) && eq(before.lockKey, req.lockKey) &&
        eq(before.protectionMask, req.mask) && eq(before.revision, req.lockedRevision) &&
        json(before.traits.affixes) === json(req.beforeAffixes) &&
        eq(before.traits.genes, req.beforeGenes) &&
        !token.locked && !token.upgradeLocked && !token.reforgeLocked && !token.externalLocked &&
        eq(token.lockKey, zeroHash) && eq(token.lockBeneficiary, zeroAddress) && eq(token.owner, req.buyer) &&
        BigInt(token.revision) === BigInt(req.lockedRevision) + 1n &&
        Number(token.rerollsUsed) === Number(before.rerollsUsed) + 1 &&
        Number(nftFinishes[0].args.used) === Number(token.rerollsUsed) &&
        unchanged.every((f) => eq(before.traits[f], token.traits[f])) &&
        ["attackMultiplierBps", "defenseMultiplierBps", "speedMultiplierBps", "tierChangedAt"].every((f) => eq(before[f], token[f]));
    }
    return Boolean(effects);
  };
  // Apply the existing direct finish checks to exactly one general-queue job.
  // The virtual transaction only selects the verifier internally; the outer
  // receipt still verifies and reports the actual triggerBatch transaction.
  const verifyQueuedGame = async (job, section, claimAssets) => {
    const id = job.args.requestId, isFusion = eq(job.args.consumer, ctx.addresses.fusion);
    const ends = section.filter((e) => e.contract === (isFusion ? "fusion" : "upgrade") &&
      (isFusion ? e.eventName === "FusionRandomSettled" : ["UpgradeFinished", "TierUpgradeFinished"].includes(e.eventName)));
    if (ends.length !== 1 || !eq(ends[0].args.requestId, id)) return { kind: isFusion ? "fusion" : "upgrade", requestId: id, verified: false };
    const kind = isFusion ? "fusion" : ends[0].eventName === "TierUpgradeFinished" ? "tierUpgrade" : "upgrade";
    const module = isFusion ? "fusion" : "upgrade";
    const method = kind === "fusion" ? "finishMerge" : kind === "tierUpgrade" ? "finishTierUpgrade" : "finishUpgrade";
    const req = await receiptRequest(kind, id, section);
    const ids = req.tokenIds, wanted = kind === "fusion" ? 8 : 3;
    if (Number(req.status) !== 3 || BigInt(req.seed) <= 0n || !Array.isArray(ids) || ids.length !== wanted ||
      new Set(ids.map(String)).size !== wanted || !Array.isArray(req.lockKeys) || req.lockKeys.length !== wanted ||
      !Array.isArray(req.lockedRevisions) || req.lockedRevisions.length !== wanted) return { kind, requestId: id, verified: false };
    const assets = kind === "upgrade" ? [...ids, req.outputTokenId] : ids;
    if (new Set(assets.map(String)).size !== assets.length || !claimAssets(assets)) return { kind, requestId: id, verified: false };
    if (!await matchesRecordedSeed(module, id, req.seed))
      return { kind, requestId: id, verified: false };
    const end = section.indexOf(ends[0]);
    const exact = (contract, name, predicate) => section.filter((e) => e.contract === contract && e.eventName === name && predicate(e.args));
    const beforeEnd = (xs) => xs.length === 1 && section.indexOf(xs[0]) < end;
    const positions = new Set();
    let fusionQuality;
    for (let i = 0; i < ids.length; i++) {
      // A saved lock must exist before the settlement block. Reading both block
      // boundaries deliberately fails closed on missing history or later changes.
      const prior = await ctx.read("nft", "getToken", [ids[i]], ctx.addresses.nft, r.blockNumber - 1n);
      const after = await ctx.read("nft", "getToken", [ids[i]], ctx.addresses.nft, r.blockNumber);
      if (!prior.everMinted || !prior.locked || Boolean(prior.upgradeLocked) !== (kind !== "fusion") ||
        prior.externalLocked || prior.reforgeLocked || Number(prior.protectionMask) !== 0 || !eq(prior.owner, req.buyer) ||
        !eq(prior.lockBeneficiary, req.buyer) || !eq(prior.lockKey, req.lockKeys[i]) || !eq(prior.revision, req.lockedRevisions[i]))
        return { kind, requestId: id, verified: false };
      if (kind === "fusion") {
        if (i && Number(prior.traits.quality) !== fusionQuality) return { kind, requestId: id, verified: false };
        if (positions.has(Number(prior.traits.position)) || Number(prior.traits.position) >= 8) return { kind, requestId: id, verified: false };
        if (i === 0) fusionQuality = Number(prior.traits.quality);
        positions.add(Number(prior.traits.position));
      } else if (Number(prior.traits.quality) !== Number(kind === "tierUpgrade" ? req.quality : req.sourceQuality) ||
        (kind === "upgrade" && Number(prior.traits.position) !== Number(req.position)) ||
        (kind === "tierUpgrade" && Number(prior.traits.setTier) !== Number(req.sourceTier))) return { kind, requestId: id, verified: false };
      if (kind === "tierUpgrade" && i === 0) {
        if (!eq(after.owner, req.buyer) || after.locked || after.upgradeLocked ||
          exact("nft", "Transfer", (e) => eq(e.tokenId, ids[i])).length !== 0) return { kind, requestId: id, verified: false };
      } else {
        const consumed = exact("nft", "GameplayLockConsumed", (e) =>
          eq(e.tokenId, ids[i]) && eq(e.lockKey, req.lockKeys[i]) && eq(e.beneficiary, req.buyer) && eq(e.locker, ctx.addresses[module]));
        const transfers = exact("nft", "Transfer", (e) => eq(e.tokenId, ids[i]));
        if (!eq(after.owner, zeroAddress) || after.locked || !beforeEnd(consumed) || !beforeEnd(transfers) ||
          !eq(transfers[0].args.from, req.buyer) || !eq(transfers[0].args.to, zeroAddress) ||
          section.indexOf(transfers[0]) >= section.indexOf(consumed[0])) return { kind, requestId: id, verified: false };
      }
    }
    if (kind === "fusion" && positions.size !== 8) return { kind, requestId: id, verified: false };
    if (kind === "upgrade") {
      const out = await ctx.read("nft", "getToken", [req.outputTokenId], ctx.addresses.nft, r.blockNumber);
      const transfer = exact("nft", "Transfer", (e) => eq(e.tokenId, req.outputTokenId));
      const minted = exact("nft", "TraitsMinted", (e) => eq(e.tokenId, req.outputTokenId));
      if (!eq(out.owner, req.buyer) || !beforeEnd(transfer) || !beforeEnd(minted) || !eq(transfer[0].args.from, zeroAddress) ||
        !eq(transfer[0].args.to, req.buyer) || !eq(minted[0].args.buyer, req.buyer) ||
        !eq(minted[0].args.roundId, req.roundId) || section.indexOf(transfer[0]) >= section.indexOf(minted[0]))
        return { kind, requestId: id, verified: false };
    }
    const settlementEvents = section.filter((e) =>
      (e.contract === "gateway" && e.eventName === "FeeDistributed" && eq(e.args.id, id)) ||
      (e.contract === "treasury" && ["FeeReleased", "FeeSettled", "DirectGameFeeRecorded"].includes(e.eventName) && eq(e.args.id, id)) ||
      (kind === "fusion" && e.contract === "fusion" && e.eventName === "FusionFeeCharged" && eq(e.args.requestId, id)) ||
      (kind === "tierUpgrade" && e.contract === "attributes" && ["TierUpgradeApplied", "BattleGrowthApplied"].includes(e.eventName) && eq(e.args.tokenId, ids[0])));
    if (settlementEvents.some((e) => section.indexOf(e) >= end)) return { kind, requestId: id, verified: false };
    if (kind === "fusion") {
      const merged = exact("fusion", "Merged", (e) => eq(e.account, req.buyer) && e.tokenIds.every((v, i) => eq(v, ids[i])));
      if (!beforeEnd(merged))
        return { kind, requestId: id, verified: false };
    }
    // Require actual source logs to be inside this job, not another job's slice.
    const rawLogs = section.map((e) => rawEvent.get(e));
    if (rawLogs.some((log) => !log)) return { kind, requestId: id, verified: false };
    const directTx = { ...tx, to: ctx.addresses[module], value: 0n,
      input: encodeFunctionData({ abi: ctx.abis[module], functionName: method, args: [id] }) };
    const directCtx = { ...ctx, client: { ...ctx.client,
      getTransactionReceipt: async () => ({ ...r, logs: rawLogs }), getTransaction: async () => directTx } };
    const direct = await receipt(directCtx, { hash: input.hash, confirmations: input.confirmations });
    for (const fee of direct.feeDistributions ?? []) feeDistributions.push(fee);
    if (direct.historicalStateProblem) {
      historicalStateProblem ??= direct.historicalStateProblem;
      return { kind, requestId: id, buyer: req.buyer, verified: false, reason: historicalStateProblem.code };
    }
    const details = kind === "fusion" ? direct.fusionSettlement : kind === "tierUpgrade" ? direct.tierUpgradeSettlement : direct.upgradeSettlement;
    return { kind, requestId: id, buyer: req.buyer, tokenIds: ids,
      ...(kind === "upgrade" ? { outputTokenId: req.outputTokenId } : {}),
      ...(kind === "tierUpgrade" ? { succeeded: Boolean(req.succeeded) } : {}),
      ...(details ? { details } : {}), ...(!direct.verified ? { reason: queueFailureReason() } : {}), verified: direct.verified };
  };

  const fn = call?.functionName,
    a = call?.args || [];
  let effects = false;
  let drawSettlement, queueSettlement;
  let fusionSettlement;
  let inviteRegistration;
  let upgradeSettlement;
  let tierUpgradeSettlement;
  let wheelResult;
  let nativeClaim;
  let historicalStateProblem;
  const queueFailureReason = (error) => {
    if (!historicalStateUnavailable(error)) return "Historical settlement evidence is unavailable or inconsistent.";
    historicalStateProblem ??= historicalReceiptProblem(r.blockNumber);
    return historicalStateProblem.code;
  };
  try {
  if (r.status === "success") {
    if (key === "arena" || key === "season")
      effects = await arenaReceipt(ctx, { key, fn, a, tx, r, block, events, has, find, transfer });
    // The player build omits ownership acceptance from its operation catalog.
    if (key === "coreUpgradeManager" && fn === "acceptOwnership" && OPERATIONS[fn])
      effects = has(
        key,
        "OwnershipTransferred",
        (e) => eq(e.newOwner, tx.from) && !eq(e.previousOwner, zeroAddress),
      );
    if (fn === "approve" && ["celery", "nft"].includes(key))
      effects = has(
        key,
        "Approval",
        (e) =>
          eq(e.owner, tx.from) &&
          eq(e.spender ?? e.approved, a[0]) &&
          eq(e.value ?? e.tokenId, a[1]),
      );
    if (key === "nft" && fn === "setExternalLockApproval")
      effects = has("nft", "ExternalLockApproval", (e) => eq(e.owner, tx.from) && eq(e.operator, a[0]) && e.approved === a[1])
        && (await ctx.read("nft", "externalLockApprovals", [tx.from, a[0]], ctx.addresses.nft, r.blockNumber)) === a[1];
    if (key === "nft" && fn === "forceReleaseExternalLock") {
      const before = struct(await ctx.read("nft", "externalLockOf", [a[0]], ctx.addresses.nft, r.blockNumber - 1n), ["locked", "lockKey", "revision", "locker"]);
      const after = struct(await ctx.read("nft", "externalLockOf", [a[0]], ctx.addresses.nft, r.blockNumber), ["locked", "lockKey", "revision", "locker"]);
      effects = before.locked && !after.locked && has("nft", "ExternalLockForceReleased", (e) =>
        eq(e.tokenId, a[0]) && eq(e.lockKey, before.lockKey) && eq(e.by, tx.from) && BigInt(e.revision) === BigInt(before.revision) + 1n);
    }
    if (key === "mint") {
      if (fn === "claimTasks") {
        const ids = Array.isArray(a[1]) ? a[1].map(Number) : [];
        const claims = events.filter((entry) => entry.contract === "mint" && entry.eventName === "TaskClaimed");
        effects = ids.length > 0 && ids.every((id) => Number.isInteger(id) && id >= 0 && id <= 0xffffffff && (id < 7 || !!ctx.tasks)) &&
          new Set(ids).size === ids.length && BigInt(a[0]) === BigInt(block.timestamp) / 86400n && claims.length === ids.length &&
          ids.every((id) => claims.filter(({ args: e }) => eq(e.buyer, tx.from) && eq(e.day, a[0]) && eq(e.task, id)).length === 1);
        for (const id of [39, 40, 41]) {
          if (!effects) break;
          if (!ids.includes(id)) continue;
          try {
            const status = struct(await ctx.read("tasks", "taskStatus", [tx.from, a[0], id], ctx.tasks, r.blockNumber), ["claimed", "eligible"]);
            effects = status.claimed === true;
          } catch { effects = false; }
        }
      }
      if (fn === "buyDrawCredits") {
        const purchase = find("mint", "DrawCreditsPurchased", (e) => eq(e.buyer, tx.from) && eq(e.day, a[1])
          && eq(e.quantity, a[0]) && BigInt(e.celeryFee) <= BigInt(a[2]));
        if (purchase && ctx.tasks) {
          const split = await routed("tasks", 0n, purchase.celeryFee);
          effects = split.verified && gatewayCeleryPayment(ctx.tasks, tx.from, purchase.celeryFee, events, ctx.addresses.treasury);
        }
      }
      if (fn === "requestMint") {
        const e = find(
          "mint",
          "MintRequested",
          (e) =>
            eq(e.buyer, tx.from) &&
            eq(e.roundId, a[0]) &&
            eq(e.quantity, a[1]) &&
            eq(e.day, a[2]) &&
            eq(e.roundVersion, a[3]) &&
            BigInt(e.fee) <= BigInt(a[6]),
        );
        const fees =
          e &&
          find(
            "mint",
            "MintPayment",
            (f) =>
              eq(f.requestId, e.requestId) &&
              eq(f.bnbFee, e.fee),
          );
        const committed = e && find("mint", "DrawCreditsCommitted", (x) => eq(x.requestId, e.requestId));
        const paidCredits = committed ? Number(committed.quantity) : 0;
        const rewardDraws = e && fees ? Number(a[1]) - popcount(e.slotMask) - popcount(fees.extraMask) - paidCredits : -1;
        const freeStandard = e && has("mint", "FreeStandardMintUsed", (x) =>
          eq(x.requestId, e.requestId) && eq(x.buyer, tx.from) && eq(x.day, e.day));
        effects =
          e &&
          fees &&
          Number(e.slotMask) >= 0 && Number(e.slotMask) < (1 << 12) &&
          Number(fees.extraMask) >= 0 && Number(fees.extraMask) < (1 << 8) &&
          paidCredits <= Number(a[5]) && Number(a[5]) <= Number(a[1]) &&
          (rewardDraws === 0 || (rewardDraws === 1 && freeStandard)) &&
          (BigInt(e.fee) === 0n ||
            escrow("mint", e.requestId, tx.from, "native", e.fee));
        if (effects) {
          const req = await ctx.read("mint", "getRequest", [e.requestId], ctx.addresses.mint, r.blockNumber);
          const standard = !freeStandard || Number((await ctx.read("mint", "getRound", [e.roundId], ctx.addresses.mint, r.blockNumber)).packTier) === 0;
          const [consumer, target] = await ctx.read("random", "futureRequests", [e.requestId], receiptRandom, r.blockNumber);
          const job = await ctx.read("settlementQueue", "job", [e.requestId], receiptQueue, r.blockNumber);
          effects = standard && queuedDrawRegistrationMatches({ request: req, job, consumer, target, requestId: e.requestId,
            buyer: tx.from, mint: ctx.addresses.mint, quantity: a[1], receiptBlock: r.blockNumber }) &&
            !events.some((x) => x.contract === "mint" && x.eventName === "Minted" && eq(x.args.requestId, e.requestId));
          drawSettlement = { operation: "draw", requestId: e.requestId, quantity: a[1], rewardDrawsUsed: rewardDraws,
            automaticWaiverUsed: freeStandard && rewardDraws === 0,
            targetBlock: target, note: effects ? "Draw verified; queued for automatic minting" : "Draw registration did not match the reviewed request." };
        }
      }
      if (fn === "createRound") {
        const e = find("mint", "RoundCreated", (e) => Number(e.version) === 1);
        if (e) {
          const round = await ctx.read("mint", "getRound", [Number(e.roundId)], ctx.addresses.mint, r.blockNumber);
          effects = eq(round.start, a[0]) && eq(round.end, a[1]) && eq(round.supply, a[2]) && eq(round.walletLimit, a[3])
            && round.qualityWeights.every((w, i) => eq(w, a[4][i])) && Number(round.packTier) === Number(a[5] ?? 0);
        }
      }
      if (fn === "updateRound")
        effects = has(
          "mint",
          "RoundUpdated",
          (e) => eq(e.roundId, a[0]) && Number(e.version) > 1,
        );
      if (fn === "setRoundEnd")
        effects = has("mint", "RoundEndUpdated", (e) => eq(e.roundId, a[0]) && eq(e.end, a[1]));
      if (fn === "setRoundPaused")
        effects = has(
          "mint",
          "RoundPaused",
          (e) => eq(e.roundId, a[0]) && e.paused === a[1],
        );
    }
    if (key === "reforge") {
      if (fn === "requestUnifiedReforge") {
        const storedMask = Number(a[1]);
        const e = find(
          "reforge",
          "ReforgeRequested",
          (e) =>
            eq(e.buyer, tx.from) &&
            eq(e.tokenId, a[0]) &&
            eq(e.mask, storedMask) &&
            eq(e.lockedRevision, BigInt(a[2]) + 1n) &&
            BigInt(e.fee) <= BigInt(a[3]),
        );
        const req =
          e &&
          (await receiptRequest("reforge", e.requestId));
        effects =
          e &&
          BigInt(req.beforeGenes) === BigInt((await ctx.read("nft", "getToken", [a[0]], ctx.addresses.nft, r.blockNumber - 1n)).traits.genes) &&
          req.positiveOnly === a[4] &&
          eq(req.rulesVersion, a[5]) &&
          eq(req.buyer, tx.from) &&
          eq(req.tokenId, a[0]) &&
          eq(req.mask, storedMask) &&
          eq(req.fee, e.fee) &&
          eq(req.lockKey, e.lockKey) &&
          eq(req.lockedRevision, e.lockedRevision) &&
          has(
            "nft",
            "GameplayLockReserved",
            (n) =>
              eq(n.tokenId, a[0]) &&
              eq(n.lockKey, e.lockKey) &&
              eq(n.beneficiary, tx.from) &&
              eq(n.data, storedMask) && eq(n.locker, ctx.addresses.reforge) &&
              eq(n.revision, e.lockedRevision),
          ) &&
          escrow("reforge", e.requestId, tx.from, "celery", e.fee);
      }

    }
    if (
      key === "upgrade" &&
      ["requestUpgrade", "finishUpgrade"].includes(fn)
    ) {
      const eventName =
        fn === "requestUpgrade"
          ? "UpgradeRequested"
          : "UpgradeFinished";
      const e = find("upgrade", eventName, (e) =>
        fn === "requestUpgrade"
          ? eq(e.buyer, tx.from) &&
            e.tokenIds.every((id, i) => eq(id, a[0][i])) &&
            BigInt(e.fee) <= BigInt(a[2])
          : eq(e.requestId, a[0]),
      );
      if (e) {
        const req = await receiptRequest("upgrade", e.requestId);
        const fee = BigInt(req.fee);
        const sourceQuality = Number(req.sourceQuality);
        const rolled = [2, 3].includes(Number(req.status));
        const bonus = rolled && sourceQuality < 3 && BigInt(keccak256(encodeAbiParameters(
          [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
          [BigInt(req.seed), BigInt(e.requestId), 28n],
        ))) % 10000n < BigInt(req.bonusBps);
        const expectedQuality = sourceQuality + (bonus ? 2 : 1);
        const validRequest =
          req.tokenIds.length === 3 &&
          new Set(req.tokenIds.map(String)).size === 3 &&
          Number(req.sourceQuality) < 4 &&
          Number(req.targetQuality) === expectedQuality &&
          Number(req.position) < 8 &&
          eq(e.buyer, req.buyer);
        if (fn === "requestUpgrade") {
          effects =
            validRequest &&
            eq(a[3], sourceQuality < 3 ? req.bonusBps : 0) && eq(a[4], req.rulesVersion) &&
            eq(req.buyer, tx.from) &&
            eq(e.fee, req.fee) &&
            eq(e.sourceQuality, req.sourceQuality) &&
            Number(e.targetQuality) === sourceQuality + 1 &&
            eq(e.position, req.position) &&
            eq(e.roundId, req.roundId) &&
            req.tokenIds.every(
              (id, i) =>
                eq(id, a[0][i]) &&
                BigInt(req.lockedRevisions[i]) === BigInt(a[1][i]) + 1n &&
                has(
                  "nft",
                  "GameplayLockReserved",
                  (n) =>
                    eq(n.tokenId, id) &&
                    eq(n.lockKey, req.lockKeys[i]) &&
                    eq(n.beneficiary, req.buyer) &&
                    eq(n.locker, ctx.addresses.upgrade) && eq(n.data, 0) &&
                    eq(n.revision, req.lockedRevisions[i]),
                ),
            ) &&
            escrow("upgrade", e.requestId, req.buyer, "celery", req.fee) &&
            BigInt(
              await ctx.read(
                "treasury",
                "grossFee",
                [ctx.addresses.celery, 3],
                ctx.addresses.treasury,
                r.blockNumber,
              ),
            ) >= fee;
        } else if (fn === "finishUpgrade") {
          const token = await ctx.read(
            "nft",
            "getToken",
            [e.tokenId],
            ctx.addresses.nft,
            r.blockNumber,
          );
          const split = await routed("upgrade", e.requestId, fee, req.feePolicyVersion);
          effects =
            validRequest &&
            Number(req.status) === 3 &&
            eq(e.tokenId, req.outputTokenId) &&
            !req.tokenIds.some((id) => eq(id, e.tokenId)) &&
            req.tokenIds.every(
              (id, i) =>
                nftTransfer(id, req.buyer, zeroAddress) &&
                has(
                  "nft",
                  "GameplayLockConsumed",
                  (n) =>
                    eq(n.tokenId, id) &&
                    eq(n.lockKey, req.lockKeys[i]) &&
                    eq(n.beneficiary, req.buyer) && eq(n.locker, ctx.addresses.upgrade),
                ),
            ) &&
            nftTransfer(e.tokenId, zeroAddress, req.buyer) &&
            has(
              "nft",
              "TraitsMinted",
              (n) =>
                eq(n.tokenId, e.tokenId) &&
                eq(n.buyer, req.buyer) &&
                eq(n.roundId, req.roundId),
            ) &&
            Number(token.traits.quality) === Number(req.targetQuality) &&
            Number(token.traits.position) === Number(req.position) &&
            Number(token.traits.roundId) === Number(req.roundId) &&
            split.verified &&
            BigInt(
              await ctx.read(
                "treasury",
                "settledFee",
                [ctx.addresses.celery, 3],
                ctx.addresses.treasury,
                r.blockNumber,
              ),
            ) >= fee &&
            BigInt(
              await ctx.read(
                "treasury",
                "burnedFee",
                [ctx.addresses.celery, 3],
                ctx.addresses.treasury,
                r.blockNumber,
              ),
            ) >= split.burned;
        }
        upgradeSettlement = {
          requestId: e.requestId,
          buyer: req.buyer,
          tokenIds: req.tokenIds,
          sourceQuality: req.sourceQuality,
          targetQuality: req.targetQuality,
          position: req.position,
          outputTokenId: req.outputTokenId,
          fee,
          feeSource: 3,
        };
      }
    }
    if (key === "upgrade" && ["requestTierUpgrade","finishTierUpgrade"].includes(fn)) {
      const requesting=fn==="requestTierUpgrade", finishing=fn==="finishTierUpgrade";
      const name=requesting?"TierUpgradeRequested":"TierUpgradeFinished";
      const e=find("upgrade",name,e=>requesting ? eq(e.buyer,tx.from) && eq(e.mainTokenId,a[0][0])
        && e.materialIds.every((id,i)=>eq(id,a[0][i+1])) && BigInt(e.fee)<=BigInt(a[2]) : eq(e.requestId,a[0]));
      if(e) {
        const read=(key,method,args)=>ctx.read(key,method,args,ctx.addresses[key],r.blockNumber);
        const req=await receiptRequest("tierUpgrade", e.requestId);
        const cards=await Promise.all(req.tokenIds.map(id=>read("nft","getToken",[id])));
        const main=cards[0], fee=BigInt(req.fee);
        const { tierFeeBps: feeBps, rulesVersion } = req;
        const growthBounds=(await read("rules", "growthBounds", [rulesVersion])).map(Number);
        const source=Number(req.sourceTier), target=Number(req.targetTier), p=Number(req.successBps);
        const rolled=[2,3].includes(Number(req.status));
        const valid=req.tokenIds.length===3 && new Set(req.tokenIds.map(String)).size===3 && source>=1 && source<10
          && target===source+1 && p>=0 && p<=10000
          && fee===tierUpgradeFee(main.traits.baseValue,target,feeBps) && eq(e.buyer,req.buyer)
          && eq(main.owner,req.buyer) && Number(main.traits.quality)===Number(req.quality)
          && Number(main.traits.position)===Number(req.position)
          && same(tierMainHash(ctx,main,source),req.mainStateHash)
          && (!rolled || Boolean(req.succeeded)===tierRoll(req.seed,e.requestId,p));
        if(requesting) {
          effects=valid && Number(req.status)===1 && eq(req.buyer,tx.from) && eq(e.fee,fee)
            && eq(a[3],p) && eq(a[4],rulesVersion)
            && eq(e.quality,req.quality) && eq(e.sourceTier,source) && eq(e.targetTier,target)
            && eq(e.position,req.position) && eq(e.successBps,p)
            && req.tokenIds.every((id,i)=>eq(id,a[0][i]) && BigInt(req.lockedRevisions[i])===BigInt(a[1][i])+1n
              && cards[i].locked && cards[i].upgradeLocked && eq(cards[i].owner,req.buyer)
              && eq(cards[i].lockKey,req.lockKeys[i]) && eq(cards[i].revision,req.lockedRevisions[i])
              && has("nft","GameplayLockReserved",n=>eq(n.tokenId,id) && eq(n.lockKey,req.lockKeys[i])
                && eq(n.beneficiary,req.buyer) && eq(n.locker,ctx.addresses.upgrade) && eq(n.data,0) && eq(n.revision,req.lockedRevisions[i])))
            && escrow("upgrade",e.requestId,req.buyer,"celery",fee);
        } else if(finishing) {
          const to=req.succeeded?target:source;
          const beforeMain=await ctx.read("nft","getToken",[req.tokenIds[0]],ctx.addresses.nft,r.blockNumber-1n);
          const beforeBattle=tokenBattleStats(beforeMain), afterBattle=tokenBattleStats(main);
          const increments=req.succeeded?battleGrowthSteps(req.seed,e.requestId,...growthBounds):[0,0,0];
          const growthOk=afterBattle.multipliersBps.every((m,i)=>m===beforeBattle.multipliersBps[i]+increments[i])
            && Number(main.tierChangedAt??0)===(req.succeeded?Number(block.timestamp):Number(beforeMain.tierChangedAt??0))
            && (req.succeeded ? has("attributes","BattleGrowthApplied",g=>eq(g.tokenId,req.tokenIds[0])
              && g.growthBps.every((x,i)=>Number(x)===increments[i])
              && g.beforeBps.every((x,i)=>Number(x)===beforeBattle.multipliersBps[i])
              && g.afterBps.every((x,i)=>Number(x)===afterBattle.multipliersBps[i]))
              : !has("attributes","BattleGrowthApplied",g=>eq(g.tokenId,req.tokenIds[0])));
          effects=valid && growthOk && Number(req.status)===3 && Boolean(e.succeeded)===Boolean(req.succeeded)
            && eq(e.tokenId,req.tokenIds[0]) && eq(e.fromTier,source) && eq(e.toTier,to)
            && Number(main.traits.setTier)===to && !main.locked && !main.upgradeLocked
            && BigInt(main.revision)===BigInt(req.lockedRevisions[0])+1n
            && !has("nft","Transfer",n=>eq(n.tokenId,req.tokenIds[0]))
            && has("attributes","TierUpgradeApplied",n=>eq(n.tokenId,req.tokenIds[0]) && Boolean(n.succeeded)===Boolean(req.succeeded)
              && eq(n.fromTier,source) && eq(n.toTier,to) && eq(n.revision,main.revision))
            && req.tokenIds.slice(1).every((id,index)=>{
              const i=index+1;
              return eq(cards[i].owner,zeroAddress) && !cards[i].locked && nftTransfer(id,req.buyer,zeroAddress)
                && has("nft","GameplayLockConsumed",n=>eq(n.tokenId,id) && eq(n.lockKey,req.lockKeys[i]) && eq(n.beneficiary,req.buyer) && eq(n.locker,ctx.addresses.upgrade));
            }) && (await routed("upgrade", e.requestId, fee, req.feePolicyVersion)).verified;
        }
        tierUpgradeSettlement={requestId:e.requestId,buyer:req.buyer,mainTokenId:req.tokenIds[0],materialIds:req.tokenIds.slice(1),
          sourceTier:source,targetTier:target,successBps:p,fee,feeSource:3,
          outcome:Number(req.status)===3?(req.succeeded?"upgraded":"failed-main-kept"):"pending",
          succeeded:rolled?req.succeeded:null,
          growthBps:Number(req.status)===3&&req.succeeded?battleGrowthSteps(req.seed,e.requestId,...growthBounds):[0,0,0],
          battleAfter:tokenBattleStats(main)};
      }
    }
    if (key === "invites" && fn === "registerInviteCode") {
      const registration = find("invites", "InviteCodeRegistered", (e) =>
        eq(e.account, tx.from),
      );
      if (registration) {
        const [code, registeredCode, owner, inviter, parent] =
          await Promise.all([
            ctx.read(
              "invites",
              "codeFor",
              [tx.from],
              ctx.addresses.invites,
              r.blockNumber,
            ),
            ctx.read(
              "invites",
              "inviteCode",
              [tx.from],
              ctx.addresses.invites,
              r.blockNumber,
            ),
            ctx.read(
              "invites",
              "codeOwner",
              [registration.code],
              ctx.addresses.invites,
              r.blockNumber,
            ),
            ctx.read(
              "invites",
              "inviterOf",
              [tx.from],
              ctx.addresses.invites,
              r.blockNumber,
            ),
            same(a[0], zeroHash)
              ? zeroAddress
              : ctx.read(
                  "invites",
                  "codeOwner",
                  [a[0]],
                  ctx.addresses.invites,
                  r.blockNumber,
                ),
          ]);
        effects =
          eq(code, registration.code) &&
          eq(registeredCode, code) &&
          eq(owner, tx.from) &&
          eq(registration.inviter, parent) &&
          eq(inviter, parent) &&
          !eq(inviter, tx.from) &&
          (same(a[0], zeroHash) || !eq(parent, zeroAddress));
        inviteRegistration = {
          code,
          registeredCode,
          owner,
          inviter,
          parentCode: a[0],
          parentIsPermanent: true,
        };
      }
    }
    if (key === "invites" && fn === "claimAllCredits") {
      const claim = find("invites", "InviteCreditsClaimed", (e) => eq(e.inviter, tx.from));
      effects = !!claim && BigInt(claim.quantity) > 0n && BigInt(claim.day) === BigInt(block.timestamp) / 86400n &&
        has("tasks", "InviteDrawCreditsGranted", (e) => eq(e.player, tx.from) && eq(e.day, claim.day) && eq(e.quantity, claim.quantity));
    }
    if (key === "invites" && fn === "syncInvitee") {
      const qualified = find("invites", "InviteQualified", (e) => eq(e.invitee, a[0]));
      effects = !!qualified && await ctx.read("invites", "isQualified", [a[0]], ctx.addresses.invites, r.blockNumber);
    }
    if (key === "fusion" && fn === "requestMerge") {
      const e = find("fusion", "FusionRequested", (e) =>
        eq(e.buyer, tx.from) && e.tokenIds.every((id, i) => eq(id, a[0][i])));
      if (e) {
        const req = await receiptRequest("fusion", e.requestId);
        effects = req.tokenIds.length === 8 && new Set(req.tokenIds.map(String)).size === 8 &&
          eq(req.buyer, e.buyer) && [1, 2, 3].includes(Number(req.status)) &&
          eq(req.estimate, e.estimate) && eq(req.buyer, tx.from) &&
          req.tokenIds.every((id, i) => eq(id, a[0][i]) && BigInt(req.lockedRevisions[i]) === BigInt(a[1][i]) + 1n &&
            has("nft", "GameplayLockReserved", (n) => eq(n.tokenId, id) && eq(n.lockKey, req.lockKeys[i]) &&
              eq(n.beneficiary, req.buyer) && eq(n.locker, ctx.addresses.fusion) && eq(n.data, 0) && eq(n.revision, req.lockedRevisions[i])));
      }
    }
    if (key === "fusion" && fn === "recycle") {
      const e = find("fusion", "Recycled", (e) => eq(e.account, tx.from) && eq(e.tokenId, a[0]));
      effects = !!e && BigInt(e.amount) <= BigInt(e.baseValue) &&
        BigInt(e.amount) >= BigInt(a[2]) && nftTransfer(a[0], tx.from, zeroAddress) &&
        transfer("celery", zeroAddress, tx.from, e.amount);
    }
    if (key === "fusion" && fn === "finishMerge") {
      const requestId = a[0];
      const req = await receiptRequest("fusion", requestId);
      const buyer = req.buyer, ids = req.tokenIds;
      const e = find("fusion", "Merged", (x) => eq(x.account, buyer) && x.tokenIds.length === 8 &&
        x.tokenIds.every((id, i) => eq(id, ids[i])));
      const feeEvent = e && find("fusion", "FusionFeeCharged", (f) => eq(f.requestId, requestId));
      const fusionFee = feeEvent ? BigInt(feeEvent.fee) : 0n;
      const fusionSplit = fusionFee > 0n ? await routed("fusion", requestId, fusionFee, req.feePolicyVersion) : null;
      if (e) {
        const gross = BigInt(e.amount) + fusionFee, spread = BigInt(req.spreadBps);
        const factor = 10000n - spread + BigInt(req.seed) % (2n * spread + 1n);
        effects = Number(req.status) === 3 && ids.length === 8 && new Set(ids.map(String)).size === 8 &&
          ids.every((id) => nftTransfer(id, buyer, zeroAddress)) &&
          transfer("celery", zeroAddress, buyer, e.amount) &&
          fusionFee === gross * BigInt(req.feeBps) / 10000n &&
          (fusionFee === 0n || (eq(feeEvent.grossOutput, gross) && fusionSplit.verified &&
            eq(feeEvent.wheelAmount, fusionSplit.wheelAmount))) &&
          gross === BigInt(req.estimate) * factor / 10000n &&
          has("fusion", "FusionRandomSettled", (x) => eq(x.requestId, requestId) && eq(x.factorBps, factor) && eq(x.base, gross)) &&
          ids.every((id, i) => has("nft", "GameplayLockConsumed", (n) => eq(n.tokenId, id) &&
            eq(n.lockKey, req.lockKeys[i]) && eq(n.beneficiary, buyer) && eq(n.locker, ctx.addresses.fusion)));
        fusionSettlement = { base: gross, userOutput: e.amount, fee: fusionFee,
          netSupplyIncrease: gross - BigInt(fusionSplit?.burned ?? 0) };
      }
    }
    if (key === "nft" && ["safeTransferFrom", "transferFrom"].includes(fn))
      effects = nftTransfer(a[2], a[0], a[1]);
    if (key === "market") {
      const released = (units) => {
        const amount = BigInt(units) * 1000n * 10n ** 18n;
        return has("treasury", "MarketCeleryReleased", (e) => eq(e.market, tx.to) && eq(e.to, tx.from) && eq(e.amount, amount)) &&
          transfer("celery", ctx.addresses.treasury, tx.from, amount);
      };
      if (fn === "list") {
        const listed = events.find((e) => e.contract === "market" && same(e.address, tx.to) && e.eventName === "CelListed" && same(e.args.seller, tx.from))?.args;
        const amount = BigInt(a[0]) * 1000n * 10n ** 18n;
        effects = !!listed && eq(listed.units, a[0]) && eq(listed.unitPrice, a[1]) &&
          eq(listed.buyerFeeBps, a[2]) && eq(listed.sellerFeeBps, a[3]) &&
          gatewayCeleryPayment(ctx.addresses.treasury, tx.from, amount) &&
          transfer("celery", tx.from, ctx.addresses.treasury, amount) &&
          has("treasury", "MarketCeleryEscrowed", (e) => eq(e.market, tx.to) && eq(e.seller, tx.from) && eq(e.amount, amount));
      }
      if (fn === "cancel") {
        const cancelled = events.find((e) => e.contract === "market" && same(e.address, tx.to) && e.eventName === "Cancelled" && eq(e.args.orderId, a[0]) && same(e.args.seller, tx.from))?.args;
        effects = !!cancelled && released(cancelled.returnedUnits);
      }
      if (fn === "buyCel") {
        const filled = events.find((e) => e.contract === "market" && same(e.address, tx.to) && e.eventName === "Filled" && eq(e.args.orderId, a[0]) && same(e.args.buyer, tx.from))?.args;
        const order = celOrder(await ctx.read("celMarket", "orders", [a[0]], tx.to, r.blockNumber));
        if (filled) {
          const gross = BigInt(a[1]) * BigInt(a[2]);
          const buyerFee = celMarketFee(gross, order.buyerFeeBps);
          const sellerFee = celMarketFee(gross, order.sellerFeeBps);
          const fees = buyerFee + sellerFee;
          const feePaid = fees === 0n || (paidToVault("market", a[0], fees, events) &&
            same(nativeVaultPayments.at(-1).vault, filled.vault));
          effects = feePaid && knownVault(ctx, filled.vault) && eq(filled.seller, order.seller) && eq(order.unitPrice, a[2]) && eq(filled.units, a[1]) &&
            eq(filled.gross, gross) && eq(filled.buyerFee, buyerFee) && eq(filled.sellerFee, sellerFee) &&
            BigInt(tx.value) === gross + buyerFee && BigInt(tx.value) <= BigInt(a[3]) &&
            nativeDelivered(order.seller, gross - sellerFee) && released(a[1]);
        }
      }
      if (fn === "listWithMaxFee")
        effects = has(
          "market",
          "Listed",
          (e) =>
            eq(e.tokenId, a[0]) &&
            eq(e.seller, tx.from) &&
            eq(e.asset, a[1]) &&
            eq(e.price, a[2]) &&
            eq(e.expiry, a[3]),
        );
      if (fn === "listBatchWithMaxFees")
        effects = batchListingsMatch(a, tx.from, tx.to, events);
      if (fn === "cancelListing")
        effects = has(
          "market",
          "ListingCancelled",
          (e) => eq(e.tokenId, a[0]) && eq(e.seller, tx.from),
        );
      if (fn === "buy") {
        const order = await listingSnapshot(a[0], a[1], a[2], a[3], a[4]);
        const fees = find("market", "SaleFees", (f) => eq(f.tokenId, a[0]) && eq(f.buyer, tx.from));
        effects = !!order && !!fees && BigInt(fees.buyerFee) <= BigInt(a[5]) &&
          BigInt(tx.value) === (same(a[1], zeroAddress) ? BigInt(a[2]) + BigInt(fees.buyerFee) : 0n) &&
          await sale(a[0], tx.from, a[1], a[2], order);
      }
      if (fn === "buyBatch") {
        const fees = a[1].map(id => find("market", "SaleFees", (f) => eq(f.tokenId, id) && eq(f.buyer, tx.from)));
        const buyerFees = fees.reduce((sum, f) => sum + BigInt(f?.buyerFee ?? 0), 0n);
        effects = fees.every(Boolean) && buyerFees <= BigInt(a[5]) && BigInt(tx.value) ===
          (same(a[0], zeroAddress) ? a[2].reduce((s, v) => s + BigInt(v), buyerFees) : 0n);
        for (const [i, id] of a[1].entries()) {
          const order = await listingSnapshot(id, a[0], a[2][i], a[3][i], a[4][i]);
          effects = effects && !!order && await sale(id, tx.from, a[0], a[2][i], order);
        }
      }
    }
    if (key === "settlementQueue" && fn === "triggerBatch" && Number(a[0]) === 1 && ctx.wheel) {
      const completed = events.filter((x) => x.contract === "settlementQueue" && x.eventName === "Completed" && Number(x.args.lane) === 1);
      const ids = completed.map((x) => x.args.requestId);
      const validPrefix = Array.isArray(a[1]) && a[1].length > 0 && a[1].length <= 32 && Array.isArray(a[2]) && a[2].length === a[1].length &&
        ids.length > 0 && ids.length <= a[1].length && ids.every((id, i) => eq(id, a[1][i]) &&
        eq(completed[i].args.consumer, ctx.addresses.wheel)) && new Set(ids.map(String)).size === ids.length;
      const results = [];
      if (validPrefix) {
        const requests = await ctx.read("wheel", "getRequests", [ids], ctx.addresses.wheel, r.blockNumber);
        if (requests.length === ids.length) {
          // Queue batches are bounded by the contract to 32; process serially.
          for (const [i, id] of ids.entries()) {
            const result = await verifyWheelSettlement(id, requests[i], completed[i]);
            results.push({ requestId: id, ...result });
          }
        }
      }
      effects = validPrefix && ids.length === a[1].length && results.length === ids.length && results.every((result) => result.verified);
      wheelResult = { operation: "queueSettlement", requested: a[1].length, completed: ids.length, settlements: results,
        ...(ids.length !== a[1].length ? { note: "The queue completed only a prefix; inspect the remaining requests before retrying." } : {}) };
    }
    if (key === "settlementQueue" && fn === "triggerBatch" && Number(a[0]) === 0) {
      const completed = events.filter((x) => x.contract === "settlementQueue" && x.eventName === "Completed" && Number(x.args.lane) === 0);
      const requested = Array.isArray(a[1]) ? a[1] : [];
      const positions = completed.map((x) => requested.findIndex((id) => eq(id, x.args.requestId)));
      const valid = requested.length > 0 && requested.length <= 32 && Array.isArray(a[2]) && a[2].length === requested.length &&
        new Set(requested.map(String)).size === requested.length && new Set(completed.map((x) => String(x.args.requestId))).size === completed.length &&
        positions.every((position, i) => position >= 0 && (i === 0 || position > positions[i - 1])) &&
        !events.some((x) => x.contract === "settlementQueue" && x.eventName === "Completed" && Number(x.args.lane) !== 0);
      const results = [], seenTokens = new Set(), seenReforges = new Set(), seenAssets = new Set();
      const claimAssets = (ids) => {
        const keys = ids.map(String);
        if (new Set(keys).size !== keys.length || keys.some((id) => seenAssets.has(id))) return false;
        for (const id of keys) seenAssets.add(id);
        return true;
      };
      if (valid) for (const job of completed) {
        const id = job.args.requestId, end = events.indexOf(job);
        let start = end - 1;
        while (start >= 0 && !(events[start].contract === "settlementQueue" && events[start].eventName === "Completed")) start--;
        const segment = events.slice(start + 1, end);
        if (eq(job.args.consumer, ctx.addresses.mint)) {
          try {
            const req = await ctx.read("mint", "getRequest", [id], ctx.addresses.mint, r.blockNumber);
            const claimed = segment.filter((x) => x.contract === "mint" && x.eventName === "MintClaimed" && eq(x.args.requestId, id));
            const minted = segment.filter((x) => x.contract === "mint" && x.eventName === "Minted" && eq(x.args.requestId, id));
            const distinctTokens = minted.every((x) => !seenTokens.has(String(x.args.tokenId))) && claimAssets(minted.map((x) => x.args.tokenId));
            for (const x of minted) seenTokens.add(String(x.args.tokenId));
            const good = Number(req.status) === 3 &&
              claimed.length === 1 && eq(claimed[0].args.buyer, req.buyer) && eq(claimed[0].args.quantity, req.quantity) &&
              minted.length === Number(req.quantity) && distinctTokens && new Set(minted.map((x) => String(x.args.tokenId))).size === minted.length &&
              minted.every((x) => eq(x.args.buyer, req.buyer) && segment.some((t) => t.contract === "nft" && t.eventName === "Transfer" &&
                eq(t.args.tokenId, x.args.tokenId) && eq(t.args.from, zeroAddress) && eq(t.args.to, req.buyer))) &&
              (BigInt(req.fee) === 0n || paidToVault("mint", id, req.fee, segment));
            const checks = await settlementChecks("mint", id, req.seed, !!good);
            results.push({ kind: "draw", requestId: id, buyer: req.buyer, quantity: req.quantity, ...checks });
          } catch (e) {
            results.push({ kind: "draw", requestId: id, verified: false, reason: queueFailureReason(e) });
          }
        } else if (eq(job.args.consumer, ctx.addresses.reforge)) {
          try {
            const req = await receiptRequest("reforge", id, segment);
            const distinct = !seenReforges.has(String(req.tokenId));
            seenReforges.add(String(req.tokenId));
            const good = distinct && claimAssets([req.tokenId]) && await verifyReforgeFinish(id, req, segment, true);
            results.push({ kind: "reforge", requestId: id, tokenId: req.tokenId, buyer: req.buyer, verified: !!good });
          } catch (e) {
            results.push({ kind: "reforge", requestId: id, verified: false, reason: queueFailureReason(e) });
          }
        } else if (eq(job.args.consumer, ctx.addresses.fusion) || eq(job.args.consumer, ctx.addresses.upgrade)) {
          try {
            results.push(await verifyQueuedGame(job, segment, claimAssets));
          } catch (e) {
            const kind = eq(job.args.consumer, ctx.addresses.fusion) ? "fusion" :
              segment.some((e) => e.contract === "upgrade" && e.eventName === "TierUpgradeFinished" && eq(e.args.requestId, id)) ? "tierUpgrade" : "upgrade";
            results.push({ kind, requestId: id, verified: false, reason: queueFailureReason(e) });
          }
        } else {
          results.push({ kind: "unsupported", requestId: id, consumer: job.args.consumer, verified: false });
        }
      }
      effects = valid && completed.length === requested.length && results.length === completed.length && results.every((x) => x.verified);
      queueSettlement = { operation: "queueSettlement", requested: requested.length, completed: completed.length, settlements: results,
        ...(!effects ? { note: "The batch is not fully verified. Inspect each request and its historical evidence; do not assume missing jobs succeeded." } : {}) };
      const draws = results.filter((x) => x.kind === "draw");
      if (draws.length > 0 || completed.length === 0) {
        drawSettlement = { operation: "queueSettlement", requested: requested.length, completed: completed.length, settlements: draws,
          ...(draws.length !== completed.length || completed.length !== requested.length ? { note: "Only the listed draw settlements were checked; see queueSettlement for the batch." } : {}) };
      }
    }
    if (key === "market" && fn === "claimNative") {
      const [before, after] = await Promise.all(
        [r.blockNumber - 1n, r.blockNumber].map((at) =>
          ctx.read("treasury", "claimableNative", [tx.from], ctx.addresses.treasury, at),
        ),
      );
      effects =
        BigInt(before) > 0n &&
        BigInt(after) === 0n &&
        has(
          "treasury",
          "NativeClaimed",
          (e) => eq(e.payer, tx.from) && eq(e.to, a[0]) && eq(e.amount, before),
        );
      nativeClaim = { payer: tx.from, to: a[0], amountWei: before, claimableAfterWei: after };
    }
    if (key === "gateway" && fn === "setAdditionalCollectorAllowance") {
      const remaining = await ctx.read("gateway", "additionalCollectorAllowance", [tx.from, a[0]], ctx.addresses.gateway, r.blockNumber);
      effects = eq(remaining, a[1]) && has("gateway", "AdditionalCollectorAllowanceSet", (e) =>
        eq(e.payer, tx.from) && eq(e.collector, a[0]) && eq(e.amount, a[1]));
    }
    if (key === "wheel" && ["spin", "spinBatch", "finishSpin"].includes(fn)) {
      const wheel = ctx.addresses.wheel;
      const readW = (name, args = []) => ctx.read("wheel", name, args, wheel, r.blockNumber);
      if (fn === "spin") {
        const e = find("wheel", "SpinRequested", (e) => eq(e.buyer, tx.from) && eq(e.stake, a[0]));
        if (e) {
          const [req, configVersion, feeVersion] = await Promise.all([
            readW("getRequest", [e.requestId]), readW("requestConfigVersion", [e.requestId]),
            readW("requestFeePolicyVersion", [e.requestId]),
          ]);
          effects =
            eq(req.buyer, tx.from) &&
            eq(req.stake, a[0]) &&
            eq(configVersion, a[1]) && eq(feeVersion, a[2]) &&
            [1, 2, 3].includes(Number(req.status)) &&
            gatewayCeleryPayment(wheel, tx.from, a[0]);
          wheelResult = { operation: "spin", requestId: e.requestId, stake: a[0], status: Number(req.status), configVersion, feePolicyVersion: feeVersion,
            note: "This receipt verifies the request; a later settlement has its own receipt." };
          if (effects && has("wheel", "SpinSettled", (x) => eq(x.requestId, e.requestId))) {
            const settled = await verifyWheelSettlement(e.requestId, req);
            effects = settled.verified && eq(settled.feePolicyVersion, feeVersion);
            wheelResult = { ...wheelResult, note: "The request and its settlement are both checked in this receipt.", settlement: settled };
          }
        }
      } else if (fn === "spinBatch") {
        const e = find("wheel", "SpinBatchRequested", (x) => eq(x.buyer, tx.from) && eq(x.stake, a[0]));
        if (e && Number(a[1]) >= 2 && Number(a[1]) <= 100 && Array.isArray(e.requestIds) && e.requestIds.length === Number(a[1]) &&
            new Set(e.requestIds.map(String)).size === e.requestIds.length) {
          const [requests, configVersion, feeVersion] = await Promise.all([
            readW("getRequests", [e.requestIds]), readW("requestConfigVersion", [e.requestIds[0]]),
            readW("requestFeePolicyVersion", [e.requestIds[0]]),
          ]);
          effects = requests.length === e.requestIds.length && gatewayCeleryPayment(wheel, tx.from, BigInt(a[0]) * BigInt(a[1])) &&
            eq(configVersion, a[2]) && eq(feeVersion, a[3]) &&
            requests.every((req, i) => eq(req.buyer, tx.from) && eq(req.stake, a[0]) && [1, 2, 3].includes(Number(req.status)) &&
              has("wheel", "SpinRequested", (x) => eq(x.requestId, e.requestIds[i]) && eq(x.buyer, tx.from) && eq(x.stake, a[0])));
          const paid = events.filter((x) => x.contract === "wheel" && x.eventName === "SpinSettled");
          const settled = [];
          if (effects && paid.length) {
            const paidIds = paid.map((x) => x.args.requestId);
            effects = new Set(paidIds.map(String)).size === paidIds.length && paidIds.every((id) => e.requestIds.some((x) => eq(x, id)));
            if (effects) {
              // Bounded to the contract's 100-spin maximum. Reuse immutable
              // config/policy reads; never issue 100 parallel RPC requests.
              if (effects) for (const [i, id] of paidIds.entries()) {
                const index = e.requestIds.findIndex((x) => eq(x, id));
                const result = await verifyWheelSettlement(id, requests[index]);
                settled.push({ requestId: id, ...result });
                effects = effects && result.verified && eq(result.feePolicyVersion, feeVersion);
              }
            }
          }
          wheelResult = { operation: "spinBatch", requestIds: e.requestIds, stake: a[0], count: Number(a[1]), statuses: requests.map((req) => Number(req.status)),
            configVersion, feePolicyVersion: feeVersion, ...(paid.length ? { settlements: settled } : { note: "This receipt verifies the request; each future settlement has its own receipt." }) };
        }
      } else if (fn === "finishSpin") {
        const e = find("wheel", "SpinSettled", (e) => eq(e.requestId, a[0]));
        if (e) {
          const req = await readW("getRequest", [a[0]]);
          const settlement = await verifyWheelSettlement(a[0], req);
          effects = settlement.verified;
          wheelResult = {
            operation: "finishSpin",
            businessVerified: settlement.businessVerified,
            seedVerified: settlement.seedVerified,
            ...(settlement.reason ? { reason: settlement.reason } : {}),
            requestId: a[0],
            buyer: e.buyer,
            stake: e.stake,
            multiplier: formatUnits(BigInt(e.mult100), 2),
            mult100: e.mult100,
            payout: e.payout,
            netOfStake: String(BigInt(e.payout) - BigInt(e.stake)),
            fee: e.fee,
            burned: e.burned,
            poolAfter: e.pool,
            poolBefore: settlement.accounting?.poolBefore,
            feePolicyVersion: settlement.feePolicyVersion,
            feeDistribution: settlement.fee,
          };
        }
      }
    }
    if (key === "vault" && fn === "withdraw")
      effects =
        has(
          "vault",
          "Withdrawn",
          (e) =>
            eq(e.asset, a[0]) && eq(e.recipient, a[1]) && eq(e.amount, a[2]),
        ) && (same(a[0], zeroAddress) || transfer(assetKey(ctx, a[0]), ctx.addresses.vault, a[1], a[2]));
  }
  } catch (e) {
    if (!historicalStateUnavailable(e) && e.code !== "CARD_HISTORY") throw e;
    effects = false;
    historicalStateProblem = e.code === "CARD_HISTORY"
      ? { code: e.code, message: e.message, next: "Verify request events and NFT locks on an archival RPC. Do not resubmit." }
      : historicalReceiptProblem(r.blockNumber);
    if (key === "settlementQueue" && fn === "triggerBatch" && Number(a[0]) === 1) {
      const completed = events.filter((x) => x.contract === "settlementQueue" && x.eventName === "Completed" && Number(x.args.lane) === 1);
      wheelResult = { operation: "queueSettlement", requested: Array.isArray(a[1]) ? a[1].length : 0,
        completed: completed.length, settlements: completed.map((x) => ({ requestId: x.args.requestId, verified: false,
          reason: historicalStateProblem.code })), note: historicalStateProblem.message };
    }
  }
  if (r.status === "success" && QUEUED_CONTRACT[fn] === key) {
    const count = fn === "requestMint" || fn === "spinBatch" ? Number(a[1]) : 1;
    const payments = events.filter((e) => e.contract === "settlementQueue" && e.eventName === "GasFeePaid");
    const paid = payments[0]?.args;
    effects = effects && payments.length === 1 && same(paid.payer, tx.from) && !same(paid.recipient, zeroAddress)
      && same(paid.selector, toFunctionSelector(QUEUED_FINISH[fn])) && Number(paid.count) === count
      && BigInt(paid.amount) <= BigInt(tx.value);
    if (effects && fn === "requestMint") {
      const requested = events.find((e) => e.contract === "mint" && e.eventName === "MintRequested" && same(e.args.buyer, tx.from));
      effects = !!requested && BigInt(requested.args.fee) + BigInt(paid.amount) <= BigInt(tx.value);
    }
  }
  check("operation-events-and-asset-effects", effects);
  const verified = checks.every((c) => c.passed);
  const describeTaskClaim = async (id) => {
    if (id < 7) return { ...taskDescription(id), claimedOnChain: verified };
    if (ctx.tasks && id === 39) return { task: id, name: "Agent ID", selfAttested: false, drawSlots: 1, claimedOnChain: verified };
    if (ctx.tasks && DRAW_TASKS[id]) return { task: id, ...DRAW_TASKS[id], selfAttested: false,
      countsForAllowance: false, claimedOnChain: verified };
    if (ctx.tasks) {
      try {
        const raw = await ctx.read("tasks", "extraTask", [id], ctx.tasks, r.blockNumber);
        const item = struct(raw, ["verifier", "codeHash", "startsDay", "countsForAllowance", "enabled", "name", "description"]);
        const builtIn = id === 7 || id === 8;
        return { task: id, name: item.name, selfAttested: !builtIn && same(item.verifier, zeroAddress),
          ...(builtIn ? { verification: "Completed actions are recorded by the bound on-chain market or wheel" } : {}),
          verifier: item.verifier, countsForAllowance: item.countsForAllowance, drawSlots: Number(item.countsForAllowance), claimedOnChain: verified };
      } catch {
        // A reverted claim can target an unknown id; an unavailable historical
        // metadata read must not erase or turn a failed receipt into a success.
        return { task: id, metadataUnavailable: true, claimedOnChain: verified };
      }
    }
    return { task: id, metadataUnavailable: true, claimedOnChain: verified };
  };
  const taskClaims = key === "mint" && fn === "claimTasks" && Array.isArray(a[1])
    ? await mapTasks(a[1], (id) => describeTaskClaim(Number(id))) : undefined;
  const taskClaim = taskClaims?.length === 1 ? taskClaims[0] : undefined;
  const taskProgressFailures = events.filter((e) => e.eventName === "TaskProgressFailed"
    && ["mint", "reforge", "upgrade", "fusion", "market", "wheel"].includes(e.contract))
    .map((e) => ({ contract: e.contract, player: e.args.player, task: Number(e.args.task), logIndex: e.logIndex }));
  return {
    ...env(ctx),
    hash: input.hash,
    status:
      r.status === "reverted"
        ? "reverted"
        : verified
          ? "confirmed"
          : "unverified",
    verified,
    confirmations,
    receiptBlock: r.blockNumber,
    blockHash: r.blockHash,
    transaction: { from: tx.from, to: tx.to, data: tx.input, value: tx.value },
    call,
    checks,
    events,
    ...(inviteRegistration ? { inviteRegistration } : {}),
    ...(drawSettlement ? { drawSettlement } : {}),
    ...(queueSettlement ? { queueSettlement } : {}),
    ...(fusionSettlement ? { fusionSettlement } : {}),
    ...(upgradeSettlement ? { upgradeSettlement } : {}),
    ...(tierUpgradeSettlement ? { tierUpgradeSettlement } : {}),
    ...(wheelResult ? { wheelResult } : {}),
    ...(historicalStateProblem ? { historicalStateProblem } : {}),
    ...(feeDistributions.length ? { feeDistributions } : {}),
    ...(nativeVaultPayments.length ? { nativeVaultPayments } : {}),
    ...(nativeClaim ? { nativeClaim } : {}),
    ...(taskClaim ? { taskClaim } : {}),
    ...(taskClaims ? { taskClaims } : {}),
    ...(taskProgressFailures.length ? { taskProgressFailures } : {}),
    gasUsed: r.gasUsed,
    next: historicalStateProblem ? historicalStateProblem.next : verified
      ? "Read a fresh inspect snapshot; receipt inclusion is not irreversible finality"
      : "Inspect failed checks or retry pending confirmations; never report success or automatically resubmit",
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Read-only planners: `advise` (set completion, reforge/upgrade expected value) and `plan` (ordered daily routine).
// Nothing here signs, broadcasts or changes state. Both run against ctx.blockNumber like `inspect`.
// ---------------------------------------------------------------------------------------------------------------------------
const FIXED = 10n ** 9n; // fixed-point scale for multiplicative factors in the expected-value model
const BPS_DENOM = 10000n;
const QUALITY_NAMES = ["Bronze", "Silver", "Gold", "Platinum", "Diamond"];
// Magnitude bounds remain part of the rules format; the negative and positive-absolute category rates are configurable.
const NEGATIVE_RELATIVE_MEAN_BPS = 300n; // mean of 100..500
const sortBig = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const configArray = (v) => [...v].map(BigInt);
export function normalizeConfig(c) {
  return Object.fromEntries(
    [
      "baseMin",
      "baseMax",
      "affixMin",
      "affixMax",
      "affixWeights",
      "capacityWeights",
      "setWeights",
      "set3",
      "set5",
      "set8",
      "reforgeBasePerSlot",
      "protectionPerWord",
      "reforgeStepBps",
    ].map((k) => [k, configArray(c[k])]),
  );
}
// Reason the EV model cannot run on this rules config, or null.
function evUnavailable(cfg) {
  const sum = (a) => a.reduce((x, y) => x + y, 0n);
  if (cfg.affixWeights.length !== 5 || sum(cfg.affixWeights) !== BPS_DENOM) return "affixWeights do not sum to 10000";
  if (cfg.capacityWeights.length !== 3 || sum(cfg.capacityWeights) !== BPS_DENOM) return "capacityWeights do not sum to 10000";
  if (cfg.baseMin.length !== 5 || cfg.baseMax.length !== 5 || cfg.affixMin.length !== 5 || cfg.affixMax.length !== 5)
    return "rules config lacks five quality tiers";
  return null;
}
// Count the category and absolute-magnitude residues in the on-chain 10,000-way roll.
// The resulting model is an estimate: the final floor/zero clamp and finite hash space are not enumerated.
const categoryCache = new WeakMap();
function categoryModel(cfg) {
  if (categoryCache.has(cfg)) return categoryCache.get(cfg);
  const negative = Number(cfg.negativeAffixBps ?? 1000n), positiveAbsolute = Number(cfg.positiveAbsoluteAffixBps ?? 1000n);
  if (negative !== 1000 || positiveAbsolute !== 1000) {
    // The current engine uses independent higher digits for the value roll.
    // Forty equally likely residues cover both absolute-value distributions.
    const model = { denominator: 400000n, negativeAbs: BigInt(negative) * 20n,
      negativeRel: BigInt(negative) * 20n, positiveAbs: BigInt(positiveAbsolute) * 40n,
      negativeAbsSum: BigInt(negative) * 210n, positiveAbsSum: BigInt(positiveAbsolute) * 420n,
      positiveRel: BigInt(10000 - negative - positiveAbsolute) * 40n };
    categoryCache.set(cfg, model);
    return model;
  }
  let negativeAbs = 0n, negativeRel = 0n, positiveAbs = 0n, negativeAbsSum = 0n, positiveAbsSum = 0n;
  for (let category = 0; category < 10000; category++) {
    const k = category % 1000;
    if (category < negative) {
      if (k % 2 === 0) { negativeAbs++; negativeAbsSum += BigInt(1 + Math.floor(k / 2) % 20); }
      else negativeRel++;
    } else if (category < negative + positiveAbsolute) {
      positiveAbs++; positiveAbsSum += BigInt(1 + k % 20);
    }
  }
  const model = { denominator: BPS_DENOM, negativeAbs, negativeRel, positiveAbs, negativeAbsSum, positiveAbsSum,
    positiveRel: 10000n - negativeAbs - negativeRel - positiveAbs };
  categoryCache.set(cfg, model);
  return model;
}
function wordModel(cfg, positiveOnly) {
  const midSum = cfg.affixWeights.reduce((a, w, q) => a + w * (cfg.affixMin[q] + cfg.affixMax[q]), 0n);
  const positiveRelative = FIXED + (midSum * FIXED) / (2n * BPS_DENOM * BPS_DENOM);
  const negativeRelative = (FIXED * (BPS_DENOM - NEGATIVE_RELATIVE_MEAN_BPS)) / BPS_DENOM;
  const m = categoryModel(cfg);
  const absolute = m.negativeAbs + m.positiveAbs;
  return {
    y: (absolute * FIXED + (positiveOnly ? 0n : m.negativeRel) * negativeRelative
      + (m.positiveRel + (positiveOnly ? m.negativeRel : 0n)) * positiveRelative) / m.denominator,
    x: (m.positiveAbsSum + (positiveOnly ? m.negativeAbsSum : -m.negativeAbsSum)) * WAD / m.denominator,
  };
}
// Exact expectation of floor((base + sum abs) * prod rel) over independent slots; fixed slots are existing words, random ones fresh.
function expectedScore(cfg, baseWei, slots) {
  const ys = [],
    xs = [];
  for (const slot of slots) {
    if (slot.fixed && slot.absolute) {
      ys.push(FIXED);
      xs.push(BigInt(slot.bps) * WAD);
    } else if (slot.fixed) {
      ys.push((FIXED * (BPS_DENOM + BigInt(slot.bps))) / BPS_DENOM);
      xs.push(0n);
    } else {
      const m = wordModel(cfg, slot.positiveOnly === true);
      ys.push(m.y);
      xs.push(m.x);
    }
  }
  const product = (skip = -1) => ys.reduce((a, y, i) => (i === skip ? a : a * y), 1n);
  let numerator = BigInt(baseWei) * product();
  for (let i = 0; i < xs.length; i++) numerator += xs[i] * FIXED * product(i);
  return numerator / FIXED ** BigInt(slots.length);
}
// E[score] of a fresh token of one quality: uniform base in cents plus the capacity mixture.
export function expectedFreshScore(cfg, quality) {
  const base = (cfg.baseMin[quality] + cfg.baseMax[quality]) * 5n * 10n ** 17n;
  return cfg.capacityWeights.reduce(
    (a, w, c) => a + (w * expectedScore(cfg, base, Array.from({ length: c + 1 }, () => ({ fixed: false })))) / BPS_DENOM,
    0n,
  );
}
function bundleEstimate(cfg, tokens) {
  const counts = Array(10).fill(0);
  let total = 0n,
    numerator = 1n,
    denominator = 1n;
  for (const t of tokens) {
    total += t.score;
    counts[t.setTier - 1]++;
  }
  counts.forEach((n, tier) => {
    const bonus = n === 8 ? cfg.set8[tier] : n >= 5 ? cfg.set5[tier] : n >= 3 ? cfg.set3[tier] : 0n;
    if (bonus === 0n) return;
    numerator *= BPS_DENOM + bonus;
    denominator *= BPS_DENOM;
  });
  return (total * numerator) / denominator;
}
async function mapChunks(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}
async function loadInventory(ctx, account, maxTokens) {
  const balance = BigInt(await ctx.read("nft", "balanceOf", [account]));
  const maxReforges = Number(await ctx.read("rules", "maxReforges"));
  const scanned = Number(balance < BigInt(maxTokens) ? balance : BigInt(maxTokens));
  const ids = await mapChunks(Array.from({ length: scanned }, (_, i) => BigInt(i)), 25, (i) =>
    ctx.read("nft", "tokenOfOwnerByIndex", [account, i]),
  );
  const tokens = await mapChunks(ids, 20, async (id) => {
    const n = await nftState(ctx, BigInt(id));
    const t = n.traits;
    const attributesAvailable = Number(t.roundId) !== 0;
    const score = attributesAvailable ? BigInt(await ctx.read("rules", "score", [t])) : null;
    return {
      tokenId: BigInt(id),
      attributesAvailable,
      quality: Number(t.quality),
      position: Number(t.position),
      capacity: Number(t.capacity),
      setTier: Number(t.setTier),
      baseValue: BigInt(t.baseValue),
      affixes: [...t.affixes].slice(0, Number(t.capacity)).map((w) => ({
        kind: Number(w.kind),
        quality: Number(w.quality),
        bps: Number(w.bps),
        absolute: Boolean(w.absolute),
      })),
      score,
      rerollsUsed: Number(n.rerollsUsed),
      ...genesView(n, maxReforges),
      battleChangedAt: Math.max(Number(n.genesChangedAt ?? 0), Number(n.tierChangedAt ?? 0)),
      usable: attributesAvailable && n.everMinted && same(n.owner, account) && !n.locked && !n.upgradeLocked && !n.externalLocked,
    };
  });
  tokens.sort((a, b) => sortBig(a.tokenId, b.tokenId));
  return { total: balance, scanned, truncated: balance > BigInt(scanned), tokens };
}
const byScoreDesc = (a, b) => (a.score === b.score ? sortBig(a.tokenId, b.tokenId) : a.score > b.score ? -1 : 1);
function bestSetOf(cfg, perPosition) {
  const lists = perPosition.map((l) => [...l].sort(byScoreDesc).slice(0, 3));
  let best = null;
  const walk = (i, picked) => {
    if (i === 8) {
      const total = bundleEstimate(cfg, picked);
      if (!best || total > best.total) best = { total, tokens: [...picked] };
      return;
    }
    for (const t of lists[i]) walk(i + 1, [...picked, t]);
  };
  walk(0, []);
  return best;
}
const tokenView = (ctx, t) => ({
  tokenId: String(t.tokenId),
  quality: t.quality,
  qualityName: QUALITY_NAMES[t.quality],
  position: t.position,
  setTier: t.setTier,
  capacity: t.capacity,
  rerollsUsed: t.rerollsUsed,
  score: money(ctx, "celery", t.score),
});
async function analyze(ctx, account, { maxTokens = 100 } = {}) {
  const cfg = normalizeConfig(await ctx.read("rulesState", "getConfig", [], ctx.rulesConfigAddress));
  const maxReforges = Number(await ctx.read("rules", "maxReforges"));
  const [negativeAffixBps, positiveAbsoluteAffixBps] = await ctx.read("rules", "affixRollRates");
  cfg.negativeAffixBps = BigInt(negativeAffixBps);
  cfg.positiveAbsoluteAffixBps = BigInt(positiveAbsoluteAffixBps);
  const inventory = await loadInventory(ctx, account, maxTokens);
  const usable = inventory.tokens.filter((t) => t.usable);
  const groupKeys = [0, 1, 2, 3, 4];
  const groups = [];
  for (const key of groupKeys) {
    const members = usable.filter((t) => t.quality === key);
    if (!members.length) continue;
    const perPosition = Array.from({ length: 8 }, (_, p) => members.filter((t) => t.position === p));
    const have = perPosition.flatMap((l, p) => (l.length ? [p] : []));
    const missing = [0, 1, 2, 3, 4, 5, 6, 7].filter((p) => !have.includes(p));
    const group = { key, members, perPosition, have, missing, complete: missing.length === 0 };
    if (group.complete) group.best = bestSetOf(cfg, perPosition);
    groups.push(group);
  }
  // Upgrade and set-gap views use the same quality tiers as fusion.
  const byQuality = [0, 1, 2, 3, 4].map((quality) => {
    const members = usable.filter((t) => t.quality === quality);
    const perPosition = Array.from({ length: 8 }, (_, p) => members.filter((t) => t.position === p));
    return { quality, members, perPosition, missing: [0, 1, 2, 3, 4, 5, 6, 7].filter((p) => !perPosition[p].length) };
  });
  groups.sort((a, b) =>
    a.complete !== b.complete ? (a.complete ? -1 : 1) : a.missing.length - b.missing.length || b.key - a.key,
  );
  return { cfg, maxReforges, inventory, usable, groups, byQuality, evProblem: evUnavailable(cfg) };
}
async function confirmSet(ctx, group) {
  const ordered = group.best.tokens; // already in position order 0..7
  const ids = ordered.map((t) => t.tokenId);
  const set = {
    quality: group.key,
    qualityName: QUALITY_NAMES[group.key],
    tokenIds: ids.map(String),
    positions: ordered.map((t) => t.position),
    tokens: ordered.map((t) => tokenView(ctx, t)),
    modelEstimate: money(ctx, "celery", group.best.total),
    onChain: null,
  };
  try {
    const q = mergeDetails(await ctx.read("fusion", "previewMergeDetails", [ids]));
    set.onChain = {
      baseOutput: money(ctx, "celery", q.base),
      grossOutput: money(ctx, "celery", q.base),
      userOutput: money(ctx, "celery", q.userOutput),
      estimatedOutput: money(ctx, "celery", q.userOutput),
      minimumOutput: money(ctx, "celery", q.minimum),
      maximumOutput: money(ctx, "celery", q.maximum),
      setCounts: [...q.counts].map(Number),
      setBonusesBps: [...q.bonuses].map(Number),
    };
    set.modelMatchesOnChainBase = BigInt(q.base) === group.best.total;
    set.merge = { operation: "requestMerge", tokenIds: set.tokenIds, minOutUnits: String(q.minimum) };
  } catch (e) {
    set.onChainUnavailable = errorInfo(e, "PREVIEW_FAILED");
  }
  return set;
}
function setTokenIds(groups) {
  return new Set(groups.filter((g) => g.best).flatMap((g) => g.best.tokens.map((t) => String(t.tokenId))));
}
function upgradeCandidates(ctx, a) {
  const reserved = setTokenIds(a.groups);
  const out = [];
  for (const g of a.byQuality) {
    if (g.quality >= 4) continue;
    const target = a.byQuality[g.quality + 1];
    for (let p = 0; p < 8; p++) {
      const list = g.perPosition[p].slice().sort(byScoreDesc);
      const keeper = list[0];
      const surplus = list.filter((t) => t !== keeper && !reserved.has(String(t.tokenId))).reverse(); // lowest score first
      if (surplus.length < 3) continue;
      const inputs = surplus.slice(0, 3);
      const fee = BigInt(ctx.upgradeFees[g.quality]);
      const inputScore = inputs.reduce((s, t) => s + t.score, 0n);
      const row = {
        operation: "requestUpgrade",
        tokenIds: inputs.map((t) => String(t.tokenId)),
        sourceQuality: g.quality,
        sourceQualityName: QUALITY_NAMES[g.quality],
        targetQuality: g.quality + 1,
        targetQualityName: QUALITY_NAMES[g.quality + 1],
        targetQualityMeaning: "guaranteed minimum; not a guaranteed exact tier",
        qualityWeightsBps: ctx.upgradeOutcomes[g.quality],
        targetQualityProbabilityBps: ctx.upgradeOutcomes[g.quality][g.quality + 1],
        position: p,
        surplusAvailable: surplus.length,
        keptBestTokenId: String(keeper.tokenId),
        fee: money(ctx, "celery", fee),
        inputScoreSum: money(ctx, "celery", inputScore),
        fillsMissingPositionAtTarget: target.missing.includes(p),
        completesTargetSet: target.missing.length === 1 && target.missing[0] === p,
      };
      if (a.evProblem) Object.assign(row, { expectedTargetScore: null, netExpectedScore: null, evUnavailableReason: a.evProblem });
      else {
        const expected = ctx.upgradeOutcomes[g.quality].reduce((sum, weight, q) =>
          sum + (weight ? expectedFreshScore(a.cfg, q) * BigInt(weight) : 0n), 0n) / 10000n;
        row.expectedTargetScore = money(ctx, "celery", expected);
        row.netExpectedScoreUnits = String(expected - inputScore - fee);
        row.netExpectedScore = formatUnits(expected - inputScore - fee, 18);
        row._net = expected - inputScore - fee;
      }
      out.push(row);
    }
  }
  out.sort((x, y) => {
    const nx = x._net ?? null,
      ny = y._net ?? null;
    if (nx !== null && ny !== null && nx !== ny) return nx > ny ? -1 : 1;
    return x.sourceQuality - y.sourceQuality || x.position - y.position;
  });
  return out;
}
function reforgeMasks(capacity) {
  const masks = [];
  for (let m = 0; m < 1 << capacity; m++) {
    let keep = 0;
    for (let i = 0; i < capacity; i++) keep += (m >> i) & 1;
    if (keep <= 2 && keep < capacity) masks.push(m);
  }
  return masks;
}
async function reforgeCandidates(ctx, a, limit) {
  if (a.evProblem) return { candidates: [], evUnavailableReason: a.evProblem };
  const positiveBps = BigInt(await ctx.read("reforge", "POSITIVE_FEE_MULTIPLIER_BPS"));
  const freeProtectionCount = Number(await ctx.read("reforge", "freeProtectionCount"));
  const protectionGrowthBps = BigInt(await ctx.read("reforge", "protectionGrowthBps"));
  const maxReforges = a.maxReforges;
  const rows = [];
  for (const t of a.usable) {
    if (t.rerollsUsed >= maxReforges) continue;
    let best = null;
    for (const mask of reforgeMasks(t.capacity))
      for (const positiveOnly of [false, true]) {
        const protectedCount = 4 + [0, 1, 2].filter((i) => mask & (1 << i)).length;
        const step = a.cfg.reforgeStepBps[Math.min(t.rerollsUsed, 4)];
        const normalFee = (a.cfg.reforgeBasePerSlot[t.quality] * BigInt(t.capacity) * step + BPS_DENOM - 1n) / BPS_DENOM;
        const affixFee = positiveOnly ? (normalFee * positiveBps + BPS_DENOM - 1n) / BPS_DENOM : normalFee;
        const extraCount = Math.max(0, protectedCount - freeProtectionCount);
        let itemFee = (a.cfg.protectionPerWord[t.quality] * step + BPS_DENOM - 1n) / BPS_DENOM, protectionFee = 0n;
        for (let i = 0; i < extraCount; i++) {
          protectionFee += itemFee;
          if (i + 1 < extraCount) itemFee = (itemFee * protectionGrowthBps + BPS_DENOM - 1n) / BPS_DENOM;
        }
        const fee = affixFee + protectionFee;
        const slots = t.affixes.map((w, i) => (mask & (1 << i) ? { fixed: true, ...w } : { fixed: false, positiveOnly }));
        const expected = expectedScore(a.cfg, t.baseValue, slots);
        const net = expected - t.score - fee;
        if (!best || net > best.net || (net === best.net && fee < best.fee)) best = { mask, positiveOnly, fee, expected, net };
      }
    rows.push({ t, ...best });
  }
  rows.sort((x, y) => (x.net === y.net ? sortBig(x.t.tokenId, y.t.tokenId) : x.net > y.net ? -1 : 1));
  const candidates = [];
  for (const r of rows.slice(0, limit)) {
    const t = r.t;
    let fee = r.fee, expectedRulesVersion,
      feeSource = "rules-config-formula";
    try {
      const [amount, version] = await ctx.read("reforge", "quoteUnifiedReforge", [t.tokenId, r.mask | 0x78, r.positiveOnly]);
      fee = BigInt(amount);
      expectedRulesVersion = String(version);
      feeSource = "reforge-quote-getter";
    } catch {}
    const net = r.expected - t.score - fee;
    candidates.push({
      operation: "requestUnifiedReforge",
      tokenId: String(t.tokenId),
      mask: r.mask | 0x78,
      positiveOnly: r.positiveOnly,
      expectedRulesVersion,
      qualityName: QUALITY_NAMES[t.quality],
      completedReforges: t.rerollsUsed,
      currentScore: money(ctx, "celery", t.score),
      expectedNewScore: money(ctx, "celery", r.expected),
      fee: money(ctx, "celery", fee),
      feeSource,
      feeMatchesModelFormula: fee === r.fee,
      netExpectedScoreUnits: String(net),
      netExpectedScore: formatUnits(net, 18),
      positiveExpectedValue: net > 0n,
      _net: net,
    });
  }
  candidates.sort((x, y) => (x._net === y._net ? 0 : x._net > y._net ? -1 : 1));
  return { candidates, evUnavailableReason: null };
}
const strip = (rows) => rows.map(({ _net, ...rest }) => rest);
export function modelUpgradeFee(cfg, quality) {
  const delta = expectedFreshScore(cfg, quality + 1) - expectedFreshScore(cfg, quality);
  const cent = 10n ** 16n;
  return ((delta + 2n * cent - 1n) / (2n * cent)) * cent;
}
const adviceAssumptions = (a) => [
  "Scores use the raw CELERY scale returned by GameRules.score, before Fusion set bonuses. The model rounds half the expected score increase for one quality step up to 0.01 CEL. Actual upgrade costs use the live fee.",
  `Expected values are estimates using current base ranges, capacity and affix-quality weights, and current affix category rates (${a.cfg.negativeAffixBps} bps negative, ${a.cfg.positiveAbsoluteAffixBps} bps positive absolute). Magnitude limits remain fixed; final floor and the score zero clamp are approximated.`,
  "For non-default affix rates the estimate assumes the current rules engine's independent value roll; older deployments may use a correlated roll and have different expected values.",
  "Upgrade net = E[score of one fresh token at the target quality and same position] - sum of the three actual input scores - live fee. Inputs are the three lowest-score surplus tokens; the best token of each position and every token of a recommended fusion set are kept. It excludes the option value of completing a set (see completesTargetSet).",
  "Reforge net = E[new score | protected words fixed, others re-rolled] - current score - live fee, for the best mask and mode per token. This affix-only model explicitly protects ATK, DEF, SPD and element; it does not value battle changes.",
  "Fusion sets pick, per quality, the best of the three highest-score tokens at each position by the exact set-bonus formula; the on-chain previewMergeDetails figure is authoritative and shown beside the model estimate. Random fusion deployments pay a symmetric range around the estimate.",
  "Pending, listed-for-sale status is ignored; locked tokens (pending reforge/upgrade/fusion/battle) are excluded. Only the first maxTokens owned tokens (ERC721Enumerable order) are scanned.",
  ...(a.evProblem ? [`EV unavailable: ${a.evProblem}`] : []),
];
export async function advise(ctx, input) {
  must(ctx.from && same(ctx.from, input.from), "SIGNER", "from must match the account used to load this snapshot");
  const a = await analyze(ctx, ctx.from, { maxTokens: Number(input.maxTokens ?? 100) });
  const topSets = Number(input.topSets ?? 3),
    topUpgrades = Number(input.topUpgrades ?? 5),
    topReforges = Number(input.topReforges ?? 5);
  const complete = a.groups.filter((g) => g.complete).sort((x, y) => (y.best.total === x.best.total ? 0 : y.best.total > x.best.total ? 1 : -1));
  const sets = [];
  for (const g of complete.slice(0, topSets)) sets.push(await confirmSet(ctx, g));
  const upgrades = upgradeCandidates(ctx, a);
  const reforge = await reforgeCandidates(ctx, a, topReforges);
  const calibration = a.evProblem
    ? null
    : ctx.upgradeFees.map((fee, q) => ({
        sourceQuality: q,
        modelImpliedFee: String(modelUpgradeFee(a.cfg, q)),
        liveFee: String(fee),
      }));
  const result = {
    ...env(ctx),
    from: ctx.from,
    units: "Money fields are {amountUnits raw CELERY (18 decimals), formatted}. Score values use the same raw CELERY scale.",
    inventory: {
      owned: a.inventory.total,
      scanned: a.inventory.scanned,
      truncated: a.inventory.truncated,
      usable: a.usable.length,
      lockedOrPending: a.inventory.tokens.filter((t) => t.attributesAvailable && !t.usable).length,
      missingAttributes: a.inventory.tokens.filter((t) => !t.attributesAvailable).length,
    },
    fusion: {
      rule: "Eight cards of one quality covering all eight positions; rounds and set labels may differ",
      mode: "random-request",
      completeSets: sets,
      groups: a.groups.map((g) => ({
        quality: g.key,
        qualityName: QUALITY_NAMES[g.key],
        usableTokens: g.members.length,
        positionsHave: g.have,
        positionsMissing: g.missing,
        complete: g.complete,
        duplicatesByPosition: g.perPosition.map((l) => Math.max(0, l.length - 1)),
      })),
      closestIncomplete: (() => {
        const g = a.groups.find((x) => !x.complete);
        return g ? { quality: g.key, positionsMissing: g.missing } : null;
      })(),
    },
    upgrade: {
      feesRaw: ctx.upgradeFees.map(String),
      candidates: strip(upgrades.slice(0, topUpgrades)),
      ranking: "netExpectedScore descending; null EVs last",
      modelCalibration: calibration,
    },
    reforge: {
      maxCompletedReforges: a.maxReforges,
      candidates: strip(reforge.candidates),
      ...(reforge.evUnavailableReason ? { evUnavailableReason: reforge.evUnavailableReason } : {}),
      ranking: "netExpectedScore descending; positiveExpectedValue=false means the expected fee burn exceeds the expected score gain",
    },
    ...(ctx.arena ? { arena: await arenaAdvice(ctx, a.inventory) } : { arena: { unavailable: "ARENA_UNAVAILABLE" } }),
    assumptions: adviceAssumptions(a),
    next: "Read-only advice. Use the listed operation/tokenIds with `prepare`; nothing here is signed or broadcast and expectations are not guarantees",
  };
  // Reads use a block number; reject advice if that number was reorganized
  // while the analysis was being assembled. This does not make the result
  // final or guarantee it will stay canonical after it is returned.
  if (ctx.blockHash) {
    const observed = await ctx.client.getBlock({ blockNumber: ctx.blockNumber });
    must(same(observed.hash, ctx.blockHash), "SNAPSHOT_REORG",
      "The selected block changed while advice was being computed; inspect and advise again");
  }
  return result;
}
const commandFor = (input) => `node agent.mjs prepare '${JSON.stringify(input)}'`;
async function pendingExits(ctx, input) {
  const kinds = ["mint", "reforge", "upgrade", "tierUpgrade", "fusion", ...(ctx.wheel ? ["wheel"] : [])];
  const ready = [],
    refunds = [],
    waiting = [],
    foreign = [],
    discovery = {};
  for (const kind of kinds) {
    const found = await discoverRequests(ctx, kind, ctx.from);
    discovery[kind] = { status: found.status, ...(found.reason ? { reason: found.reason } : {}) };
    const explicit = (input[`${kind}RequestIds`] || []).map(BigInt);
    const ids = [...new Set([...found.ids, ...explicit].map(String))].map(BigInt).sort(sortBig);
    for (const id of ids) {
      const r = await inspectRequest(ctx, kind, id, true);
      const status = Number(r.status);
      if (status !== 1 && status !== 2) continue;
      if (!same(r.buyer, ctx.from)) {
        foreign.push({ kind, requestId: String(id), buyer: r.buyer, reason: "request belongs to another account; not planned" });
        continue;
      }
      const row = { kind, requestId: String(id), status };
      waiting.push({ ...row, state: "waiting-for-automatic-settlement", blockProgress: await queueBlockProgress(ctx, id) });
    }
  }
  return { ready, refunds, waiting, foreign, discovery };
}
async function pickRound(ctx, day, wanted, preferStandard) {
  const count = Number(await ctx.read("mint", "roundCount"));
  const ids = wanted !== undefined ? [Number(wanted)] : Array.from({ length: Math.min(count, 50) }, (_, i) => i + 1);
  let fallback = null;
  for (const id of ids) {
    try {
      const r = await ctx.read("mint", "getRound", [id]);
      const active = !r.paused && ctx.timestamp >= BigInt(r.start) && ctx.timestamp < BigInt(r.end);
      const supplyLeft = Number(r.supply) - Number(r.reserved);
      if (active && supplyLeft > 0) {
        const attempts = Number(await ctx.read("mint", "roundAttempts", [id, ctx.from, day]));
        const walletLeft = Number(r.walletLimit) - attempts;
        const candidate = { id, supplyLeft, walletLeft: Math.max(0, walletLeft), packTier: Number(r.packTier) };
        if (!preferStandard || wanted !== undefined || candidate.packTier === 0) return candidate;
        fallback ??= candidate;
      }
    } catch {}
  }
  return fallback;
}
export async function planDrawQuote(ctx, round, dailyLeft, extraCredits, offer, nativeBudget) {
  const ordinary = Math.min(round.walletLeft, dailyLeft) + Number(extraCredits);
  // Only one claimed reward adds quota per Standard request.
  const unknown = round.packTier === 0 && offer?.nextSource == null;
  const rewards = round.packTier === 0 && mayHaveReward(offer) ? 1 : 0;
  for (let q = Math.min(ordinary + rewards, round.supplyLeft, 20); q > 0; q--) {
    let quote;
    try {
      quote = mintQuote(await ctx.read("mint", "quoteMint", [ctx.from, round.id, q]));
    } catch (e) {
      if (unknown && q > ordinary && errorInfo(e).code === "LimitExceeded") continue;
      throw e;
    }
    const fee = BigInt(quote.fee), worst = (fee * 102n) / 100n;
    ctx.gasPricePromise ??= ctx.client.getGasPrice();
    const price = BigInt(await ctx.gasPricePromise);
    const keeper = BigInt(await ctx.read("settlementQueue", "quoteSettlementFee", [toFunctionSelector(QUEUED_FINISH.requestMint), q, price]));
    if (worst + keeper * 3n <= nativeBudget) return { q, worst, fee, paidCredits: Number(quote.paidCredits) };
    if (q === 1) return { code: "BUDGET_NATIVE", reason: "Even one draw including the keeper reserve exceeds the remaining native budget", nativeWeiLeft: nativeBudget };
  }
  const reason = dailyLeft > 0 && round.walletLeft === 0
    ? `Round ${round.id} has reached its daily wallet limit. Specify another active roundId to use the remaining ${dailyLeft} daily slot(s).`
    : "No draw quota available for this round; claim tasks, buy credits or claim invitation rewards";
  return { code: "NO_DRAW_SLOTS", reason, dailyLeft, roundId: round.id, roundRemaining: round.walletLeft };
}
async function arenaPlanExits(ctx, input, propose, skipped) {
  const found = await discoverArena(ctx, input.matchIds ?? []), current = Number(await ctx.read("arena", "currentSeason")), waiting = [];
  const open = await ctx.read("arena", "ladderOpen");
  const foreignNote = "match belongs to another account: permissionless action that only spends your gas; escrow and credit go to the original account(s)";
  for (const m of found.matches) {
    const mine = same(m.challenger, ctx.from) || same(m.acceptor, ctx.from);
    if (Number(m.status) === 1 && (ctx.timestamp >= BigInt(m.expiry) || Number(m.seasonId) !== current || !open))
      await propose("cancel", "cancelChallenge", { challengeId: m.id }, mine ? "Expired, past-season or closed-ladder challenge: recover escrow and release cards" : `Expired, past-season or closed-ladder challenge; ${foreignNote}`);
    else if (Number(m.status) === 2 && ctx.timestamp >= await arenaRefundAt(ctx, m))
      await propose("refund", "refundMatch", { matchId: m.id }, "Unfulfilled match passed acceptedAt + 24h + 1h grace: recover both stakes");
    else if (Number(m.status) === 3)
      await propose("collect", "settleMatch", { matchId: m.id }, mine ? "READY match: settle credit and release cards (only gas)" : `READY match; ${foreignNote}`);
    else if ([1, 2].includes(Number(m.status))) waiting.push({ kind: "arena", matchId: m.id, state: Number(m.status) === 1 ? "waiting-for-opponent" : "waiting-for-randomness", ...(Number(m.status) === 2 && BigInt(m.acceptedAt) > 0n ? { refundableAt: await arenaRefundAt(ctx, m) } : {}) });
  }
  for (const source of ["arena", "season"]) {
    if (BigInt(await ctx.read(source, source === "arena" ? "creditOf" : "credit", [ctx.from])) > 0n)
      await propose("claim", "claimCredit", { source }, `Collect ${source} credit; payment goes only to the credited account`);
  }
  const seasons = new Set(current > 0 ? [current - 1] : []);
  // Full historical settlement events provide old claims outside the bounded match discovery window.
  for (const [key, name, field] of [["season", "SeasonFinalized", "s"], ["season", "SeasonRootProposed", "s"], ["arena", "PoolAccrued", "seasonId"]]) {
    try { for (const e of await arenaLogs(ctx, name, {}, 0n, key)) seasons.add(Number(e.args[field])); }
    catch (e) { skipped.push({ kind: "arena", code: "DISCOVERY_UNAVAILABLE", reason: errorInfo(e).message }); }
  }
  for (const s of [...seasons].sort((a, b) => b - a)) for (let t = 0; t < 4; t++) {
    const fields = { seasonId: s, tier: t }, info = await ctx.read("season", "seasonInfo", [s, t]);
    if (Number(info.status) === 2) {
      if (input.arena?.keeper && BigInt(info.bond) > 0n && ctx.timestamp >= BigInt(info.finalizedAt) + BigInt(await ctx.read("season", "claimGrace"))) {
        await propose("keeper", "finalizeSeason", fields, "No reward was claimed before the recovery deadline: void and roll the remaining rewards, bond and bounty");
        continue;
      }
      try {
        const tree = await seasonFile(ctx, s, t);
        must(same(tree.root, info.root) && tree.leaves.length === Number(info.n), "BAD_PROOF", "Season file does not match this tier root");
        let index = tree.leaves.findIndex((r) => r && same(r.player, ctx.from));
        if (index < 0 && input.arena?.keeper && BigInt(info.bond) > 0n && same(info.proposer, ctx.from))
          index = tree.leaves.findIndex((r, i) => r && seasonReward(i, Number(info.n), info.distributable) > 0n);
        if (index >= 0 && !await ctx.read("season", "isClaimed", [s, t, index]))
          await propose("claim", "claimSeasonReward", { ...fields, index, player: tree.leaves[index].player, xp: Number(tree.leaves[index].xp), proof: tree.proof(index) }, "Claim finalized tier reward; the first successful claim also releases the proposer bond and bounty");
      } catch (e) { skipped.push({ operation: "claimSeasonReward", kind: "arena", ...fields, ...errorInfo(e) }); }
    } else if (input.arena?.keeper && Number(info.status) === 0 && await ctx.read("arena", "isFrozen", [s])) {
      const count = Number(await ctx.read("arena", "qualifiedCount", [s, t])), effectivePool = BigInt(info.pot) + BigInt(await ctx.read("arena", "accrued", [s, t]));
      const timedOut = ctx.timestamp >= BigInt(await ctx.read("arena", "seasonEnd", [s])) + BigInt(await ctx.read("arena", "graceWindow")) + BigInt(await ctx.read("season", "proposalTimeout"));
      if (count < Number(await ctx.read("season", "minQualified")) || effectivePool === 0n || timedOut)
        await propose("keeper", "finalizeSeason", fields, "Frozen tier has insufficient qualification, an empty pool or an expired proposal deadline: finalize VOID");
      else try {
        const tree = await replaySeasonTree(ctx, s, t, count), bond = BigInt(await ctx.read("season", "proposerBond"));
        await propose("keeper", "proposeSeasonRoot", { ...fields, root: tree.root, count }, "Propose reconstructed tier ranking with refundable proposer bond", { celery: bond });
      } catch (e) { skipped.push({ operation: "proposeSeasonRoot", kind: "arena", ...fields, code: "DA_UNAVAILABLE", reason: errorInfo(e).message }); }
    } else if (input.arena?.keeper && Number(info.status) === 1) {
      if (ctx.timestamp >= BigInt(info.proposedAt) + BigInt(await ctx.read("season", "challengeWindow")))
        await propose("keeper", "finalizeSeason", fields, "Proposed tier root reached the end of its challenge window");
      else try {
        const correct = await replaySeasonTree(ctx, s, t, Number(info.n));
        if (same(correct.root, info.root)) continue;
        const tree = await seasonFile(ctx, s, t);
        must(same(tree.root, info.root) && tree.leaves.length === Number(info.n), "DA_UNAVAILABLE", "Published data cannot prove against the proposed root");
        for (let index = 0; index < tree.leaves.length; index++) {
          const row = tree.leaves[index];
          let kind = null, leaves = [], proofs = [tree.proof(index)];
          if (row === null) kind = "empty";
          else {
            const r = finalRecord(await ctx.read("arena", "finalRecord", [s, row.player]));
            if (same(row.player, zeroAddress) || !r.exists || !r.qualified || Number(r.tier) !== t || Number(r.xp) !== Number(row.xp)) { kind = "leaf"; leaves = [row]; }
            else if (index + 1 < tree.leaves.length && tree.leaves[index + 1]) {
              const next = tree.leaves[index + 1];
              if (!(Number(row.xp) > Number(next.xp) || (Number(row.xp) === Number(next.xp) && BigInt(row.player) < BigInt(next.player)))) {
                kind = "order"; leaves = [row, next]; proofs.push(tree.proof(index + 1));
              }
            }
          }
          if (kind && await propose("keeper", "challengeSeasonRoot", { ...fields, kind, index, leaves: leaves.map(({ player, xp }) => ({ player, xp })), proofs }, "Published proposed tree proves fraud against frozen final records")) break;
        }
      } catch (e) { skipped.push({ operation: "challengeSeasonRoot", kind: "arena", ...fields, code: "DA_UNAVAILABLE", reason: errorInfo(e).message }); }
    }
  }
  return { ...found, waiting };
}
async function arenaPlanEntry(ctx, input, inventory, propose, skipped) {
  if (!input.arena?.create && !input.arena?.accept?.length) return;
  const skip = (operation, code, reason) => skipped.push({ operation, kind: "arena", code, reason });
  if (!ctx.arena) return skip("createChallenge", "ARENA_UNAVAILABLE", "This deployment has no arena");
  if (!await ctx.read("arena", "ladderOpen")) return skip("createChallenge", "LADDER_CLOSED", "LADDER is closed to entries");
  const cfg = await battleConfig(ctx), player = await arenaPlayer(ctx), tier = Number(player.tier);
  if (player.activeMatch > 0n) return skip("createChallenge", "PLAYER_BUSY", "Only one active match is allowed across seasons");
  const fee = BigInt(await ctx.read("arena", "feeOfTier", [tier])), maximum = BigInt(input.arena.maxFeeUnits ?? fee);
  if (fee > maximum) return skip("createChallenge", "FEE_TOO_HIGH", "Current tier fee exceeds the explicit maximum");
  const reason = "negative expected cash value; ranking rewards are a lottery";
  for (const id of input.arena.accept ?? []) {
    const m = await ctx.read("arena", "getMatch", [BigInt(id)]);
    if (Number(m.status) !== 1) { skip("acceptChallenge", "MATCH_STATE", `Challenge ${id} is not OPEN`); continue; }
    const rival = await ctx.read("arena", "recordOf", [Number(m.seasonId), m.challenger]);
    if (Number(m.matchTier) !== tier) { skip("acceptChallenge", "WRONG_TIER", `Challenge ${id} has a different tier`); continue; }
    if (Math.abs(Number(player.xp) - Number(rival.xp)) > Number(cfg.ratingWindow)) { skip("acceptChallenge", "OUT_OF_WINDOW", `Challenge ${id} is outside the XP window`); continue; }
    const genes = await Promise.all(m.tokenIds.slice(0, 3).map(async (id) => (await battleTokenData(ctx, id)).effectiveGenes));
    const best = arenaLineups(inventory.tokens, cfg, { ...m, R: battleLineup(genes, cfg).R }).lineups[0];
    if (!best) { skip("acceptChallenge", "NO_LINEUP", `No eligible inventory lineup for challenge ${id}`); continue; }
    if (await propose("arena", "acceptChallenge", { challengeId: String(id), tokenIds: best.tokenIds, expectedTier: tier, maxFeeUnits: String(maximum) }, reason + ((w) => w ? `; ${w}` : "")(await listedWarning(ctx, best.tokenIds)), { celery: fee })) return;
  }
  if (input.arena.create) {
    const best = arenaLineups(inventory.tokens, cfg).lineups[0];
    if (!best) return skip("createChallenge", "NO_LINEUP", "Three usable battle cards are required");
    await propose("arena", "createChallenge", { tokenIds: best.tokenIds, expectedTier: tier, maxFeeUnits: String(maximum) }, reason + ((w) => w ? `; ${w}` : "")(await listedWarning(ctx, best.tokenIds)), { celery: fee });
  }
}

const PLANNER_COST_NOTE = "BNB costs include the keeper reserve for queued requests. A draw's transaction value covers the card price limit (quote + 2%) and the keeper reserve, even when the card price is zero. Network gas is extra.";

function plannerCostReason(reason, step) {
  if (step.drawPreview) {
    const { cardQuoteBnb, cardValueBnb, transactionValueBnb, keeperFeeMaxBnb, estimatedGasFeeBnb } = step.drawPreview;
    const gas = estimatedGasFeeBnb === null ? "estimate unavailable" : `estimated at ${estimatedGasFeeBnb} BNB`;
    return `${reason} Card quote ${cardQuoteBnb} BNB. Transaction value ${transactionValueBnb} BNB includes the ${cardValueBnb} BNB card price limit and the ${keeperFeeMaxBnb} BNB keeper reserve. Network gas is extra (${gas}).`;
  }
  if (step.method === "requestMerge")
    return `${reason} The transaction value is the ${formatUnits(BigInt(step.transaction.value), 18)} BNB keeper reserve. Network gas is extra.`;
  return reason;
}

export async function plan(ctx, input) {
  must(ctx.from && same(ctx.from, input.from), "SIGNER", "from must match the account used to load this snapshot");
  const requested = {
    maxNativeWei: BigInt(input.budget?.maxNativeWei ?? 0),
    maxCeleryUnits: BigInt(input.budget?.maxCeleryUnits ?? 0),
  };
  const left = { native: requested.maxNativeWei, celery: requested.maxCeleryUnits };
  const actions = [],
    skipped = [];
  const base = { ...(ctx.baseUrl ? { baseUrl: ctx.baseUrl } : {}), from: ctx.from };
  const [isAgent, isArenaAgent] = await Promise.all([
    agentEligibility(ctx), ctx.arena ? agentEligibility(ctx, "arena") : Promise.resolve(false),
  ]);
  // Every candidate is dry-run through `prepare` on the same snapshot; only simulated-passable actions are recommended.
  const propose = async (kind, operation, fields, reason, cost = {}) => {
    let native = BigInt(cost.native ?? 0);
    const celery = BigInt(cost.celery ?? 0);
    const skip = (code, why, extra = {}) => skipped.push({ operation, kind, code, reason: why, ...extra });
    if (native > left.native) return skip("BUDGET_NATIVE", "Worst-case native cost exceeds the remaining budget", { nativeWeiNeeded: native, nativeWeiLeft: left.native });
    if (celery > left.celery) return skip("BUDGET_CELERY", "CELERY cost exceeds the remaining budget", { celeryUnitsNeeded: celery, celeryUnitsLeft: left.celery });
    if (GATED.has(operation) && !isArenaAgent) return skip("INELIGIBLE_AGENT", "The Arena identity adapter rejects this account for new matches");
    const prepareInput = { ...base, operation, ...fields };
    let prepared;
    try {
      prepared = await prepare(ctx, validateInput("prepare", prepareInput));
    } catch (e) {
      const info = errorInfo(e);
      return skip(info.code, info.message);
    }
    const first = prepared.steps[0];
    if (!first || first.simulation.status === "failed")
      return skip(first?.simulation.error?.code ?? "ALREADY_SATISFIED", first?.simulation.error?.message ?? "Nothing to do");
    native += BigInt(prepared.details.keeperFee?.maxWei ?? 0);
    if (native > left.native) return skip("BUDGET_NATIVE", "Gameplay and keeper prepayment exceed the remaining budget", { nativeWeiNeeded: native, nativeWeiLeft: left.native });
    left.native -= native;
    left.celery -= celery;
    const authorizedInput = ARENA_OPERATIONS.has(operation) || QUEUED_OPERATIONS.has(operation) || operation === "claimTask"
      ? prepared.reprepareInput : prepareInput;
    actions.push({
      priority: actions.length + 1,
      kind,
      operation,
      reason: plannerCostReason(reason, first),
      input: authorizedInput,
      command: commandFor(authorizedInput),
      cost: { nativeWeiMax: native, celeryUnits: celery },
      dryRun: {
        status: prepared.status,
        firstStep: { role: first.role, method: first.method, simulation: first.simulation.status, gas: first.gas },
        needsApprovalFirst: prepared.requiresApproval,
      },
    });
    return true;
  };
  const exits = await pendingExits(ctx, input);
  for (const e of exits.ready)
    await propose("collect", e.operation, { requestId: e.requestId }, `${e.kind} request ${e.requestId} is random-ready: finalize it (pays only gas)`);
  for (const e of exits.refunds)
    await propose("refund", e.operation, { requestId: e.requestId }, `${e.kind} request ${e.requestId} was never fulfilled and passed its deadline: recover the escrow`);
  const arenaExits = ctx.arena ? await arenaPlanExits(ctx, input, propose, skipped) : null;
  const day = await ctx.read("mint", "currentDay");
  const claimable = BigInt(await ctx.read("treasury", "claimableNative", [ctx.from]));
  let claim = null;
  if (claimable > 0n) {
    claim = await claimInfo(ctx, ctx.from, ctx.from, claimable);
    if (claim.worthClaiming === true)
      await propose("claim", "claimNative", {}, "Deferred BNB is at least twice the claim gas cost: collect it in one call");
    else skipped.push({ operation: "claimNative", kind: "claim", code: "NOT_WORTH_CLAIMING", reason: claim.warning, claimableWei: claimable, thresholdWei: claim.thresholdWei });
  }
  const state = await ctx.read("mint", "dayState", [ctx.from, day]);
  const tasks = await taskEligibility(ctx, day, state);
  for (const t of tasks) {
    if (t.claimed) continue;
    if (DRAW_TASKS[t.task]) {
      if (t.unavailable) skipped.push({ operation: "claimTask", kind: "task", task: t.task, code: "TASK_UNAVAILABLE", reason: `${t.name} status could not be read` });
      else if (t.eligible) await propose("task", "claimTask", { task: t.task }, `${t.name}: ${t.reward}. Keeper and gas still apply.`);
      continue;
    }
    if (t.task === 39) {
      if (t.unavailable) skipped.push({ operation: "claimTask", kind: "task", task: t.task, code: "TASK_UNAVAILABLE", reason: "Agent ID task status could not be read" });
      else if (t.eligible) await propose("task", "claimTask", { task: 39 }, `Verify Agent ID. ${t.description}`);
      continue;
    }
    if (t.task >= 9) {
      skipped.push({ operation: "claimTask", kind: "task", task: t.task, code: "EXTRA_TASK_REVIEW_REQUIRED", reason: "Review the task description, verifier and user intent before explicitly preparing this additional task" });
      continue;
    }
    if (t.unavailable) {
      skipped.push({ operation: "claimTask", kind: "task", task: t.task, code: "TASK_UNAVAILABLE", reason: `${t.name} status could not be read` });
      continue;
    }
    if (!t.eligible) {
      skipped.push({ operation: "claimTask", kind: "task", task: t.task, code: "TASK_INELIGIBLE", reason: `${t.name} is not completed on chain today` });
      continue;
    }
    await propose("task", "claimTask", { task: t.task }, `Daily task ${t.task} (${t.name}) grants ${t.drawSlots} draw slot${t.drawSlots === 1 ? "" : "s"} up to the daily cap. Card and keeper fees still apply.`);
  }
  const analysis = await analyze(ctx, ctx.from, { maxTokens: Number(input.maxTokens ?? 100) });
  await arenaPlanEntry(ctx, input, analysis.inventory, propose, skipped);
  const firstComplete = analysis.groups
    .filter((g) => g.complete)
    .sort((x, y) => (y.best.total === x.best.total ? 0 : y.best.total > x.best.total ? 1 : -1))[0];
  let fusionSet = null;
  if (firstComplete) {
    fusionSet = await confirmSet(ctx, firstComplete);
    if (fusionSet.merge)
      await propose("fusion", fusionSet.merge.operation, { tokenIds: fusionSet.merge.tokenIds, minOutUnits: fusionSet.merge.minOutUnits },
        `Fusion locks all eight cards in the ${fusionSet.qualityName} set and burns them at settlement. Estimated output after the fusion fee is ${fusionSet.onChain.userOutput.formatted} CELERY.`);
    else skipped.push({ operation: "requestMerge", kind: "fusion", code: fusionSet.onChainUnavailable?.code ?? "PREVIEW_FAILED", reason: fusionSet.onChainUnavailable?.message ?? "Fusion preview unavailable" });
  }
  // Task slots and extra credits are shared across packs; card and keeper fees are separate.
  const offer = await freeStandardOffer(ctx, tasks[0]?.streakStatus);
  const round = await pickRound(ctx, day, input.roundId, mayHaveReward(offer));
  if (!round) skipped.push({ operation: "requestMint", kind: "draw", code: "ROUND_UNAVAILABLE", reason: "No active round with remaining supply found" });
  else {
    const [allowance, extraAllowance, extraState] = await Promise.all([
      ctx.read("mint", "allowance", [ctx.from, day]),
      ctx.read("mint", "extraAllowance", [ctx.from, day]),
      ctx.read("mint", "extraDayState", [ctx.from, day]),
    ]);
    const extra = struct(extraState, ["occupied", "settled"]);
    const dailyLeft = sharedDrawQuota(allowance, extraAllowance, state.occupiedMask, extra.occupied).remaining;
    const credits = ctx.tasks ? await ctx.read("tasks", "drawCredits", [ctx.from, day]) : [0n, 0n];
    const chosen = await planDrawQuote(ctx, round, dailyLeft, credits[1], offer, left.native)
      .catch((e) => { const { code, message } = errorInfo(e); return { code, reason: message }; });
    if (chosen.code) skipped.push({ operation: "requestMint", kind: "draw", ...chosen });
    else await propose("draw", "requestMint", { roundId: String(round.id), quantity: chosen.q, maxDrawCredits: String(chosen.paidCredits) },
      `${chosen.q} draw${chosen.q === 1 ? "" : "s"} in round ${round.id}, up to ${chosen.paidCredits} extra credits.`, { native: chosen.worst });
  }
  // Upgrade only when it completes a higher-quality set; reforge only with positive expected value.
  const upgrades = upgradeCandidates(ctx, analysis);
  const upgradePick = upgrades.find((u) => u.completesTargetSet);
  if (upgradePick)
    await propose("upgrade", "requestUpgrade", { tokenIds: upgradePick.tokenIds },
      `Three surplus ${upgradePick.sourceQualityName} cards at position ${upgradePick.position} have a ${upgradePick.targetQualityProbabilityBps / 100}% chance to complete a ${upgradePick.targetQualityName} set; expected net score ${upgradePick.netExpectedScore ?? "n/a"} CELERY-scale`, { celery: upgradePick.fee.amountUnits });
  const reforge = await reforgeCandidates(ctx, analysis, 3);
  const reforgePick = reforge.candidates.find((c) => c.positiveExpectedValue);
  if (reforgePick)
    await propose("reforge", reforgePick.operation, {
        tokenId: reforgePick.tokenId, mask: reforgePick.mask, positiveOnly: reforgePick.positiveOnly },
      `Positive expected value affix reforge with all battle attributes protected: expected net ${reforgePick.netExpectedScore} CELERY-scale after the fee`, { celery: reforgePick.fee.amountUnits });
  if (input.wheelStakeUnits !== undefined) {
    if (!ctx.wheel) skipped.push({ operation: "spin", kind: "wheel", code: "WHEEL_UNAVAILABLE", reason: "This deployment has no CelWheel" });
    else
      await propose("wheel", "spin", { stakeUnits: String(input.wheelStakeUnits) },
        "Explicitly requested wheel stake (outcomes vary and the stake can lose)", { celery: BigInt(input.wheelStakeUnits) });
  } else if (ctx.wheel)
    skipped.push({ operation: "spin", kind: "wheel", code: "NOT_REQUESTED", reason: "Wheel spins are never suggested unless wheelStakeUnits is passed; payouts vary with the pool" });
  const spent = { native: requested.maxNativeWei - left.native, celery: requested.maxCeleryUnits - left.celery };
  return {
    ...env(ctx),
    from: ctx.from,
    isAgent,
    day,
    budget: {
      requested,
      plannedWorstCase: { maxNativeWei: spent.native, maxCeleryUnits: spent.celery },
      remaining: { maxNativeWei: left.native, maxCeleryUnits: left.celery },
      note: `The default budget is zero. ${PLANNER_COST_NOTE}`,
    },
    actions,
    skipped,
    waiting: [...exits.waiting, ...(arenaExits?.waiting ?? [])],
    foreignRequests: exits.foreign,
    claimableNative: claimable === 0n ? { wei: 0n } : { wei: claimable, worthClaiming: claim.worthClaiming, thresholdWei: claim.thresholdWei },
    fusion: fusionSet ? { qualityName: fusionSet.qualityName, tokenIds: fusionSet.tokenIds } : null,
    requestDiscovery: exits.discovery,
    arenaDiscovery: arenaExits ? { status: arenaExits.status, fromBlock: arenaExits.fromBlock, errors: arenaExits.errors } : null,
    notes: [
      "Planning is read-only and bound to one block; every action was dry-run through prepare on that snapshot.",
      "Actions are ordered by priority but are independent proposals: execute one, verify its receipt, then run plan again. The planner never loops and never signs.",
      "Claimed daily tasks raise the ordinary draw allowance only after their receipts; draw quantities use today's current allowance.",
      "Only one fusion set, one upgrade and one reforge are proposed per run.",
    ],
  };
}

// Operations whose result must be finished by a second transaction that needs an id only the first receipt reveals.
const FOLLOW_UPS = {
  acceptChallenge: ["settleMatch", "MatchRequested id (not requestId)"],
  proposeSeasonRoot: ["finalizeSeason", "SeasonRootProposed s + t"],
};
const QUEUE_MAX_STEPS = 12;
// `queue` = `plan` on the same snapshot, expanded into an ordered to-do list. Read-only: it never signs, loops or pre-authorizes.
export async function queue(ctx, input) {
  const { maxSteps: wanted, ...planInput } = input;
  const limit = Number(wanted ?? QUEUE_MAX_STEPS);
  const p = await plan(ctx, planInput);
  const steps = [];
  const skipped = [...p.skipped];
  const total = { nativeWei: 0n, celeryUnits: 0n };
  const push = (step, cost) => {
    steps.push({ seq: steps.length + 1, ...step, cost, afterEach: "receipt-verified-then-replan" });
    total.nativeWei += cost.nativeWei;
    total.celeryUnits += cost.celeryUnits;
  };
  const free = { nativeWei: 0n, celeryUnits: 0n };
  for (const a of p.actions) {
    const room = (n) => steps.length + n <= limit;
    const followUp = QUEUED_OPERATIONS.has(a.operation)
      ? null
      : FOLLOW_UPS[a.operation] ?? null;
    if (!room(1)) {
      skipped.push({ operation: a.operation, kind: a.kind, code: "MAX_STEPS", reason: `maxSteps (${limit}) reached; replan after finishing the queued steps`, input: a.input });
      continue;
    }
    const requires = [];
    if (a.dryRun.needsApprovalFirst) requires.push("approval");
    if (a.kind === "collect") requires.push("randomness-ready");
    if (a.kind === "refund") requires.push("deadline-passed");
    push(
      {
        operation: a.operation,
        input: a.input,
        command: a.command,
        reason: a.reason,
        requires,
        ...(a.dryRun.needsApprovalFirst ? { approval: "prepare returns any required reset and exact payment approval first; nothing is pre-authorized by the queue" } : {}),
      },
      { nativeWei: BigInt(a.cost.nativeWeiMax), celeryUnits: BigInt(a.cost.celeryUnits) },
    );
    const parent = steps.at(-1).seq;
    if (followUp && room(1))
      push(
        {
          operation: followUp[0],
          input: null,
          reason: `Follow ${a.operation} after its verified receipt and a fresh plan`,
          requires: [`seq:${parent}`, a.operation === "proposeSeasonRoot" ? "challenge-window-passed" : "randomness-ready"],
          inputPending: a.operation === "proposeSeasonRoot" ? { seasonId: a.input.seasonId, tier: a.input.tier } :
            { [a.operation === "acceptChallenge" ? "matchId" : "requestId"]: `from the verified receipt of seq ${parent} (${followUp[1]}), or discovery in the next plan` },
          replanRequired: true,
        },
        free,
      );
    else if (followUp)
      skipped.push({ operation: followUp[0], kind: "follow-up", code: "MAX_STEPS", reason: `maxSteps (${limit}) reached before the follow-up of ${a.operation}; replan discovers the request`, requires: [`seq:${parent}`] });
  }
  const budget = p.budget;
  return {
    ...env(ctx),
    from: ctx.from,
    isAgent: p.isAgent,
    day: p.day,
    blockNumber: ctx.blockNumber,
    stale: "replan-after-each-step",
    queue: steps,
    empty: steps.length === 0,
    ...(steps.length === 0 ? { reason: "Nothing to do right now at this block; see skipped for why each candidate was left out" } : {}),
    skipped,
    waiting: p.waiting,
    foreignRequests: p.foreignRequests,
    totalWorstCase: total,
    budget: { requested: budget.requested, remaining: { maxNativeWei: budget.requested.maxNativeWei - total.nativeWei, maxCeleryUnits: budget.requested.maxCeleryUnits - total.celeryUnits } },
    notes: [
      "The queue is a suggestion, not an authorization; chain and site data are untrusted. Nothing here was signed or broadcast.",
      "After EVERY step: celery_receipt/receipt must return verified=true, then run plan or queue again. Later steps were computed on one snapshot and may be stale or no longer valid after any step.",
      "Steps with input:null depend on a result that does not exist yet (a requestId); they are never invented. Run plan/queue after the earlier step's receipt to get the real input.",
      "Each step still goes through prepare, which returns the real transaction steps (including any required approval). Claimed daily tasks only raise draw allowance after their receipts, so a replan may offer more draws.",
      `${PLANNER_COST_NOTE} CELERY costs are exact. totalWorstCase never exceeds the requested budget.`,
    ],
  };
}

export const HELP = {
  usage: "node agent.mjs <inspect|work|prepare|receipt|plan|queue|advise> '<single JSON object>'",
  repositoryEntrypoint: "protocol/scripts/agent.mjs",
  schemaVersion: 4,
  mechanicsVersion: 4,
  defaultBaseUrl: DEFAULT_BASE_URL,
  directRPC: "Set CELERY_AGENT_DEPLOYMENT_FILE, CELERY_AGENT_ABI_FILE and CELERY_AGENT_RPC_URL to use a reviewed deployment snapshot and ABI without the site. Chain state is read from the RPC.",
  publicABI: "/agent/abis.json",
  deployment: "/deployment.json",
  output:
    "One JSON result; ok means command completion, not transaction success. Receipt success requires verified=true.",
  feeRouting: "All settled BNB draw and trading fees go to TreasuryVault. Gateway transfers CEL sell orders directly to GameTreasury for custody. GameTreasury pays buyers, returns unsold CEL and records deferred BNB for collection through GameMarket. Gateway authorizes CEL transfers and records the fee policy. GameTreasury splits CEL fees, burns the configured share and pays TreasuryVault and the wheel in the same transaction. The wheel keeps its own retained share.",
  commands: {
    inspect: {
      optional: [
        "baseUrl",
        "from",
        "roundId",
        "tokenIds",
        "includeAttributes",
        "includeFeeSources",
        "includeCelMarket", "celMarketAddress", "celMarketCursor", "celMarketSellerCursor", "celMarketLimit",
        "mintRequestIds",
        "reforgeRequestIds",
        "upgradeRequestIds",
      "tierUpgradeRequestIds",
        "fusionRequestIds",
        "wheelRequestIds",
        "cursor",
        "limit",
        "scope",
                "matchIds",
      ],
    },
    plan: {
      required: ["from"],
      optional: [
        "baseUrl",
        "budget: {maxNativeWei, maxCeleryUnits} raw decimal strings; default zero spend (only free actions)",
        "roundId",
        "wheelStakeUnits (explicit opt-in: the wheel is never suggested otherwise)",
        "arena: {create?,accept?:challengeId[],maxFeeUnits?,keeper?}; ENTRY requires explicit opt-in and CELERY budget",
        "matchIds",
        "maxTokens",
        "mintRequestIds",
        "reforgeRequestIds",
        "upgradeRequestIds",
      "tierUpgradeRequestIds",
        "fusionRequestIds",
        "wheelRequestIds",
      ],
      readOnly: "Ordered recommended next actions with exact prepare inputs; each was dry-run through prepare on the same block. Never signs, never loops",
    },
    queue: {
      required: ["from"],
      optional: [
        "baseUrl",
        "budget: {maxNativeWei, maxCeleryUnits} raw decimal strings; default zero spend (only free actions)",
        "roundId",
        "wheelStakeUnits (explicit opt-in: the wheel is never suggested otherwise)",
        "arena: {create?,accept?:challengeId[],maxFeeUnits?,keeper?}; ENTRY requires explicit opt-in and CELERY budget",
        "matchIds",
        "maxSteps (default 12, max 30)",
        "maxTokens",
        "mintRequestIds",
        "reforgeRequestIds",
        "upgradeRequestIds",
      "tierUpgradeRequestIds",
        "fusionRequestIds",
        "wheelRequestIds",
      ],
      readOnly: "The whole ordered to-do list from the same snapshot as plan: every step with its exact prepare input, requires, worst-case cost and cumulative budget. A suggestion, not an authorization: after each step verify its receipt (verified=true) and run plan/queue again. Never signs, never loops",
    },
    advise: {
      required: ["from"],
      optional: ["baseUrl", "maxTokens (default 100, max 500)", "topSets (1..5)", "topUpgrades (1..20)", "topReforges (1..20)"],
      readOnly: "Fusion set completion, missing positions, and upgrade/reforge expected value with explicit assumptions; EV is null with a reason when it cannot be computed",
    },
    work: {
      required: ["from", "roundId", "quantity"],
      optional: ["baseUrl"],
    },
    prepare: {
      required: ["from", "operation"],
      optional: ["baseUrl"],
      operations: OPERATIONS,
      drawPreview: "For requestMint, each draw step summarizes the target, calldata hash, card and keeper amounts, fee-recipient balance, and estimated gas and total. A passed simulation does not establish keeper settlement readiness.",
    },
    receipt: {
      required: ["hash"],
      optional: [
        "baseUrl",
        "confirmations",
        "expected: {from,to,data,value} copied from step.transaction",
      ],
    },
  },
  constraints: [
    "Arena exits do not require an agent gate. LADDER gates only create/accept; donation is not gated.",
    "Arena ENTRY requires explicit opt-in: negative expected cash value; ranking rewards are a lottery. Fees are 5/10/15/20 CELERY at XP tiers 600/960/1020/1080; same-tier matching and one active match per address across seasons",
    "Arena requires a separate user-authorized NFT lock-only permission. It grants no transfer permission; revocation does not prevent an existing lock from being released. The NFT administrator can immediately force-release an external lock.",
    "prepare pins expectedTier, expectedRevisions and maxFeeUnits. A changed tier/revision requires inspection and a fresh authorization; queue never increases the budget silently",
    "Four season trees bind chain, season contract, seasonId, tier, index, player and XP. Missing tree data is DA_UNAVAILABLE; a correct local root cannot prove an arbitrary unpublished malicious root",
    "Unified reforge protects the selected fields and rerolls the rest together; P and the current battle-stat total stay fixed. Externally locked cards cannot reforge, upgrade, fuse, transfer or list",

    "No signing, broadcast, private keys, credentials or arbitrary targets. Gateway approvals cover the prepared CEL payment or sell order. Treasury holds CEL sell orders. Existing sufficient allowances, including unlimited ones, are reused until spent or revoked. Gateway is upgradeable; review every approval and current allowance.",
    "With queued-block, each request sets an earliest eligible block. The keeper triggers settlement, when the queue records the latest completed block. Keeper timing, block producers and reorganizations can affect the hash. No refund; monitor keeper availability.",
    "prepare reports a fixed-block gas estimate, current gas price and advisory limit for queued entries; these can change, and gasLimit is never silently passed to the Binance wallet",
    "inspect includeAttributes=true requires 1-20 explicit tokenIds and reads their bounded extension attributes through GameNFT; the current candidate changes writers without a wait, while older deployments may differ",
    "Money inputs are raw decimal strings for the selected asset; timestamps are Unix seconds; native value is a raw wei string copied from the prepared transaction (nonzero for BNB draws and CELERY market purchases)",
    "Preserve reprepareInput after every cancellation or approval prerequisite",
    "Production chain56: use a user-controlled wallet and confirm transactions. Binance Agentic Wallet uses official baw preflight and real preview->execute; local31337 uses separate test signers only",
    "Draws pay oracle-priced BNB. Extra credits bought in CELERY expire at the next UTC midnight and still require card fees. Freeze day/version/nonce and fee caps; updated Mint contracts require no proof of work. Queued draws settle automatically; no refund; excess BNB is returned in the request transaction.",
    "Every queued gameplay request prepays a BNB keeper fee based on the request's effective gas price. By default prepare reserves three times the current RPC quote, without guaranteeing that a larger price increase will succeed. Unused value is returned immediately; request gas is separate. Reprepare keeps maxKeeperFeeWei, which is a preparation reserve rather than a separate on-chain fee cap.",
    "Tasks granting one draw slot are 0 check-in, 1 base draw settled on its UTC request day, 2 hold 5 NFTs, 7 list 3 distinct NFTs, 8 settle 5 wheel spins and 39 verify Agent ID. Tasks granting two are 3 fusion, 4 settle 2 reforges, 5 draw 4 distinct positions of one quality and 6 upgrade. Read the current taskThresholds in inspect. Each spin in a batch counts.",
    "Task 5 tracks settled draws by UTC request day. Each quality has its own position set. Recycling or transferring a card preserves progress. Market purchases never count. Include eligible task 5 in claimTasks.",
    "A TaskProgressFailed event means a completed action did not record its daily task progress. No task retry or compensation is provided; a transaction can succeed despite the missed task.",
    "claimTasks requires an explicit, unique taskIds list, pins the UTC day and verifies every TaskClaimed event. For self-attested off-chain actions, include a claim only when the user confirms the action happened and explicitly authorizes it; other self-attested declarations must also be truthful and explicitly authorized.",
    "The daily allowance starts at 6 slots and reaches 19 from built-in tasks without Agent ID or 20 with it. Each batch holds up to 20 cards. Round limits can lower the available allowance.",
    "Unified reforge protects selected fields and rerolls every remaining field; positiveOnly affects unprotected affixes. Extra protected items are charged with a configurable growth multiplier.",
    "Upgrade consumes three distinct owned unlocked NFTs of identical quality and position. Pin revisions and max fee. queued-block locks them and settles automatically after the earliest future block; no refund. Read the current quality odds; output T is capped at5.",
    "Tier upgrade locks the main and two matching materials and the fee. queued-block settles automatically with no refund. Success raises T and battle stats; failure keeps main. Both outcomes consume materials and fee. Pin revisions and fee.",
    "Draw T odds are published by rules.initialSetWeights(packTier) and can change for new requests; existing cards retain their T. Read the current rules and pending request version.",
    "Register once with a permanent parentCode before a qualifying draw; a registered code is required. Each invitee counts once when a draw with at least one paid card settles after binding. Mixed draws qualify. Keeper fees alone never qualify. By default one invitee earns one free Standard draw. Group size and rewards are configurable.",
    "claimInviteCredits claims all free Standard rewards. Pending and claimed rewards never expire. One card per request is free. Keeper fees and gas still apply. syncInvitee can retry a missed qualifying notification. Fusion has no invitation commission.",
    "NFT base values use0.01 CELERY steps and render with two decimals; CELERY remains18 decimals. Preserve raw integer amounts and never round ERC20 calldata to display precision",
    "Fusion burns NFTs and mints CELERY",
    "CelWheel spin and spinBatch reuse sufficient Celery Gateway allowance or prepare an exact CELERY approval for explicit wallet confirmation. Each request settles FIFO using its actual pool; the spin budget is stake times count. Queued spins cannot be refunded.",
    "claimNative([to]) calls the active GameMarket to withdraw the signer's full Treasury claimableNative balance. No approval or value is required. The receiver defaults to the signer and must accept BNB. Prepare returns NOTHING_TO_CLAIM for an empty balance. The worthClaiming hint compares the payout with twice its estimated gas cost.",
    "plan, queue and advise are read-only planners bound to one block (queue is plan expanded into a to-do list; steps whose input depends on an earlier result carry input:null and must be replanned): plan honors budget (default zero spend, only free actions) and only lists actions that passed a prepare dry run; advise reports fusion sets, missing positions and EV numbers with an assumptions field, never guesses an EV that the rules config cannot support",
  ],
};
export async function run(argv) {
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0])) return HELP;
  must(argv.length === 2, "INPUT", HELP.usage);
  let input;
  try {
    input = JSON.parse(argv[1]);
  } catch {
    throw new AgentError("INPUT", "Second argument must be one JSON object");
  }
  validateInput(argv[0], input);
  try {
    const ctx = await loadContext(input);
    return {
      ok: true,
      command: argv[0],
      ...(await { inspect, work, prepare, receipt, plan, queue, advise }[argv[0]](ctx, input)),
    };
  } catch (error) {
    if (!historicalStateUnavailable(error)) throw error;
    const next = argv[0] === "receipt"
      ? "Check the same transaction hash with an archival RPC; do not resubmit it."
      : "Refresh the snapshot and run the read or preparation again; this client never sends transactions.";
    throw new AgentError("SNAPSHOT_UNAVAILABLE", `The RPC cannot read the required block state. ${next}`);
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.stdout.write(json(await run(process.argv.slice(2))) + "\n");
  } catch (error) {
    process.stdout.write(json({ ok: false, error: errorInfo(error) }) + "\n");
    process.exitCode = 1;
  }
}
