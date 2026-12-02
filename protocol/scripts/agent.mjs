#!/usr/bin/env node
// Standalone site client: read/simulate/prepare only. No signer or repository imports.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  http,
  getAddress,
  encodeFunctionData,
  decodeFunctionData,
  decodeErrorResult,
  decodeEventLog,
  encodeAbiParameters,
  keccak256,
  toFunctionSelector,
  formatUnits,
  stringToHex,
  zeroAddress,
  zeroHash,
} from "viem";

export const DEFAULT_BASE_URL = "http://127.0.0.1:5174";
export const CONTRACT_KEYS = [
  "usdt",
  "celery",
  "rules",
  "nft",
  "renderer",
  "treasury",
  "feeRouter",
  "mint",
  "invites",
  "reforge",
  "fusion",
  "market",
  "gate",
  "registry",
  "vrf",
  "upgrade",
];
export const OPTIONAL_CONTRACT_KEYS = ["rulesState", "factory", "packs", "settlementQueue", "wheel", "oracle", "attributes", "tasks", "arena", "season", "battleRules", "blacklistHook", "ladderBook"];
const REGISTRY = "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F";
const MAX = (1n << 256n) - 1n;
const definition = (required, optional = []) => ({ required, optional });
export const OPERATIONS = {
  approveToken: definition(["asset", "spender", "amountUnits"], ["pool"]),
  approveNft: definition(["tokenId"], ["approved"]),
  forceReleaseExternalLock: definition(["tokenId"]),
  claimTask: definition(["task"]),
  claimTasks: definition(["taskIds"], ["expectedDay"]),
  buyDrawCredits: definition(["creditQuantity"], ["expectedDay", "maxFeeUnits"]),
  registerInviteCode: definition(["parentCode"]),
  requestMint: definition(
    ["roundId", "quantity"],
    [
      "expectedDay",
      "expectedRoundVersion",
      "expectedWorkNonce",
      "proofNonce",
      "challenge",
      "maxFeeWei",
      "valueWei",
      "maxIterations",
    ],
  ),
  requestMintPayment: definition(
    ["roundId", "quantity", "mode"],
    [
      "expectedDay",
      "expectedRoundVersion",
      "expectedWorkNonce",
      "proofNonce",
      "challenge",
      "maxFeeWei",
      "valueWei",
      "maxCeleryFeeUnits",
      "maxIterations",
    ],
  ),
  requestMintPaymentWithInvite: definition(
    ["roundId", "quantity", "mode", "parentCode"],
    [
      "expectedDay",
      "expectedRoundVersion",
      "expectedWorkNonce",
      "proofNonce",
      "challenge",
      "maxFeeWei",
      "valueWei",
      "maxCeleryFeeUnits",
      "maxIterations",
    ],
  ),
  openPacks: definition(["requestIds", "quantities"]),
  recordPacks: definition(["requestIds"]),
  claimMint: definition(["requestId"]),
  refundMint: definition(["requestId"]),
  requestReforge: definition(
    ["tokenId", "mask"],
    ["expectedRevision", "maxFeeUnits"],
  ),
  requestReforgeMode: definition(
    ["tokenId", "mask", "positiveOnly"],
    ["expectedRevision", "maxFeeUnits"],
  ),
  requestUnifiedReforge: definition(["tokenId", "mask", "positiveOnly"], ["expectedRevision", "maxFeeUnits"]),
  finishReforge: definition(["requestId"]),
  refundReforge: definition(["requestId"]),
  requestUpgrade: definition(
    ["tokenIds"],
    ["expectedRevisions", "maxFeeUnits"],
  ),
  finishUpgrade: definition(["requestId"]),
  refundUpgrade: definition(["requestId"]),
  requestTierUpgrade: definition(["tokenIds"], ["expectedRevisions", "maxFeeUnits"]),
  finishTierUpgrade: definition(["requestId"]),
  refundTierUpgrade: definition(["requestId"]),
  merge: definition(["tokenIds", "minOutUnits"], ["expectedRevisions"]),
  recycle: definition(["tokenId", "minOutUnits"], ["expectedRevision"]),
  requestMerge: definition(["tokenIds", "minOutUnits"], ["expectedRevisions"]),
  finishMerge: definition(["requestId"]),
  cancelMerge: definition(["requestId"]),
  list: definition(
    ["tokenId", "asset", "priceUnits", "expiry"],
    ["expectedRevision"],
  ),
  cancelListing: definition(["tokenId"]),
  buy: definition(
    ["tokenId", "asset", "expectedPriceUnits"],
    ["expectedRevision", "expectedOrderNonce"],
  ),
  buyBatch: definition(
    ["tokenIds", "asset", "expectedPricesUnits"],
    ["expectedRevisions", "expectedOrderNonces"],
  ),
  makeOffer: definition(
    ["tokenId", "asset", "priceUnits", "expiry"],
    ["expectedRevision"],
  ),
  acceptOffer: definition(["offerId"]),
  cancelOffer: definition(["offerId"]),
  transfer: definition(["tokenId", "to"], ["expectedRevision"]),
  createPoolAndAdd: definition([
    "feeBps",
    "celDesiredUnits",
    "usdtDesiredUnits",
    "minLPUnits",
    "deadline",
  ]),
  addLiquidity: definition([
    "pool",
    "celDesiredUnits",
    "usdtDesiredUnits",
    "minCELUnits",
    "minUSDTUnits",
    "minLPUnits",
    "deadline",
  ]),
  removeLiquidity: definition([
    "pool",
    "sharesUnits",
    "minCELUnits",
    "minUSDTUnits",
    "deadline",
  ]),
  swapExactIn: definition(
    ["pool", "tokenIn", "amountInUnits", "minOutUnits", "deadline"],
    ["maxFeeUnits"],
  ),
  createRound: definition(["start", "end", "supply", "walletLimit", "weights"], ["packTier"]),
  updateRound: definition([
    "roundId",
    "start",
    "end",
    "supply",
    "walletLimit",
    "weights",
  ]),
  setRoundPaused: definition(["roundId", "paused"]),
  withdraw: definition(["asset", "to", "amountUnits"]),
  acceptOwnership: definition(["module"]),
  spin: definition(["stakeUnits"], ["minBaseRewardUnits"]),
  spinBatch: definition(["stakeUnits", "count"], ["minBaseRewardUnits"]),
  finishSpin: definition(["requestId"]),
  cancelSpin: definition(["requestId"]),
  retryDrawReward: definition(["requestId"]),
  claimNative: definition([], ["to"]),
  claimRouterNative: definition([], ["to"]),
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
  requestReforgeGenes: definition(["tokenId", "gmask"], ["expectedRevision", "maxFeeUnits"]),
};
// Read-only planning commands (no signing, no state change).
export const PLANNERS = ["plan", "queue", "advise"];
const ARENA_OPERATIONS = new Set(["setArenaLockApproval", "createChallenge", "acceptChallenge", "cancelChallenge", "settleMatch", "refundMatch", "claimCredit", "proposeSeasonRoot", "challengeSeasonRoot", "finalizeSeason", "claimSeasonReward", "donateSeasonPool"]);
const DRAW_OPERATIONS = new Set(["requestMint", "requestMintPayment", "requestMintPaymentWithInvite"]);
const INSTANT_RANDOM_OPERATIONS = new Set(["requestMint", "requestMintPayment", "requestMintPaymentWithInvite", "requestReforge", "requestReforgeMode", "requestReforgeGenes", "requestUnifiedReforge", "requestUpgrade", "requestTierUpgrade", "requestMerge", "spin", "spinBatch"]);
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
  const queuedEntry = step.method === op && ((ctx.queuedRandomness && INSTANT_RANDOM_OPERATIONS.has(op))
    || (ctx.queuedDraw && DRAW_OPERATIONS.has(op)));
  const candidate = queuedEntry ? (estimate * 120n + 99n) / 100n + 50_000n : null;
  const recommended = candidate !== null && candidate <= BAW_MAX_GAS_LIMIT ? candidate : null;
  return { status: "estimated", blockNumber: ctx.blockNumber, estimateGasUnits: estimate,
    gasPriceWei: price, estimatedFeeWei: price === null ? null : estimate * price,
    suggestedGasLimitUnits: recommended, suggestedMaximumFeeWei: price === null || recommended === null ? null : recommended * price,
    ...(candidate !== null && recommended === null ? { warning: "The suggested limit exceeds the wallet's 15,000,000 gas maximum." } : {}),
    note: queuedEntry
      ? "Queued request: suggested limit is estimate +20% +50,000 gas; it mitigates the observed state-change race, not every possible change. The estimate and price can change; the wallet preview is authoritative. The helper does not set a wallet gas limit."
      : "Gas and price are estimates, not guaranteed costs; dependent steps need a fresh prepare after their prerequisite.",
  };
}
// BlacklistHook's error lives in a library because its event has the same name.
const BLACKLIST_ERROR = { type: "error", name: "Blacklisted", inputs: [{ name: "account", type: "address" }] };
// ENTRY points that an owner-set, lockable ActionHook may guard (exits are never hookable).
const HOOKED = new Set([
  "createChallenge", "acceptChallenge", "donateSeasonPool", "requestReforgeGenes", "requestUnifiedReforge",
  "claimTask", "claimTasks",
  "registerInviteCode",
  "requestMint",
  "requestMintPayment",
  "requestMintPaymentWithInvite",
  "requestReforge",
  "requestReforgeMode",
  "requestUpgrade",
  "requestTierUpgrade",
  "merge",
  "recycle",
  "requestMerge",
  "list",
  "buy",
  "buyBatch",
  "makeOffer",
  "acceptOffer",
  "createPoolAndAdd",
  "addLiquidity",
  "swapExactIn",
  "transfer",
  "spin",
  "spinBatch",
  "withdraw",
]);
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
const offer = (v) =>
  struct(v, [
    "buyer",
    "tokenId",
    "asset",
    "price",
    "expiry",
    "expectedRevision",
    "active",
  ]);
// `fee` / `bnbFee` are BNB wei (USD-priced ordinary draws converted by the on-chain oracle, rounded up).
const mintQuote = (v) => struct(v, ["day", "slots", "fee", "nonce", "version"]);
const paymentQuote = (v) =>
  struct(v, [
    "day",
    "slots",
    "bnbFee",
    "celeryFee",
    "nonce",
    "version",
    "extraMask",
  ]);
const referralQuote = (v) =>
  struct(v, [
    "gross",
    "userOutput",
    "inviter",
    "referralAmount",
    "paid",
    "burned",
  ]);
const mergeDetails = (v) =>
  struct(v, [
    "base",
    "gross",
    "userOutput",
    "inviter",
    "referralAmount",
    "paid",
    "burned",
    "scores",
    "counts",
    "bonuses",
    "revisions",
  ]);
const upgradeQuote = (v) =>
  struct(v, ["fee", "sourceQuality", "targetQuality", "position", "revisions"]);
const tierUpgradeQuote = v => struct(v, ["fee", "successBps", "sourceTier", "targetTier", "quality", "position", "revisions"]);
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
async function referralRates(ctx, blockNumber = ctx.blockNumber) {
  const [bonusBps, shareBps, dailyCapBps] = await Promise.all(
    ["REFERRAL_BONUS_BPS", "REFERRAL_SHARE_BPS", "REFERRAL_DAILY_CAP_BPS"].map(
      (name) => ctx.read("invites", name, [], ctx.addresses.invites, blockNumber),
    ),
  );
  return { bonusBps, shareBps, dailyCapBps };
}
const TASK_NAMES = [
  "check-in",
  "successful base draw",
  "holding five NFTs",
  "successful fusion",
  "three completed reforges",
  "Twitter share (self-attested)",
  "completed Upgrade",
];
const taskDescription = (task) => ({
  task,
  name: TASK_NAMES[task],
  selfAttested: task === 0 || task === 5,
  ...(task === 5 ? { externalPostVerified: false } : {}),
  verification:
    task === 5
      ? "The signer declares sharing on Twitter; the contract and receipt do not verify an external post"
      : task === 0
        ? "Self-attested daily check-in"
        : task === 2
          ? "Current on-chain NFT ownership"
          : "Completed action recorded by the on-chain controller",
});
async function taskEligibility(ctx, day, state) {
  const [progress, balance] = await Promise.all([
    ctx.read("mint", "taskProgress", [ctx.from, day]),
    ctx.read("nft", "balanceOf", [ctx.from]),
  ]);
  const legacy = TASK_NAMES.map((_, task) => {
    const claimed = (Number(state.taskMask) & (1 << task)) !== 0;
    const conditionMet = task === 0 || task === 5 || (task === 2
      ? BigInt(balance) >= 5n
      : (Number(progress) & (1 << task)) !== 0);
    return { ...taskDescription(task), claimed, eligible: !claimed && conditionMet };
  });
  if (!ctx.tasks) return legacy;
  const counts = await ctx.read("tasks", "taskCounts", [ctx.from, day]).catch(() => null);
  if (counts) legacy[4].progress = { completed: Number(counts[0]), required: 3 };
  const count = Number(await ctx.read("tasks", "taskCount"));
  must(Number.isInteger(count) && count >= 7 && count <= 39, "TASKS", "Invalid task registry size");
  const extra = await Promise.all(Array.from({ length: count - 7 }, async (_, index) => {
    const task = index + 7;
    const [raw, status] = await Promise.all([
      ctx.read("tasks", "extraTask", [task]),
      ctx.read("tasks", "taskStatus", [ctx.from, day, task]),
    ]);
    const item = struct(raw, ["verifier", "codeHash", "startsDay", "countsForAllowance", "enabled", "name", "description"]);
    const state = struct(status, ["claimed", "eligible"]);
    const builtIn = task === 7 || task === 8;
    const selfAttested = !builtIn && same(item.verifier, zeroAddress);
    return { task, name: item.name, description: item.description, claimed: state.claimed, eligible: state.eligible,
      enabled: item.enabled, startsDay: item.startsDay, countsForAllowance: item.countsForAllowance,
      verifier: item.verifier, verifierCodeHash: item.codeHash, selfAttested,
      ...(builtIn && counts ? { progress: { completed: Number(counts[task === 7 ? 1 : 2]), required: task === 7 ? 3 : 5 } } : {}),
      verification: builtIn ? "Completed actions are recorded by the bound on-chain market or wheel" : selfAttested ? "Self-attested; the chain does not verify external actions" : "Eligibility is reported by an owner-registered verifier; review its code and authority" };
  }));
  const agentStatus = await ctx.read("tasks", "taskStatus", [ctx.from, day, 39]).catch(() => null);
  const agent = agentStatus === null ? null : struct(agentStatus, ["claimed", "eligible"]);
  return [...legacy, ...extra, {
    task: 39, name: "Agent ID", description: "Counts toward task credits and grants two additional shared paid draw slots for this UTC day",
    claimed: agent?.claimed ?? false, eligible: agent?.eligible ?? false, unavailable: agent === null,
    selfAttested: false, countsForAllowance: true, bonusOrdinarySlots: 2,
    verification: "The Agent ID registry is checked on chain when this task is claimed",
  }];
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
      "mintRequestIds",
      "reforgeRequestIds",
      "upgradeRequestIds",
      "tierUpgradeRequestIds",
      "fusionRequestIds",
      "wheelRequestIds",
      "offerIds",
      "cursor",
      "packCursor",
      "packLimit",
      "limit",
      "scope",
      "pools",
      "poolActivity",
      "poolCursor",
      "referralBaseUnits",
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
      "startNonce",
      "maxIterations",
      "mode",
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
  for (const k of ["from", "to", "pool", "opponent", "account", "player"])
    if (input[k] !== undefined) address(input[k], k);
  for (const k of ["asset", "tokenIn"])
    if (input[k] !== undefined) {
      const marketAsset = k === "asset" && ["list", "buy", "buyBatch", "makeOffer"].includes(input.operation);
      must(
        (marketAsset ? ["bnb", "celery"] : ["usdt", "celery"]).includes(input[k]),
        "INPUT",
        `${k} must be ${marketAsset ? "bnb or celery" : "usdt or celery"}`,
      );
    }
  if (input.spender !== undefined)
    must(
      ["feeRouter", "treasury", "tasks", "market", "wheel", "factory", "pool"].includes(input.spender),
      "INPUT",
      "spender must be feeRouter, treasury, tasks, market, wheel, factory or pool",
    );
  if (input.operation === "approveToken" && input.spender === "market")
    must(input.asset === "celery", "INPUT", "Market only accepts a CELERY approval; BNB needs no approval");
  if (input.operation === "approveToken" && input.spender === "tasks")
    must(input.asset === "celery", "INPUT", "Tasks only accepts CELERY approvals");
  if (input.operation === "approveToken" && input.spender === "feeRouter")
    must(input.asset === "celery", "INPUT", "Celery Gateway only accepts CELERY approvals");
  if (input.operation === "approveToken" && input.spender === "wheel")
    must(input.asset === "celery", "INPUT", "Wheel only accepts CELERY approvals");
  if (input.module !== undefined)
    must(
      ["rules", "oracle", "random", "nft", "celery", "treasury", "mint"].includes(input.module),
      "INPUT",
      "Ownership target must be rules, oracle, random, nft, celery, treasury or mint",
    );
  if (input.spender === "pool")
    must(
      input.pool !== undefined,
      "INPUT",
      "pool address is required for spender=pool",
    );
  else if (input.operation === "approveToken")
    must(
      input.pool === undefined,
      "INPUT",
      "pool is only valid with spender=pool",
    );
  const bits = {
    challengeId: 256, matchId: 256, seasonId: 32, index: 32, count: 32, xp: 32,
    tier: 8, expectedTier: 8, gmask: 8,
    roundId: 32,
    quantity: 32,
    creditQuantity: 256,
    expectedDay: 64,
    expectedRoundVersion: 32,
    expectedWorkNonce: 256,
    proofNonce: 256,
    startNonce: 256,
    expectedRevision: 256,
    expectedOrderNonce: 256,
    tokenId: 256,
    requestId: 256,
    offerId: 256,
    mask: 8,
    mode: 8,
    packTier: 8,
    task: 8,
    feeBps: 16,
    start: 64,
    end: 64,
    expiry: 64,
    deadline: 64,
    supply: 32,
    walletLimit: 32,
    packCursor: 256,
    packLimit: 8,
    cursor: 256,
    poolCursor: 256,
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
    (k) => k.endsWith("Units") && k !== "expectedPricesUnits",
  ))
    raw(
      input[k],
      k,
      ["priceUnits", "expectedPriceUnits"].includes(k) ? 128 : 256,
    );
  for (const k of ["approved", "paused", "positiveOnly", "confirmMismatch", "poolActivity", "includeAttributes", "includeFeeSources"])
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
    "offerIds",
    "expectedRevisions",
    "expectedOrderNonces",
    "expectedPricesUnits",
    "weights",
    "pools",
  ])
    if (input[k] !== undefined) {
      array(input[k], k, k === "requestIds" ? 64 : k === "taskIds" ? 40 : 50).forEach((v) =>
        k === "pools"
          ? address(v, k)
          : k === "expectedPricesUnits"
            ? raw(v, k, 128)
            : uint(v, k, k === "weights" ? 16 : k === "taskIds" ? 8 : 256),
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
          "offerIds",
        ].includes(k)
      )
        must(
          input[k].every((v) => BigInt(v) > 0n),
          "INPUT",
          `${k} requires positive IDs`,
        );
    }
  if (input.packLimit !== undefined) must(Number(input.packLimit) >= 1 && Number(input.packLimit) <= 100, "INPUT", "packLimit must be 1..100");
  if (input.includeAttributes) must(Array.isArray(input.tokenIds) && input.tokenIds.length > 0 && input.tokenIds.length <= 20,
    "INPUT", "includeAttributes requires 1..20 explicitly selected tokenIds");
  if (input.poolActivity) must(Array.isArray(input.pools) && input.pools.length > 0 && input.pools.length <= 5,
    "INPUT", "poolActivity requires 1..5 explicitly selected pools");
  if (input.poolActivity) must(new Set(input.pools.map((pool) => pool.toLowerCase())).size === input.pools.length,
    "INPUT", "poolActivity pools must be distinct");
  if (["openPacks", "recordPacks"].includes(input.operation)) {
    const ids = input.requestIds;
    must(Array.isArray(ids) && ids.length > 0 && ids.length <= (input.operation === "openPacks" ? 8 : 64) && ids.every((id) => BigInt(id) > 0n) && new Set(ids.map((id) => String(BigInt(id)))).size === ids.length, "INPUT", "requestIds must be distinct positive IDs within the batch limit");
    if (input.operation === "openPacks") must(Array.isArray(input.quantities) && input.quantities.length === ids.length && input.quantities.every((q) => BigInt(q) > 0n && BigInt(q) <= 8n) && input.quantities.reduce((n, q) => n + BigInt(q), 0n) <= 8n, "INPUT", "Open 1..8 packs total, one positive quantity per request ID");
  }
  if (input.tokenIds)
    must(
      new Set(input.tokenIds.map(String)).size === input.tokenIds.length,
      "INPUT",
      "tokenIds must be unique",
    );
  for (const k of ["tier", "expectedTier"])
    if (input[k] !== undefined) must(Number(input[k]) < 4, "INPUT", `${k} must be 0..3`);
  if (input.gmask !== undefined) must(Number(input.gmask) <= 2, "GMASK", "gmask must be 0, 1 or 2");
  if (input.maxFeeUnits !== undefined && (ARENA_OPERATIONS.has(input.operation) || input.operation === "requestReforgeGenes"))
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
  if (input.referralBaseUnits !== undefined)
    must(input.from !== undefined, "INPUT", "referralBaseUnits requires from");
  if (
    command === "work" ||
    ["requestMint", "requestMintPayment", "requestMintPaymentWithInvite"].includes(
      input.operation,
    )
  ) {
    must(
      input.roundId !== undefined && input.quantity !== undefined,
      "INPUT",
      "roundId and quantity are required",
    );
    const maxQuantity = 8n;
    must(
      BigInt(input.quantity) >= 1n && BigInt(input.quantity) <= maxQuantity,
      "INPUT",
      `quantity must be 1..${maxQuantity} for this payment mode`,
    );
  }
  if (input.mode !== undefined)
    must(
      Number(input.mode) === 0,
      "INPUT",
      "draw mode must be 0 (BNB); CELERY buys separate daily credits",
    );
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
    if (input.operation === "claimTask")
      must(BigInt(input.task) < 40n, "INPUT", "task must be 0..39");
    if (input.operation === "claimTasks") {
      const ids = input.taskIds.map((id) => uint(id, "taskIds", 8));
      must(ids.length <= 40 && ids.every((id) => id < 40n) && new Set(ids.map(String)).size === ids.length,
        "INPUT", "taskIds must contain 1..40 unique task IDs in 0..39");
    }
    if (input.operation === "buyDrawCredits")
      must(BigInt(input.creditQuantity) > 0n, "INPUT", "creditQuantity must be positive");
    if (["spin", "spinBatch"].includes(input.operation))
      must(BigInt(input.stakeUnits) > 0n, "INPUT", "stakeUnits must be positive raw CELERY units");
    if (input.operation === "spinBatch")
      must(BigInt(input.count) >= 2n && BigInt(input.count) <= 100n, "INPUT", "count must be 2..100");
    if (["requestReforge", "requestReforgeMode"].includes(input.operation))
      must(
        BigInt(input.mask) < 8n,
        "INPUT",
        "mask must select only the three possible affix slots",
      );
    if (input.operation === "requestUnifiedReforge")
      must(BigInt(input.mask) < 128n, "INPUT", "Unified mask uses bits 0..6 only");
    if (["merge", "requestMerge"].includes(input.operation))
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
      "expectedRevisions",
      "expectedOrderNonces",
    ])
      if (input[k])
        must(
          input[k].length === input.tokenIds.length,
          "INPUT",
          `${k} length must match tokenIds`,
        );
    if (["createRound", "updateRound"].includes(input.operation)) {
      if (input.packTier !== undefined) must(Number(input.packTier) <= 2, "INPUT", "packTier must be 0, 1 or 2");
      const w = input.weights.map(BigInt);
      must(
        w.length === 5 &&
          w.every((v) => v >= 0n) &&
          w.reduce((a, b) => a + b, 0n) === 10000n,
        "INPUT",
        "Five nonnegative weights totaling 10000 are required",
      );
      must(
        BigInt(input.supply) > 0n &&
          BigInt(input.walletLimit) >= 1n &&
          BigInt(input.walletLimit) <= 20n &&
          BigInt(input.end) > BigInt(input.start),
        "INPUT",
        "Invalid round supply, daily wallet limit or interval",
      );
    }
  }
  for (const k of [
    "challengeId",
    "matchId",
    "roundId",
    "quantity",
    "tokenId",
    "requestId",
    "offerId",
    "expectedRoundVersion",
    "limit",
    "confirmations",
  ])
    if (input[k] !== undefined)
      must(BigInt(input[k]) > 0n, "INPUT", `${k} must be positive`);
  if (input.feeBps !== undefined)
    must(
      BigInt(input.feeBps) <= 9998n,
      "INPUT",
      "LP fee must be 0..9998bps; official fee is additional 1bp",
    );
  if (input.maxSteps !== undefined) uint(input.maxSteps, "maxSteps");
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
  if (command === "work" && input.parentCode !== undefined)
    must(
      input.mode !== undefined,
      "INPUT",
      "parentCode needs an explicit mode: it only applies to requestMintPaymentWithInvite, so pass mode 0",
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
    "Expected deployment schemaVersion=4; v3 parameters are not compatible",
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
export async function loadContext(input) {
  const baseUrl = input.baseUrl || DEFAULT_BASE_URL;
  const deployment = await fetchJSON(
    new URL("/deployment.json", url(baseUrl, "baseUrl")),
  );
  const { base, rpc, chainId } = deploymentTransport(deployment, baseUrl);
  must(
    deployment.mechanicsVersion === 4,
    "MECHANICS",
    "Expected mechanicsVersion4 for battle ladder and genes; historic mechanicsVersion3 is analysis-only",
  );
  const manifest = await fetchJSON(new URL("/agent/abis.json", base));
  const abis = manifest.abis || manifest;
  for (const key of Object.keys(abis))
    if (Array.isArray(abis[key]) && !abis[key].some((f) => f.type === "error" && f.name === "Blacklisted"))
      abis[key] = [...abis[key], BLACKLIST_ERROR];
  for (const k of [...CONTRACT_KEYS, "pool"])
    must(
      Array.isArray(abis[k]),
      "ABI",
      `Missing public ABI ${k}; refresh the site's ABI export`,
    );
  for (const [k, name, n] of [
    ["mint", "requestMint", 7],
    ["mint", "quoteMint", 3],
    ["mint", "createPackRound", 6],
    ["mint", "packPricing", 1],
    ["mint", "ordinaryPriceBps", 0],
    ["mint", "requestRulesVersion", 1],
    ["mint", "requestRecycleWindow", 1],
    ["rules", "initialConfigHash", 0],
    ["rules", "maxReforges", 0],
    ["rules", "packHoldThreshold", 1],
    ["rules", "configVersion", 0],
    ["rules", "growthBounds", 1],
    ["rules", "affixRollRates", 0],
    ["reforge", "feeDistributionBps", 0],
    ["upgrade", "feeDistributionBps", 0],
    ["reforge", "requestFeePolicyVersion", 1],
    ["upgrade", "requestFeePolicyVersion", 1],
    ["feeRouter", "currentFeePolicy", 1],
    ["feeRouter", "feePolicyAt", 2],
    ["feeRouter", "treasury", 0],
    ["feeRouter", "celery", 0],
    ["feeRouter", "implementation", 0],
    ["feeRouter", "wheelFeeReserve", 1],
    ["feeRouter", "wheelFundingDeferred", 1],
    ["feeRouter", "currentNativeFeePolicy", 1],
    ["feeRouter", "nativeFeePolicyAt", 2],
    ["feeRouter", "nativeClaimable", 1],
    ["feeRouter", "totalNativeClaimable", 0],
    ["feeRouter", "claimNative", 1],
    ["treasury", "feeRouter", 0],
    ["treasury", "mintNativeFeePolicy", 1],
    ["treasury", "routedNative", 1],
    ["treasury", "routedWheel", 2],
    ["market", "listingFeePolicyVersion", 1],
    ["market", "offerFeePolicyVersion", 1],
    ["market", "listingNativeFeeTerms", 1],
    ["market", "offerNativeFeeTerms", 1],
    ["upgrade", "initialUpgradeFeesHash", 0],
    ["upgrade", "requestDoubleUpgradeBps", 1],
    ["upgrade", "requestTierFeeBps", 1],
    ["upgrade", "requestRulesVersion", 1],
    ["market", "listWithMaxFee", 5],
    ["market", "makeOfferWithMaxFee", 6],
    ["market", "listingFee", 1],
    ["market", "offerFee", 1],
    ["mint", "requestMintPayment", 9],
    ["invites", "requestMintPaymentWithInvite", 10],
    ["mint", "quoteMintPayment", 4],
    ["mint", "taskProgress", 2],
    ["mint", "extraDayState", 2],
    ["mint", "extraAllowance", 2],
    ["mint", "TASK_COUNT", 0],
    ["mint", "ALL_TASK_BONUS", 0],
    ["reforge", "requestUnifiedReforge", 5],
    ["reforge", "quoteUnifiedReforge", 3],
    ["reforge", "freeProtectionCount", 0],
    ["reforge", "protectionGrowthBps", 0],
    ["reforge", "requestReforgeGenes", 4],
    ["reforge", "quoteReforgeGenes", 2],
    ["rules", "quoteReforgeGenes", 3],
    ["rules", "rerollGenes", 5],
    ["nft", "genesOf", 1],
    ["nft", "genesChangedAtOf", 1],
    ["nft", "externalLockApprovals", 2], ["nft", "setExternalLockApproval", 2], ["nft", "externalLockOf", 1], ["nft", "forceReleaseExternalLock", 1],
    ["reforge", "requestReforge", 4],
    ["reforge", "requestReforgeMode", 5],
    ["reforge", "quoteReforgeMode", 3],
    ["reforge", "POSITIVE_FEE_MULTIPLIER_BPS", 0],
    ["upgrade", "requestUpgrade", 3],
    ["upgrade", "quoteUpgrade", 1],
    ["upgrade", "finishUpgrade", 1],
    ["upgrade", "refundUpgrade", 1],
    ["upgrade", "feeByQuality", 1],
    ["upgrade", "requestTierUpgrade", 3],
    ["upgrade", "quoteTierUpgrade", 1],
    ["upgrade", "getTierRequest", 1],
    ["upgrade", "finishTierUpgrade", 1],
    ["upgrade", "refundTierUpgrade", 1],
    ["upgrade", "tierSuccessBps", 1],
    ["fusion", "merge", 3],
    ["fusion", "recycle", 3],
    ["fusion", "previewRecycle", 1],
    ["nft", "isTransferLocked", 1],
    ["fusion", "previewMergeDetails", 1],
    ["invites", "previewReferral", 2],
    ["invites", "registerInviteCode", 1],
    ["invites", "codeFor", 1],
    ["invites", "inviteCode", 1],
    ["invites", "inviterOf", 1],
    ["invites", "codeOwner", 1],
    ["invites", "dailyOwnOutput", 2],
    ["invites", "dailyReferralPaid", 2],
    ["invites", "dailyReferralBurned", 2],
    ["invites", "REFERRAL_BONUS_BPS", 0],
    ["invites", "REFERRAL_SHARE_BPS", 0],
    ["invites", "REFERRAL_DAILY_CAP_BPS", 0],
    ["fusion", "totalBaseOutput", 0],
    ["invites", "totalReferralPaid", 0],
    ["invites", "totalReferralBurned", 0],
    ["market", "buy", 5],
    ["factory", "createPoolAndAdd", 5],
    ["pool", "swapExactIn", 4],
    ["treasury", "claimNative", 1],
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
  for (const [key, name, count] of [["feeRouter", "FeeDistributed", 8], ["feeRouter", "WheelFeeReserved", 3],
    ["feeRouter", "WheelFeeFunded", 3], ["feeRouter", "WheelFeeFundingDeferred", 3],
    ["feeRouter", "CeleryPaymentRouted", 3], ["feeRouter", "NativePaymentRouted", 4], ["feeRouter", "WheelSweepRouted", 1],
    ["treasury", "DirectGameFeeRecorded", 7], ["treasury", "FeeReleased", 4],
    ["feeRouter", "NativeFeeDistributed", 8], ["feeRouter", "NativeClaimed", 3]])
    must(abis[key].some((f) => f.type === "event" && f.name === name && f.inputs.length === count),
      "ABI", `Stale ABI: ${key}.${name} event`);
  if (deployment.wheel != null) must(abis.wheel?.some((f) => f.type === "event" && f.name === "DrawRewardCalculated" && f.inputs.length === 6),
    "ABI", "Stale ABI: wheel.DrawRewardCalculated event");
  if (deployment.wheel != null) for (const name of ["DrawRewardDelivered", "DrawRewardDeferred"])
    must(abis.wheel.some((f) => f.type === "event" && f.name === name), "ABI", `Stale ABI: wheel.${name} event`);
  if (deployment.fusionRandom === true)
    for (const [name, n] of [["requestMerge", 3], ["finishMerge", 1], ["cancelMerge", 1], ["previewMergeRange", 1], ["getRequest", 1]])
      must(abis.fusion.some((f) => f.type === "function" && f.name === name && f.inputs.length === n), "ABI", `Stale random fusion ABI: ${name}/${n}`);
  if (deployment.wheel !== undefined && deployment.wheel !== null)
    for (const [name, n] of [
      ["spin", 1],
      ["finishSpin", 1],
      ["cancelSpin", 1],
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
      ["drawRewardTermsAt", 1],
      ["previewDrawRewardAt", 3],
      ["drawRewardInfo", 1],
      ["drawRewardInfos", 1],
      ["retryDrawReward", 1],
      ["preview", 1],
      ["table", 0],
      ["multiplierFor", 1],
      ["feeBps", 0],
      ["REFUND_DELAY", 0],
    ])
      must(
        Array.isArray(abis.wheel) &&
          abis.wheel.some((f) => f.type === "function" && f.name === name && f.inputs.length === n),
        "ABI",
        `Stale wheel ABI: wheel.${name}/${n}`,
      );
  must(abis.mint.find(f => f.type === "function" && f.name === "getRound")?.outputs?.[0]?.components?.some(f => f.name === "packTier" && f.type === "uint8"), "ABI", "Stale Round ABI: packTier required");
  const requestFields = (key) =>
    abis[key].find((f) => f.type === "function" && f.name === "getRequest")
      ?.outputs?.[0]?.components || [];
  const tokenFields =
    abis.nft.find((f) => f.type === "function" && f.name === "getToken")
      ?.outputs?.[0]?.components || [];
  for (const [field, type] of [["attackMultiplierBps", "uint16"], ["defenseMultiplierBps", "uint16"], ["speedMultiplierBps", "uint16"], ["battleAttackOffset", "int16"], ["battleDefenseOffset", "int16"], ["battleSpeedOffset", "int16"], ["tierChangedAt", "uint32"], ["upgradeLocked", "bool"], ["reforgeGenes", "bool"], ["externalLocked", "bool"], ["lockedAt", "uint40"], ["genesChangedAt", "uint32"], ["recycleUntil", "uint64"]])
    must(tokenFields.some((f) => f.name === field && f.type === type), "ABI", `Stale TokenState ABI: ${field} ${type} required`);
  must(tokenFields[1]?.name === "recycleUntil" && tokenFields.slice(-10).map((f) => f.name).join(",") === "externalLocked,lockedAt,genesChangedAt,attackMultiplierBps,defenseMultiplierBps,speedMultiplierBps,tierChangedAt,battleAttackOffset,battleDefenseOffset,battleSpeedOffset" &&
    tokenFields.find((f) => f.name === "traits")?.components?.some((f) => f.name === "genes" && f.type === "uint64"), "ABI", "Stale mechanicsVersion4 TokenState/Traits layout");
  if (deployment.arena != null) {
    for (const key of ["arena", "season", "battleRules"])
      must(deployment[key] != null && Array.isArray(abis[key]), "ABI", `Arena deployment requires ${key} and its public ABI`);
    for (const [key, name, n] of [
      ["arena", "createChallenge", 6], ["arena", "acceptChallenge", 5], ["arena", "getMatch", 1],
      ["arena", "recordOf", 2], ["arena", "finalRecord", 2], ["arena", "previewPlayer", 2], ["arena", "creditOf", 1],
      ["arena", "currentSeason", 0], ["arena", "isFrozen", 1], ["arena", "features", 0], ["arena", "lockKeyOf", 2],
      ["season", "proposeSeasonRoot", 4], ["season", "challengeSeasonRoot", 6], ["season", "finalizeSeason", 2],
      ["season", "claimSeasonReward", 6], ["season", "claimCredit", 1], ["season", "donate", 2], ["season", "seasonInfo", 2], ["season", "pot", 2],
      ["battleRules", "config", 0], ["battleRules", "lineup", 1], ["battleRules", "xpUpdate", 1], ["battleRules", "battleSpecVersion", 0], ["battleRules", "tokenBattleData", 2],
    ]) must(abis[key].some((f) => f.type === "function" && f.name === name && f.inputs.length === n), "ABI", `Stale arena ABI: ${key}.${name}/${n}`);
  }
  for (const [key, field, type] of [
    ["mint", "celeryFee", "uint256"],
    ["mint", "extraMask", "uint8"],
    ["reforge", "positiveOnly", "bool"],
    ["reforge", "genesMode", "bool"],
    ["reforge", "beforeGenes", "uint64"],
    ["upgrade", "lockKeys", "bytes32[3]"],
    ["upgrade", "lockedRevisions", "uint256[3]"],
    ["upgrade", "outputTokenId", "uint256"],
  ])
    must(
      requestFields(key).some((f) => f.name === field && f.type === type),
      "ABI",
      `Stale ABI: ${key} request ${field}`,
    );
  if (deployment.fusionRandom === true)
    for (const [field, type] of [["estimate", "uint256"], ["seed", "uint256"], ["tokenIds", "uint256[8]"], ["lockKeys", "bytes32[8]"], ["lockedRevisions", "uint256[8]"]])
      must(requestFields("fusion").some((f) => f.name === field && f.type === type), "ABI", `Stale random fusion request ${field}`);
  const affix =
    requestFields("reforge").find((f) => f.name === "beforeAffixes")
      ?.components || [];
  must(
    affix.some((f) => f.name === "bps" && f.type === "int16") &&
      affix.some((f) => f.name === "absolute" && f.type === "bool"),
    "ABI",
    "Stale affix ABI: signed bps and absolute required",
  );
  const addresses = Object.fromEntries(
    CONTRACT_KEYS.map((k) => [k, address(deployment[k], `deployment.${k}`)]),
  );
  const instantRandomness = deployment.randomnessMode === "instant-block";
  const queuedRandomness = deployment.randomnessMode === "queued-block";
  const storedPacks = deployment.drawMode === "stored-packs";
  const queuedDraw = deployment.drawMode === "queued-draw";
  if (queuedDraw) {
    must(deployment.random && Array.isArray(abis.random), "DEPLOYMENT", "Queued draws require the random-source ABI");
    if (same(address(deployment.random, "deployment.random"), addresses.vrf)) abis.vrf = abis.random;
  }
  if (storedPacks) {
    must(deployment.packs && deployment.random && Array.isArray(abis.packs) && Array.isArray(abis.random), "DEPLOYMENT", "Stored packs require the inventory and random-source ABIs");
    if (same(address(deployment.random, "deployment.random"), addresses.vrf)) abis.vrf = abis.random;
  }
  if (instantRandomness || queuedRandomness)
    must(same(address(deployment.random, "deployment.random"), addresses.vrf), "DEPLOYMENT", "Random source differs from coordinator");
  if (queuedRandomness || queuedDraw) must(deployment.settlementQueue && Array.isArray(abis.settlementQueue), "DEPLOYMENT", "Queued settlement requires its queue address and ABI");
  must(
    new Set(Object.values(addresses).map((a) => a.toLowerCase())).size ===
      CONTRACT_KEYS.length,
    "DEPLOYMENT",
    "Contract addresses must be distinct",
  );
  for (const key of OPTIONAL_CONTRACT_KEYS) {
    if (deployment[key] == null) continue;
    must(Array.isArray(abis[key]), "ABI", `Missing public ABI ${key}`);
    addresses[key] = address(deployment[key], `deployment.${key}`);
    must(new Set(Object.values(addresses).map((a) => a.toLowerCase())).size === Object.keys(addresses).length,
      "DEPLOYMENT", "Optional contract address must differ from every other contract");
  }
  if (storedPacks || queuedDraw) {
    addresses.random = address(deployment.random, "deployment.random");
    must(same(addresses.random, addresses.vrf) || !Object.entries(addresses).some(([key, value]) => key !== "random" && same(value, addresses.random)),
      "DEPLOYMENT", "Pack random source must differ from other contracts");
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
  const ctx = {
    client,
    abis,
    addresses,
    chainId,
    baseUrl: base.origin,
    mechanicsVersion: deployment.mechanicsVersion,
    candidateVersion: deployment.configVersion,
    instantRandomness,
    queuedRandomness,
    storedPacks,
    queuedDraw,
    invites: addresses.invites,
    ...Object.fromEntries(OPTIONAL_CONTRACT_KEYS.map((key) => [key, addresses[key] ?? null])),
    fusionRandom: deployment.fusionRandom === true,
    fusionSameQuality: deployment.fusionSameQuality === true || deployment.fusionRandom === true,
    rpcUrl: rpc.href,
    blockNumber: block.number,
    blockHash: block.hash,
    timestamp: block.timestamp,
    from: input.from && address(input.from, "from"),
    poolCache: new Map(),
    abiSource: new URL("/agent/abis.json", base).href,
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
    ["gate", "registry", "registry"],
    ["renderer", "rules", "rules"],
    ["nft", "renderer", "renderer"],
    ["nft", "rules", "rules"],
    ["nft", "gate", "gate"],
    ["nft", "mintController", "mint"],
    ["nft", "reforgeController", "reforge"],
    ["nft", "fusion", "fusion"],
    ["nft", "upgradeController", "upgrade"],
    ["celery", "minter", "fusion"],
    ["celery", "treasury", "treasury"],
    ["treasury", "usdt", "usdt"],
    ["treasury", "celery", "celery"],
    ["treasury", "feeRouter", "feeRouter"],
    ["feeRouter", "treasury", "treasury"],
    ["feeRouter", "celery", "celery"],
    ["treasury", "mintController", "mint"],
    ["treasury", "reforgeController", "reforge"],
    ["treasury", "upgradeController", "upgrade"],
    ["treasury", "market", "market"],
    ["market", "usdt", "usdt"],
    ["market", "celery", "celery"],
    ["fusion", "celery", "celery"],
    ["mint", "coordinator", storedPacks || queuedDraw ? "random" : "vrf"],
    ["reforge", "coordinator", "vrf"],
    ["upgrade", "coordinator", "vrf"],
  ];
  if (ctx.attributes) {
    for (const [key, name, n] of [["nft", "attributes", 0], ["nft", "getAttributes", 1], ["nft", "attributeEpoch", 0],
      ["nft", "attributeUpgradeReady", 0], ["attributes", "nft", 0], ["attributes", "implementation", 0], ["attributes", "CHANGE_DELAY", 0]])
      must(abis[key]?.some((f) => f.type === "function" && f.name === name && f.inputs.length === n),
        "ABI", `Stale attribute ABI: ${key}.${name}/${n}`);
    links.push(["nft", "attributes", "attributes"], ["attributes", "nft", "nft"]);
  }
  if (ctx.tasks) {
    for (const [key, name, n] of [["mint", "tasks", 0], ["tasks", "mint", 0], ["tasks", "nft", 0],
      ["tasks", "taskCount", 0], ["tasks", "extraTask", 1], ["tasks", "taskStatus", 3]])
      must(abis[key]?.some((f) => f.type === "function" && f.name === name && f.inputs.length === n),
        "ABI", `Stale task ABI: ${key}.${name}/${n}`);
    if (ctx.wheel) must(abis.tasks.some((f) => f.type === "event" && f.name === "WheelDrawCreditsGranted" && f.inputs.length === 5),
      "ABI", "Stale ABI: tasks.WheelDrawCreditsGranted event");
    links.push(["mint", "tasks", "tasks"], ["tasks", "mint", "mint"], ["tasks", "nft", "nft"]);
  }
  if (ctx.wheel) must(ctx.tasks, "DEPLOYMENT", "Wheel draw rewards require the bound DailyTasks module");
  if (ctx.invites) {
    for (const [key, name] of [["mint", "invites"], ["fusion", "invites"], ["invites", "mint"],
      ["invites", "nft"], ["invites", "treasury"], ["invites", "fusion"]])
      must(abis[key]?.some((f) => f.type === "function" && f.name === name && f.inputs.length === 0),
        "ABI", `Stale invitation ABI: ${key}.${name}/0`);
    links.push(["mint", "invites", "invites"], ["fusion", "invites", "invites"],
      ["invites", "mint", "mint"], ["invites", "nft", "nft"],
      ["invites", "treasury", "treasury"], ["invites", "fusion", "fusion"]);
  }
  if (ctx.storedPacks) {
    links.push(["mint", "packs", "packs"], ["packs", "mint", "mint"], ["packs", "nft", "nft"], ["packs", "rules", "rules"], ["packs", "random", "random"]);
    must(await ctx.read("mint", "storedPacks"), "DEPLOYMENT", "Mint does not expose stored-pack mode");
    must(await ctx.read("mint", "instantRandomness"), "DEPLOYMENT", "Mint does not use a stored-pack random source");
    ctx.packReservationsAllowed = await ctx.read("random", "allowedConsumers", [ctx.addresses.packs]);
  }
  if (ctx.queuedDraw) {
    must(await ctx.read("mint", "instantRandomness"), "DEPLOYMENT", "Mint does not use the future-block source");
    ctx.drawReservationsAllowed = await ctx.read("random", "allowedConsumers", [ctx.addresses.mint]);
  }
  if (ctx.fusionRandom) links.push(["fusion", "coordinator", "vrf"]);
  if (ctx.wheel)
    links.push(
      ["wheel", "celery", "celery"],
      ["wheel", "treasury", "treasury"],
      ["wheel", "gate", "gate"],
      ["wheel", "coordinator", "vrf"],
    );
  if (ctx.instantRandomness || ctx.queuedRandomness) {
    for (const key of ["mint", "reforge", "upgrade", ...(ctx.fusionRandom ? ["fusion"] : []), ...(ctx.wheel ? ["wheel"] : [])])
      must(await ctx.read(key, "instantRandomness"), "DEPLOYMENT", `${key} is not configured for immediate randomness`);
  }
  if (ctx.queuedRandomness || ctx.queuedDraw) links.push(["random", "settlementQueue", "settlementQueue"], ["settlementQueue", "random", "random"]);
  if (ctx.queuedDraw && abis.mint.some((f) => f.type === "function" && f.name === "settlementQueue" && f.inputs.length === 0))
    links.push(["mint", "settlementQueue", "settlementQueue"]);
  if (ctx.arena) {
    for (const field of ["celery", "nft", "rules", "gate", "treasury", "season", "battleRules"])
      links.push(["arena", field, field]);
    links.push(["arena", "coordinator", "vrf"]);
    for (const field of ["arena", "celery", "treasury", "battleRules"]) links.push(["season", field, field]);
    if (ctx.ladderBook) links.push(["arena", "ladderBook", "ladderBook"], ["ladderBook", "arena", "arena"], ["ladderBook", "battleRules", "battleRules"]);
    must(Number(await ctx.read("battleRules", "battleSpecVersion")) === 2, "MECHANICS", "Expected tiered battleSpecVersion2");
  }
  must(same(await ctx.read("treasury", "factory"), addresses.factory ?? zeroAddress),
    "DEPLOYMENT", "treasury.factory does not match the deployment");
  if (ctx.rulesState) links.push(["rules", "configStore", "rulesState"], ["rulesState", "rules", "rules"]);
  if (ctx.factory) links.push(["treasury", "factory", "factory"]);
  if (ctx.blacklistHook) {
    const hook = await ctx.read("celery", "transferHook");
    must(same(hook, zeroAddress) || same(hook, ctx.blacklistHook), "DEPLOYMENT", "CELERY transferHook differs from blacklistHook");
    ctx.blacklistInstalled = same(hook, ctx.blacklistHook);
    links.push(["blacklistHook", "treasury", "treasury"]);
    must(same(await ctx.read("blacklistHook", "factory"), addresses.factory ?? zeroAddress),
      "DEPLOYMENT", "blacklistHook.factory does not match the deployment");
  }
  for (const k of ["mint", "reforge", "fusion", "market", "upgrade"])
    for (const field of [
      "nft",
      "rules",
      "gate",
      ...(k === "fusion" ? [] : ["treasury"]),
    ])
      links.push([k, field, field]);
  if (ctx.factory) for (const field of ["usdt", "celery", "treasury", "gate"])
    links.push(["factory", field, field]);
  await Promise.all(
    links.map(async ([key, fn, target]) =>
      must(
        same(await ctx.read(key, fn), addresses[target]),
        "DEPLOYMENT",
        `${key}.${fn} does not match ${target}`,
      ),
    ),
  );
  if (ctx.fusionRandom) {
    const spread = BigInt(await ctx.read("fusion", "spreadBps"));
    const initialSpread = BigInt(await ctx.read("fusion", "initialSpreadBps"));
    must(spread <= 10000n && (deployment.fusionSpreadBps === undefined || BigInt(deployment.fusionSpreadBps) === initialSpread),
      "DEPLOYMENT", "Initial random fusion spread differs from deployment or current spread exceeds 10000 bps");
  }
  must(
    (
      await Promise.all(
        Object.values(addresses).map((a) =>
          client.getBytecode({ address: a, blockNumber: block.number }),
        ),
      )
    ).every((c) => c && c !== "0x"),
    "DEPLOYMENT",
    "A configured contract has no code",
  );
  const routerImplementation = address(await ctx.read("feeRouter", "implementation"), "feeRouter.implementation");
  const routerImplementationCode = await client.getBytecode({ address: routerImplementation, blockNumber: block.number });
  must(routerImplementationCode && routerImplementationCode !== "0x", "DEPLOYMENT", "Celery Gateway implementation has no code");
  if (chainId === 56)
    must(
      same(addresses.registry, REGISTRY),
      "DEPLOYMENT",
      "Unexpected Celery production Agent ID registry",
    );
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
  ctx.upgradeOutcomes = await Promise.all(Array.from({ length: 4 }, async (_, q) => {
    const weights = (await ctx.read("upgrade", "qualityOutcomes", [q])).map(Number);
    must(weights.length === 5 && weights.every((w, target) => w === (target === q + 1 ? (q < 3 ? 10000 - ctx.doubleUpgradeBps : 10000) : target === q + 2 && q < 3 ? ctx.doubleUpgradeBps : 0)),
      "MECHANICS", "Quality-upgrade distribution differs from the supported on-chain rule");
    return weights;
  }));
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
  for (const asset of ["usdt", "celery"]) {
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
    ctx.tokens.celery.decimals === 18 &&
      ctx.tokens.usdt.decimals >= 1 &&
      ctx.tokens.usdt.decimals <= 18,
    "DEPLOYMENT",
    "Unsupported token decimals",
  );
  return ctx;
}
export async function loadPool(ctx, pool, blockNumber = ctx.blockNumber) {
  must(ctx.addresses.factory, "POOLS_DISABLED", "Liquidity pools are unavailable in this deployment");
  pool = address(pool, "pool");
  const cacheKey = pool.toLowerCase() + ":" + blockNumber;
  if (ctx.poolCache.has(cacheKey)) return ctx.poolCache.get(cacheKey);
  must(
    await ctx.read(
      "factory",
      "isPool",
      [pool],
      ctx.addresses.factory,
      blockNumber,
    ),
    "POOL",
    "Pool is not registered by this deployment",
  );
  const read = (fn, args = []) => ctx.read("pool", fn, args, pool, blockNumber);
  for (const field of ["factory", "celery", "usdt", "treasury", "gate"])
    must(
      same(await read(field), ctx.addresses[field]),
      "POOL",
      `Pool ${field} dependency mismatch`,
    );
  const fee = Number(await read("lpFeeBps"));
  must(
    fee >= 0 &&
      fee <= 9998 &&
      Number(await read("protocolFeeBps")) === 1 &&
      Number(await read("decimals")) === 18,
    "POOL",
    "Invalid pool fee or LP decimals",
  );
  must(
    same(
      await ctx.read(
        "factory",
        "poolForFee",
        [fee],
        ctx.addresses.factory,
        blockNumber,
      ),
      pool,
    ),
    "POOL",
    "Pool is not the canonical instance for its fee",
  );
  must(
    (await ctx.client.getBytecode({ address: pool, blockNumber }))?.length > 2,
    "POOL",
    "Pool has no code",
  );
  const p = { address: pool, feeBps: fee, read };
  ctx.poolCache.set(cacheKey, p);
  return p;
}

/** Observed LP fees and input volume, never a forecast or a guaranteed complete history. */
export async function poolActivity(ctx, pool) {
  const toBlock = ctx.blockNumber;
  const fromBlock = toBlock >= 999n ? toBlock - 999n : 0n;
  const event = ctx.abis.pool?.find((item) => item.type === "event" && item.name === "Swap");
  if (!event) return { status: "unavailable", fromBlock, toBlock, reason: "Pool Swap event ABI unavailable" };
  try {
    const logs = await ctx.client.getLogs({ address: pool, event, fromBlock, toBlock, strict: true });
    if (logs.length > 5000) return { status: "unavailable", fromBlock, toBlock, reason: "Too many swaps in the observation window" };
    const totals = { celery: { grossInUnits: 0n, lpFeesUnits: 0n, protocolFeesUnits: 0n },
      usdt: { grossInUnits: 0n, lpFeesUnits: 0n, protocolFeesUnits: 0n } };
    for (const log of logs) {
      const asset = same(log.args.tokenIn, ctx.addresses.celery) ? "celery"
        : same(log.args.tokenIn, ctx.addresses.usdt) ? "usdt" : null;
      if (!asset) throw Error("Unexpected pool input asset");
      totals[asset].grossInUnits += BigInt(log.args.gross);
      totals[asset].lpFeesUnits += BigInt(log.args.lpFee);
      totals[asset].protocolFeesUnits += BigInt(log.args.protocolFee);
    }
    return { status: "observed", fromBlock, toBlock, swapCount: logs.length, totals,
      note: "RPC-reported events for at most 1,000 blocks, in raw token units. LP fees accrue to the pool; they are not a forecast or an individual LP's profit. History may be incomplete and the latest blocks may reorganize." };
  } catch {
    return { status: "unavailable", fromBlock, toBlock, reason: "RPC could not provide the selected pool's swap history" };
  }
}
function env(ctx) {
  return {
    schemaVersion: 4,
    mechanicsVersion: ctx.mechanicsVersion,
    candidateVersion: ctx.candidateVersion,
    randomnessMode: ctx.queuedRandomness ? "queued-block" : ctx.instantRandomness ? "instant-block" : "asynchronous",
    drawMode: ctx.queuedDraw ? "queued-draw" : ctx.storedPacks ? "stored-packs" : "legacy",
    poolMode: ctx.addresses.factory ? "experimental" : "disabled",
    chainId: ctx.chainId,
    mode:
      ctx.chainId === 56
        ? "production-user-wallet"
        : "local-simulation-no-binance-service",
    baseUrl: ctx.baseUrl,
    rpcUrl: ctx.rpcUrl,
    blockNumber: ctx.blockNumber,
    snapshotBlockHash: ctx.blockHash ?? null,
    blockTimestamp: ctx.timestamp,
    contracts: ctx.addresses,
    tokens: ctx.addresses.factory ? ctx.tokens : Object.fromEntries(Object.entries(ctx.tokens).filter(([key]) => key !== "usdt")),
    rulesHash: ctx.rulesHash,
    upgradeFeesRaw: ctx.upgradeFees.map(String),
    upgradeFeesHash: ctx.upgradeFeesHash,
    abiSource: ctx.abiSource,
  };
}
const assetKey = (ctx, a) => {
  if (same(a, zeroAddress)) return "bnb";
  const k = ["usdt", "celery"].find((k) => same(ctx.addresses[k], a));
  must(k, "ASSET", "Unsupported payment asset");
  return k;
};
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
export function proofHash(challenge, nonce) {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint256" }],
      [challenge, nonce],
    ),
  );
}
export function solveProof(challenge, difficulty, start = 0n, limit = 1000000) {
  must(
    Number.isInteger(difficulty) && difficulty > 0 && difficulty < 256,
    "WORK",
    "Invalid difficulty",
  );
  for (let i = 0; i < limit && start + BigInt(i) <= MAX; i++) {
    const proofNonce = start + BigInt(i),
      hash = proofHash(challenge, proofNonce);
    if (BigInt(hash) >> (256n - BigInt(difficulty)) === 0n)
      return { proofNonce, hash, iterations: i + 1 };
  }
  throw new AgentError("WORK_LIMIT", "Search exhausted; resume at nextNonce", {
    nextNonce:
      start + BigInt(limit) <= MAX ? String(start + BigInt(limit)) : null,
  });
}
export async function work(ctx, input) {
  must(
    input.mode === undefined || Number(input.mode) === 0,
    "INPUT",
    "Draws pay BNB in mode0; CELERY buys separate daily draw credits",
  );
  const [challenge, difficulty, day, round, nonce] = await Promise.all([
    ctx.read("mint", "workChallenge", [
      ctx.from,
      Number(input.roundId),
      Number(input.quantity),
    ]),
    ctx.read("mint", "WORK_DIFFICULTY"),
    ctx.read("mint", "currentDay"),
    ctx.read("mint", "getRound", [Number(input.roundId)]),
    ctx.read("mint", "workNonce", [ctx.from]),
  ]);
  must(
    Number(difficulty) > 0 && Number(difficulty) < 256,
    "WORK",
    "Invalid difficulty",
  );
  const bindings = {
    expectedDay: day,
    expectedRoundVersion: round.version,
    expectedWorkNonce: nonce,
  };
  for (const [k, v] of Object.entries(bindings))
    if (input[k] !== undefined)
      must(
        BigInt(input[k]) === BigInt(v),
        "STALE_WORK",
        `${k} changed; inspect and recompute`,
      );
  if (input.challenge !== undefined)
    must(
      same(input.challenge, challenge),
      "STALE_WORK",
      "Mint challenge changed",
    );
  let result;
  if (input.proofNonce !== undefined) {
    const proofNonce = BigInt(input.proofNonce),
      hash = proofHash(challenge, proofNonce);
    must(
      BigInt(hash) >> (256n - BigInt(difficulty)) === 0n,
      "INVALID_WORK",
      "Proof does not satisfy the current challenge",
    );
    result = { proofNonce, hash, iterations: 0 };
  } else
    result = solveProof(
      challenge,
      Number(difficulty),
      BigInt(input.startNonce || 0),
      Number(input.maxIterations || 1000000),
    );
  return {
    ...env(ctx),
    from: ctx.from,
    roundId: String(input.roundId),
    quantity: String(input.quantity),
    challenge,
    difficulty,
    ...bindings,
    ...result,
    prepareFields: {
      baseUrl: ctx.baseUrl,
      from: ctx.from,
      operation:
        input.mode === undefined
          ? "requestMint"
          : input.parentCode === undefined
            ? "requestMintPayment"
            : "requestMintPaymentWithInvite",
      ...(input.mode === undefined ? {} : { mode: Number(input.mode) }),
      ...(input.mode === undefined || input.parentCode === undefined
        ? {}
        : { parentCode: input.parentCode }),
      roundId: input.roundId,
      quantity: input.quantity,
      ...Object.fromEntries(
        Object.entries(bindings).map(([k, v]) => [k, String(v)]),
      ),
      proofNonce: String(result.proofNonce),
      challenge,
    },
    purpose: "Admission work only; no influence on the random outcome",
  };
}

const WAD = 10n ** 18n;
const PPB = 1_000_000_000n;
const WHEEL_DRAW_DOMAIN = keccak256(stringToHex("CELERY_WHEEL_DRAW_REWARD_V1"));
const wheelRewardTerms = (v) => struct(v, ["rewardBps", "celeryPerDraw", "minStakeExclusive", "minGrossInclusive", "maxGrossInclusive"]);
const wheelRewardPreview = (v) => struct(v, ["gross", "celeryPayout", "nominalCelery", "celeryPerDraw", "eligible"]);
// The nominal portion is withheld for every eligible result, including a miss;
// the bonus draw is stochastic and uses the request's saved configuration.
export function wheelDrawReward({ stake, gross, rewardBps, celeryPerDraw, minStakeExclusive, minGrossInclusive, maxGrossInclusive, seed, requestId }) {
  stake = BigInt(stake); gross = BigInt(gross); celeryPerDraw = BigInt(celeryPerDraw);
  const eligible = stake > BigInt(minStakeExclusive) && gross >= BigInt(minGrossInclusive) && gross <= BigInt(maxGrossInclusive);
  const nominal = eligible ? gross * BigInt(rewardBps) / 10000n : 0n;
  if (!eligible || nominal === 0n) return { eligible, nominal, quantity: 0n, celeryPayout: gross };
  must(celeryPerDraw > 0n, "WHEEL_CONFIG", "Draw reward reference value must be positive");
  const q = nominal / celeryPerDraw, remainder = nominal % celeryPerDraw;
  const threshold = remainder * MAX / celeryPerDraw;
  const sample = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }, { type: "uint256" }],
    [WHEEL_DRAW_DOMAIN, BigInt(seed), BigInt(requestId)])));
  return { eligible, nominal, quantity: q + (sample < threshold ? 1n : 0n), celeryPayout: gross - nominal };
}
// claimNative measured at ~41k gas; the fallback is rounded up like the web UI. A claim below twice its gas cost is small.
const CLAIM_GAS_FALLBACK = 45_000n;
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
async function packInventory(ctx, input = {}) {
  const cursor = BigInt(input.packCursor ?? 0), limit = BigInt(input.packLimit ?? 50);
  const count = BigInt(await ctx.read("packs", "batchCount", [ctx.from]));
  must(cursor <= count, "INPUT", "packCursor exceeds batchCount");
  const [batches, next] = await ctx.read("packs", "batchesOf", [ctx.from, cursor, limit]);
  return { address: ctx.addresses.packs, totalBatches: count, batches, nextCursor: next < count ? next : null,
    complete: cursor === 0n && next === count, maxOpen: 8, transferable: false,
    statuses: { 1: "preparing", 2: "ready", 3: "opened", 4: "legacy-refunded", 5: ctx.queuedRandomness ? "needs-hash-recovery" : "expired-refundable" },
    note: ctx.queuedRandomness
      ? "The keeper automatically opens the batch for its buyer. Follow nextCursor using inspect.packCursor; a page is not the whole inventory. Status 5 requires historical hash recovery; queued packs cannot refund."
      : "Account storage includes old packs. Follow nextCursor using inspect.packCursor; a page is not the whole inventory. Opening starts the NFT recycle window and requires explicit authorization. Use prepare.openPacks with exact requestIds/quantities; recordPacks only persists the predetermined block." };
}
async function wheelOverview(ctx) {
  const r = (n, a = []) => ctx.read("wheel", n, a);
  const [pool, escrowed, phi, maxBet, minStake, targetPool, feeBps, policy, gammaBps, sweepBps, maxMult100, refundDelay, tbl, hook, activationThreshold, isOpen] =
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
      r("sweepBps"),
      r("maxMult100"),
      r("REFUND_DELAY"),
      r("table"),
      r("actionHook").catch(() => null),
      ctx.abis.wheel.some((f) => f.type === "function" && f.name === "activationThreshold") ? r("activationThreshold") : 0n,
      ctx.abis.wheel.some((f) => f.type === "function" && f.name === "isOpen") ? r("isOpen") : true,
    ]);
  const mult100 = [...tbl[0]].map(Number),
    cum = [...tbl[1]].map(BigInt),
    probPpb = cum.map((c, i) => c - (i ? cum[i - 1] : 0n));
  const sum = mult100.reduce((a, m, i) => a + BigInt(m) * probPpb[i], 0n);
  const [policyVersion, burnBps, wheelBps] = policy;
  return {
    address: ctx.wheel,
    pool: money(ctx, "celery", pool),
    escrowed: money(ctx, "celery", escrowed),
    minStake: money(ctx, "celery", minStake),
    maxBet: money(ctx, "celery", maxBet),
    targetPool: money(ctx, "celery", targetPool),
    activationThreshold: money(ctx, "celery", activationThreshold),
    isOpen,
    phi: formatUnits(BigInt(phi), 18),
    feeBps,
    feePolicy: { version: policyVersion, burnBps, wheelBps, treasuryBps: 10000 - Number(burnBps) - Number(wheelBps),
      note: "Shares are fractions of the stake fee; the wheel share stays in the pool. A spin saves this policy at submission." },
    gammaBps,
    sweepBps,
    maxMultiplier: formatUnits(BigInt(maxMult100), 2),
    refundDelaySeconds: ctx.queuedRandomness ? null : refundDelay,
    actionHook: hook,
    table: mult100.map((m, i) => ({ multiplier: formatUnits(BigInt(m), 2), mult100: m, probabilityPpb: probPpb[i] })),
    // Fixed-table expectation (independent of stake and pool) and the same scaled by the live reward factor phi (before the gamma cap).
    expectedMultiplier: formatUnits(sum, 11),
    expectedReturnRatio: formatUnits((sum * BigInt(phi)) / WAD, 11),
    note: ctx.queuedRandomness
      ? "The stake is committed first and the queue settles automatically after a fixed future block. No refund; block producers can influence the hash."
      : ctx.instantRandomness
      ? "The spin settles in the request transaction. Block-based pseudorandomness is predictable and can be influenced. The table's nominal expected return is below 1."
      : "Return is below 1 on average: a spin is a stake with negative expected value; the pool pays S*m*phi. Randomness: request then finishSpin once ready; an unfulfilled request is cancellable after the refund delay",
    _raw: { pool, minStake, maxBet, feeBps, burnBps, wheelBps, refundDelay },
  };
}
const publicWheel = ({ _raw, ...rest }) => rest;
async function claimInfo(ctx, account, to, claimable, module = "treasury") {
  const fallback = module === "feeRouter" ? 65_000n : CLAIM_GAS_FALLBACK;
  let gasUnits = fallback,
    gasSource = `fallback-constant-${fallback}`,
    rpcEstimate = null;
  try {
    rpcEstimate = BigInt(
      await ctx.client.estimateContractGas({
        account,
        address: ctx.addresses[module],
        abi: ctx.abis[module],
        functionName: "claimNative",
        args: [to],
        blockNumber: ctx.blockNumber,
      }),
    );
    // eth_estimateGas pads the call (about 54k against 41.4k actually used on the local chain): cap at the rounded-up measured cost.
    gasUnits = module === "treasury" && rpcEstimate > CLAIM_GAS_FALLBACK ? CLAIM_GAS_FALLBACK : rpcEstimate;
    gasSource = module === "treasury" && rpcEstimate > CLAIM_GAS_FALLBACK ? "eth_estimateGas-capped-at-45000" : "eth_estimateGas";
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
    const [, raw] = await ctx.read("random", "futureRequests", [BigInt(id)], ctx.addresses?.random ?? ctx.addresses?.vrf);
    const targetBlock = BigInt(raw), currentBlock = BigInt(ctx.blockNumber);
    if (targetBlock <= 0n) throw Error("No target block");
    return { currentBlock, targetBlock, earliestSettlementBlock: targetBlock + 1n,
      state: currentBlock < targetBlock ? "waiting-for-target" : currentBlock === targetBlock ? "waiting-for-next-block" : "awaiting-settlement" };
  } catch {
    return { currentBlock: BigInt(ctx.blockNumber), targetBlock: null, earliestSettlementBlock: null, state: "unavailable" };
  }
}
async function wheelPendingSpins(ctx, ids, progressFor) {
  const delay = BigInt(await ctx.read("wheel", "REFUND_DELAY"));
  const rows = await Promise.all(ids.map(async (id) => ({ id, r: await ctx.read("wheel", "getRequest", [BigInt(id)]) })));
  const pending = rows
    .filter(({ r }) => [1, 2].includes(Number(r.status)))
    .map(({ id, r }) => {
      const deadline = BigInt(r.createdAt) + delay;
      return {
        requestId: String(id),
        status: Number(r.status),
        state: ctx.queuedRandomness ? "waiting-for-automatic-settlement" : Number(r.status) === 2 ? "ready-finishSpin" : ctx.timestamp >= deadline ? "timed-out-cancelSpin" : "waiting-for-randomness",
        stake: money(ctx, "celery", r.stake),
        createdAt: r.createdAt,
        cancellableAt: ctx.queuedRandomness ? null : deadline,
      };
    });
  if (ctx.queuedRandomness) for (const row of pending) row.blockProgress = await progressFor(row.requestId);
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
  // Treasury's FeeSource enum differs from Router policy IDs. Read a bounded
  // list in sequence to avoid issuing every accounting RPC at once.
  const names = ["mint", "reforge", "market", "swap", "upgrade", "wheel", "fusion", "drawCredit", "other"];
  const assets = [["bnb", [0, 2, 8]], ["usdt", [0, 1, 2, 3, 4]], ["celery", [0, 1, 2, 3, 4, 5, 6, 7, 8]]];
  const rows = [];
  for (const [asset, sources] of assets) for (const source of sources) {
    const at = marketAsset(ctx, asset);
    const [gross, settled, refunded, burned, routedLP, routedWheel, routedNative] = await Promise.all([
      ...["grossFee", "settledFee", "refundedFee", "burnedFee", "routedLP", "routedWheel"].map((fn) => ctx.read("treasury", fn, [at, source])),
      asset === "bnb" ? ctx.read("treasury", "routedNative", [source]) : Promise.resolve(0n),
    ]);
    const income = BigInt(settled) - BigInt(burned) - BigInt(routedLP) - BigInt(routedWheel) - BigInt(routedNative);
    rows.push({ asset: at, source, sourceName: names[source], gross, settled, refunded, burned, routedLP, routedWheel, routedNative,
      protocolEarned: income >= 0n ? income : null, ...(income < 0n ? { accountingInconsistent: true } : {}) });
  }
  return rows;
}
export async function inspect(ctx, input) {
  const progressCache = new Map();
  const progressFor = async (id) => {
    const key = String(id);
    if (!progressCache.has(key)) progressCache.set(key, await queueBlockProgress(ctx, id));
    return progressCache.get(key);
  };
  const [day, roundCount, totalSupply, poolCount, config, positiveBps, freeProtectionCount, protectionGrowthBps, maxReforges, ordinaryPriceBps] =
    await Promise.all([
      ctx.read("mint", "currentDay"),
      ctx.read("mint", "roundCount"),
      ctx.read("nft", "totalSupply"),
      ctx.addresses.factory ? ctx.read("factory", "poolCount") : Promise.resolve(0n),
      ctx.read("rules", "getConfig"),
      ctx.read("reforge", "POSITIVE_FEE_MULTIPLIER_BPS"),
      ctx.read("reforge", "freeProtectionCount"),
      ctx.read("reforge", "protectionGrowthBps"),
      ctx.read("rules", "maxReforges"),
      ctx.read("mint", "ordinaryPriceBps"),
    ]);
  const result = {
    ...env(ctx),
    day,
    roundCount,
    totalSupply,
    rules: config,
    rulesSettings: {
      version: await ctx.read("rules", "configVersion"),
      affixRollRates: await ctx.read("rules", "affixRollRates"),
      genesBaseMultiplierBps: await ctx.read("rules", "genesBaseMultiplierBps"),
      genesProtectionMultiplierBps: await ctx.read("rules", "genesProtectionMultiplierBps"),
      maxReforges,
      initialHash: ctx.initialRulesHash,
      currentConfigHash: ctx.rulesHash,
    },
    mintPayment: {
      supportedModes: [0],
      ordinaryAsset: "bnb",
      paymentModes: { 0: "bnb" },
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
  const [rates, totalBase, totalPaid, totalBurned] = await Promise.all([
    referralRates(ctx),
    ctx.read("fusion", "totalBaseOutput"),
    ctx.read("invites", "totalReferralPaid"),
    ctx.read("invites", "totalReferralBurned"),
  ]);
  result.referral = {
    rates,
    totalBaseOutput: money(ctx, "celery", totalBase),
    totalReferralPaid: money(ctx, "celery", totalPaid),
    totalReferralBurned: money(ctx, "celery", totalBurned),
    capBasis:
      "Inviter's own base Fusion output in the same UTC day; referral income does not increase the cap",
    codeScheme:
      "keccak256(abi.encode(chainId, invites, account)); usable only after registration",
  };
  if (ctx.from) {
    const [
      eligible,
      state,
      allowance,
      nonce,
      gas,
      bUSDT,
      bCEL,
      extraAllowance,
      extraState,
    ] = await Promise.all([
      ctx.read("gate", "isEligible", [ctx.from]).catch(() => null),
      ctx.read("mint", "dayState", [ctx.from, day]),
      ctx.read("mint", "allowance", [ctx.from, day]),
      ctx.read("mint", "workNonce", [ctx.from]),
      ctx.client.getBalance({
        address: ctx.from,
        blockNumber: ctx.blockNumber,
      }),
      ctx.addresses.factory ? ctx.read("usdt", "balanceOf", [ctx.from]) : Promise.resolve(null),
      ctx.read("celery", "balanceOf", [ctx.from]),
      ctx.read("mint", "extraAllowance", [ctx.from, day]),
      ctx.read("mint", "extraDayState", [ctx.from, day]),
    ]);
    const extra = struct(extraState, ["occupied", "settled"]);
    const shared = sharedDrawQuota(allowance, extraAllowance, state.occupiedMask, extra.occupied);
    const accountTasks = await taskEligibility(ctx, day, state);
    const [drawCredits, creditsConsumed] = ctx.tasks
      ? await Promise.all([ctx.read("tasks", "drawCredits", [ctx.from, day]), ctx.read("tasks", "drawCreditsConsumed", [ctx.from, day])])
      : [[0n, 0n], 0n];
    const completedTasks = ctx.tasks ? Number(await ctx.read("tasks", "completedCount", [ctx.from, day]).catch(() => accountTasks.filter((task) => task.claimed).length)) : popcount(Number(state.taskMask));
    result.account = {
      address: ctx.from,
      isAgent: eligible,
      dayState: state,
      allowance,
      remaining: shared.remaining,
      extraDrawCredits: { bought: drawCredits[0], remaining: drawCredits[1], consumed: creditsConsumed, expiresAt: (BigInt(day) + 1n) * 86400n,
        note: "Remaining credits combine CELERY purchases and Wheel rewards; bought counts purchases only." },
      tasks: accountTasks,
      extra,
      extraAllowance,
      dailyAllowance: shared.unlocked,
      completedTasks,
      allTasksBonusUnlocked: completedTasks >= 7,
      dailyLimit: Number(await ctx.read("mint", "BASE_ALLOWANCE"))
        + Number(ctx.tasks ? await ctx.read("tasks", "MAX_CREDITS") : 7)
        + Number(ctx.tasks ? await ctx.read("tasks", "AGENT_ID_BONUS") : 2)
        + Number(await ctx.read("mint", "EXTRA_ALLOWANCE")) + Number(await ctx.read("mint", "ALL_TASK_BONUS")),
      dailyOccupied: shared.occupied,
      workNonce: nonce,
      gasBalanceWei: gas,
      balances: [money(ctx, "bnb", gas), money(ctx, "celery", bCEL),
        ...(ctx.addresses.factory ? [money(ctx, "usdt", bUSDT)] : [])],
    };
    const oldSpenders = [["treasury", ctx.addresses.treasury], ["tasks", ctx.tasks],
      ["market", ctx.addresses.market], ["wheel", ctx.wheel]].filter(([, spender]) => spender);
    const [gatewayAllowance, ...oldAllowances] = await Promise.all([
      ctx.read("celery", "allowance", [ctx.from, ctx.addresses.feeRouter]),
      ...oldSpenders.map(([, spender]) => ctx.read("celery", "allowance", [ctx.from, spender])),
    ]);
    result.account.celeryGateway = {
      name: "Celery Gateway", address: ctx.addresses.feeRouter,
      allowance: money(ctx, "celery", gatewayAllowance),
      legacyAllowances: oldSpenders.map(([spender, address], i) => ({ spender, address, allowance: money(ctx, "celery", oldAllowances[i]) })),
      note: "Gateway approval can be revoked; the upgradeable Router and its governance can change its behavior. Prior approvals remain active until separately revoked.",
    };
    const claimableNative = BigInt(await ctx.read("treasury", "claimableNative", [ctx.from]));
    result.account.claimableNative = {
      wei: claimableNative,
      formatted: formatUnits(claimableNative, 18),
      ...(claimableNative > 0n ? await claimInfo(ctx, ctx.from, ctx.from, claimableNative) : { worthClaiming: false }),
      note: "Deferred BNB refunds or market payouts are pull-only: they sit here until the credited account calls claimNative(to)",
    };
    const routerClaimable = BigInt(await ctx.read("feeRouter", "nativeClaimable", [ctx.from]));
    result.account.claimableRouterNative = {
      wei: routerClaimable, formatted: formatUnits(routerClaimable, 18),
      ...(routerClaimable > 0n ? await claimInfo(ctx, ctx.from, ctx.from, routerClaimable, "feeRouter") : { worthClaiming: false }),
      note: "BNB allocated to this recipient by Celery Gateway is held separately from Treasury refunds and market payouts.",
    };
    if (ctx.wheel) {
      const discovered = await discoverRequests(ctx, "wheel", ctx.from);
      result.account.wheel = {
        celeryAllowanceToWheel: money(ctx, "celery", oldAllowances[oldSpenders.findIndex(([name]) => name === "wheel")]),
        allowanceNote: "The wheel allowance is legacy; new spins use account.celeryGateway.allowance.",
        pendingSpins: await wheelPendingSpins(ctx, discovered.ids, progressFor),
        discovery: { status: discovered.status, ...(discovered.reason ? { reason: discovered.reason } : {}) },
      };
    }
    const [code, registeredCode, inviter, ownBase, paid, burned] =
      await Promise.all([
        ctx.read("invites", "codeFor", [ctx.from]),
        ctx.read("invites", "inviteCode", [ctx.from]),
        ctx.read("invites", "inviterOf", [ctx.from]),
        ctx.read("invites", "dailyOwnOutput", [ctx.from, day]),
        ctx.read("invites", "dailyReferralPaid", [ctx.from, day]),
        ctx.read("invites", "dailyReferralBurned", [ctx.from, day]),
      ]);
    const cap = (BigInt(ownBase) * BigInt(rates.dailyCapBps)) / 10000n;
    result.account.referral = {
      code,
      registeredCode,
      registered: !same(registeredCode, zeroHash),
      shareableCode: same(registeredCode, zeroHash) ? null : registeredCode,
      inviter,
      dailyOwnBaseOutput: money(ctx, "celery", ownBase),
      dailyReferralPaid: money(ctx, "celery", paid),
      dailyReferralBurned: money(ctx, "celery", burned),
      dailyCap: money(ctx, "celery", cap),
      remainingCap: money(
        ctx,
        "celery",
        cap > BigInt(paid) ? cap - BigInt(paid) : 0n,
      ),
      note: "Codes are usable only after registration. Paid/burned counters belong to this account as inviter; overflow burns immediately and cannot be recovered later",
      ...(input.referralBaseUnits === undefined
        ? {}
        : {
            preview: {
              base: BigInt(input.referralBaseUnits),
              ...referralQuote(
                await ctx.read("invites", "previewReferral", [
                  ctx.from,
                  BigInt(input.referralBaseUnits),
                ]),
              ),
            },
          }),
    };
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
    return { ...n, ...genesView(n, Number(maxReforges)), battleChangedAt: Math.max(Number(n.genesChangedAt ?? 0), Number(n.tierChangedAt ?? 0)),
      listing: listing(await ctx.read("market", "listings", [id])), isListed: await ctx.read("market", "isListed", [id]),
      ...(input.includeAttributes ? { extraAttributes: await ctx.read("nft", "getAttributes", [id]) } : {}) };
  }));
  if (ctx.attributes) {
    const [reportedImplementation, implementationSlot, owner, changeDelaySeconds, epoch, upgradeReady] = await Promise.all([
      ctx.read("attributes", "implementation"),
      ctx.client.getStorageAt({ address: ctx.attributes, slot: "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc", blockNumber: ctx.blockNumber }),
      ctx.read("nft", "owner"), ctx.read("attributes", "CHANGE_DELAY"),
      ctx.read("nft", "attributeEpoch"), ctx.read("nft", "attributeUpgradeReady"),
    ]);
    must(/^0x[0-9a-fA-F]{64}$/.test(implementationSlot ?? ""), "DEPLOYMENT", "Invalid attribute implementation slot");
    const implementation = getAddress(`0x${implementationSlot.slice(-40)}`);
    must(same(implementation, reportedImplementation), "DEPLOYMENT", "Attribute implementation getter differs from ERC-1967 storage");
    const code = await ctx.client.getCode({ address: implementation, blockNumber: ctx.blockNumber });
    must(code && code !== "0x", "DEPLOYMENT", "Attribute implementation has no code");
    result.attributeSystem = { address: ctx.attributes, implementation, owner, changeDelaySeconds, epoch, upgradeReady,
      note: "The NFT owner controls attribute implementation upgrades and namespace writers. The reported delay is implementation-specific and future implementations may change it or stored attribute semantics. No gameplay module or wallet access is implied." };
  }
  if (ctx.storedPacks && ctx.from) result.packs = await packInventory(ctx, input);
  result.pagination = {
    scope: input.tokenIds ? "explicit-IDs" : scope,
    total: count,
    nextCursor:
      !input.tokenIds && cursor + BigInt(length) < count
        ? cursor + BigInt(length)
        : null,
    note: "Enumeration includes live NFTs; explicit IDs can inspect burned history. Pages are not a complete inventory.",
  };
  if ((input.fusionRequestIds || []).length)
    must(ctx.fusionRandom, "MECHANICS", "Random fusion is not enabled on this deployment");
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
        ...(await ctx.read(module, "getRequest", [BigInt(id)])),
        ...(module === "wheel" ? { drawReward: struct(await ctx.read("wheel", "drawRewardInfo", [BigInt(id)]),
          ["quantity", "creditedDay", "pending", "delivered"]) } : {}),
      })),
    );
    if (ctx.queuedRandomness || (module === "mint" && ctx.queuedDraw))
      for (const row of result[key]) if ([1, 2].includes(Number(row.status))) row.blockProgress = await progressFor(row.requestId);
  }
  result.tierUpgradeRequests = await Promise.all((input.tierUpgradeRequestIds || []).map(async id=>({
    requestId:String(id),...(await ctx.read("upgrade","getTierRequest",[BigInt(id)])),
  })));
  if (ctx.queuedRandomness)
    for (const row of result.tierUpgradeRequests) if ([1, 2].includes(Number(row.status))) row.blockProgress = await progressFor(row.requestId);
  result.offers = await Promise.all(
    (input.offerIds || []).map(async (id) => ({
      offerId: String(id),
      ...offer(await ctx.read("market", "offers", [BigInt(id)])),
    })),
  );
  const pc = BigInt(input.poolCursor || 0),
    pn =
      pc < BigInt(poolCount)
        ? Number(
            BigInt(limit) < BigInt(poolCount) - pc
              ? BigInt(limit)
              : BigInt(poolCount) - pc,
          )
        : 0;
  const pools =
    input.pools ||
    (await Promise.all(
      Array.from({ length: pn }, (_, i) =>
        ctx.read("factory", "poolAt", [pc + BigInt(i)]),
      ),
    ));
  result.pools = await Promise.all(
    pools.map(async (a) => {
      const p = await loadPool(ctx, a);
      return {
        address: p.address,
        feeBps: p.feeBps,
        protocolFeeBps: 1,
        reserves: struct(await p.read("reserves"), ["celeryRaw", "usdtRaw"]),
        totalShares: await p.read("totalSupply"),
        ...(ctx.from ? { shares: await p.read("balanceOf", [ctx.from]) } : {}),
        ...(input.poolActivity ? { recentActivity: await poolActivity(ctx, p.address) } : {}),
      };
    }),
  );
  result.poolPagination = {
    total: poolCount,
    nextCursor:
      !input.pools && pc + BigInt(pn) < BigInt(poolCount)
        ? pc + BigInt(pn)
        : null,
  };
  result.treasury = {
    owner: await ctx.read("treasury", "owner"),
    assets: await Promise.all(
      ["bnb", "usdt", "celery"].map(async (k) => ({
        asset: k,
        protocolBalance: await ctx.read("treasury", "protocolBalance", [
          marketAsset(ctx, k),
        ]),
        escrowLiability: await ctx.read("treasury", "escrowLiability", [
          marketAsset(ctx, k),
        ]),
        surplus: await ctx.read("treasury", "surplus", [marketAsset(ctx, k)]),
        marketEscrow: await ctx.read("market", "escrowed", [marketAsset(ctx, k)]),
      })),
    ),
    ...(input.includeFeeSources ? { sources: await treasurySources(ctx) } : {}),
    note: "Set includeFeeSources=true for bounded source accounting. Source numbers are Treasury FeeSource values; protocol earned excludes burn, LP, wheel and native recipient shares.",
  };
  result.nativeFeePolicies = await Promise.all([[0, "mint"], [1, "market"]].map(async ([source, name]) => {
    const [version, recipient, recipientBps] = await ctx.read("feeRouter", "currentNativeFeePolicy", [source]);
    return { source, name, version, recipient, recipientBps, treasuryBps: 10000 - Number(recipientBps) };
  }));
  result.routerNative = { totalClaimable: await ctx.read("feeRouter", "totalNativeClaimable"),
    balance: await ctx.client.getBalance({ address: ctx.addresses.feeRouter, blockNumber: ctx.blockNumber }) };
  result.marketFees = {
    mode: await ctx.read("market", "feeMode"),
    bps: await ctx.read("market", "feeBps"),
    fixedNativeWei: await ctx.read("market", "fixedNative"),
    fixedCeleryRaw: await ctx.read("market", "fixedCelery"),
  };
  result.feePolicies = await Promise.all(Object.entries(ROUTED_FEES).filter(([module]) => module !== "wheel" || ctx.wheel).map(async ([module, spec]) => {
    const [version, burnBps, wheelBps] = await ctx.read("feeRouter", "currentFeePolicy", [spec.routerSource]);
    const [wheelReserve, fundingDeferred] = await Promise.all([
      ctx.read("feeRouter", "wheelFeeReserve", [spec.routerSource]),
      ctx.read("feeRouter", "wheelFundingDeferred", [spec.routerSource]),
    ]);
    return { module, routerSource: spec.routerSource, treasurySource: spec.treasurySource, version, burnBps, wheelBps,
      treasuryBps: 10000 - Number(burnBps) - Number(wheelBps), wheelReserve, fundingDeferred,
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
    feeSource: 4,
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
        ["grossFee", "settledFee", "refundedFee", "burnedFee"].map(
          async (name) => [
            name,
            await ctx.read("treasury", name, [ctx.addresses.celery, 4]),
          ],
        ),
      ),
    ),
    note: ctx.queuedRandomness
      ? "Three matching NFTs and the fee are locked, then the queue settles automatically using a fixed future block. Requests cannot refund."
      : ctx.instantRandomness
      ? "Three matching NFTs burn and one higher-quality NFT is minted in the request transaction; the saved CELERY fee policy routes the fee through Celery Gateway. The block-based seed is predictable and can be influenced."
      : "Three distinct owned unlocked NFTs of the same quality and position become one higher-quality NFT; current odds are read from the contract and saved at request. Highest quality cannot upgrade. The fee and its burn rate are fixed when requested.",
  };
  const tierOdds=await Promise.all(Array.from({length:9},(_,i)=>ctx.read("upgrade","tierSuccessBps",[i+2]))).catch(()=>null);
  const tierFeeBps = await ctx.read("upgrade", "tierFeeBps");
  const rulesVersion = await ctx.read("rules", "configVersion");
  const growthBounds = (await ctx.read("rules", "growthBounds", [rulesVersion])).map(Number);
  const [celeryFeeBurnBps, celeryFeeWheelBps] = await ctx.read("upgrade", "feeDistributionBps");
  result.tierUpgrade={available:tierOdds!==null,successBpsByTargetT2ToT10:tierOdds,feeSource:4, tierFeeBps, celeryFeeBurnBps, celeryFeeWheelBps, rulesVersion,
    feeFormula:"ceil(main base CELERY * target T * tierFeeBps / 10000, to 0.01 CELERY)",
    materialRule:"tokenIds[0] is the preserved main; two other same-quality same-T cards; any positions",
    settlement:ctx.queuedRandomness ? "Both outcomes consume the materials and fee. The queue settles automatically; requests cannot refund." : "Both outcomes consume the materials and full fee; the burn rate is fixed when requested. Success raises main T and battle Power/ATK/DEF/SPD; failure keeps all values. No CELERY payout. Missing randomness after24h allows full refund.",
    battleGrowth:{stepRangeBps:growthBounds,independentAttributes:["ATK","DEF","SPD"],formula:"Each success adds an independent configured fraction of each base attribute; displayed stat = floor(base * saved cumulative multiplier / 10000) + saved reforge offset. Reforge preserves the current total. Power=floor(baseP * (ATK+DEF+SPD)/1000). Combat normalizes the grown attributes to1000.",onchain:"NFT getToken exposes growth attributes and reforge offsets; experimental battleRules interprets them"},
    requestGetter:"upgrade.getTierRequest",qualityUpgradeTWeightsBps:await ctx.read("rules","upgradeSetWeights").catch(()=>null)};
  return result;
}

export function errorInfo(error, fallback = "RPC_OR_CONFIGURATION") {
  const d = error.walk?.((e) => e?.data?.errorName)?.data;
  return {
    code: d?.errorName || error.code || fallback,
    message: error.shortMessage || error.message,
    ...(d?.args ? { args: d.args } : {}),
    ...(error.details ? { details: error.details } : {}),
  };
}

function battleError(error) {
  let decoded = error.walk?.((e) => e?.data?.errorName)?.data;
  // viem cannot decode library errors absent from a contract ABI. Also handle raw RPC causes.
  if (!decoded) {
    const seen = new Set();
    for (let cause = error; cause && !seen.has(cause); cause = cause.cause) {
      seen.add(cause);
      const data = typeof cause.data === "string" ? cause.data : cause.data?.data;
      if (data) try { decoded = decodeErrorResult({ abi: [BLACKLIST_ERROR], data }); break; } catch {}
    }
  }
  const codes = { Blacklisted: "BLACKLISTED", TierChanged: "STATE_CHANGED", StaleRevision: "STATE_CHANGED", FeeTooHigh: "FEE_TOO_HIGH",
    PlayerBusy: "PLAYER_BUSY", LadderClosed: "LADDER_CLOSED", AgentRequired: "INELIGIBLE_AGENT", NotOwner: "NOT_OWNER",
    InvalidStatus: "MATCH_STATE", Expired: "EXPIRED", WrongTier: "WRONG_TIER", WrongSeason: "WRONG_SEASON", NotDirected: "NOT_DIRECTED",
    CardTooNew: "CARD_TOO_NEW", OutOfWindow: "OUT_OF_WINDOW", OutOfBand: "OUT_OF_BAND", PairCap: "PAIR_CAP", DailyCap: "DAILY_CAP",
    InvalidExpiry: "INVALID_EXPIRY", NotYet: "NOT_YET", NothingToClaim: "NOTHING_TO_CLAIM", InvalidState: "SEASON_STATE", NotFinal: "SEASON_STATE",
    NotFrozen: "NOT_FROZEN", NotEnoughQualified: "NOT_ENOUGH_QUALIFIED", WrongCount: "WRONG_COUNT", NoFraud: "NO_FRAUD",
    InvalidProof: "BAD_PROOF", BadIndex: "BAD_PROOF", ChallengeClosed: "CHALLENGE_CLOSED", ChallengeOpen: "CHALLENGE_OPEN",
    AlreadyClaimed: "ALREADY_CLAIMED", InvalidGenesMask: "GMASK", ReforgeExhausted: "GENES_EXHAUSTED", SeasonNotBound: "ARENA_UNAVAILABLE" };
  return decoded && codes[decoded.errorName] ? { ...errorInfo(error, "SIMULATION_FAILED"), code: codes[decoded.errorName], errorName: decoded.errorName,
    ...(decoded.args ? { args: decoded.args } : {}) } : null;
}

// A revert on a hookable ENTRY with no contract-defined business error, while an owner-set ActionHook is installed, is reported as
// HOOK_REVERT: the action is not allowed right now. Exits are never hookable and keep their normal codes.
async function hookRevert(ctx, op, step, error) {
  const battle = battleError(error);
  if (battle && (ARENA_OPERATIONS.has(op) || ["requestReforgeGenes", "requestUnifiedReforge"].includes(op) || battle.code === "BLACKLISTED")) return battle;
  if (!HOOKED.has(op) || step.role !== "main") return null;
  const key = step.contract === "pool" ? "factory" : step.contract;
  const decoded = error?.walk?.((e) => e?.data?.errorName)?.data?.errorName;
  if (decoded && decoded !== "Error" && decoded !== "Panic") return null;
  let hook;
  try {
    hook = await ctx.read(key, "actionHook");
  } catch {
    return null;
  }
  if (!hook || same(hook, zeroAddress)) return null;
  const info = errorInfo(error, "SIMULATION_FAILED");
  return {
    ...info,
    code: "HOOK_REVERT",
    originalCode: info.code,
    hook,
    hookSuspected: true,
    guidance:
      "An owner-set action hook guards this entry point and the call reverted without a contract rule: treat it as not allowed right now. Stop, report, re-inspect and retry later; never loop or route around it. Exits (claims, refunds, cancels, finish*, claimNative) are unaffected",
  };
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
    must(ctx.addresses.factory, "POOLS_DISABLED", "No pool price reference is available in this deployment");
    const pool = await ctx.read("factory", "poolForFee", [30]);
    await loadPool(ctx, pool);
    const reserves = struct(await ctx.read("pool", "reserves", [], pool), ["cel", "usd"]);
    must(BigInt(reserves.cel) > 0n && BigInt(reserves.usd) > 0n, "POOL", "Empty price reference pool");
    const oracle = await ctx.read("mint", "oracle"), quote = await ctx.read("oracle", "quoteWei", [WAD], oracle);
    const weiPerDollar = BigInt(quote[0]), usdScale = 10n ** BigInt(ctx.tokens.usdt.decimals);
    const numerator = 2n * gasWei * usdScale * BigInt(reserves.cel), denominator = weiPerDollar * BigInt(reserves.usd);
    const threshold = (numerator + denominator - 1n) / denominator;
    Object.assign(result, { thresholdUnits: String(threshold), worthClaiming: amount >= threshold,
      assumptions: ["Estimated gas; BNB/USD oracle and current 30bps pool reserve ratio convert gas to CELERY; prices may change"] });
  } catch (e) { result.warning = `CELERY/native gas comparison unavailable: ${errorInfo(e).message}`; }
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
    features: await ctx.read("arena", "features"), activateAfter: await ctx.read("arena", "activateAfter", [0]), currentSeason: current, seasonEnd: await ctx.read("arena", "seasonEnd", [current]) }, season: [] };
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
      blacklisted: ctx.blacklistHook ? await ctx.read("blacklistHook", "blacklisted", [ctx.from]) : false,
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
      quotes: await Promise.all([0, 1, 2].map(async (gmask) => ({ gmask, fee: money(ctx, "celery", await ctx.read("reforge", "quoteReforgeGenes", [token.tokenId, gmask])) }))),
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
  if (["createPoolAndAdd", "addLiquidity", "removeLiquidity", "swapExactIn"].includes(op) ||
      (op === "approveToken" && ["factory", "pool"].includes(input.spender)))
    must(ctx.addresses.factory, "POOLS_DISABLED", "Liquidity pools are unavailable in this deployment");
  if ((ctx.queuedRandomness && ["claimMint", "openPacks", "finishReforge", "finishUpgrade", "finishTierUpgrade", "finishMerge", "finishSpin"].includes(op))
      || (ctx.queuedDraw && ["claimMint", "openPacks"].includes(op)))
    throw new AgentError("QUEUE_ONLY", "The settlement queue finishes this request; direct completion is unavailable");
  if ((ctx.queuedRandomness && INSTANT_RANDOM_OPERATIONS.has(op)) || (ctx.queuedDraw && DRAW_OPERATIONS.has(op)))
    details.randomness = { mode: "queued-block", futureBlockDelay: 1, note: "The request commits first; the target is the next block and the queue can settle after that block. No refund. Block producers can influence the hash." };
  else if (ctx.storedPacks && DRAW_OPERATIONS.has(op))
    details.randomness = { mode: "stored-packs", futureBlockDelay: 2, note: "Purchase commits payment before a fixed future block. An independent recorder saves that block hash within 256 blocks. Open separately; never auto-open from a purchase authorization. Block producers can influence entropy; recorder downtime can allow selective refunds." };
  else if (ctx.instantRandomness && INSTANT_RANDOM_OPERATIONS.has(op))
    details.randomness = { mode: "instant-block", predictable: true, note: "Public block-based pseudorandomness can be predicted and influenced; the result settles in this transaction." };
  if (op === "requestMintPayment" || op === "requestMintPaymentWithInvite")
    must(
      Number(input.mode) === 0,
      "INPUT",
      "Draws require mode0 BNB; CELERY buys separate daily draw credits",
    );
  const reprepareInput = {
    ...input,
    baseUrl: input.baseUrl || ctx.baseUrl,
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
  const payApproval = async (asset, spender, amount, unlimitedGateway = false) => {
    if (asset === "bnb") {
      const balance = BigInt(await ctx.client.getBalance({ address: ctx.from, blockNumber: ctx.blockNumber }));
      must(balance >= amount, "INSUFFICIENT_BALANCE", "Insufficient BNB balance; gas is additional");
      (details.payments ||= []).push({ ...money(ctx, asset, amount), spender, note: "Native BNB; gas is additional" });
      return;
    }
    if (unlimitedGateway && amount === 0n) return;
    must(
      BigInt(await ctx.read(asset, "balanceOf", [ctx.from])) >= amount,
      "INSUFFICIENT_BALANCE",
      `Insufficient ${asset} balance; funding must reach the user's wallet`,
    );
    const allowance = BigInt(
      await ctx.read(asset, "allowance", [ctx.from, spender]),
    );
    (details.payments ||= []).push({
      ...money(ctx, asset, amount),
      spender,
      allowanceUnits: allowance,
      ...(unlimitedGateway ? { approvalWhenNeeded: "unlimited", approvalAmountUnits: String(MAX), approvalCanBeRevoked: true,
        approvalTarget: "Celery Gateway", note: "This unlimited allowance is reusable across supported gameplay and can be revoked. The Router is upgradeable; old approvals remain active until separately revoked." } : {}),
    });
    if (allowance >= amount) return;
    if (unlimitedGateway) {
      add(asset, "approve", [spender, MAX], "gateway-unlimited-approval");
      return;
    }
    if (allowance > 0n) add(asset, "approve", [spender, 0n], "reset-approval");
    add(asset, "approve", [spender, amount], "exact-approval");
  };
  const gatewayApproval = (amount) => payApproval("celery", ctx.addresses.feeRouter, amount, true);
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
  const transferable = (n) => must(BigInt(n.recycleUntil ?? 0) <= ctx.timestamp,
    "DRAW_TRADE_LOCKED", "New draws cannot be listed, offered on or transferred until the recycle window ends",
    { availableAt: n.recycleUntil });
  const approved = async (n) =>
    same(
      await ctx.read("nft", "getApproved", [n.tokenId]),
      ctx.addresses.market,
    ) ||
    (await ctx.read("nft", "isApprovedForAll", [
      ctx.from,
      ctx.addresses.market,
    ]));
  const revivable = async (n) => {
    const l = listing(await ctx.read("market", "listings", [n.tokenId]));
    const candidate = !n.locked &&
      !n.upgradeLocked &&
      same(l.seller, ctx.from) &&
      BigInt(l.price) > 0n &&
      BigInt(l.nftRevision) === BigInt(n.revision) &&
      BigInt(l.expiry) > ctx.timestamp;
    if (!candidate || await ctx.read("market", "isListed", [n.tokenId])) return null;
    return l;
  };
  const fee = async (asset, price, savedFee) => {
    const charge = BigInt(savedFee ?? await ctx.read("market", "feeFor", [marketAsset(ctx, asset), price]));
    return {
      price: money(ctx, asset, price),
      fee: money(ctx, asset, charge),
      sellerReceives: money(ctx, asset, price - charge),
    };
  };
  const nativeFeeDetails = (amount, version, recipient, recipientBps, saved) => {
    const total = BigInt(amount), recipientAmount = total * BigInt(recipientBps) / 10000n;
    return { version, recipient, recipientBps, recipientAmount: money(ctx, "bnb", recipientAmount),
      treasury: money(ctx, "bnb", total - recipientAmount), saved,
      note: saved ? "This order keeps its original native fee policy." : "Preview uses the current policy; the transaction saves the policy at execution." };
  };
  const currentNativeFee = async (source, amount) => {
    const [version, recipient, bps] = await ctx.read("feeRouter", "currentNativeFeePolicy", [source]);
    return nativeFeeDetails(amount, version, recipient, bps, false);
  };
  const savedMarketNativeFee = async (kind, id, amount) => {
    const [version, raw] = await Promise.all([ctx.read("market", `${kind}FeePolicyVersion`, [id]), ctx.read("market", `${kind}NativeFeeTerms`, [id])]);
    const terms = struct(raw, ["recipient", "recipientBps"]);
    return nativeFeeDetails(amount, version, terms.recipient, terms.recipientBps, true);
  };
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
  const isAgent = await ctx.read("gate", "isEligible", [ctx.from]).catch(() => null);
  if (ARENA_OPERATIONS.has(op)) must(ctx.arena && ctx.season && ctx.battleRules, "ARENA_UNAVAILABLE", "This deployment has no complete arena");
  if (GATED.has(op))
    must(
      isAgent,
      "INELIGIBLE_AGENT",
      "The deployment gate rejected from for this new business action",
    );
  const id = input.tokenId === undefined ? undefined : BigInt(input.tokenId);
  switch (op) {
    case "forceReleaseExternalLock": {
      const lock = struct(await ctx.read("nft", "externalLockOf", [id]), ["locked", "lockKey", "revision", "locker"]);
      const token = await nftState(ctx, id);
      must(lock.locked && token.externalLocked, "NFT_NOT_EXTERNALLY_LOCKED", "This NFT has no external application lock");
      const releaseAt = BigInt(token.lockedAt) + 14n * 86400n;
      must(ctx.timestamp >= releaseAt, "NOT_YET", "The external lock's 14-day recovery deadline has not elapsed", { releaseAt });
      details.externalLock = { ...lock, tokenId: id, releaseAt };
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
      const [quote, free, growth] = await Promise.all([
        ctx.read("reforge", "quoteUnifiedReforge", [id, mask, input.positiveOnly]),
        ctx.read("reforge", "freeProtectionCount"),
        ctx.read("reforge", "protectionGrowthBps"),
      ]);
      const charge = BigInt(quote), protectedCount = Array.from({ length: 7 }, (_, i) => (mask >> i) & 1).reduce((a, b) => a + b, 0);
      const maximum = capFee(charge), [burnRate, wheelRate] = await ctx.read("reforge", "feeDistributionBps"), burnBps = BigInt(burnRate), wheelBps = BigInt(wheelRate);
      details.token = n;
      details.reforge = { mask, positiveOnly: input.positiveOnly,
        protectedCount, freeProtectionCount: Number(free), extraProtectionCount: Math.max(0, protectedCount - Number(free)), protectionGrowthBps: Number(growth),
        protectedSlots: [0, 1, 2].filter(i => mask & (1 << i)),
        protectedBattle: ["ATK", "DEF", "SPD", "element"].filter((_, i) => mask & (1 << (i + 3))),
        fee: money(ctx, "celery", charge), burnOnCompletion: money(ctx, "celery", charge * burnBps / 10000n),
        wheelOnCompletion: money(ctx, "celery", charge * wheelBps / 10000n),
        protocolOnCompletion: money(ctx, "celery", charge - charge * burnBps / 10000n - charge * wheelBps / 10000n),
        rerollsLeft: maxReforges - Number(n.rerollsUsed),
        note: "One request rerolls every unprotected affix and battle component and consumes one shared use. The current ATK+DEF+SPD total, protected displayed values, accumulated T growth and base P stay fixed. Results can match or be worse." };
      await gatewayApproval(charge);
      add("reforge", op, [id, mask, BigInt(n.revision), maximum, input.positiveOnly]);
      break;
    }
    case "requestReforgeGenes": {
      const n = await owned(id), gmask = Number(input.gmask);
      must([0, 1, 2].includes(gmask), "GMASK", "gmask must be 0, 1 or 2");
      const maximumUses = Number(await ctx.read("rules", "maxReforges"));
      must(Number(n.rerollsUsed) < maximumUses, "GENES_EXHAUSTED", "Genes and affix reforges share the current limit");
      pin("expectedRevision", n.revision);
      const [quote, free, growth] = await Promise.all([
        ctx.read("reforge", "quoteReforgeGenes", [id, gmask]),
        ctx.read("reforge", "freeProtectionCount"),
        ctx.read("reforge", "protectionGrowthBps"),
      ]);
      const charge = BigInt(quote), maximum = capFee(charge);
      const protectedCount = Number(n.traits.capacity) + (gmask & 1 ? 3 : 0) + (gmask & 2 ? 1 : 0);
      details.reforgeGenes = { gmask, genes: decodeGenes(n.traits.genes), fee: money(ctx, "celery", charge), rerollsLeft: maximumUses - Number(n.rerollsUsed),
        protectedCount, freeProtectionCount: Number(free), extraProtectionCount: Math.max(0, protectedCount - Number(free)), protectionGrowthBps: Number(growth),
        protection: ["none", "weights", "element"][gmask], pKeeps: true, sharedLimit: maximumUses,
        note: "Base P and T growth stay fixed; effective P can change with weights. Shares the current completed-reroll limit. Battle changes must predate an accepted challenge" };
      await gatewayApproval(charge);
      add("reforge", op, [id, gmask, BigInt(n.revision), maximum]);
      break;
    }
    case "registerInviteCode": {
      const [code, registeredCode, inviter] = await Promise.all([
        ctx.read("invites", "codeFor", [ctx.from]),
        ctx.read("invites", "inviteCode", [ctx.from]),
        ctx.read("invites", "inviterOf", [ctx.from]),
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
        firstMergeRegistersRoot: true,
        note: "Registration permanently fixes the parent; the first merge automatically registers an unregistered account as a root",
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
    case "approveToken": {
      const spender =
        input.spender === "pool"
          ? (await loadPool(ctx, input.pool)).address
          : ctx.addresses[input.spender];
      must(spender, "DEPLOYMENT", `Approval target ${input.spender} is not configured`);
      const current = BigInt(
          await ctx.read(input.asset, "allowance", [ctx.from, spender]),
        ),
        amount = BigInt(input.amountUnits);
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
    case "approveNft": {
      const n = await owned(id, false);
      if (input.approved !== false && !(await approved(n))) {
        const old = await revivable(n);
        must(
          !old,
          "LISTING_REVIVAL",
          "Prepare cancelListing, confirm its receipt, then prepare the original approveNft",
          {
            listing: old,
            cancelInput: {
              baseUrl: ctx.baseUrl,
              from: ctx.from,
              operation: "cancelListing",
              tokenId: String(id),
            },
          },
        );
      }
      add("nft", "approve", [
        input.approved === false ? zeroAddress : ctx.addresses.market,
        id,
      ]);
      break;
    }
    case "claimTask": {
      const day = await ctx.read("mint", "currentDay"),
        state = await ctx.read("mint", "dayState", [ctx.from, day]);
      const task = (await taskEligibility(ctx, day, state)).find((entry) => entry.task === Number(input.task));
      must(task, "TASK_UNAVAILABLE", "Task is not registered on this deployment");
      must(!task.unavailable, "TASK_UNAVAILABLE", "Agent ID task status could not be read");
      must(!task.claimed, "TASK_CLAIMED", "Task already claimed for this UTC day");
      must(
        task.eligible,
        "TASK_INELIGIBLE",
        `Task requires ${task.name} verified on chain for this account`,
      );
      details.task = task;
      details.day = day;
      add("mint", "claimTask", [Number(input.task)]);
      break;
    }
    case "claimTasks": {
      const ids = array(input.taskIds, "taskIds", 40).map((id) => uint(id, "taskIds", 8));
      must(ids.every((id) => id < 40n) && new Set(ids.map(String)).size === ids.length,
        "INPUT", "taskIds must contain 1..40 unique task IDs in 0..39");
      const day = await ctx.read("mint", "currentDay");
      pin("expectedDay", day);
      const state = await ctx.read("mint", "dayState", [ctx.from, day]);
      const eligibility = await taskEligibility(ctx, day, state);
      const tasks = ids.map((id) => {
        const task = eligibility.find((entry) => entry.task === Number(id));
        must(task && !task.unavailable, "TASK_UNAVAILABLE", `Task ${id} is not available on this deployment`);
        must(!task.claimed, "TASK_CLAIMED", `Task ${id} is already claimed for this UTC day`);
        must(task.eligible, "TASK_INELIGIBLE", `Task ${id} requires ${task.name} verified for this account`);
        return task;
      });
      details.tasks = tasks;
      details.day = day;
      details.note = "Only explicitly listed tasks are claimed. Self-attested tasks declare the user's action; external actions are not verified.";
      add("mint", "claimTasks", [BigInt(day), ids.map(Number)]);
      break;
    }
    case "buyDrawCredits": {
      must(ctx.tasks, "TASKS_UNAVAILABLE", "This deployment does not expose draw-credit pricing");
      const day = await ctx.read("mint", "currentDay");
      pin("expectedDay", day);
      const quantity = BigInt(input.creditQuantity);
      const fee = BigInt(await ctx.read("tasks", "quoteDrawCredits", [ctx.from, day, quantity]));
      const maximum = capFee(fee);
      const [bought, remaining] = await ctx.read("tasks", "drawCredits", [ctx.from, day]);
      const [version, burnBps, wheelBps] = await ctx.read("feeRouter", "currentFeePolicy", [0]);
      const burn = fee * BigInt(burnBps) / 10000n, wheel = fee * BigInt(wheelBps) / 10000n;
      details.drawCredits = { day, quantity, bought, remaining, fee: money(ctx, "celery", fee),
        feePolicy: { version, burnBps, wheelBps, burned: money(ctx, "celery", burn),
          wheel: money(ctx, "celery", wheel), treasury: money(ctx, "celery", fee - burn - wheel) },
        note: "All remaining credits include purchases and Wheel rewards. Bought counts purchases only. Credits expire at the next 00:00 UTC; every draw costs BNB and batches are at most eight." };
      await gatewayApproval(fee);
      add("mint", "buyDrawCredits", [quantity, BigInt(day), maximum]);
      break;
    }
    case "requestMint":
    case "requestMintPayment":
    case "requestMintPaymentWithInvite": {
      if (ctx.queuedDraw) must(await ctx.read("random", "allowedConsumers", [ctx.addresses.mint]), "DRAW_RESERVATIONS_DISABLED", "New draws are disabled; existing requests can still settle");
      if (ctx.storedPacks) must(await ctx.read("random", "allowedConsumers", [ctx.addresses.packs]), "PACK_RESERVATIONS_DISABLED", "New pack purchases are disabled; existing packs remain recordable and openable");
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
      must(BigInt(holdBalance) >= BigInt(holdThreshold), "PACK_LOCKED", "The wallet does not meet this pack's current CELERY holding requirement", details.pack);
      const payment = op !== "requestMint";
      const invite = op === "requestMintPaymentWithInvite";
      if (invite) {
        // Zero skips registration; an already registered caller keeps the inviter (code ignored); unknown or self reverts the draw.
        const parentCode = input.parentCode;
        const [parent, registeredCode, currentInviter] = await Promise.all([
          same(parentCode, zeroHash)
            ? zeroAddress
            : ctx.read("invites", "codeOwner", [parentCode]),
          ctx.read("invites", "inviteCode", [ctx.from]),
          ctx.read("invites", "inviterOf", [ctx.from]),
        ]);
        must(
          !same(registeredCode, zeroHash) || same(parentCode, zeroHash) || !same(parent, zeroAddress),
          "INVITE_CODE",
          "Parent code must already be registered on this deployment",
        );
        must(
          !same(registeredCode, zeroHash) || !same(parent, ctx.from),
          "INVITE_CODE",
          "An account cannot invite itself",
        );
        details.referral = {
          parentCode,
          inviter: same(registeredCode, zeroHash) ? parent : currentInviter,
          alreadyRegistered: !same(registeredCode, zeroHash),
          currentInviter,
          parentIsPermanent: true,
          note: same(parentCode, zeroHash)
            ? "Zero parentCode skips registration"
            : !same(registeredCode, zeroHash)
              ? "Account is already registered: its inviter stays unchanged and parentCode is ignored"
              : "The same transaction permanently binds this account to the inviter before drawing",
        };
      }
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
        roundRemaining: Number(r.walletLimit) - Number(attempts),
        dailyRemaining: shared.remaining,
        extraCreditsRemaining: String(credits[1]),
      };
      must(
        Number(input.quantity) <=
          Math.min(details.quota.roundRemaining, details.quota.dailyRemaining) + Number(credits[1]),
        "MINT_QUOTA",
        "Quantity exceeds available task slots plus extra credits; claim tasks, buy credits or earn Wheel rewards",
        details.quota,
      );
      const q = (payment ? paymentQuote : mintQuote)(
        await ctx.read("mint", payment ? "quoteMintPayment" : "quoteMint", [
          ctx.from,
          Number(input.roundId),
          Number(input.quantity),
          ...(payment ? [Number(input.mode)] : []),
        ]),
      );
      pin("expectedDay", q.day);
      pin("expectedRoundVersion", q.version);
      pin("expectedWorkNonce", q.nonce);
      // Ordinary draws are paid in native BNB (msg.value). The contract re-quotes at execution, rejects if the
      // price moved above maxFeeWei, and refunds any value above the final quote in the same transaction.
      const bnb = BigInt(payment ? q.bnbFee : q.fee);
      details.nativeFeePolicy = await currentNativeFee(0, bnb);
      const cel = BigInt(payment ? q.celeryFee : 0);
      const maximum = capFee(bnb, "maxFeeWei", (bnb * 102n) / 100n);
      let value = 0n;
      if (bnb > 0n) {
        const buffered = (bnb * 101n + 99n) / 100n;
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
      const maxCelery = payment ? capFee(cel, "maxCeleryFeeUnits") : 0n;
      details.quote = q;
      details.round = r;
      details.work = await work(ctx, { ...input, ...reprepareInput });
      reprepareInput.challenge = details.work.challenge;
      reprepareInput.proofNonce = String(details.work.proofNonce);
      if (cel > 0n) await gatewayApproval(cel);
      add(invite ? "invites" : "mint", op, [
        Number(input.roundId),
        Number(input.quantity),
        ...(payment ? [Number(input.mode)] : []),
        BigInt(q.day),
        Number(q.version),
        BigInt(q.nonce),
        details.work.proofNonce,
        maximum,
        ...(payment ? [maxCelery] : []),
        ...(invite ? [input.parentCode] : []),
      ], "main", invite ? ctx.addresses.invites : ctx.addresses.mint, value);
      break;
    }
    case "openPacks":
    case "recordPacks": {
      must(ctx.storedPacks, "PACKS_UNAVAILABLE", "This deployment does not support stored packs");
      const ids = input.requestIds.map(BigInt);
      const batches = await Promise.all(ids.map((id) => ctx.read("packs", "getBatch", [id])));
      for (const [i, p] of batches.entries()) {
        const recordable = Number(p.status) === 1 && ctx.blockNumber > BigInt(p.batch.targetBlock) && ctx.blockNumber < BigInt(p.batch.targetBlock) + 256n;
        must(Number(p.status) === 2 || recordable, "PACK_STATE", "Pack result is not ready or its fixed recording window has expired");
        if (op === "openPacks") {
          must(same(p.batch.buyer, ctx.from), "SIGNER", "Only the pack owner can open it");
          must(BigInt(input.quantities[i]) <= BigInt(p.batch.quantity) - BigInt(p.batch.opened), "PACK_STATE", "Quantity exceeds remaining packs");
        }
      }
      details.packs = batches;
      details.note = op === "openPacks" ? "Opens the next fixed indices, starts each NFT recycle/trade-lock window, and settles the whole batch fee on first opening. No new purchase fee." : "Records only the already designated block; cannot choose entropy or open cards.";
      if (op === "openPacks") add("packs", "claimBatch", [ids, input.quantities.map(Number)]);
      else add("random", "recordBatch", [ids]);
      break;
    }
    case "claimMint":
    case "refundMint":
    case "finishReforge":
    case "refundReforge":
    case "finishUpgrade":
    case "refundUpgrade":
    case "finishTierUpgrade":
    case "refundTierUpgrade":
    case "finishMerge":
    case "cancelMerge":
    case "finishSpin":
    case "cancelSpin": {
      const module = ["claimMint", "refundMint"].includes(op)
          ? "mint"
          : ["finishMerge", "cancelMerge"].includes(op)
            ? "fusion"
          : ["finishSpin", "cancelSpin"].includes(op)
            ? "wheel"
          : ["finishUpgrade", "refundUpgrade", "finishTierUpgrade", "refundTierUpgrade"].includes(op)
            ? "upgrade"
            : "reforge";
      if (module === "fusion") must(ctx.fusionRandom, "MECHANICS", "Random fusion is not enabled on this deployment");
      if (module === "wheel") must(ctx.wheel, "WHEEL_UNAVAILABLE", "This deployment has no CelWheel");
      const isTier = ["finishTierUpgrade","refundTierUpgrade"].includes(op);
      const reqId = BigInt(input.requestId), r = await ctx.read(module, isTier ? "getTierRequest" : "getRequest", [reqId]);
      const refund = op.startsWith("refund") || op === "cancelMerge" || op === "cancelSpin";
      if ((ctx.queuedRandomness || (ctx.queuedDraw && module === "mint")) && refund) throw new AgentError("NO_REFUND", "Queued requests cannot be refunded or cancelled");
      if (ctx.storedPacks && module === "mint") {
        const p = await ctx.read("packs", "getBatch", [reqId]);
        if (refund) must(Number(p.status) === 5, "PACK_STATE", "Refund requires an expired, never-recorded pack batch");
        else {
          must(same(p.batch.buyer, ctx.from), "SIGNER", "Only the pack owner can open it");
          must(Number(p.status) === 2 || (Number(p.status) === 1 && ctx.blockNumber > BigInt(p.batch.targetBlock) && ctx.blockNumber < BigInt(p.batch.targetBlock) + 256n), "PACK_STATE", "Fixed entropy is not ready or has expired");
        }
        details.packs = [p];
        details.note = refund ? "Refund to the original payer; no replacement seed" : "Open all remaining packs in this batch; starts each new NFT recycle window";
        add("mint", op, [reqId]);
        break;
      }
      if (refund)
        must(
          Number(r.status) === 1 &&
            ctx.timestamp >=
              BigInt(r.createdAt) +
                BigInt(await ctx.read(module, "REFUND_DELAY")),
          "REQUEST_STATE",
          "Only pending requests at or after the 24h deadline are refundable",
        );
      else if (ctx.queuedRandomness) {
        const [, target] = await ctx.read("random", "futureRequests", [reqId]);
        const seed = BigInt(await ctx.read("random", "seedOf", [reqId]));
        must(Number(r.status) === 1 && (seed !== 0n || (ctx.blockNumber > BigInt(target) && ctx.blockNumber < BigInt(target) + 256n)),
          "REQUEST_STATE", "The queued request is waiting for its fixed block or historical-hash recovery");
      } else
        must(
          Number(r.status) === 2,
          "REQUEST_STATE",
          "Finalization requires random-ready status 2; it cannot be refunded",
        );
      if (module === "reforge") {
        const n = await live(BigInt(r.tokenId), false);
        must(
          n.locked &&
            !n.upgradeLocked && !n.externalLocked && Boolean(n.reforgeGenes) === Boolean(r.genesMode) &&
            (!r.genesMode || BigInt(n.traits.genes) === BigInt(r.beforeGenes)) &&
            same(n.lockKey, r.lockKey) &&
            BigInt(n.revision) === BigInt(r.lockedRevision) &&
            same(n.lockBeneficiary, r.buyer) &&
            same(n.owner, r.buyer) &&
            Number(n.protectionMask) === Number(r.mask),
          "INVALID_LOCK",
          "Request no longer matches the current NFT lock",
        );
      }
      if (module === "upgrade") {
        const tokens = await Promise.all(
          r.tokenIds.map((tokenId) => live(BigInt(tokenId), false)),
        );
        must(
          tokens.length === 3 &&
            tokens.every(
              (n, i) =>
                n.locked &&
                n.upgradeLocked &&
                same(n.owner, r.buyer) &&
                same(n.lockBeneficiary, r.buyer) &&
                same(n.lockKey, r.lockKeys[i]) &&
                BigInt(n.revision) === BigInt(r.lockedRevisions[i]) &&
                Number(n.protectionMask) === 0 &&
                Number(n.traits.quality) === Number(isTier ? r.quality : r.sourceQuality) &&
                (isTier ? Number(n.traits.setTier)===Number(r.sourceTier) && (i!==0 || Number(n.traits.position)===Number(r.position)) : Number(n.traits.position)===Number(r.position)),
            ),
          "INVALID_LOCK",
          "Upgrade request no longer matches every owned NFT lock",
        );
        details.tokens = tokens;
        details.feeSource = 4;
        if(isTier) {
          must(same(tierMainHash(ctx,tokens[0],r.sourceTier),r.mainStateHash),"INVALID_LOCK","The main NFT no longer matches its preserved attributes");
          if(!refund && !ctx.queuedRandomness) must(Boolean(r.succeeded)===tierRoll(r.seed,reqId,r.successBps),"REQUEST_STATE","Tier-upgrade result does not match its randomness");
          details.tierUpgrade = {mainTokenId:r.tokenIds[0],burnsOnFinish:r.tokenIds.slice(1),succeeded:refund || ctx.queuedRandomness ? null : r.succeeded,
            note:ctx.queuedRandomness ? "The queue settles the future-block result automatically; no refund." : "Success raises only the main T; failure keeps its T. Both settled outcomes burn two materials and the full fee. Only missing randomness can be refunded."};
        }
      }
      if (module === "fusion") {
        const tokens = await Promise.all(r.tokenIds.map((tokenId) => live(BigInt(tokenId), false)));
        must(tokens.length === 8 && tokens.every((n, i) => n.locked && !n.upgradeLocked &&
          same(n.owner, r.buyer) && same(n.lockBeneficiary, r.buyer) && same(n.lockKey, r.lockKeys[i]) &&
          BigInt(n.revision) === BigInt(r.lockedRevisions[i])), "INVALID_LOCK", "Fusion request no longer matches all eight NFT locks");
        details.tokens = tokens;
      }
      if (module === "wheel") {
        // Same arithmetic as finishSpin at the current pool; the pool may move before execution, so payout is a preview.
        if (refund) details.refund = money(ctx, "celery", r.stake);
        else if (!ctx.queuedRandomness) {
          const version = await ctx.read("wheel", "requestConfigVersion", [reqId]);
          const [m100, terms, feeVersion] = await Promise.all([
            ctx.read("wheel", "multiplierForAt", [version, r.seed]),
            ctx.read("wheel", "wheelTermsAt", [version]),
            ctx.read("wheel", "requestFeePolicyVersion", [reqId]),
          ]);
          const [burnBps, wheelBps] = await ctx.read("feeRouter", "feePolicyAt", [5, feeVersion]);
          const reward = wheelRewardPreview(await ctx.read("wheel", "previewDrawRewardAt", [version, r.stake, m100]));
          const payout = BigInt(reward.celeryPayout);
          const stake = BigInt(r.stake), fee = (stake * BigInt(terms[3]) + 9999n) / 10000n;
          const burned = fee * BigInt(burnBps) / 10000n, retained = fee * BigInt(wheelBps) / 10000n;
          details.settlementPreview = {
            multiplier: formatUnits(BigInt(m100), 2),
            mult100: m100,
            payout: money(ctx, "celery", payout),
            grossPayout: money(ctx, "celery", reward.gross),
            nominalDrawReward: money(ctx, "celery", reward.nominalCelery),
            drawReferenceCelery: money(ctx, "celery", reward.celeryPerDraw),
            drawRewardEligible: reward.eligible,
            noteDrawReward: "The nominal part is exchanged for a random same-day extra draw; the draw itself still costs BNB.",
            netOfStake: String(payout - stake),
            fee: money(ctx, "celery", fee),
            feePolicyVersion: feeVersion,
            burn: money(ctx, "celery", burned),
            wheelRetained: money(ctx, "celery", retained),
            treasury: money(ctx, "celery", fee - burned - retained),
            note: "payout goes to the original player (request.buyer) whoever sends finishSpin; the exact payout is fixed at execution from the live pool",
          };
        }
      }
      details.request = r;
      details.beneficiary = r.buyer;
      if (["reforge", "upgrade"].includes(module) && !refund) {
        const [version, [burnBps, wheelBps]] = await Promise.all([
          ctx.read(module, "requestFeePolicyVersion", [reqId]),
          ctx.read(module, "requestFeeDistributionBps", [reqId]),
        ]);
        const burn = BigInt(r.fee) * BigInt(burnBps) / 10000n;
        const wheel = BigInt(r.fee) * BigInt(wheelBps) / 10000n;
        details.settlement = {
          feePolicyVersion: version,
          fee: money(ctx, "celery", r.fee),
          burn: money(ctx, "celery", burn),
          wheel: money(ctx, "celery", wheel),
          protocol: money(ctx, "celery", BigInt(r.fee) - burn - wheel),
        };
      }
      add(module, op, [reqId]);
      break;
    }
    case "retryDrawReward": {
      must(ctx.wheel && ctx.tasks, "WHEEL_UNAVAILABLE", "This deployment has no Wheel draw rewards");
      const reqId = BigInt(input.requestId);
      const [req, raw] = await Promise.all([ctx.read("wheel", "getRequest", [reqId]), ctx.read("wheel", "drawRewardInfo", [reqId])]);
      const reward = struct(raw, ["quantity", "creditedDay", "pending", "delivered"]);
      must(Number(req.status) === 3 && reward.pending && BigInt(reward.quantity) > 0n, "REQUEST_STATE", "No deferred draw reward remains for this request");
      details.drawReward = { requestId: reqId, buyer: req.buyer, ...reward,
        note: "Anyone can retry. The original player receives the draws on the UTC day of the first successful delivery." };
      add("wheel", "retryDrawReward", [reqId]);
      break;
    }
    case "spin":
    case "spinBatch": {
      must(ctx.wheel, "WHEEL_UNAVAILABLE", "This deployment has no CelWheel");
      const stake = BigInt(input.stakeUnits);
      const count = op === "spinBatch" ? BigInt(input.count) : 1n;
      const totalStake = stake * count;
      must(totalStake <= MAX, "INPUT", "Total stake exceeds uint256");
      if (op === "spinBatch") must(ctx.abis.wheel.some((f) => f.type === "function" && f.name === "spinBatch" && f.inputs.length === 2), "ABI", "This wheel ABI does not support batch spins");
      const w = await wheelOverview(ctx);
      must(w.isOpen, "WHEEL_WARMING_UP", "The wheel opens automatically when its pool reaches the activation threshold", { pool: w.pool, activationThreshold: w.activationThreshold });
      must(stake >= BigInt(w._raw.minStake), "STAKE_TOO_SMALL", "stakeUnits is below the wheel minimum stake", { minStake: w._raw.minStake });
      must(stake <= BigInt(w._raw.maxBet), "STAKE_TOO_LARGE", "stakeUnits exceeds the current maximum bet (it follows the prize pool)", { maxBet: w._raw.maxBet });
      const baseReward = BigInt(await ctx.read("wheel", "baseReward", [stake]));
      // Client-side freeze between prepare and reprepare (the contract has no payout slippage input).
      const minBase = BigInt(input.minBaseRewardUnits ?? baseReward);
      must(baseReward >= minBase, "WHEEL_POOL_CHANGED", "The prize pool shrank: the reward of a 1x hit is below minBaseRewardUnits; inspect and re-decide, do not relax silently");
      reprepareInput.minBaseRewardUnits = String(minBase);
      const preview = await ctx.read("wheel", "preview", [stake]);
      const probs = [...preview[1]].map(BigInt), version = await ctx.read("wheel", "configVersion");
      const rewardPreviews = await Promise.all([...preview[0]].map(async (m) => wheelRewardPreview(
        await ctx.read("wheel", "previewDrawRewardAt", [version, stake, m]))));
      const payouts = rewardPreviews.map((p) => BigInt(p.celeryPayout));
      const expectedPayout = payouts.reduce((a, v, i) => a + v * probs[i], 0n) / PPB;
      const expectedNominal = rewardPreviews.reduce((a, v, i) => a + BigInt(v.nominalCelery) * probs[i], 0n) / PPB;
      const expectedDrawsWad = rewardPreviews.reduce((a, v, i) => a +
        (BigInt(v.celeryPerDraw) ? BigInt(v.nominalCelery) * WAD * probs[i] / BigInt(v.celeryPerDraw) : 0n), 0n) / PPB;
      const fee = (stake * BigInt(w._raw.feeBps) + 9999n) / 10000n;
      const burned = fee * BigInt(w._raw.burnBps) / 10000n, retained = fee * BigInt(w._raw.wheelBps) / 10000n;
      details.wheel = {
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
        expectedPayoutMeaning: "Expected CELERY paid per spin; excludes the stochastic extra draw reward.",
        expectedDrawsPerSpin: formatUnits(expectedDrawsWad, 18),
        expectedDrawRewardReference: money(ctx, "celery", expectedNominal),
        expectedNetUnits: String(expectedPayout - stake),
        outcomes: [...preview[0]].map((m, i) => ({ multiplier: formatUnits(BigInt(m), 2), probabilityPpb: probs[i],
          grossPayout: money(ctx, "celery", rewardPreviews[i].gross), payout: money(ctx, "celery", payouts[i]),
          drawRewardEligible: rewardPreviews[i].eligible, nominalDrawReward: money(ctx, "celery", rewardPreviews[i].nominalCelery),
          drawReferenceCelery: money(ctx, "celery", rewardPreviews[i].celeryPerDraw) })),
        timeoutRefund: ctx.queuedRandomness ? null : money(ctx, "celery", totalStake),
        approvalTarget: "Celery Gateway",
        note: ctx.queuedRandomness ? "Each spin settles in FIFO order using the pool at that settlement. Current-pool previews may change; no refund."
          : ctx.instantRandomness ? "Negative expected value by design. The spin settles in this transaction using predictable block-based pseudorandomness."
          : "Negative expected value by design. Next: wait for randomness, then prepare finishSpin; if it never arrives, prepare cancelSpin after the refund delay",
      };
      await gatewayApproval(totalStake);
      add("wheel", op, op === "spinBatch" ? [stake, count] : [stake]);
      break;
    }
    case "claimNative": {
      const to = input.to === undefined ? ctx.from : address(input.to, "to");
      must(!same(to, zeroAddress) && !same(to, ctx.addresses.treasury), "RECIPIENT", "to must be a real receiving address, not zero or the Treasury");
      const claimable = BigInt(await ctx.read("treasury", "claimableNative", [ctx.from]));
      must(
        claimable > 0n,
        "NOTHING_TO_CLAIM",
        "claimableNative is zero for this account: no deferred refund or market payout is waiting. Only the credited account can claim",
      );
      reprepareInput.to = to;
      details.claim = {
        account: ctx.from,
        to,
        ...(await claimInfo(ctx, ctx.from, to, claimable)),
        note: "Pull-only exit (never hookable, no approval, no value): pays the account's WHOLE claimableNative balance, which can only grow before execution",
      };
      add("treasury", "claimNative", [to]);
      break;
    }
    case "claimRouterNative": {
      const to = input.to === undefined ? ctx.from : address(input.to, "to");
      must(!same(to, zeroAddress) && !same(to, ctx.addresses.feeRouter), "RECIPIENT", "to must be a real receiver other than Celery Gateway");
      const claimable = BigInt(await ctx.read("feeRouter", "nativeClaimable", [ctx.from]));
      must(claimable > 0n, "NOTHING_TO_CLAIM", "Celery Gateway has no BNB allocated to this account");
      reprepareInput.to = to;
      details.claim = { account: ctx.from, to, source: "feeRouter", ...(await claimInfo(ctx, ctx.from, to, claimable, "feeRouter")),
        note: "The original recipient claims their entire Router balance; Treasury refunds and seller payouts are separate." };
      add("feeRouter", "claimNative", [to]);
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
        && BigInt(q.fee)===tierUpgradeFee(main.traits.baseValue,q.targetTier,tierFeeBps),"QUOTE","Tier-upgrade quote does not match the main card and published terms");
      pin("expectedRevisions",q.revisions);
      const maximum=capFee(BigInt(q.fee),"maxFeeUnits");
      const beforeBattle = tokenBattleStats(main);
      const growthRange = growthBounds.map(step => tierBattleStats(main.traits.genes, Number(q.targetTier), beforeBattle.multipliersBps.map(m => m + step), savedBattleOffsets(main)));
      details.tierUpgrade={...q,tokens,mainTokenId:ids[0],burnsOnFinish:ids.slice(1),fee:money(ctx,"celery",q.fee),feeSource:4,
        battleBefore:beforeBattle,battleOnSuccess:{minimum:growthRange[0],maximum:growthRange[1],independentRolls:true,stepRangeBps:growthBounds},
        note:ctx.queuedRandomness ? "Main survives both outcomes. The queue automatically settles the fixed future-block result; both materials and the fee are consumed. No refund."
          : ctx.instantRandomness ? "Main survives both outcomes. Both outcomes consume the two materials and full fee in this transaction. Block-based pseudorandomness is predictable and can be influenced."
          : "Main survives both outcomes. Success raises T by one and independently grows base ATK/DEF/SPD using the saved range; failure does not lower T. Both outcomes consume the two materials and full fee. No CELERY payout. Pending24h missing randomness refunds all; a ready failure cannot refund."};
      await gatewayApproval(BigInt(q.fee));
      add("upgrade","requestTierUpgrade",[ids,q.revisions.map(BigInt),maximum]);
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
      pin("expectedRevisions", q.revisions);
      const maximum = capFee(BigInt(q.fee), "maxFeeUnits");
      details.upgrade = {
        ...q,
        targetQualityMeaning: "guaranteed minimum",
        qualityWeightsBps: ctx.upgradeOutcomes[Number(q.sourceQuality)],
        tokens,
        fee: money(ctx, "celery", q.fee),
        feeSource: 4,
        burnsOnFinish: ids,
        locksUntilFinish: ctx.queuedRandomness,
        locksUntilFinishOrRefund: !ctx.instantRandomness && !ctx.queuedRandomness,
        outputQuantity: 1,
        note: ctx.queuedRandomness
          ? "Three inputs and fee are locked; the queue settles the fixed future-block result automatically. No refund."
          : ctx.instantRandomness
          ? "All three NFTs burn and the output is minted in this transaction. The quote is the guaranteed minimum quality; the block-based pseudorandom result is predictable and can be influenced."
          : "Same position; read qualityWeightsBps for the current odds. Quote targetQuality is the guaranteed minimum. Other traits reroll through VRF. Finish is permissionless for the original buyer; only pending requests may refund after24h",
      };
      await gatewayApproval(BigInt(q.fee));
      add("upgrade", "requestUpgrade", [ids, q.revisions.map(BigInt), maximum]);
      break;
    }
    case "requestReforge":
    case "requestReforgeMode": {
      const n = await owned(id),
        mask = Number(input.mask),
        capacity = Number(n.traits.capacity),
        keep = popcount(mask);
      const maxReforges = Number(await ctx.read("rules", "maxReforges"));
      must(
        Number(n.rerollsUsed) < maxReforges &&
          mask >> capacity === 0 &&
          keep <= 2 &&
          keep < capacity,
        "PROTECTION",
        `At most two existing affixes may be protected, at least one rerolled; maximum ${maxReforges} completed reforges`,
      );
      pin("expectedRevision", n.revision);
      const charge = BigInt(
          await ctx.read(
            "reforge",
            op === "requestReforgeMode" ? "quoteReforgeMode" : "quoteReforge",
            [
              id,
              mask,
              ...(op === "requestReforgeMode" ? [input.positiveOnly] : []),
            ],
          ),
        ),
        maximum = capFee(charge);
      details.token = n;
      const [[burnRate, wheelRate], free, growth] = await Promise.all([
        ctx.read("reforge", "feeDistributionBps"),
        ctx.read("reforge", "freeProtectionCount"),
        ctx.read("reforge", "protectionGrowthBps"),
      ]);
      const burnBps = BigInt(burnRate), wheelBps = BigInt(wheelRate), protectedCount = keep + 4;
      details.reforge = {
        positiveOnly: input.positiveOnly ?? false,
        mask,
        protectedSlots: [0, 1, 2].filter((i) => mask & (1 << i)),
        protectedCount, freeProtectionCount: Number(free), extraProtectionCount: Math.max(0, protectedCount - Number(free)), protectionGrowthBps: Number(growth),
        fee: money(ctx, "celery", charge),
        burnOnCompletion: money(ctx, "celery", (charge * burnBps) / 10000n),
        wheelOnCompletion: money(ctx, "celery", (charge * wheelBps) / 10000n),
        protocolOnCompletion: money(
          ctx,
          "celery",
          charge - (charge * burnBps) / 10000n - (charge * wheelBps) / 10000n,
        ),
        lockKey:
          "assigned by the accepted on-chain request; obtain the actual value from ReforgeRequested/getRequest",
        timeoutRefundUnits: ctx.queuedRandomness ? null : String(charge),
      };
      await gatewayApproval(charge);
      add("reforge", op, [
        id,
        mask,
        BigInt(n.revision),
        maximum,
        ...(op === "requestReforgeMode" ? [input.positiveOnly] : []),
      ]);
      break;
    }
    case "recycle": {
      const n = await owned(id);
      const [amount, earlyRateUntil, revision] = await ctx.read("fusion", "previewRecycle", [id]);
      pin("expectedRevision", revision);
      enough(amount, input.minOutUnits, "Single-card recycle output");
      details.recycle = {
        token: n, output: money(ctx, "celery", amount), earlyRateUntil,
        rateWindow: BigInt(n.recycleUntil ?? 0) > ctx.timestamp ? "early" : "later",
        baseValue: money(ctx, "celery", n.traits.baseValue), burnsTokenId: id,
        note: "Permanently burns this NFT for the quoted fraction of stored base CELERY. The current owner can recycle at the early rate during the draw window and at the later rate afterwards, including after a trade. No affix, set, referral or task rewards. Existing listings become invalid; offers remain escrowed until canceled.",
      };
      add("fusion", "recycle", [id, BigInt(revision), BigInt(input.minOutUnits)]);
      break;
    }
    case "merge":
    case "requestMerge": {
      must((op === "requestMerge") === ctx.fusionRandom, "MECHANICS", ctx.fusionRandom
        ? "Use requestMerge for this random fusion deployment"
        : "This deployment uses synchronous merge");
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
      if (ctx.fusionSameQuality)
        must(tokens.every((n) => Number(n.traits.quality) === Number(tokens[0].traits.quality)),
          "QUALITY", "All eight NFTs must have the same quality");
      const q = mergeDetails(
        await ctx.read("fusion", "previewMergeDetails", [ids]),
      );
      pin("expectedRevisions", q.revisions);
      const range = ctx.fusionRandom ? await ctx.read("fusion", "previewMergeRange", [ids]) : null;
      const [fusionPolicyVersion, fusionBurnBps, fusionWheelBps] = await ctx.read("feeRouter", "currentFeePolicy", [4]);
      const fusionFee = BigInt(q.gross) - BigInt(q.referralAmount) - BigInt(q.userOutput);
      enough(range ? range[1] : q.userOutput, input.minOutUnits, ctx.fusionRandom ? "Guaranteed minimum fusion output" : "Fusion user net output");
      details.fusion = {
        tokens,
        ...q,
        total: q.userOutput,
        burnsAllEightNFTs: !ctx.fusionRandom || ctx.instantRandomness,
        ...(range ? {estimatedOutput: money(ctx, "celery", range[0]), minimumOutput: money(ctx, "celery", range[1]), maximumOutput: money(ctx, "celery", range[2])} : {}),
        output: money(ctx, "celery", q.userOutput),
        baseOutput: money(ctx, "celery", q.base),
        grossOutput: money(ctx, "celery", q.gross),
        fusionFee: money(ctx, "celery", fusionFee),
        feePolicy: { version: fusionPolicyVersion, burnBps: fusionBurnBps, wheelBps: fusionWheelBps,
          note: "This preview uses the current policy; a random fusion saves the policy at request." },
        inviterPaid: money(ctx, "celery", q.paid),
        overflowBurned: money(ctx, "celery", q.burned),
        netSupplyIncrease: money(
          ctx,
          "celery",
          BigInt(q.gross) - BigInt(q.referralAmount) + BigInt(q.paid) - fusionFee * BigInt(fusionBurnBps) / 10000n,
        ),
        note: ctx.instantRandomness && ctx.fusionRandom
          ? "All eight NFTs burn in this transaction; the output uses predictable block-based pseudorandomness. The quote is an estimate and minOut cannot exceed the guaranteed minimum."
          : ctx.fusionRandom ? "The quote is an estimate; the request locks inputs and minOut cannot exceed the guaranteed minimum. Random-ready requests are non-cancellable." : "minOut binds user net. Referral payment is capped by the inviter's own base output today; overflow burns immediately with no deferred claim",
      };
      add("fusion", op, [
        ids,
        q.revisions.map(BigInt),
        BigInt(input.minOutUnits),
      ]);
      break;
    }
    case "list": {
      const n = await owned(id);
      transferable(n);
      pin("expectedRevision", n.revision);
      expiry();
      details.token = n;
      details.settlement = await fee(input.asset, BigInt(input.priceUnits));
      if (input.asset === "bnb") details.nativeFeePolicy = await currentNativeFee(1, details.settlement.fee.amountUnits);
      details.authorization = "The listing authorizes this exact sale until it expires or is cancelled; revoking an NFT approval does not cancel it.";
      add("market", "listWithMaxFee", [
        id,
        marketAsset(ctx, input.asset),
        BigInt(input.priceUnits),
        BigInt(input.expiry),
        BigInt(details.settlement.fee.amountUnits),
      ]);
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
      const ids = op === "buy" ? [id] : input.tokenIds.map(BigInt),
        prices = (
          op === "buy" ? [input.expectedPriceUnits] : input.expectedPricesUnits
        ).map(BigInt);
      const revisions = [],
        nonces = [];
      details.purchases = [];
      for (let i = 0; i < ids.length; i++) {
        const n = await live(ids[i]),
          l = listing(await ctx.read("market", "listings", [ids[i]]));
        transferable(n);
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
        details.purchases.push({
          token: n,
          listing: l,
          settlement: await fee(input.asset, prices[i], await ctx.read("market", "listingFee", [ids[i]])),
        });
        if (input.asset === "bnb") details.purchases[i].nativeFeePolicy = await savedMarketNativeFee("listing", ids[i], details.purchases[i].settlement.fee.amountUnits);
      }
      if (op === "buy") {
        pin("expectedRevision", revisions[0]);
        pin("expectedOrderNonce", nonces[0]);
      } else {
        pin("expectedRevisions", revisions);
        pin("expectedOrderNonces", nonces);
      }
      if (input.asset === "celery") await gatewayApproval(prices.reduce((a, b) => a + b, 0n));
      else await payApproval("bnb", ctx.addresses.market, prices.reduce((a, b) => a + b, 0n));
      add(
        "market",
        op,
        op === "buy"
          ? [id, marketAsset(ctx, input.asset), prices[0], revisions[0], nonces[0]]
          : [marketAsset(ctx, input.asset), ids, prices, revisions, nonces],
        "main", ctx.addresses.market,
        input.asset === "bnb" ? prices.reduce((a, b) => a + b, 0n) : 0n,
      );
      break;
    }
    case "makeOffer": {
      const n = await live(id);
      transferable(n);
      must(
        !same(n.owner, ctx.from),
        "INVALID_OFFER",
        "Cannot offer on own NFT",
      );
      pin("expectedRevision", n.revision);
      expiry();
      details.token = n;
      details.settlement = await fee(input.asset, BigInt(input.priceUnits));
      if (input.asset === "bnb") details.nativeFeePolicy = await currentNativeFee(1, details.settlement.fee.amountUnits);
      if (input.asset === "celery") await gatewayApproval(BigInt(input.priceUnits));
      else await payApproval("bnb", ctx.addresses.market, BigInt(input.priceUnits));
      add("market", "makeOfferWithMaxFee", [
        id,
        marketAsset(ctx, input.asset),
        BigInt(input.priceUnits),
        BigInt(input.expiry),
        BigInt(n.revision),
        BigInt(details.settlement.fee.amountUnits),
      ], "main", ctx.addresses.market, input.asset === "bnb" ? BigInt(input.priceUnits) : 0n);
      break;
    }
    case "acceptOffer":
    case "cancelOffer": {
      const oid = BigInt(input.offerId),
        o = offer(await ctx.read("market", "offers", [oid]));
      must(o.active, "INVALID_OFFER", "Offer is no longer active");
      details.offer = o;
      if (op === "acceptOffer") {
        must(
          BigInt(o.expiry) > ctx.timestamp && !same(o.buyer, ctx.from),
          "INVALID_OFFER",
          "Offer expired or buyer is from",
        );
        const n = await owned(BigInt(o.tokenId));
        transferable(n);
        must(
          BigInt(n.revision) === BigInt(o.expectedRevision),
          "STATE_CHANGED",
          "NFT changed since the offer",
        );
        details.settlement = await fee(assetKey(ctx, o.asset), BigInt(o.price), await ctx.read("market", "offerFee", [oid]));
        if (same(o.asset, zeroAddress)) details.nativeFeePolicy = await savedMarketNativeFee("offer", oid, details.settlement.fee.amountUnits);
        details.authorization = "Accepting this offer authorizes only this sale; no separate NFT approval is required.";
      } else
        must(
          same(o.buyer, ctx.from) || ctx.timestamp >= BigInt(o.expiry),
          "INVALID_OFFER",
          "Only the buyer may cancel before expiry; expired funds return to that buyer",
        );
      add("market", op, [oid]);
      break;
    }
    case "transfer": {
      const n = await owned(id);
      transferable(n);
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
    case "createPoolAndAdd": {
      deadline();
      must(
        same(
          await ctx.read("factory", "poolForFee", [Number(input.feeBps)]),
          zeroAddress,
        ),
        "POOL_EXISTS",
        "This fee already has a pool; inspect and explicitly choose addLiquidity rather than reusing initial-price terms",
      );
      // New factories may reserve an official fee for a designated first LP.
      // Check before creating any approval steps; old ABIs have no reservation getter.
      let reservedCreator = null;
      if (ctx.abis.factory.some((item) => item.type === "function" && item.name === "initialPoolCreator")) {
        try { reservedCreator = await ctx.read("factory", "initialPoolCreator", [Number(input.feeBps)]); }
        catch { throw new AgentError("POOL_RESERVATION_UNAVAILABLE", "Unable to verify the initial pool reservation"); }
        must(same(reservedCreator, zeroAddress) || same(reservedCreator, ctx.from), "POOL_RESERVED",
          "This fee is reserved for another initial liquidity provider");
      }
      const cel = BigInt(input.celDesiredUnits),
        usd = BigInt(input.usdtDesiredUnits),
        shares = await ctx.read("factory", "quoteInitial", [cel, usd]);
      enough(shares, input.minLPUnits, "Initial LP shares");
      details.liquidity = {
        feeBps: Number(input.feeBps),
        protocolFeeBps: 1,
        celery: money(ctx, "celery", cel),
        usdt: money(ctx, "usdt", usd),
        shares,
        initialPriceChosenByProvider: true,
        initialPoolCreator: reservedCreator,
      };
      await payApproval("celery", ctx.addresses.factory, cel);
      await payApproval("usdt", ctx.addresses.factory, usd);
      add("factory", "createPoolAndAdd", [
        Number(input.feeBps),
        cel,
        usd,
        BigInt(input.minLPUnits),
        BigInt(input.deadline),
      ]);
      break;
    }
    case "addLiquidity":
    case "removeLiquidity":
    case "swapExactIn": {
      deadline();
      const p = await loadPool(ctx, input.pool);
      reprepareInput.pool = p.address;
      details.pool = {
        address: p.address,
        feeBps: p.feeBps,
        protocolFeeBps: 1,
      };
      if (op === "addLiquidity") {
        const q = struct(
          await p.read("quoteAdd", [
            BigInt(input.celDesiredUnits),
            BigInt(input.usdtDesiredUnits),
          ]),
          ["celUsed", "usdUsed", "shares"],
        );
        enough(q.celUsed, input.minCELUnits, "CELERY used");
        enough(q.usdUsed, input.minUSDTUnits, "USDT used");
        enough(q.shares, input.minLPUnits, "LP shares");
        const [supply, existing] = await Promise.all([p.read("totalSupply"), p.read("balanceOf", [ctx.from])]);
        const totalShares = BigInt(supply), existingShares = BigInt(existing), newShares = BigInt(q.shares), after = totalShares + newShares;
        details.liquidity = { ...q, currentPoolShares: totalShares, existingShares,
          estimatedNewShareBps: after === 0n ? 0n : newShares * 10000n / after,
          estimatedTotalShareBps: after === 0n ? 0n : (existingShares + newShares) * 10000n / after,
          note: "A spot quote, not an LP yield forecast; reserves and share may change before inclusion." };
        await payApproval("celery", p.address, BigInt(q.celUsed));
        await payApproval("usdt", p.address, BigInt(q.usdUsed));
        add(
          "pool",
          op,
          [
            BigInt(input.celDesiredUnits),
            BigInt(input.usdtDesiredUnits),
            BigInt(input.minCELUnits),
            BigInt(input.minUSDTUnits),
            BigInt(input.minLPUnits),
            BigInt(input.deadline),
          ],
          "main",
          p.address,
        );
      } else if (op === "removeLiquidity") {
        const shares = BigInt(input.sharesUnits);
        must(
          BigInt(await p.read("balanceOf", [ctx.from])) >= shares,
          "INSUFFICIENT_BALANCE",
          "Insufficient LP shares",
        );
        const q = struct(await p.read("quoteRemove", [shares]), ["cel", "usd"]);
        enough(q.cel, input.minCELUnits, "CELERY output");
        enough(q.usd, input.minUSDTUnits, "USDT output");
        details.liquidity = {
          ...q,
          shares,
          burnsOwnSharesWithoutApproval: true,
        };
        add(
          "pool",
          op,
          [
            shares,
            BigInt(input.minCELUnits),
            BigInt(input.minUSDTUnits),
            BigInt(input.deadline),
          ],
          "main",
          p.address,
        );
      } else {
        const gross = BigInt(input.amountInUnits),
          q = struct(
            await p.read("quoteSwap", [ctx.addresses[input.tokenIn], gross]),
            ["out", "protocolFee", "lpFee"],
          );
        enough(q.out, input.minOutUnits, "Swap output");
        capFee(BigInt(q.protocolFee) + BigInt(q.lpFee));
        details.swap = {
          input: money(ctx, input.tokenIn, gross),
          output: money(
            ctx,
            input.tokenIn === "celery" ? "usdt" : "celery",
            q.out,
          ),
          ...q,
        };
        await payApproval(input.tokenIn, p.address, gross);
        add(
          "pool",
          op,
          [
            ctx.addresses[input.tokenIn],
            gross,
            BigInt(input.minOutUnits),
            BigInt(input.deadline),
          ],
          "main",
          p.address,
        );
      }
      break;
    }
    case "createRound":
    case "updateRound":
    case "setRoundPaused": {
      must(
        same(await ctx.read("mint", "owner"), ctx.from),
        "NOT_ADMIN",
        "Only DailyMint owner may configure rounds",
      );
      if (op === "setRoundPaused")
        add("mint", op, [Number(input.roundId), input.paused]);
      else {
        must(
          BigInt(input.start) >= ctx.timestamp,
          "ROUND_CONFIG",
          "Round start is earlier than current block",
        );
        const args = [
          BigInt(input.start),
          BigInt(input.end),
          Number(input.supply),
          Number(input.walletLimit),
          input.weights.map(Number),
        ];
        if (op === "updateRound") {
          if (ctx.storedPacks) must(await ctx.read("random", "allowedConsumers", [ctx.addresses.packs]), "PACK_RESERVATIONS_DISABLED", "New pack purchases are disabled; existing packs remain recordable and openable");
          const r = await ctx.read("mint", "getRound", [Number(input.roundId)]);
          must(
            ctx.timestamp < BigInt(r.start) && BigInt(r.reserved) === 0n,
            "ROUND_CONFIG",
            "Started/reserved round cannot be updated",
          );
          args.unshift(Number(input.roundId));
        }
        if (op === "createRound" && input.packTier !== undefined) add("mint", "createPackRound", [...args, Number(input.packTier)]);
        else add("mint", op, args);
      }
      break;
    }
    case "withdraw": {
      must(
        same(await ctx.read("treasury", "owner"), ctx.from),
        "NOT_ADMIN",
        "Only Treasury owner may withdraw protocol income",
      );
      const to = address(input.to, "to"),
        amount = BigInt(input.amountUnits);
      must(
        !same(to, zeroAddress) &&
          amount > 0n &&
          amount <=
            BigInt(
              await ctx.read("treasury", "protocolBalance", [
                ctx.addresses[input.asset],
              ]),
            ),
        "WITHDRAWAL",
        "Withdrawal must be positive and within this asset's protocolBalance; pending escrow is excluded",
      );
      details.withdrawal = money(ctx, input.asset, amount);
      add("treasury", "withdraw", [ctx.addresses[input.asset], to, amount]);
      break;
    }
    case "acceptOwnership": {
      must(ctx.addresses[input.module], "DEPLOYMENT", `Ownership module ${input.module} is not configured`);
      const owner = await ctx.read(input.module, "owner"),
        pendingOwner = await ctx.read(input.module, "pendingOwner");
      details.ownership = {
        module: input.module,
        owner,
        pendingOwner,
        newOwner: ctx.from,
      };
      if (same(owner, ctx.from) && same(pendingOwner, zeroAddress)) break;
      must(
        !same(owner, zeroAddress) && same(pendingOwner, ctx.from),
        "NOT_PENDING_OWNER",
        "Only the recorded pendingOwner can accept this module; the helper cannot nominate or replace an admin",
      );
      add(input.module, "acceptOwnership", []);
      break;
    }
    default:
      throw new AgentError("INPUT", "Unsupported operation");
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
            ["usdt", "celery"].includes(s.contract) &&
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
          error: (await hookRevert(ctx, op, s, e)) ?? errorInfo(e, "SIMULATION_FAILED"),
        };
      }
    s.actionable = s.simulation.status === "passed";
    s.previewAllowedAfterBawPreflight = ctx.chainId === 56 && s.actionable;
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
      // The arena still uses immediate gen() when its coordinator is the
      // local block source, even while the other games use queued draws.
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
  return same(consumer, mint) && (offset === 1n || offset === 2n) &&
    same(job.consumer, mint) && BigInt(job.targetBlock) === BigInt(target) &&
    same(job.selector, toFunctionSelector("finishMint(uint256)")) && same(job.requestId, requestId) &&
    same(request.buyer, buyer) && same(request.quantity, quantity) && Number(request.status) === 1;
}

export function packRecordResult(requestIds, seeds) {
  if (requestIds.length !== seeds.length) throw Error("pack record result length mismatch");
  const recordedRequestIds = requestIds.filter((_, i) => BigInt(seeds[i]) > 0n);
  const unrecordedRequestIds = requestIds.filter((_, i) => BigInt(seeds[i]) === 0n);
  const effects = requestIds.length > 0 && unrecordedRequestIds.length === 0;
  return {
    effects,
    settlement: {
      operation: "record", requestIds, recordedRequestIds, unrecordedRequestIds,
      note: effects ? "Results persisted; no cards opened" : "Some requests remain unrecorded; inspect their pack status for expiry or retry",
    },
  };
}

// Celery Gateway and Treasury intentionally have different source enumerations.
const ROUTED_FEES = {
  tasks: { routerSource: 0, treasurySource: 7 },
  reforge: { routerSource: 1, treasurySource: 1, escrowed: true },
  upgrade: { routerSource: 2, treasurySource: 4, escrowed: true },
  market: { routerSource: 3, treasurySource: 2 },
  fusion: { routerSource: 4, treasurySource: 6 },
  wheel: { routerSource: 5, treasurySource: 5, retainedInPool: true },
};
const NATIVE_ROUTED_FEES = { mint: { routerSource: 0, treasurySource: 0 }, market: { routerSource: 1, treasurySource: 2 } };

// Native value has no Transfer event. The bound Treasury and Router perform
// balance checks atomically; require their matching records and saved terms.
export async function verifyNativeRoutedFee(ctx, events, { module, id, amount, version, recipient, recipientBps }, blockNumber) {
  const spec = NATIVE_ROUTED_FEES[module], collector = ctx.addresses[module];
  if (!spec || !collector || BigInt(amount) <= 0n || BigInt(version) <= 0n) return { verified: false };
  const matches = events.filter((e) => e.contract === "feeRouter" && e.eventName === "NativeFeeDistributed" &&
    same(e.args.source, spec.routerSource) && same(e.args.collector, collector) && same(e.args.id, id));
  if (matches.length !== 1) return { verified: false };
  const entry = matches[0], d = entry.args, index = events.indexOf(entry);
  const next = events.findIndex((e, i) => i > index && e.contract === "feeRouter" && e.eventName === "NativeFeeDistributed");
  const following = events.slice(index + 1, next < 0 ? events.length : next);
  let policy, totals;
  try {
    [policy, totals] = await Promise.all([
      ctx.read("feeRouter", "nativeFeePolicyAt", [spec.routerSource, version], ctx.addresses.feeRouter, blockNumber),
      Promise.all([ctx.read("treasury", "routedNative", [spec.treasurySource], ctx.addresses.treasury, blockNumber),
        ctx.read("treasury", "settledFee", [zeroAddress, spec.treasurySource], ctx.addresses.treasury, blockNumber)]),
    ]);
  } catch (e) { if (historicalStateUnavailable(e)) throw e; return { verified: false }; }
  const [policyRecipient, policyBps] = policy, bps = BigInt(policyBps), total = BigInt(amount);
  const recipientAmount = total * bps / 10000n, protocolAmount = total - recipientAmount;
  const treasuryRecords = following.filter((e) => e.contract === "treasury" && (module === "mint"
    ? e.eventName === "FeeSettled" && same(e.args.collector, collector) && same(e.args.id, id) &&
      same(e.args.asset, zeroAddress) && same(e.args.amount, total) && same(e.args.burned, 0) && same(e.args.protocol, protocolAmount)
    : e.eventName === "FeeCollected" && same(e.args.collector, collector) && same(e.args.asset, zeroAddress) &&
      same(e.args.source, spec.treasurySource) && same(e.args.protocol, protocolAmount) && same(e.args.lp, 0)));
  const verified = bps <= 10000n && same(version, d.version) && same(recipient, policyRecipient) && same(recipientBps, policyBps) &&
    same(d.amount, total) && same(d.recipient, recipient) && same(d.recipientAmount, recipientAmount) &&
    same(d.protocolAmount, protocolAmount) && treasuryRecords.length === 1 &&
    BigInt(totals[0]) >= recipientAmount && BigInt(totals[1]) >= total;
  return { verified, source: spec.routerSource, treasurySource: spec.treasurySource, collector, id, version,
    amount: total, recipient, recipientBps: bps, recipientAmount, protocolAmount,
    note: "Native transfers are verified by the bound contracts' balance checks and matching Router/Treasury events." };
}

// Separate a distribution from earlier Gateway collections and wheel sweeps as
// well as other distributions; their router transfers are unrelated to this fee.
export async function verifyRoutedFee(ctx, events, { module, id, amount, expectedVersion }, blockNumber) {
  const spec = ROUTED_FEES[module], collector = ctx.addresses[module], router = ctx.addresses.feeRouter;
  if (!spec || !collector || !router || BigInt(amount) <= 0n) return { verified: false };
  const matching = events.filter((e) => e.contract === "feeRouter" && e.eventName === "FeeDistributed" &&
    same(e.args.source, spec.routerSource) && same(e.args.collector, collector) && same(e.args.id, id));
  if (matching.length !== 1) return { verified: false };
  const event = matching[0], d = event.args, index = events.indexOf(event);
  let previous = index - 1;
  while (previous >= 0 && !(events[previous].contract === "feeRouter" &&
    ["FeeDistributed", "CeleryPaymentRouted", "WheelSweepRouted"].includes(events[previous].eventName))) previous--;
  const section = events.slice(previous + 1, index + 1);
  const next = events.findIndex((e, i) => i > index && e.contract === "feeRouter" && e.eventName === "FeeDistributed");
  const after = events.slice(index + 1, next < 0 ? events.length : next);
  const count = (items, contract, name, predicate) => items.filter((e) => e.contract === contract && e.eventName === name && predicate(e.args)).length;
  const tokenFlow = (from, to) => section.filter((e) => e.contract === "celery" && e.eventName === "Transfer" &&
    same(e.args.from, from) && same(e.args.to, to)).reduce((sum, e) => sum + BigInt(e.args.value), 0n);
  let rates;
  try { rates = await ctx.read("feeRouter", "feePolicyAt", [spec.routerSource, d.version], router, blockNumber); }
  catch (e) { if (historicalStateUnavailable(e)) throw e; return { verified: false }; }
  const burnBps = BigInt(rates[0]), wheelBps = BigInt(rates[1]), total = BigInt(amount);
  const burned = total * burnBps / 10000n, wheel = total * wheelBps / 10000n, protocol = total - burned - wheel;
  const expected = (e) => same(e.collector, collector) && same(e.id, id) && same(e.asset, ctx.addresses.celery);
  const treasuryMatch = (e) => expected(e) && same(e.source, spec.treasurySource) && same(e.protocol, protocol) &&
    same(e.burned, burned) && same(e.wheelAmount, wheel);
  const reserved = section.filter((e) => e.contract === "feeRouter" && e.eventName === "WheelFeeReserved" && same(e.args.source, spec.routerSource) && same(e.args.id, id));
  const reserveValid = spec.retainedInPool ? reserved.length === 0
    : wheel === 0n ? reserved.length === 0 : reserved.length === 1 && same(reserved[0].args.amount, wheel);
  const fundingEvents = after.filter((e) => e.contract === "feeRouter" && ["WheelFeeFunded", "WheelFeeFundingDeferred"].includes(e.eventName) && same(e.args.source, spec.routerSource));
  let fundingValid = spec.retainedInPool ? fundingEvents.length === 0 : fundingEvents.length <= 1;
  let wheelFunding = spec.retainedInPool ? "retained-in-pool" : "reserved-or-already-deferred";
  if (!spec.retainedInPool && fundingEvents.length === 1) {
    const funding = fundingEvents[0], f = funding.args;
    fundingValid = BigInt(f.amount) >= wheel;
    if (funding.eventName === "WheelFeeFunded") {
      wheelFunding = "funded";
      fundingValid = fundingValid && !!ctx.addresses.wheel && same(f.wheel, ctx.addresses.wheel) &&
        count(after, "celery", "Transfer", (e) => same(e.from, router) && same(e.to, f.wheel) && same(e.value, f.amount)) === 1 &&
        count(after, "wheel", "Seeded", (e) => same(e.from, router) && same(e.amount, f.amount)) === 1;
    } else {
      wheelFunding = "deferred";
      fundingValid = fundingValid && same(f.wheel, ctx.addresses.wheel ?? zeroAddress);
    }
  }
  const escrowValid = spec.escrowed
    ? count(section, "treasury", "FeeReleased", (e) => expected(e) && same(e.amount, total)) === 1 &&
      tokenFlow(ctx.addresses.treasury, collector) === total &&
      count(section, "treasury", "FeeSettled", (e) => expected(e) && same(e.amount, total) && same(e.burned, burned) && same(e.protocol, protocol)) === 1
    : count(section, "treasury", "FeeCollected", (e) => same(e.collector, collector) && same(e.asset, ctx.addresses.celery) &&
      same(e.source, spec.treasurySource) && same(e.protocol, protocol) && same(e.lp, 0)) === 1;
  const verified = burnBps + wheelBps <= 10000n && BigInt(d.version) > 0n &&
    (expectedVersion === undefined || same(d.version, expectedVersion)) && same(d.amount, total) &&
    same(d.burned, burned) && same(d.wheelAmount, wheel) && same(d.protocolAmount, protocol) &&
    (module === "tasks" ? tokenFlow(collector, router) === 0n : tokenFlow(collector, router) === total - (spec.retainedInPool ? wheel : 0n)) &&
    tokenFlow(router, zeroAddress) === burned &&
    tokenFlow(router, ctx.addresses.treasury) === protocol &&
    reserveValid &&
    count(section, "treasury", "DirectGameFeeRecorded", treasuryMatch) === 1 && escrowValid && fundingValid;
  return { verified, source: spec.routerSource, collector, id, version: d.version, amount: total,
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
  const recognized = new Map(
    Object.entries(ctx.addresses).map(([k, a]) => [a.toLowerCase(), k]),
  );
  const decode = (log) => {
    const contract = recognized.get(log.address.toLowerCase());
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
  for (const log of r.logs) {
    const e = decode(log);
    if (e?.contract === "factory" && e.eventName === "PoolCreated") {
      await loadPool(ctx, e.args.pool, r.blockNumber);
      recognized.set(e.args.pool.toLowerCase(), "pool");
    }
  }
  if (
    tx.to &&
    !recognized.has(tx.to.toLowerCase()) &&
    (await ctx.read(
      "factory",
      "isPool",
      [tx.to],
      ctx.addresses.factory,
      r.blockNumber,
    ))
  ) {
    await loadPool(ctx, tx.to, r.blockNumber);
    recognized.set(tx.to.toLowerCase(), "pool");
  }
  const key = tx.to && recognized.get(tx.to.toLowerCase());
  // Keep the original log for each decoded event. Queue verification can then
  // reuse the direct finish verifier on this job's exact receipt segment.
  const eventEntries = r.logs.map((raw) => ({ raw, decoded: decode(raw) })).filter((entry) => entry.decoded);
  const events = eventEntries.map((entry) => entry.decoded);
  const rawEvent = new Map(eventEntries.map((entry) => [entry.decoded, entry.raw]));
  let call;
  if (key)
    try {
      call = decodeFunctionData({ abi: ctx.abis[key], data: tx.input });
    } catch {}
  const checks = [],
    check = (name, passed) => checks.push({ name, passed: Boolean(passed) });
  check("receipt-success", r.status === "success");
  check("canonical-block", same(block.hash, r.blockHash));
  check("confirmations", confirmations >= BigInt(input.confirmations || 1));
  check("known-contract-and-call", key && call);
  // Draws and native-market entry points may carry BNB; their exact amounts are checked with the operation effects below.
  check(
    "zero-native-value",
    ((key === "mint" && (call?.functionName === "requestMint" ||
      (call?.functionName === "requestMintPayment" && Number(call.args[2]) === 0))) ||
      (key === "invites" && call?.functionName === "requestMintPaymentWithInvite" && Number(call.args[2]) === 0))
      || (key === "market" && ["buy", "makeOffer", "makeOfferWithMaxFee"].includes(call?.functionName) && same(call.args[1], zeroAddress))
      || (key === "market" && call?.functionName === "buyBatch" && same(call.args[0], zeroAddress))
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
  // Match both CEL transfers and the Gateway's collector/payer event in the same
  // segment, so one payment cannot verify two equal-priced items in a batch.
  const gatewayCeleryPayment = (collector, payer, amount, section = events, directDistribution = false) => {
    const value = BigInt(amount);
    if (value === 0n) return true;
    const routed = section.filter((e) => e.contract === "feeRouter" && e.eventName === "CeleryPaymentRouted" &&
      eq(e.args.collector, collector) && eq(e.args.payer, payer) && eq(e.args.amount, value));
    if (routed.length !== 1) return false;
    const end = section.indexOf(routed[0]);
    const incoming = section.slice(0, end).filter((e) => e.contract === "celery" && e.eventName === "Transfer" &&
      eq(e.args.from, payer) && eq(e.args.to, ctx.addresses.feeRouter) && eq(e.args.value, value));
    const outgoing = section.slice(0, end).filter((e) => e.contract === "celery" && e.eventName === "Transfer" &&
      eq(e.args.from, ctx.addresses.feeRouter) && eq(e.args.to, collector) && eq(e.args.value, value));
    return directDistribution ? incoming.length === 1 && outgoing.length === 0
      : incoming.length === 1 && outgoing.length === 1 && section.indexOf(incoming[0]) < section.indexOf(outgoing[0]);
  };
  const gatewayNativePayment = (source, payer, id, amount, section = events) => {
    if (BigInt(amount) === 0n) return true;
    return section.filter((e) => e.contract === "feeRouter" && e.eventName === "NativePaymentRouted" &&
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
  const nativeFeeDistributions = [];
  const policyReads = new Map();
  const feeContext = { ...ctx, read: (key, name, args, at, blockNumber) => {
    if (key !== "feeRouter" || name !== "feePolicyAt") return ctx.read(key, name, args, at, blockNumber);
    const cacheKey = `${args[0]}:${args[1]}:${blockNumber}`;
    if (!policyReads.has(cacheKey)) policyReads.set(cacheKey, ctx.read(key, name, args, at, blockNumber));
    return policyReads.get(cacheKey);
  } };
  const routed = async (module, id, amount, expectedVersion, section = events) => {
    const result = await verifyRoutedFee(feeContext, section, { module, id, amount, expectedVersion }, r.blockNumber);
    feeDistributions.push(result);
    return result;
  };
  const routedNative = async (module, id, amount, terms, section = events) => {
    const result = await verifyNativeRoutedFee(ctx, section, { module, id, amount, ...terms }, r.blockNumber);
    nativeFeeDistributions.push(result);
    return result;
  };
  const settled = async (module, id, asset, amount, burn, section = events) => {
    if (asset === "native") {
      const terms = struct(await ctx.read("treasury", "mintNativeFeePolicy", [id], ctx.addresses.treasury, r.blockNumber), ["recipient", "recipientBps", "version"]);
      return (await routedNative(module, id, amount, terms, section)).verified;
    }
    const version = await ctx.read(module, "requestFeePolicyVersion", [id], ctx.addresses[module], r.blockNumber);
    const split = await routed(module, id, amount, version, section);
    return split.verified && eq(split.burned, burn);
  };
  const feeBurn = async (module, id, amount) => {
    const version = await ctx.read(module, "requestFeePolicyVersion", [id], ctx.addresses[module], r.blockNumber);
    const [burnBps] = await ctx.read("feeRouter", "feePolicyAt", [ROUTED_FEES[module].routerSource, version], ctx.addresses.feeRouter, r.blockNumber);
    return BigInt(amount) * BigInt(burnBps) / 10000n;
  };
  const refunded = (module, id, buyer, asset, amount) =>
    has(
      "treasury",
      "FeeRefunded",
      (e) =>
        eq(e.collector, ctx.addresses[module]) &&
        eq(e.id, id) &&
        eq(e.payer, buyer) &&
        eq(e.asset, assetAddress(asset)) &&
        eq(e.amount, amount),
    ) && (asset === "native" || transfer(asset, ctx.addresses.treasury, buyer, amount));
  // Native transfers do not emit ERC20 events. The market emits Sale/OfferCancelled only after
  // successful payment or recording a Treasury claim; verify the latter whenever it is deferred.
  const nativeDelivered = (recipient, amount, segment = events) => {
    const matching = (contract, name) => segment.filter((entry) => entry.contract === contract && entry.eventName === name &&
      eq(entry.args.recipient, recipient) && eq(entry.args.amount, amount)).length;
    // Treasury logs its credit before Market reports a deferred payout. A
    // direct BNB transfer emits neither event; either both records exist or none do.
    const deferred = matching("market", "NativePaymentDeferred");
    const credited = matching("treasury", "MarketNativeDeferred");
    return deferred <= 1 && credited === deferred;
  };
  const sale = async (id, buyer, asset, price, seller, fromEscrow = false, order = {}) => {
    const sales = events.filter((record) => {
      const e = record.args;
      return record.contract === "market" && record.eventName === "Sale" && eq(e.tokenId, id) &&
        eq(e.buyer, buyer) && eq(e.asset, asset) && eq(e.price, price) && (!seller || eq(e.seller, seller));
    });
    if (sales.length !== 1) return false;
    const e = sales[0].args;
    if (!eq(e.fee, order.fee)) return false;
    const wheelEvent = find("market", "MarketWheelFee", (w) => eq(w.tokenId, id));
    let feeValid;
    if (BigInt(e.fee) === 0n) feeValid = !!wheelEvent && eq(wheelEvent.wheelShareBps, 0) && eq(wheelEvent.amount, 0);
    else if (same(asset, zeroAddress)) {
      const split = order.terms && await routedNative("market", id, e.fee, { ...order.terms, version: order.version });
      feeValid = !!split?.verified && !!wheelEvent && eq(wheelEvent.wheelShareBps, 0) && eq(wheelEvent.amount, 0);
    }
    else {
      const split = await routed("market", id, e.fee, order.version);
      feeValid = !!order.version && split.verified && !!wheelEvent && eq(wheelEvent.wheelShareBps, split.wheelBps) && eq(wheelEvent.amount, split.wheelAmount);
    }
    const saleIndex = events.indexOf(sales[0]);
    let previousSale = saleIndex - 1;
    while (previousSale >= 0 && !(events[previousSale].contract === "market" && events[previousSale].eventName === "Sale")) previousSale--;
    const segment = events.slice(previousSale + 1, saleIndex);
    const principalValid = fromEscrow
      ? !segment.some((record) => record.contract === "feeRouter" &&
          ((record.eventName === "CeleryPaymentRouted" && eq(record.args.collector, ctx.addresses.market) && eq(record.args.payer, buyer)) ||
           (record.eventName === "NativePaymentRouted" && eq(record.args.source, 1) && eq(record.args.payer, buyer) && eq(record.args.id, id))))
      : same(asset, zeroAddress)
        ? gatewayNativePayment(1, buyer, id, price, segment)
        : gatewayCeleryPayment(ctx.addresses.market, buyer, price, segment);
    return (
      BigInt(e.fee) < BigInt(price) &&
      nftTransfer(id, e.seller, buyer) &&
      feeValid && principalValid &&
      (same(asset, zeroAddress) ? nativeDelivered(e.seller, BigInt(price) - BigInt(e.fee), segment) :
        (BigInt(price) === BigInt(e.fee) || segment.filter((record) => record.contract === assetKey(ctx, asset) && record.eventName === "Transfer" &&
          eq(record.args.from, ctx.addresses.market) && eq(record.args.to, e.seller) && eq(record.args.value, BigInt(price) - BigInt(e.fee))).length === 1))
    );
  };
  // A successful purchase deletes its listing and fee snapshot. Read the prior
  // block and bind it to the exact listing nonce/revision supplied by the buyer.
  // If the listing was created or replaced in this same block, do not claim that
  // a block-level RPC read proved its snapshot.
  const listingSnapshot = async (id, asset, price, revision, nonce) => {
    try {
      const at = r.blockNumber - 1n;
      const [raw, fee, version] = await Promise.all([
        ctx.read("market", "listings", [id], ctx.addresses.market, at),
        ctx.read("market", "listingFee", [id], ctx.addresses.market, at),
        ctx.read("market", "listingFeePolicyVersion", [id], ctx.addresses.market, at),
      ]);
      const l = listing(raw);
      if (!eq(l.asset, asset) || !eq(l.price, price) || !eq(l.nftRevision, revision) || !eq(l.orderNonce, nonce)) return null;
      const terms = same(asset, zeroAddress) ? struct(await ctx.read("market", "listingNativeFeeTerms", [id], ctx.addresses.market, at), ["recipient", "recipientBps"]) : undefined;
      return { fee, version, terms };
    } catch (e) { if (historicalStateUnavailable(e)) throw e; return null; }
  };
  const wheelRewardSettlement = async (id, req, paid, version, terms, wheelAmount, cfg, rawInfo) => {
    const rewardEvent = find("wheel", "DrawRewardCalculated", (e) => eq(e.requestId, id) && eq(e.buyer, req.buyer));
    if (!rewardEvent) return { verified: false };
    const info = struct(rawInfo, ["quantity", "creditedDay", "pending", "delivered"]);
    const gross = BigInt(paid.payout) + BigInt(rewardEvent.nominalCelery);
    const calculated = wheelDrawReward({ ...cfg, stake: req.stake, gross, seed: req.seed, requestId: id });
    // Recover the exact pre-settlement pool from this settlement's accounting;
    // an end-of-previous-block pool can be stale after other transactions.
    const poolPre = BigInt(paid.pool) + BigInt(paid.swept) + BigInt(paid.payout) - (BigInt(req.stake) - BigInt(paid.fee) + BigInt(wheelAmount));
    const target = BigInt(terms[0]), gamma = BigInt(terms[5]);
    if (poolPre < 0n || target === 0n) return { verified: false };
    const factor = poolPre * WAD / target < WAD ? poolPre * WAD / target : WAD;
    const uncapped = BigInt(req.stake) * BigInt(paid.mult100) * factor / (100n * WAD);
    const cap = poolPre * gamma / 10000n, expectedGross = uncapped < cap ? uncapped : cap;
    const granted = find("tasks", "WheelDrawCreditsGranted", (e) => eq(e.wheel, ctx.addresses.wheel) && eq(e.requestId, id) &&
      eq(e.player, req.buyer) && eq(e.day, rewardEvent.creditedDay) && eq(e.quantity, rewardEvent.quantity));
    const stateValid = calculated.quantity === 0n
      ? !info.pending && !info.delivered && BigInt(info.creditedDay) === 0n && !rewardEvent.pending && BigInt(rewardEvent.creditedDay) === 0n
      : rewardEvent.pending
        ? BigInt(rewardEvent.creditedDay) === 0n && (info.pending || info.delivered)
        : !!granted && !info.pending && info.delivered && eq(info.creditedDay, rewardEvent.creditedDay);
    const preSweep = poolPre + BigInt(req.stake) - BigInt(paid.fee) + BigInt(wheelAmount) - BigInt(paid.payout);
    const ceiling = target * BigInt(terms[6]) / 10000n;
    const expectedSweep = BigInt(terms[6]) === 0n || preSweep <= ceiling ? 0n : preSweep - ceiling;
    return { verified: preSweep >= 0n && eq(expectedSweep, paid.swept) && eq(preSweep - expectedSweep, paid.pool) &&
      eq(gross, expectedGross) && eq(calculated.nominal, rewardEvent.nominalCelery) &&
      eq(calculated.celeryPayout, paid.payout) && eq(calculated.quantity, rewardEvent.quantity) && eq(info.quantity, calculated.quantity) && stateValid,
      configVersion: version, poolBefore: poolPre, gross, celeryPayout: paid.payout, nominalCelery: calculated.nominal,
      quantity: calculated.quantity, pending: info.pending, delivered: info.delivered, creditedDay: info.creditedDay,
      note: "Extra draws expire at the end of their credited UTC day and still require BNB; deferred awards can be retried." };
  };
  const wheelConfigs = new Map();
  const wheelConfigAt = (version) => {
    const key = String(version);
    if (!wheelConfigs.has(key)) wheelConfigs.set(key, Promise.all([
      ctx.read("wheel", "wheelTermsAt", [version], ctx.addresses.wheel, r.blockNumber),
      ctx.read("wheel", "drawRewardTermsAt", [version], ctx.addresses.wheel, r.blockNumber),
      ctx.read("wheel", "tableAt", [version], ctx.addresses.wheel, r.blockNumber),
    ]));
    return wheelConfigs.get(key);
  };
  const verifyWheelSettlement = async (id, req, bulkInfo) => {
    const spinEvents = events.filter((e) => e.contract === "wheel" && e.eventName === "SpinSettled" && eq(e.args.requestId, id));
    if (spinEvents.length !== 1) return { verified: false };
    const paidEvent = spinEvents[0], paid = paidEvent.args;
    const [configVersion, feeVersion] = await Promise.all([
      ctx.read("wheel", "requestConfigVersion", [id], ctx.addresses.wheel, r.blockNumber),
      ctx.read("wheel", "requestFeePolicyVersion", [id], ctx.addresses.wheel, r.blockNumber),
    ]);
    const [terms, rawCfg, table] = await wheelConfigAt(configVersion);
    const values = [...table[0]], cumulative = [...table[1]];
    const roll = BigInt(req.seed) % PPB;
    const hit = cumulative.findIndex((value) => roll < BigInt(value));
    if (!values.length || values.length > 32 || values.length !== cumulative.length || hit < 0 ||
      BigInt(cumulative.at(-1)) !== PPB || cumulative.some((value, i) => BigInt(value) <= (i ? BigInt(cumulative[i - 1]) : 0n)))
      return { verified: false };
    const fee = (BigInt(req.stake) * BigInt(terms[3]) + 9999n) / 10000n;
    const split = await routed("wheel", id, fee, feeVersion);
    if (!split.verified) return { verified: false, split, configVersion, feeVersion };
    const info = bulkInfo ?? await ctx.read("wheel", "drawRewardInfo", [id], ctx.addresses.wheel, r.blockNumber);
    const reward = await wheelRewardSettlement(id, req, paid, configVersion, terms, split.wheelAmount, wheelRewardTerms(rawCfg), info);
    // The payout is emitted before this request's distribution; a sweep is
    // emitted after it. Bound each to this spin so batch events cannot be reused.
    const distributionIndex = events.findIndex((e) => e.contract === "feeRouter" && e.eventName === "FeeDistributed" &&
      eq(e.args.source, 5) && eq(e.args.collector, ctx.addresses.wheel) && eq(e.args.id, id));
    const paidIndex = events.indexOf(paidEvent);
    let previous = distributionIndex - 1;
    while (previous >= 0 && !(events[previous].contract === "feeRouter" && events[previous].eventName === "FeeDistributed")) previous--;
    const before = events.slice(previous + 1, distributionIndex), after = events.slice(distributionIndex + 1, paidIndex);
    const flow = (items, from, to) => items.filter((e) => e.contract === "celery" && e.eventName === "Transfer" &&
      eq(e.args.from, from) && eq(e.args.to, to)).reduce((sum, e) => sum + BigInt(e.args.value), 0n);
    const swept = BigInt(paid.swept);
    const sweepRecords = after.filter((e) => e.contract === "treasury" && e.eventName === "FeeCollected" &&
      eq(e.args.collector, ctx.addresses.wheel) && eq(e.args.asset, ctx.addresses.celery) && eq(e.args.source, 5) &&
      eq(e.args.protocol, swept) && eq(e.args.lp, 0));
    const sweepRoutes = after.filter((e) => e.contract === "feeRouter" && e.eventName === "WheelSweepRouted" && eq(e.args.amount, swept));
    const verified = distributionIndex >= 0 && paidIndex > distributionIndex &&
      !after.some((e) => e.contract === "feeRouter" && e.eventName === "FeeDistributed") &&
      Number(req.status) === 3 && eq(paid.buyer, req.buyer) && eq(paid.stake, req.stake) &&
      eq(paid.mult100, req.mult100) && eq(paid.mult100, values[hit]) && eq(paid.payout, req.payout) &&
      eq(paid.fee, fee) && eq(paid.burned, split.burned) && reward.verified &&
      flow(before, ctx.addresses.wheel, req.buyer) === BigInt(paid.payout) &&
      flow(after, ctx.addresses.wheel, ctx.addresses.feeRouter) === swept &&
      flow(after, ctx.addresses.feeRouter, ctx.addresses.treasury) === swept &&
      sweepRecords.length === (swept > 0n ? 1 : 0) && sweepRoutes.length === (swept > 0n ? 1 : 0);
    return { verified, configVersion, feePolicyVersion: feeVersion, fee: split, reward };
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
      has("nft", req.genesMode && !(Number(req.mask) & 0x80) ? "GenesReforged" : "ReforgeFinished", (e) =>
        eq(e.tokenId, req.tokenId) && eq(e.lockKey, req.lockKey) && eq(e.revision, BigInt(req.lockedRevision) + 1n) &&
        Number(e.used) >= 1 && Number(e.used) <= 255) &&
      await settled("reforge", id, "celery", req.fee, await feeBurn("reforge", id, req.fee), section);
    let before, token;
    if (effects) {
      token = await ctx.read(
        "nft",
        "getToken",
        [req.tokenId],
        ctx.addresses.nft,
        r.blockNumber,
      );
      if (req.genesMode || queued) before = await ctx.read("nft", "getToken", [req.tokenId], ctx.addresses.nft, r.blockNumber - 1n);
      if (req.genesMode && (Number(req.mask) & 0x80)) {
        const mask = Number(req.mask) & 0x7f;
        const e = find("nft", "ReforgeFinished", (x) => eq(x.tokenId, req.tokenId) && eq(x.lockKey, req.lockKey));
        const geneEvent = find("nft", "GenesReforged", (x) => eq(x.tokenId, req.tokenId) && eq(x.lockKey, req.lockKey));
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
          !token.locked && !token.reforgeGenes && !token.externalLocked && eq(token.owner, req.buyer) &&
          BigInt(token.revision) === BigInt(req.lockedRevision) + 1n);
      } else if (req.genesMode) {
        const e = find("nft", "GenesReforged", (e) => eq(e.tokenId, req.tokenId) && eq(e.lockKey, req.lockKey));
        let oldGenes, newGenes, oldBattle, newBattle;
        try { oldGenes = decodeGenes(req.beforeGenes); newGenes = decodeGenes(token.traits.genes); oldBattle = tokenBattleStats(before); newBattle = tokenBattleStats(token); } catch {}
        effects = Boolean(oldGenes && newGenes && oldBattle && newBattle && e && eq(e.oldGenes, req.beforeGenes) && eq(e.newGenes, token.traits.genes) &&
          oldBattle.attack + oldBattle.defense + oldBattle.speed === newBattle.attack + newBattle.defense + newBattle.speed &&
          json(oldBattle.multipliersBps) === json(newBattle.multipliersBps) &&
          newGenes.P === oldGenes.P && (!(Number(req.mask) & 1) || (newBattle.attack === oldBattle.attack && newBattle.defense === oldBattle.defense && newBattle.speed === oldBattle.speed)) &&
          (!(Number(req.mask) & 2) || newGenes.element === oldGenes.element) &&
          ["quality", "position", "capacity", "setTier", "roundId", "baseValue"].every((f) => eq(before.traits[f], token.traits[f])) &&
          json(before.traits.affixes) === json(token.traits.affixes) && json(req.beforeAffixes) === json(token.traits.affixes) &&
          Number(token.rerollsUsed) === Number(before.rerollsUsed) + 1 && Number(e.used) === Number(token.rerollsUsed) &&
          Number(token.genesChangedAt) === Number(block.timestamp) && !token.locked && !token.reforgeGenes && !token.externalLocked &&
          eq(token.owner, req.buyer) && BigInt(token.revision) === BigInt(req.lockedRevision) + 1n);
      } else {
        effects = token.traits.affixes
          .slice(0, Number(token.traits.capacity))
          .every((word, index) =>
            Number(req.mask) & (1 << index)
              ? ["kind", "quality", "bps", "absolute"].every(
                  (field) => word[field] === req.beforeAffixes[index][field],
                )
              : !req.positiveOnly || Number(word.bps) >= 0,
          );
      }
    }
    if (queued && effects) {
      // Reads at block boundaries cannot distinguish intermediate states in the
      // same block. Require the request's exact lock before, and its exact final
      // revision after, otherwise report the batch as unverified.
      const [consumer, target] = await ctx.read("random", "futureRequests", [id], ctx.addresses.random, r.blockNumber);
      const seed = await ctx.read("random", "seedOf", [id], ctx.addresses.random, r.blockNumber);
      const finishName = req.genesMode && !(Number(req.mask) & 0x80) ? "GenesReforged" : "ReforgeFinished";
      const finishes = matching("reforge", "ReforgeFinished", (e) => eq(e.requestId, id));
      const nftFinishes = matching("nft", finishName, (e) => eq(e.tokenId, req.tokenId) && eq(e.lockKey, req.lockKey));
      const genesEvents = matching("nft", "GenesReforged", (e) => eq(e.tokenId, req.tokenId) && eq(e.lockKey, req.lockKey));
      const expectedGenesEvents = req.genesMode && (!(Number(req.mask) & 0x80) || (Number(req.mask) & 0x78) !== 0x78) ? 1 : 0;
      const unchanged = ["quality", "position", "capacity", "setTier", "roundId", "baseValue"];
      effects = Number(req.status) === 3 && BigInt(req.seed) > 0n && eq(seed, req.seed) &&
        eq(consumer, ctx.addresses.reforge) && BigInt(target) > 0n && BigInt(target) < r.blockNumber &&
        finishes.length === 1 && nftFinishes.length === 1 && genesEvents.length === expectedGenesEvents &&
        before.locked && !before.upgradeLocked && !before.externalLocked &&
        Boolean(before.reforgeGenes) === Boolean(req.genesMode) && eq(before.owner, req.buyer) &&
        eq(before.lockBeneficiary, req.buyer) && eq(before.lockKey, req.lockKey) &&
        eq(before.protectionMask, req.mask) && eq(before.revision, req.lockedRevision) &&
        json(before.traits.affixes) === json(req.beforeAffixes) &&
        (!req.genesMode || eq(before.traits.genes, req.beforeGenes)) &&
        !token.locked && !token.upgradeLocked && !token.reforgeGenes && !token.externalLocked &&
        eq(token.lockKey, zeroHash) && eq(token.lockBeneficiary, zeroAddress) && eq(token.owner, req.buyer) &&
        BigInt(token.revision) === BigInt(req.lockedRevision) + 1n &&
        Number(token.rerollsUsed) === Number(before.rerollsUsed) + 1 &&
        Number(nftFinishes[0].args.used) === Number(token.rerollsUsed) &&
        unchanged.every((f) => eq(before.traits[f], token.traits[f])) &&
        ["attackMultiplierBps", "defenseMultiplierBps", "speedMultiplierBps", "tierChangedAt"].every((f) => eq(before[f], token[f])) &&
        (req.genesMode || (eq(before.traits.genes, token.traits.genes) && eq(before.genesChangedAt, token.genesChangedAt) &&
          ["battleAttackOffset", "battleDefenseOffset", "battleSpeedOffset"].every((f) => eq(before[f], token[f]))));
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
    const getter = kind === "tierUpgrade" ? "getTierRequest" : "getRequest";
    const method = kind === "fusion" ? "finishMerge" : kind === "tierUpgrade" ? "finishTierUpgrade" : "finishUpgrade";
    const req = await ctx.read(module, getter, [id], ctx.addresses[module], r.blockNumber);
    const ids = req.tokenIds, wanted = kind === "fusion" ? 8 : 3;
    if (Number(req.status) !== 3 || BigInt(req.seed) <= 0n || !Array.isArray(ids) || ids.length !== wanted ||
      new Set(ids.map(String)).size !== wanted || !Array.isArray(req.lockKeys) || req.lockKeys.length !== wanted ||
      !Array.isArray(req.lockedRevisions) || req.lockedRevisions.length !== wanted) return { kind, requestId: id, verified: false };
    const assets = kind === "upgrade" ? [...ids, req.outputTokenId] : ids;
    if (new Set(assets.map(String)).size !== assets.length || !claimAssets(assets)) return { kind, requestId: id, verified: false };
    const [consumer, target] = await ctx.read("random", "futureRequests", [id], ctx.addresses.random, r.blockNumber);
    const seed = await ctx.read("random", "seedOf", [id], ctx.addresses.random, r.blockNumber);
    if (!eq(consumer, ctx.addresses[module]) || BigInt(target) <= 0n || BigInt(target) >= r.blockNumber || !eq(seed, req.seed))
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
        prior.externalLocked || prior.reforgeGenes || Number(prior.protectionMask) !== 0 || !eq(prior.owner, req.buyer) ||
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
        const consumed = exact("nft", kind === "fusion" ? "FusionConsumed" : "UpgradeConsumed", (e) =>
          eq(e.tokenId, ids[i]) && eq(e.lockKey, req.lockKeys[i]) && eq(e.beneficiary, req.buyer));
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
      (e.contract === "feeRouter" && e.eventName === "FeeDistributed" && eq(e.args.id, id)) ||
      (e.contract === "treasury" && ["FeeReleased", "FeeSettled", "DirectGameFeeRecorded"].includes(e.eventName) && eq(e.args.id, id)) ||
      (kind === "fusion" && e.contract === "fusion" && e.eventName === "FusionFeeCharged" && eq(e.args.requestId, id)) ||
      (kind === "tierUpgrade" && e.contract === "nft" && ["TierUpgradeApplied", "BattleGrowthApplied"].includes(e.eventName) && eq(e.args.tokenId, ids[0])));
    if (settlementEvents.some((e) => section.indexOf(e) >= end)) return { kind, requestId: id, verified: false };
    if (kind === "fusion") {
      const merged = exact("fusion", "Merged", (e) => eq(e.account, req.buyer) && e.tokenIds.every((v, i) => eq(v, ids[i])));
      const referral = exact("invites", "ReferralSettled", (e) => eq(e.account, req.buyer));
      if (!beforeEnd(merged) || !beforeEnd(referral) || section.indexOf(referral[0]) >= section.indexOf(merged[0]))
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
      ...(details ? { details } : {}), verified: direct.verified };
  };

  const fn = call?.functionName,
    a = call?.args || [];
  let effects = false;
  let packSettlement, drawSettlement, queueSettlement;
  let fusionSettlement;
  let inviteRegistration;
  let upgradeSettlement;
  let tierUpgradeSettlement;
  let wheelResult;
  let nativeClaim;
  let routerNativeClaim;
  let historicalStateProblem;
  const queueFailureReason = (error) => {
    if (!historicalStateUnavailable(error)) return "Historical settlement evidence is unavailable or inconsistent.";
    historicalStateProblem ??= historicalReceiptProblem(r.blockNumber);
    return historicalStateProblem.code;
  };
  try {
  if (r.status === "success") {
    if (ctx.storedPacks && ((key === "packs" && ["claim", "claimBatch"].includes(fn)) || (key === "mint" && fn === "claimMint"))) {
      const ids = fn === "claimBatch" ? a[0] : [a[0]];
      const quantities = fn === "claimBatch" ? a[1] : fn === "claim" ? [a[1]] : null;
      const openedEvents = events.filter((x) => x.contract === "packs" && x.eventName === "PacksOpened");
      effects = openedEvents.length === ids.length && new Set(ids.map(String)).size === ids.length;
      const opened = [];
      for (const [i, id] of ids.entries()) {
        const e = find("packs", "PacksOpened", (x) => eq(x.requestId, id));
        const p = await ctx.read("packs", "getBatch", [id], ctx.addresses.packs, r.blockNumber);
        const req = await ctx.read("mint", "getRequest", [id], ctx.addresses.mint, r.blockNumber);
        const minted = events.filter((x) => x.contract === "mint" && x.eventName === "Minted" && eq(x.args.requestId, id));
        const first = e && Number(p.batch.quantity) - Number(e.remaining) === Number(e.quantity);
        effects = effects && !!e && eq(e.buyer, tx.from) && eq(p.batch.buyer, tx.from) &&
          (quantities ? eq(e.quantity, quantities[i]) : Number(e.remaining) === 0) &&
          BigInt(p.seed) > 0n && Number(p.batch.opened) >= Number(p.batch.quantity) - Number(e.remaining) &&
          minted.length === Number(e.quantity) && e.tokenIds.length === Number(e.quantity) &&
          e.tokenIds.every((tokenId) => nftTransfer(tokenId, zeroAddress, tx.from) && minted.some((x) => eq(x.args.tokenId, tokenId) && eq(x.args.buyer, tx.from))) &&
          BigInt(req.celeryFee) === 0n && (!first || (BigInt(req.fee) === 0n || await settled("mint", id, "native", req.fee, 0n)));
        if (e) opened.push({ requestId: id, quantity: e.quantity, remaining: e.remaining, tokenIds: e.tokenIds });
      }
      packSettlement = { operation: "open", batches: opened };
    }
    if (ctx.storedPacks && (key === "random" || key === "vrf") && fn === "recordBatch") {
      const values = await Promise.all(a[0].map((id) => ctx.read("random", "seedOf", [id], ctx.addresses.random, r.blockNumber)));
      const result = packRecordResult(a[0], values);
      effects = result.effects;
      packSettlement = result.settlement;
    }
    if (key === "arena" || key === "season")
      effects = await arenaReceipt(ctx, { key, fn, a, tx, r, block, events, has, find, transfer });
    if (
      fn === "acceptOwnership" &&
      ["rules", "oracle", "random", "nft", "celery", "treasury", "mint"].includes(key)
    )
      effects = has(
        key,
        "OwnershipTransferred",
        (e) => eq(e.newOwner, tx.from) && !eq(e.previousOwner, zeroAddress),
      );
    if (fn === "approve" && ["usdt", "celery", "nft"].includes(key))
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
    if (key === "mint" || (key === "invites" && fn === "requestMintPaymentWithInvite")) {
      if (fn === "claimTask") {
        const claimedEvent = find(
          "mint",
          "TaskClaimed",
          (e) => eq(e.buyer, tx.from) && eq(e.task, a[0]) && (Number(e.task) < 7 || (!!ctx.tasks && Number(e.task) < 40)),
        );
        effects = !!claimedEvent;
        if (effects && Number(a[0]) === 39) {
          try {
            const status = struct(await ctx.read("tasks", "taskStatus", [tx.from, claimedEvent.day, 39], ctx.tasks, r.blockNumber), ["claimed", "eligible"]);
            effects = status.claimed === true;
          } catch { effects = false; }
        }
      }
      if (fn === "claimTasks") {
        const ids = Array.isArray(a[1]) ? a[1].map(Number) : [];
        const claims = events.filter((entry) => entry.contract === "mint" && entry.eventName === "TaskClaimed");
        effects = ids.length > 0 && ids.length <= 40 && ids.every((id) => Number.isInteger(id) && id >= 0 && id < 40) &&
          new Set(ids).size === ids.length && BigInt(a[0]) === BigInt(block.timestamp) / 86400n && claims.length === ids.length &&
          ids.every((id) => claims.filter(({ args: e }) => eq(e.buyer, tx.from) && eq(e.day, a[0]) && eq(e.task, id)).length === 1);
        if (effects && ids.includes(39)) {
          try {
            const status = struct(await ctx.read("tasks", "taskStatus", [tx.from, a[0], 39], ctx.tasks, r.blockNumber), ["claimed", "eligible"]);
            effects = status.claimed === true;
          } catch { effects = false; }
        }
      }
      if (fn === "buyDrawCredits") {
        const purchase = find("mint", "DrawCreditsPurchased", (e) => eq(e.buyer, tx.from) && eq(e.day, a[1])
          && eq(e.quantity, a[0]) && BigInt(e.celeryFee) <= BigInt(a[2]));
        if (purchase && ctx.tasks) {
          const split = await routed("tasks", 0n, purchase.celeryFee);
          effects = split.verified && gatewayCeleryPayment(ctx.tasks, tx.from, purchase.celeryFee, events, true);
        }
      }
      if (
        fn === "requestMint" ||
        fn === "requestMintPayment" ||
        fn === "requestMintPaymentWithInvite"
      ) {
        const payment = fn !== "requestMint";
        const offset = payment ? 1 : 0;
        const mode = payment ? Number(a[2]) : 0;
        const e = find(
          "mint",
          "MintRequested",
          (e) =>
            eq(e.buyer, tx.from) &&
            eq(e.roundId, a[0]) &&
            eq(e.quantity, a[1]) &&
            eq(e.day, a[2 + offset]) &&
            eq(e.roundVersion, a[3 + offset]) &&
            BigInt(e.fee) <= BigInt(a[6 + offset]),
        );
        const fees =
          e &&
          find(
            "mint",
            "MintPayment",
            (f) =>
              eq(f.requestId, e.requestId) &&
              Number(f.mode) === mode &&
              eq(f.bnbFee, e.fee) &&
              BigInt(f.celeryFee) <= (payment ? BigInt(a[8]) : 0n),
          );
        const committed = e && find("mint", "DrawCreditsCommitted", (x) => eq(x.requestId, e.requestId));
        const paidCredits = committed ? Number(committed.quantity) : 0;
        effects =
          e &&
          fees &&
          mode === 0 &&
          Number(e.slotMask) >= 0 && Number(e.slotMask) < (1 << 12) &&
          Number(fees.extraMask) >= 0 && Number(fees.extraMask) < (1 << 8) &&
          popcount(e.slotMask) + popcount(fees.extraMask) + paidCredits === Number(a[1]) &&
          BigInt(fees.celeryFee) === 0n &&
          (BigInt(e.fee) === 0n ||
            escrow("mint", e.requestId, tx.from, "native", e.fee));
        if (effects && fn === "requestMintPaymentWithInvite" && !same(a[9], zeroHash)) {
          // The parent is immutable. A new binding emits a module event; an existing binding ignores the supplied code.
          const registration = find("invites", "InviteCodeRegistered", (x) => eq(x.account, tx.from));
          const [code, registeredCode, inviter] = await Promise.all([
            ctx.read("invites", "codeFor", [tx.from], ctx.addresses.invites, r.blockNumber),
            ctx.read("invites", "inviteCode", [tx.from], ctx.addresses.invites, r.blockNumber),
            ctx.read("invites", "inviterOf", [tx.from], ctx.addresses.invites, r.blockNumber),
          ]);
          const owner = await ctx.read("invites", "codeOwner", [code], ctx.addresses.invites, r.blockNumber);
          effects = !eq(code, zeroHash) && eq(registeredCode, code) && eq(owner, tx.from);
          if (registration) {
            const parent = await ctx.read("invites", "codeOwner", [a[9]], ctx.addresses.invites, r.blockNumber);
            effects = effects && !eq(parent, zeroAddress) && !eq(parent, tx.from) &&
              eq(registration.code, code) && eq(registration.inviter, parent) && eq(inviter, parent);
          }
        }
        if (ctx.queuedDraw && effects) {
          const req = await ctx.read("mint", "getRequest", [e.requestId], ctx.addresses.mint, r.blockNumber);
          const [consumer, target] = await ctx.read("random", "futureRequests", [e.requestId], ctx.addresses.random, r.blockNumber);
          const job = await ctx.read("settlementQueue", "job", [e.requestId], ctx.addresses.settlementQueue, r.blockNumber);
          effects = queuedDrawRegistrationMatches({ request: req, job, consumer, target, requestId: e.requestId,
            buyer: tx.from, mint: ctx.addresses.mint, quantity: a[1], receiptBlock: r.blockNumber }) &&
            !events.some((x) => x.contract === "mint" && x.eventName === "Minted" && eq(x.args.requestId, e.requestId));
          drawSettlement = { operation: "draw", requestId: e.requestId, quantity: a[1], targetBlock: target, note: "Draw verified; queued for automatic minting" };
        } else if (ctx.storedPacks && effects) {
          const p = await ctx.read("packs", "getBatch", [e.requestId], ctx.addresses.packs, r.blockNumber);
          const bought = find("packs", "PacksPurchased", (x) => eq(x.requestId, e.requestId));
          effects = !!bought && eq(bought.buyer, tx.from) && eq(bought.quantity, a[1]) &&
            eq(p.batch.buyer, tx.from) && eq(p.batch.quantity, a[1]) && Number(p.batch.opened) === 0 &&
            [1n, 2n].includes(BigInt(p.batch.targetBlock) - r.blockNumber) && eq(bought.targetBlock, p.batch.targetBlock) &&
            !events.some((x) => x.contract === "mint" && x.eventName === "Minted" && eq(x.args.requestId, e.requestId));
          packSettlement = { operation: "purchase", requestId: e.requestId, quantity: a[1], targetBlock: p.batch.targetBlock, opened: 0, note: ctx.queuedRandomness ? "Purchase verified; queued for automatic opening" : "Purchase verified; opening needs separate authorization" };
        } else if (ctx.instantRandomness && effects) {
          const req = await ctx.read("mint", "getRequest", [e.requestId], ctx.addresses.mint, r.blockNumber);
          const minted = events.filter((x) => x.contract === "mint" && x.eventName === "Minted" && eq(x.args.requestId, e.requestId));
          effects = Number(req.status) === 3 && eq(req.seed, e.requestId) && eq(req.buyer, tx.from) &&
            has("mint", "MintClaimed", (x) => eq(x.requestId, e.requestId) && eq(x.buyer, tx.from) && eq(x.quantity, e.quantity)) &&
            minted.length === Number(e.quantity) && minted.every((x) => eq(x.args.buyer, tx.from) && nftTransfer(x.args.tokenId, zeroAddress, tx.from)) &&
            BigInt(req.celeryFee) === 0n && (BigInt(req.fee) === 0n || await settled("mint", e.requestId, "native", req.fee, 0n));
        }
      }
      if (fn === "claimMint" && !ctx.storedPacks) {
        const e = find("mint", "MintClaimed", (e) => eq(e.requestId, a[0]));
        if (e) {
          const request = await ctx.read(
            "mint",
            "getRequest",
            [a[0]],
            ctx.addresses.mint,
            r.blockNumber,
          );
          const minted = events.filter(
            (x) =>
              x.contract === "mint" &&
              x.eventName === "Minted" &&
              eq(x.args.requestId, a[0]),
          );
          effects =
            eq(e.buyer, request.buyer) &&
            eq(e.quantity, request.quantity) &&
            minted.length === Number(e.quantity) &&
            minted.every(
              (x) =>
                eq(x.args.buyer, e.buyer) &&
                nftTransfer(x.args.tokenId, zeroAddress, e.buyer),
            ) &&
            BigInt(request.celeryFee) === 0n &&
            (BigInt(request.fee) === 0n || await settled("mint", a[0], "native", request.fee, 0n));
        }
      }
      if (fn === "refundMint") {
        const e = find("mint", "MintRefunded", (e) => eq(e.requestId, a[0]));
        if (e) {
          const request = await ctx.read(
            "mint",
            "getRequest",
            [a[0]],
            ctx.addresses.mint,
            r.blockNumber,
          );
          effects =
            eq(e.buyer, request.buyer) &&
            eq(e.fee, request.fee) &&
            BigInt(request.celeryFee) === 0n &&
            (BigInt(request.fee) === 0n || refunded("mint", a[0], request.buyer, "native", request.fee));
        }
      }
      if (["createRound", "createPackRound"].includes(fn)) {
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
      if (fn === "setRoundPaused")
        effects = has(
          "mint",
          "RoundPaused",
          (e) => eq(e.roundId, a[0]) && e.paused === a[1],
        );
    }
    if (key === "reforge") {
      if (["requestReforge", "requestReforgeMode", "requestReforgeGenes", "requestUnifiedReforge"].includes(fn)) {
        const unified = fn === "requestUnifiedReforge";
        const genesMode = fn === "requestReforgeGenes" || unified;
        const storedMask = unified ? Number(a[1]) | 0x80 : a[1];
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
          (await ctx.read(
            "reforge",
            "getRequest",
            [e.requestId],
            ctx.addresses.reforge,
            r.blockNumber,
          ));
        effects =
          e &&
          Boolean(req.genesMode) === genesMode &&
          (!genesMode || BigInt(req.beforeGenes) === BigInt(await ctx.read("nft", "genesOf", [a[0]], ctx.addresses.nft, r.blockNumber - 1n))) &&
          req.positiveOnly === (["requestReforgeMode", "requestUnifiedReforge"].includes(fn) ? a[4] : false) &&
          eq(req.buyer, tx.from) &&
          eq(req.tokenId, a[0]) &&
          eq(req.mask, storedMask) &&
          eq(req.fee, e.fee) &&
          eq(req.lockKey, e.lockKey) &&
          eq(req.lockedRevision, e.lockedRevision) &&
          has(
            "nft",
            genesMode ? "GenesReserved" : "ReforgeReserved",
            (n) =>
              eq(n.tokenId, a[0]) &&
              eq(n.lockKey, e.lockKey) &&
              eq(n.beneficiary, tx.from) &&
              eq(genesMode ? n.gmask : n.mask, storedMask) &&
              eq(n.revision, e.lockedRevision),
          ) &&
          escrow("reforge", e.requestId, tx.from, "celery", e.fee);
        if (ctx.instantRandomness && effects) {
          effects = Number(req.status) === 3 && eq(req.seed, e.requestId) &&
            has("reforge", "ReforgeFinished", (x) => eq(x.requestId, e.requestId) && eq(x.tokenId, req.tokenId) && eq(x.buyer, req.buyer)) &&
            has("nft", genesMode && !unified ? "GenesReforged" : "ReforgeFinished", (x) => eq(x.tokenId, req.tokenId) && eq(x.lockKey, req.lockKey) && eq(x.revision, BigInt(req.lockedRevision) + 1n)) &&
            await settled("reforge", e.requestId, "celery", req.fee, await feeBurn("reforge", e.requestId, req.fee));
        }
      }
      if (fn === "finishReforge" || fn === "refundReforge") {
        const req = await ctx.read(
          "reforge",
          "getRequest",
          [a[0]],
          ctx.addresses.reforge,
          r.blockNumber,
        );
        if (fn === "finishReforge") effects = await verifyReforgeFinish(a[0], req);
        if (fn === "refundReforge")
          effects =
            has(
              "reforge",
              "ReforgeRefunded",
              (e) =>
                eq(e.requestId, a[0]) &&
                eq(e.tokenId, req.tokenId) &&
                eq(e.buyer, req.buyer) &&
                eq(e.fee, req.fee),
            ) &&
            has(
              "nft",
              "ReforgeCancelled",
              (e) =>
                eq(e.tokenId, req.tokenId) &&
                eq(e.lockKey, req.lockKey) &&
                eq(e.revision, BigInt(req.lockedRevision) + 1n),
            ) &&
            refunded("reforge", a[0], req.buyer, "celery", req.fee);
      }
    }
    if (
      key === "upgrade" &&
      ["requestUpgrade", "finishUpgrade", "refundUpgrade"].includes(fn)
    ) {
      const eventName =
        fn === "requestUpgrade"
          ? "UpgradeRequested"
          : fn === "finishUpgrade"
            ? "UpgradeFinished"
            : "UpgradeRefunded";
      const e = find("upgrade", eventName, (e) =>
        fn === "requestUpgrade"
          ? eq(e.buyer, tx.from) &&
            e.tokenIds.every((id, i) => eq(id, a[0][i])) &&
            BigInt(e.fee) <= BigInt(a[2])
          : eq(e.requestId, a[0]),
      );
      if (e) {
        const req = await ctx.read(
          "upgrade",
          "getRequest",
          [e.requestId],
          ctx.addresses.upgrade,
          r.blockNumber,
        );
        const fee = BigInt(req.fee),
          burn = await feeBurn("upgrade", e.requestId, fee);
        const sourceQuality = Number(req.sourceQuality);
        const rolled = [2, 3].includes(Number(req.status));
        const bonus = rolled && sourceQuality < 3 && BigInt(keccak256(encodeAbiParameters(
          [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }],
          [BigInt(req.seed), BigInt(e.requestId), 28n],
        ))) % 10000n < BigInt(await ctx.read("upgrade", "requestDoubleUpgradeBps", [e.requestId], ctx.addresses.upgrade, r.blockNumber));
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
                  "UpgradeReserved",
                  (n) =>
                    eq(n.tokenId, id) &&
                    eq(n.lockKey, req.lockKeys[i]) &&
                    eq(n.beneficiary, req.buyer) &&
                    eq(n.revision, req.lockedRevisions[i]),
                ),
            ) &&
            escrow("upgrade", e.requestId, req.buyer, "celery", req.fee) &&
            BigInt(
              await ctx.read(
                "treasury",
                "grossFee",
                [ctx.addresses.celery, 4],
                ctx.addresses.treasury,
                r.blockNumber,
              ),
            ) >= fee;
          if (ctx.instantRandomness && effects) {
            const out = await ctx.read("nft", "getToken", [req.outputTokenId], ctx.addresses.nft, r.blockNumber);
            effects = Number(req.status) === 3 && eq(req.seed, e.requestId) &&
              has("upgrade", "UpgradeFinished", (x) => eq(x.requestId, e.requestId) && eq(x.tokenId, req.outputTokenId) && eq(x.buyer, req.buyer)) &&
              req.tokenIds.every((id, i) => nftTransfer(id, req.buyer, zeroAddress) &&
                has("nft", "UpgradeConsumed", (n) => eq(n.tokenId, id) && eq(n.lockKey, req.lockKeys[i]) && eq(n.beneficiary, req.buyer))) &&
              nftTransfer(req.outputTokenId, zeroAddress, req.buyer) && eq(out.owner, req.buyer) &&
              Number(out.traits.quality) === Number(req.targetQuality) && Number(out.traits.position) === Number(req.position) &&
              await settled("upgrade", e.requestId, "celery", req.fee, burn);
          }
        } else if (fn === "finishUpgrade") {
          const token = await ctx.read(
            "nft",
            "getToken",
            [e.tokenId],
            ctx.addresses.nft,
            r.blockNumber,
          );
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
                  "UpgradeConsumed",
                  (n) =>
                    eq(n.tokenId, id) &&
                    eq(n.lockKey, req.lockKeys[i]) &&
                    eq(n.beneficiary, req.buyer),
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
            await settled("upgrade", e.requestId, "celery", req.fee, burn) &&
            BigInt(
              await ctx.read(
                "treasury",
                "settledFee",
                [ctx.addresses.celery, 4],
                ctx.addresses.treasury,
                r.blockNumber,
              ),
            ) >= fee &&
            BigInt(
              await ctx.read(
                "treasury",
                "burnedFee",
                [ctx.addresses.celery, 4],
                ctx.addresses.treasury,
                r.blockNumber,
              ),
            ) >= burn &&
            (Number(
              await ctx.read(
                "mint",
                "taskProgress",
                [req.buyer, BigInt(block.timestamp) / 86400n],
                ctx.addresses.mint,
                r.blockNumber,
              ),
            ) &
              64) !==
              0;
        } else {
          effects =
            validRequest &&
            Number(req.status) === 4 &&
            eq(e.fee, req.fee) &&
            req.tokenIds.every((id, i) =>
              has(
                "nft",
                "UpgradeCancelled",
                (n) =>
                  eq(n.tokenId, id) &&
                  eq(n.lockKey, req.lockKeys[i]) &&
                  BigInt(n.revision) === BigInt(req.lockedRevisions[i]) + 1n,
              ),
            ) &&
            refunded("upgrade", e.requestId, req.buyer, "celery", req.fee) &&
            BigInt(
              await ctx.read(
                "treasury",
                "refundedFee",
                [ctx.addresses.celery, 4],
                ctx.addresses.treasury,
                r.blockNumber,
              ),
            ) >= fee;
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
          feeSource: 4,
        };
      }
    }
    if (key === "upgrade" && ["requestTierUpgrade","finishTierUpgrade","refundTierUpgrade"].includes(fn)) {
      const requesting=fn==="requestTierUpgrade", finishing=fn==="finishTierUpgrade";
      const name=requesting?"TierUpgradeRequested":finishing?"TierUpgradeFinished":"TierUpgradeRefunded";
      const e=find("upgrade",name,e=>requesting ? eq(e.buyer,tx.from) && eq(e.mainTokenId,a[0][0])
        && e.materialIds.every((id,i)=>eq(id,a[0][i+1])) && BigInt(e.fee)<=BigInt(a[2]) : eq(e.requestId,a[0]));
      if(e) {
        const read=(key,method,args)=>ctx.read(key,method,args,ctx.addresses[key],r.blockNumber);
        const req=await read("upgrade","getTierRequest",[e.requestId]);
        const cards=await Promise.all(req.tokenIds.map(id=>read("nft","getToken",[id])));
        const main=cards[0], fee=BigInt(req.fee), burn=await feeBurn("upgrade", e.requestId, fee);
        const feeBps=await read("upgrade", "requestTierFeeBps", [e.requestId]);
        const rulesVersion=await read("upgrade", "requestRulesVersion", [e.requestId]);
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
        if(requesting && ctx.instantRandomness) {
          const finished=find("upgrade","TierUpgradeFinished",x=>eq(x.requestId,e.requestId));
          const to=req.succeeded?target:source;
          const beforeMain=await ctx.read("nft","getToken",[req.tokenIds[0]],ctx.addresses.nft,r.blockNumber-1n);
          const beforeBattle=tokenBattleStats(beforeMain), afterBattle=tokenBattleStats(main);
          const increments=req.succeeded?battleGrowthSteps(req.seed,e.requestId,...growthBounds):[0,0,0];
          const growthOk=afterBattle.multipliersBps.every((m,i)=>m===beforeBattle.multipliersBps[i]+increments[i])
            && Number(main.tierChangedAt??0)===(req.succeeded?Number(block.timestamp):Number(beforeMain.tierChangedAt??0))
            && (req.succeeded ? has("nft","BattleGrowthApplied",g=>eq(g.tokenId,req.tokenIds[0])
              && g.growthBps.every((x,i)=>Number(x)===increments[i])
              && g.beforeBps.every((x,i)=>Number(x)===beforeBattle.multipliersBps[i])
              && g.afterBps.every((x,i)=>Number(x)===afterBattle.multipliersBps[i]))
              : !has("nft","BattleGrowthApplied",g=>eq(g.tokenId,req.tokenIds[0])));
          effects=valid && growthOk && Number(req.status)===3 && eq(req.seed,e.requestId) && eq(req.buyer,tx.from) && eq(e.fee,fee)
            && eq(e.quality,req.quality) && eq(e.sourceTier,source) && eq(e.targetTier,target)
            && eq(e.position,req.position) && eq(e.successBps,p) && !!finished
            && eq(finished.tokenId,req.tokenIds[0]) && eq(finished.buyer,req.buyer)
            && Boolean(finished.succeeded)===Boolean(req.succeeded) && eq(finished.fromTier,source) && eq(finished.toTier,to)
            && req.tokenIds.every((id,i)=>eq(id,a[0][i]) && BigInt(req.lockedRevisions[i])===BigInt(a[1][i])+1n
              && has("nft","UpgradeReserved",n=>eq(n.tokenId,id) && eq(n.lockKey,req.lockKeys[i])
                && eq(n.beneficiary,req.buyer) && eq(n.revision,req.lockedRevisions[i])))
            && Number(main.traits.setTier)===to && !main.locked && !main.upgradeLocked
            && !has("nft","Transfer",n=>eq(n.tokenId,req.tokenIds[0]))
            && BigInt(main.revision)===BigInt(req.lockedRevisions[0])+1n
            && has("nft","TierUpgradeApplied",n=>eq(n.tokenId,req.tokenIds[0]) && Boolean(n.succeeded)===Boolean(req.succeeded)
              && eq(n.fromTier,source) && eq(n.toTier,to) && eq(n.revision,main.revision))
            && req.tokenIds.slice(1).every((id,index)=>eq(cards[index+1].owner,zeroAddress) && nftTransfer(id,req.buyer,zeroAddress)
              && has("nft","UpgradeConsumed",n=>eq(n.tokenId,id) && eq(n.lockKey,req.lockKeys[index+1]) && eq(n.beneficiary,req.buyer)))
            && escrow("upgrade",e.requestId,req.buyer,"celery",fee) && await settled("upgrade",e.requestId,"celery",fee,burn)
            && (Number(await read("mint","taskProgress",[req.buyer,BigInt(block.timestamp)/86400n]))&64)!==0;
        } else if(requesting) {
          effects=valid && Number(req.status)===1 && eq(req.buyer,tx.from) && eq(e.fee,fee)
            && eq(e.quality,req.quality) && eq(e.sourceTier,source) && eq(e.targetTier,target)
            && eq(e.position,req.position) && eq(e.successBps,p)
            && req.tokenIds.every((id,i)=>eq(id,a[0][i]) && BigInt(req.lockedRevisions[i])===BigInt(a[1][i])+1n
              && cards[i].locked && cards[i].upgradeLocked && eq(cards[i].owner,req.buyer)
              && eq(cards[i].lockKey,req.lockKeys[i]) && eq(cards[i].revision,req.lockedRevisions[i])
              && has("nft","UpgradeReserved",n=>eq(n.tokenId,id) && eq(n.lockKey,req.lockKeys[i])
                && eq(n.beneficiary,req.buyer) && eq(n.revision,req.lockedRevisions[i])))
            && escrow("upgrade",e.requestId,req.buyer,"celery",fee);
        } else if(finishing) {
          const to=req.succeeded?target:source;
          const beforeMain=await ctx.read("nft","getToken",[req.tokenIds[0]],ctx.addresses.nft,r.blockNumber-1n);
          const beforeBattle=tokenBattleStats(beforeMain), afterBattle=tokenBattleStats(main);
          const increments=req.succeeded?battleGrowthSteps(req.seed,e.requestId,...growthBounds):[0,0,0];
          const growthOk=afterBattle.multipliersBps.every((m,i)=>m===beforeBattle.multipliersBps[i]+increments[i])
            && Number(main.tierChangedAt??0)===(req.succeeded?Number(block.timestamp):Number(beforeMain.tierChangedAt??0))
            && (req.succeeded ? has("nft","BattleGrowthApplied",g=>eq(g.tokenId,req.tokenIds[0])
              && g.growthBps.every((x,i)=>Number(x)===increments[i])
              && g.beforeBps.every((x,i)=>Number(x)===beforeBattle.multipliersBps[i])
              && g.afterBps.every((x,i)=>Number(x)===afterBattle.multipliersBps[i]))
              : !has("nft","BattleGrowthApplied",g=>eq(g.tokenId,req.tokenIds[0])));
          effects=valid && growthOk && Number(req.status)===3 && Boolean(e.succeeded)===Boolean(req.succeeded)
            && eq(e.tokenId,req.tokenIds[0]) && eq(e.fromTier,source) && eq(e.toTier,to)
            && Number(main.traits.setTier)===to && !main.locked && !main.upgradeLocked
            && BigInt(main.revision)===BigInt(req.lockedRevisions[0])+1n
            && !has("nft","Transfer",n=>eq(n.tokenId,req.tokenIds[0]))
            && has("nft","TierUpgradeApplied",n=>eq(n.tokenId,req.tokenIds[0]) && Boolean(n.succeeded)===Boolean(req.succeeded)
              && eq(n.fromTier,source) && eq(n.toTier,to) && eq(n.revision,main.revision))
            && req.tokenIds.slice(1).every((id,index)=>{
              const i=index+1;
              return eq(cards[i].owner,zeroAddress) && !cards[i].locked && nftTransfer(id,req.buyer,zeroAddress)
                && has("nft","UpgradeConsumed",n=>eq(n.tokenId,id) && eq(n.lockKey,req.lockKeys[i]) && eq(n.beneficiary,req.buyer));
            }) && await settled("upgrade",e.requestId,"celery",fee,burn)
            && (Number(await read("mint","taskProgress",[req.buyer,BigInt(block.timestamp)/86400n]))&64)!==0;
        } else {
          effects=valid && Number(req.status)===4 && eq(e.fee,fee)
            && req.tokenIds.every((id,i)=>!cards[i].locked && eq(cards[i].owner,req.buyer)
              && Number(cards[i].traits.setTier)===source && BigInt(cards[i].revision)===BigInt(req.lockedRevisions[i])+1n
              && has("nft","UpgradeCancelled",n=>eq(n.tokenId,id) && eq(n.lockKey,req.lockKeys[i]) && eq(n.revision,cards[i].revision)))
            && refunded("upgrade",e.requestId,req.buyer,"celery",fee);
        }
        tierUpgradeSettlement={requestId:e.requestId,buyer:req.buyer,mainTokenId:req.tokenIds[0],materialIds:req.tokenIds.slice(1),
          sourceTier:source,targetTier:target,successBps:p,fee,feeSource:4,
          outcome:Number(req.status)===3?(req.succeeded?"upgraded":"failed-main-kept"):Number(req.status)===4?"refunded":"pending",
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
    if (key === "fusion" && ["requestMerge", "cancelMerge"].includes(fn)) {
      const requested = fn === "requestMerge";
      const e = find("fusion", requested ? "FusionRequested" : "FusionCancelled", (e) =>
        requested ? eq(e.buyer, tx.from) && e.tokenIds.every((id, i) => eq(id, a[0][i])) : eq(e.requestId, a[0]));
      if (e) {
        const req = await ctx.read("fusion", "getRequest", [e.requestId], ctx.addresses.fusion, r.blockNumber);
        effects = req.tokenIds.length === 8 && new Set(req.tokenIds.map(String)).size === 8 &&
          eq(req.buyer, e.buyer) && (requested ? [1, 2, 3].includes(Number(req.status)) : Number(req.status) === 4) &&
          (!requested || (eq(req.estimate, e.estimate) && eq(req.buyer, tx.from))) &&
          req.tokenIds.every((id, i) => requested
            ? eq(id, a[0][i]) && BigInt(req.lockedRevisions[i]) === BigInt(a[1][i]) + 1n &&
              has("nft", "FusionReserved", (n) => eq(n.tokenId, id) && eq(n.lockKey, req.lockKeys[i]) &&
                eq(n.beneficiary, req.buyer) && eq(n.revision, req.lockedRevisions[i]))
            : has("nft", "FusionCancelled", (n) => eq(n.tokenId, id) && eq(n.lockKey, req.lockKeys[i]) &&
                BigInt(n.revision) === BigInt(req.lockedRevisions[i]) + 1n));
      }
    }
    if (key === "fusion" && fn === "recycle") {
      const e = find("fusion", "Recycled", (e) => eq(e.account, tx.from) && eq(e.tokenId, a[0]));
      effects = !!e && BigInt(e.amount) <= BigInt(e.baseValue) &&
        BigInt(e.amount) >= BigInt(a[2]) && nftTransfer(a[0], tx.from, zeroAddress) &&
        transfer("celery", zeroAddress, tx.from, e.amount) &&
        !has("invites", "ReferralSettled");
    }
    const instantFusion = key === "fusion" && fn === "requestMerge" && ctx.instantRandomness;
    if (key === "fusion" && (["merge", "finishMerge"].includes(fn) || instantFusion) && (!instantFusion || effects)) {
      const requestEffects = instantFusion ? effects : true;
      const random = fn === "finishMerge" || instantFusion;
      const requestId = instantFusion ? find("fusion", "FusionRequested", (x) => eq(x.buyer, tx.from)).requestId : a[0];
      const req = random ? await ctx.read("fusion", "getRequest", [requestId], ctx.addresses.fusion, r.blockNumber) : null;
      const buyer = random ? req.buyer : tx.from;
      const ids = random ? req.tokenIds : a[0];
      const e = find(
        "fusion",
        "Merged",
        (e) =>
          eq(e.account, buyer) &&
          e.tokenIds.length === 8 &&
          e.tokenIds.every((id, i) => eq(id, ids[i])) &&
          (fn === "finishMerge" || BigInt(e.amount) >= BigInt(a[2])),
      );
      const feeEvent = e && find("fusion", "FusionFeeCharged", (f) => eq(f.requestId, random ? requestId : 0));
      const fusionFee = feeEvent ? BigInt(feeEvent.fee) : 0n;
      const fusionFeeBps = e && await ctx.read("fusion", random ? "requestFusionFeeBps" : "fusionFeeBps",
        random ? [requestId] : [], ctx.addresses.fusion, r.blockNumber);
      const fusionVersion = e && random ? await ctx.read("fusion", "requestFeePolicyVersion", [requestId], ctx.addresses.fusion, r.blockNumber) : undefined;
      const fusionSplit = fusionFee > 0n ? await routed("fusion", random ? requestId : 0n, fusionFee, fusionVersion) : null;
      const settlement =
        e &&
        find(
          "invites",
          "ReferralSettled",
          (f) => eq(f.account, buyer) && BigInt(f.userOutput) === BigInt(e.amount) + fusionFee,
        );
      if (settlement) {
        const f = settlement;
        const referred = !eq(f.inviter, zeroAddress);
        const rates = random
          ? struct(await ctx.read("invites", "fusionReferralTerms", [requestId], ctx.addresses.invites, r.blockNumber), ["bonusBps", "shareBps", "dailyCapBps", "recorded"])
          : await referralRates(ctx, r.blockNumber);
        const gross = referred
          ? (BigInt(f.base) * (10000n + BigInt(rates.bonusBps))) / 10000n
          : BigInt(f.base);
        const referral = referred
          ? (gross * BigInt(rates.shareBps)) / 10000n
          : 0n;
        const [inviter, block] = await Promise.all([
          ctx.read(
            "invites",
            "inviterOf",
            [buyer],
            ctx.addresses.invites,
            r.blockNumber,
          ),
          ctx.client.getBlock({ blockNumber: r.blockNumber }),
        ]);
        effects =
          requestEffects && eq(f.day, BigInt(block.timestamp) / 86400n) &&
          (!random || rates.recorded === true) &&
          eq(inviter, f.inviter) &&
          !eq(inviter, buyer) &&
          eq(f.gross, gross) &&
          eq(f.referralAmount, referral) &&
          eq(f.userOutput, gross - referral) &&
          BigInt(f.paid) + BigInt(f.burned) === referral &&
          ids.every((id) => nftTransfer(id, buyer, zeroAddress)) &&
          transfer("celery", zeroAddress, buyer, e.amount) &&
          fusionFee === BigInt(f.userOutput) * BigInt(fusionFeeBps) / 10000n &&
          (fusionFee === 0n || (eq(feeEvent.grossOutput, f.userOutput) && fusionSplit.verified &&
            eq(feeEvent.wheelAmount, fusionSplit.wheelAmount) &&
            transfer("celery", zeroAddress, ctx.addresses.fusion, fusionFee) &&
            BigInt(e.amount) + fusionFee === BigInt(f.userOutput))) &&
          (BigInt(f.paid) === 0n ||
            transfer("celery", zeroAddress, f.inviter, f.paid)) &&
          (BigInt(f.burned) === 0n ||
            (transfer("celery", zeroAddress, ctx.addresses.fusion, f.burned) &&
              transfer("celery", ctx.addresses.fusion, zeroAddress, f.burned)));
        if (random) {
          const spread = BigInt(req.spreadBps);
          const factor = 10000n - spread + BigInt(req.seed) % (2n * spread + 1n);
          effects = effects && Number(req.status) === 3 && ids.length === 8 && new Set(ids.map(String)).size === 8 &&
            BigInt(f.base) === BigInt(req.estimate) * factor / 10000n &&
            (!instantFusion || eq(req.seed, requestId)) &&
            has("fusion", "FusionRandomSettled", (s) => eq(s.requestId, requestId) && eq(s.factorBps, factor) && eq(s.base, f.base)) &&
            ids.every((id, i) => has("nft", "FusionConsumed", (n) => eq(n.tokenId, id) &&
              eq(n.lockKey, req.lockKeys[i]) && eq(n.beneficiary, buyer)));
        }
        if (referred) {
          const [ownBase, paidToday, burnedToday] = await Promise.all([
            ctx.read(
              "invites",
              "dailyOwnOutput",
              [f.inviter, f.day],
              ctx.addresses.invites,
              r.blockNumber,
            ),
            ctx.read(
              "invites",
              "dailyReferralPaid",
              [f.inviter, f.day],
              ctx.addresses.invites,
              r.blockNumber,
            ),
            ctx.read(
              "invites",
              "dailyReferralBurned",
              [f.inviter, f.day],
              ctx.addresses.invites,
              r.blockNumber,
            ),
          ]);
          effects =
            effects &&
            // The inviter's base output only grows within a UTC day. Random requests
            // saved their cap; for synchronous fusion the live cap might change later
            // in this block, so only apply the uint16 upper bound in that case.
            BigInt(f.paid) <= BigInt(ownBase) * (random ? BigInt(rates.dailyCapBps) : 65535n) / 10000n &&
            BigInt(paidToday) >= BigInt(f.paid) &&
            BigInt(burnedToday) >= BigInt(f.burned);
        }
        fusionSettlement = {
          ...f,
          userOutput: e.amount,
          fee: fusionFee,
          netSupplyIncrease: BigInt(f.userOutput) + BigInt(f.paid) - BigInt(fusionSplit?.burned ?? 0),
          overflowIsFinal: true,
        };
      }
    }
    if (key === "nft" && ["safeTransferFrom", "transferFrom"].includes(fn))
      effects = nftTransfer(a[2], a[0], a[1]);
    if (key === "market") {
      if (["list", "listWithMaxFee"].includes(fn))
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
      if (fn === "cancelListing")
        effects = has(
          "market",
          "ListingCancelled",
          (e) => eq(e.tokenId, a[0]) && eq(e.seller, tx.from),
        );
      if (fn === "buy") {
        const order = await listingSnapshot(a[0], a[1], a[2], a[3], a[4]);
        effects = !!order && BigInt(tx.value) === (same(a[1], zeroAddress) ? BigInt(a[2]) : 0n) && await sale(a[0], tx.from, a[1], a[2], undefined, false, order);
      }
      if (fn === "buyBatch") {
        effects = BigInt(tx.value) === (same(a[0], zeroAddress) ? a[2].reduce((s, v) => s + BigInt(v), 0n) : 0n);
        for (const [i, id] of a[1].entries()) {
          const order = await listingSnapshot(id, a[0], a[2][i], a[3][i], a[4][i]);
          effects = effects && !!order && await sale(id, tx.from, a[0], a[2][i], undefined, false, order);
        }
      }
      if (["makeOffer", "makeOfferWithMaxFee"].includes(fn))
        effects =
          has(
            "market",
            "OfferMade",
            (e) =>
              eq(e.tokenId, a[0]) &&
              eq(e.buyer, tx.from) &&
              eq(e.asset, a[1]) &&
              eq(e.price, a[2]) &&
              eq(e.expiry, a[3]) &&
              eq(e.revision, a[4]),
          ) &&
          (same(a[1], zeroAddress)
            ? BigInt(tx.value) === BigInt(a[2]) && gatewayNativePayment(1, tx.from, a[0], a[2])
            : BigInt(tx.value) === 0n && gatewayCeleryPayment(ctx.addresses.market, tx.from, a[2]));
      if (fn === "acceptOffer" || fn === "cancelOffer") {
        const o = offer(
          await ctx.read(
            "market",
            "offers",
            [a[0]],
            ctx.addresses.market,
            r.blockNumber,
          ),
        );
        const order = fn === "acceptOffer" ? {
          fee: await ctx.read("market", "offerFee", [a[0]], ctx.addresses.market, r.blockNumber),
          version: await ctx.read("market", "offerFeePolicyVersion", [a[0]], ctx.addresses.market, r.blockNumber),
          terms: same(o.asset, zeroAddress) ? struct(await ctx.read("market", "offerNativeFeeTerms", [a[0]], ctx.addresses.market, r.blockNumber), ["recipient", "recipientBps"]) : undefined,
        } : undefined;
        effects =
          fn === "acceptOffer"
            ? has("market", "OfferAccepted", (e) => eq(e.offerId, a[0])) &&
              await sale(o.tokenId, o.buyer, o.asset, o.price, tx.from, true, order)
            : has("market", "OfferCancelled", (e) => eq(e.offerId, a[0])) &&
              (same(o.asset, zeroAddress) ? nativeDelivered(o.buyer, o.price) : transfer(
                assetKey(ctx, o.asset),
                ctx.addresses.market,
                o.buyer,
                o.price,
              ));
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
        const [requests, infos] = await Promise.all([
          ctx.read("wheel", "getRequests", [ids], ctx.addresses.wheel, r.blockNumber),
          ctx.read("wheel", "drawRewardInfos", [ids], ctx.addresses.wheel, r.blockNumber),
        ]);
        if (requests.length === ids.length && infos.length === ids.length) {
          // Queue batches are bounded by the contract to 32; process serially.
          for (const [i, id] of ids.entries()) {
            const result = await verifyWheelSettlement(id, requests[i], infos[i]);
            const paidIndex = events.findIndex((x) => x.contract === "wheel" && x.eventName === "SpinSettled" && eq(x.args.requestId, id));
            results.push({ requestId: id, ...result, verified: result.verified && paidIndex >= 0 && paidIndex < events.indexOf(completed[i]) });
          }
        }
      }
      effects = validPrefix && ids.length === a[1].length && results.length === ids.length && results.every((result) => result.verified);
      wheelResult = { operation: "queueSettlement", requested: a[1].length, completed: ids.length, settlements: results,
        ...(ids.length !== a[1].length ? { note: "The queue completed only a prefix; inspect the remaining requests before retrying." } : {}) };
    }
    if (key === "settlementQueue" && fn === "triggerBatch" && Number(a[0]) === 0 && (ctx.queuedDraw || ctx.queuedRandomness)) {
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
        if (ctx.queuedDraw && eq(job.args.consumer, ctx.addresses.mint)) {
          try {
            const req = await ctx.read("mint", "getRequest", [id], ctx.addresses.mint, r.blockNumber);
            const claimed = segment.filter((x) => x.contract === "mint" && x.eventName === "MintClaimed" && eq(x.args.requestId, id));
            const minted = segment.filter((x) => x.contract === "mint" && x.eventName === "Minted" && eq(x.args.requestId, id));
            const distinctTokens = minted.every((x) => !seenTokens.has(String(x.args.tokenId))) && claimAssets(minted.map((x) => x.args.tokenId));
            for (const x of minted) seenTokens.add(String(x.args.tokenId));
            const good = Number(req.status) === 3 && BigInt(req.seed) > 0n && BigInt(req.celeryFee) === 0n &&
              claimed.length === 1 && eq(claimed[0].args.buyer, req.buyer) && eq(claimed[0].args.quantity, req.quantity) &&
              minted.length === Number(req.quantity) && distinctTokens && new Set(minted.map((x) => String(x.args.tokenId))).size === minted.length &&
              minted.every((x) => eq(x.args.buyer, req.buyer) && segment.some((t) => t.contract === "nft" && t.eventName === "Transfer" &&
                eq(t.args.tokenId, x.args.tokenId) && eq(t.args.from, zeroAddress) && eq(t.args.to, req.buyer))) &&
              (BigInt(req.fee) === 0n || await settled("mint", id, "native", req.fee, 0n, segment));
            results.push({ kind: "draw", requestId: id, buyer: req.buyer, quantity: req.quantity, verified: !!good });
          } catch (e) {
            results.push({ kind: "draw", requestId: id, verified: false, reason: queueFailureReason(e) });
          }
        } else if (ctx.queuedRandomness && eq(job.args.consumer, ctx.addresses.reforge)) {
          try {
            const req = await ctx.read("reforge", "getRequest", [id], ctx.addresses.reforge, r.blockNumber);
            const distinct = !seenReforges.has(String(req.tokenId));
            seenReforges.add(String(req.tokenId));
            const good = distinct && claimAssets([req.tokenId]) && await verifyReforgeFinish(id, req, segment, true);
            results.push({ kind: "reforge", requestId: id, tokenId: req.tokenId, buyer: req.buyer, verified: !!good });
          } catch (e) {
            results.push({ kind: "reforge", requestId: id, verified: false, reason: queueFailureReason(e) });
          }
        } else if (ctx.queuedRandomness && (eq(job.args.consumer, ctx.addresses.fusion) || eq(job.args.consumer, ctx.addresses.upgrade))) {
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
      if (ctx.queuedDraw && (draws.length > 0 || completed.length === 0)) {
        drawSettlement = { operation: "queueSettlement", requested: requested.length, completed: completed.length, settlements: draws,
          ...(draws.length !== completed.length || completed.length !== requested.length ? { note: "Only the listed draw settlements were checked; see queueSettlement for the batch." } : {}) };
      }
    }
    if (key === "treasury" && fn === "claimNative") {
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
    if (key === "feeRouter" && fn === "claimNative") {
      const [before, after] = await Promise.all([r.blockNumber - 1n, r.blockNumber].map((at) =>
        ctx.read("feeRouter", "nativeClaimable", [tx.from], ctx.addresses.feeRouter, at)));
      effects = BigInt(before) > 0n && BigInt(after) === 0n && has("feeRouter", "NativeClaimed", (e) =>
        eq(e.recipient, tx.from) && eq(e.to, a[0]) && eq(e.amount, before));
      routerNativeClaim = { recipient: tx.from, to: a[0], amountWei: before, claimableAfterWei: after,
        note: "Block-level balance checks may mark a valid claim unverified if this recipient's Router balance changed elsewhere in the same block." };
    }
    if (key === "wheel" && ["spin", "spinBatch", "finishSpin", "cancelSpin", "retryDrawReward"].includes(fn)) {
      const wheel = ctx.addresses.wheel;
      const readW = (name, args = []) => ctx.read("wheel", name, args, wheel, r.blockNumber);
      if (fn === "spin") {
        const e = find("wheel", "SpinRequested", (e) => eq(e.buyer, tx.from) && eq(e.stake, a[0]));
        if (e) {
          const [req, feeVersion] = await Promise.all([readW("getRequest", [e.requestId]), readW("requestFeePolicyVersion", [e.requestId])]);
          effects =
            eq(req.buyer, tx.from) &&
            eq(req.stake, a[0]) &&
            BigInt(feeVersion) > 0n &&
            [1, 2, 3].includes(Number(req.status)) &&
            gatewayCeleryPayment(wheel, tx.from, a[0]);
          wheelResult = { operation: "spin", requestId: e.requestId, stake: a[0], status: Number(req.status), feePolicyVersion: feeVersion,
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
          const [requests, feeVersion] = await Promise.all([readW("getRequests", [e.requestIds]), readW("requestFeePolicyVersion", [e.requestIds[0]])]);
          effects = requests.length === e.requestIds.length && gatewayCeleryPayment(wheel, tx.from, BigInt(a[0]) * BigInt(a[1])) &&
            BigInt(feeVersion) > 0n &&
            requests.every((req, i) => eq(req.buyer, tx.from) && eq(req.stake, a[0]) && [1, 2, 3].includes(Number(req.status)) &&
              has("wheel", "SpinRequested", (x) => eq(x.requestId, e.requestIds[i]) && eq(x.buyer, tx.from) && eq(x.stake, a[0])));
          const paid = events.filter((x) => x.contract === "wheel" && x.eventName === "SpinSettled");
          const settled = [];
          if (effects && paid.length) {
            const paidIds = paid.map((x) => x.args.requestId);
            effects = new Set(paidIds.map(String)).size === paidIds.length && paidIds.every((id) => e.requestIds.some((x) => eq(x, id)));
            if (effects) {
              const infos = await readW("drawRewardInfos", [paidIds]);
              effects = infos.length === paidIds.length;
              // Bounded to the contract's 100-spin maximum. Reuse immutable
              // config/policy reads; never issue 100 parallel RPC requests.
              if (effects) for (const [i, id] of paidIds.entries()) {
                const index = e.requestIds.findIndex((x) => eq(x, id));
                const result = await verifyWheelSettlement(id, requests[index], infos[i]);
                settled.push({ requestId: id, ...result });
                effects = effects && result.verified && eq(result.feePolicyVersion, feeVersion);
              }
            }
          }
          wheelResult = { operation: "spinBatch", requestIds: e.requestIds, stake: a[0], count: Number(a[1]), statuses: requests.map((req) => Number(req.status)),
            feePolicyVersion: feeVersion, ...(paid.length ? { settlements: settled } : { note: "This receipt verifies the request; each future settlement has its own receipt." }) };
        }
      } else if (fn === "finishSpin") {
        const e = find("wheel", "SpinSettled", (e) => eq(e.requestId, a[0]));
        if (e) {
          const req = await readW("getRequest", [a[0]]);
          const settlement = await verifyWheelSettlement(a[0], req);
          effects = settlement.verified;
          wheelResult = {
            operation: "finishSpin",
            requestId: a[0],
            buyer: e.buyer,
            stake: e.stake,
            multiplier: formatUnits(BigInt(e.mult100), 2),
            mult100: e.mult100,
            payout: e.payout,
            netOfStake: String(BigInt(e.payout) - BigInt(e.stake)),
            fee: e.fee,
            burned: e.burned,
            swept: e.swept,
            poolAfter: e.pool,
            drawReward: settlement.reward,
            feePolicyVersion: settlement.feePolicyVersion,
            feeDistribution: settlement.fee,
          };
        }
      } else if (fn === "retryDrawReward") {
        const [req, raw] = await Promise.all([readW("getRequest", [a[0]]), readW("drawRewardInfo", [a[0]])]);
        const info = struct(raw, ["quantity", "creditedDay", "pending", "delivered"]);
        const delivered = find("wheel", "DrawRewardDelivered", (e) => eq(e.requestId, a[0]) && eq(e.buyer, req.buyer) && eq(e.quantity, info.quantity));
        const deferred = find("wheel", "DrawRewardDeferred", (e) => eq(e.requestId, a[0]) && eq(e.buyer, req.buyer) && eq(e.quantity, info.quantity));
        const granted = delivered && has("tasks", "WheelDrawCreditsGranted", (e) => eq(e.wheel, wheel) && eq(e.requestId, a[0]) &&
          eq(e.player, req.buyer) && eq(e.day, delivered.day) && eq(e.quantity, info.quantity));
        effects = Number(req.status) === 3 && BigInt(info.quantity) > 0n && (delivered
          ? !info.pending && info.delivered && eq(info.creditedDay, delivered.day) && (delivered.credited === false || granted)
          : !!deferred && (info.pending || info.delivered));
        wheelResult = { operation: "retryDrawReward", requestId: a[0], buyer: req.buyer, ...info, deliverySucceeded: !!delivered };
      } else {
        const e = find("wheel", "SpinCancelled", (e) => eq(e.requestId, a[0]));
        if (e) {
          const req = await readW("getRequest", [a[0]]);
          effects =
            Number(req.status) === 4 &&
            eq(req.buyer, e.buyer) &&
            eq(req.stake, e.stake) &&
            transfer("celery", wheel, e.buyer, e.stake);
          wheelResult = { operation: "cancelSpin", requestId: a[0], buyer: e.buyer, refunded: e.stake };
        }
      }
    }
    if (key === "treasury" && fn === "withdraw")
      effects =
        has(
          "treasury",
          "Withdrawn",
          (e) =>
            eq(e.asset, a[0]) && eq(e.recipient, a[1]) && eq(e.amount, a[2]),
        ) && transfer(assetKey(ctx, a[0]), ctx.addresses.treasury, a[1], a[2]);
    if (key === "factory" && fn === "createPoolAndAdd") {
      const e = find(
        "factory",
        "PoolCreated",
        (e) => eq(e.provider, tx.from) && eq(e.lpFeeBps, a[0]),
      );
      effects =
        e &&
        has(
          "pool",
          "LiquidityAdded",
          (l) =>
            eq(l.provider, tx.from) &&
            eq(l.celeryAmount, a[1]) &&
            eq(l.usdtAmount, a[2]) &&
            BigInt(l.shares) >= BigInt(a[3]) &&
            has(
              "pool",
              "Transfer",
              (t) =>
                eq(t.from, zeroAddress) &&
                eq(t.to, tx.from) &&
                eq(t.value, l.shares),
              e.pool,
            ),
          e.pool,
        ) &&
        transfer("celery", tx.from, e.pool, a[1]) &&
        transfer("usdt", tx.from, e.pool, a[2]);
    }
    if (key === "pool") {
      if (fn === "addLiquidity")
        effects = has(
          "pool",
          "LiquidityAdded",
          (e) =>
            eq(e.provider, tx.from) &&
            BigInt(e.celeryAmount) <= BigInt(a[0]) &&
            BigInt(e.usdtAmount) <= BigInt(a[1]) &&
            BigInt(e.celeryAmount) >= BigInt(a[2]) &&
            BigInt(e.usdtAmount) >= BigInt(a[3]) &&
            BigInt(e.shares) >= BigInt(a[4]) &&
            transfer("celery", tx.from, tx.to, e.celeryAmount) &&
            transfer("usdt", tx.from, tx.to, e.usdtAmount) &&
            has(
              "pool",
              "Transfer",
              (t) =>
                eq(t.from, zeroAddress) &&
                eq(t.to, tx.from) &&
                eq(t.value, e.shares),
              tx.to,
            ),
          tx.to,
        );
      if (fn === "removeLiquidity")
        effects = has(
          "pool",
          "LiquidityRemoved",
          (e) =>
            eq(e.provider, tx.from) &&
            eq(e.shares, a[0]) &&
            BigInt(e.celeryAmount) >= BigInt(a[1]) &&
            BigInt(e.usdtAmount) >= BigInt(a[2]) &&
            transfer("celery", tx.to, tx.from, e.celeryAmount) &&
            transfer("usdt", tx.to, tx.from, e.usdtAmount) &&
            has(
              "pool",
              "Transfer",
              (t) =>
                eq(t.from, tx.from) &&
                eq(t.to, zeroAddress) &&
                eq(t.value, e.shares),
              tx.to,
            ),
          tx.to,
        );
      if (fn === "swapExactIn")
        effects = has(
          "pool",
          "Swap",
          (e) =>
            eq(e.trader, tx.from) &&
            eq(e.tokenIn, a[0]) &&
            eq(e.gross, a[1]) &&
            BigInt(e.out) >= BigInt(a[2]) &&
            BigInt(e.protocolFee) + BigInt(e.lpFee) < BigInt(e.gross) &&
            transfer(assetKey(ctx, a[0]), tx.from, tx.to, e.gross) &&
            transfer(
              assetKey(ctx, a[0]) === "celery" ? "usdt" : "celery",
              tx.to,
              tx.from,
              e.out,
            ) &&
            has(
              "treasury",
              "FeeCollected",
              (f) =>
                eq(f.collector, tx.to) &&
                eq(f.asset, a[0]) &&
                eq(f.protocol, e.protocolFee) &&
                eq(f.lp, e.lpFee),
            ),
          tx.to,
        );
    }
  }
  } catch (e) {
    if (!historicalStateUnavailable(e)) throw e;
    effects = false;
    historicalStateProblem = historicalReceiptProblem(r.blockNumber);
    if (key === "settlementQueue" && fn === "triggerBatch" && Number(a[0]) === 1) {
      const completed = events.filter((x) => x.contract === "settlementQueue" && x.eventName === "Completed" && Number(x.args.lane) === 1);
      wheelResult = { operation: "queueSettlement", requested: Array.isArray(a[1]) ? a[1].length : 0,
        completed: completed.length, settlements: completed.map((x) => ({ requestId: x.args.requestId, verified: false,
          reason: historicalStateProblem.code })), note: historicalStateProblem.message };
    }
  }
  check("operation-events-and-asset-effects", effects);
  const verified = checks.every((c) => c.passed);
  const describeTaskClaim = async (id) => {
    if (id < 7) return { ...taskDescription(id), claimedOnChain: verified };
    if (ctx.tasks && id === 39) return { task: id, name: "Agent ID", selfAttested: false, bonusOrdinarySlots: 2, claimedOnChain: verified };
    if (ctx.tasks && id < 39) {
      try {
        const raw = await ctx.read("tasks", "extraTask", [id], ctx.tasks, r.blockNumber);
        const item = struct(raw, ["verifier", "codeHash", "startsDay", "countsForAllowance", "enabled", "name", "description"]);
        const builtIn = id === 7 || id === 8;
        return { task: id, name: item.name, selfAttested: !builtIn && same(item.verifier, zeroAddress),
          ...(builtIn ? { verification: "Completed actions are recorded by the bound on-chain market or wheel" } : {}),
          verifier: item.verifier, countsForAllowance: item.countsForAllowance, claimedOnChain: verified };
      } catch {
        // A reverted claim can target an unknown id; an unavailable historical
        // metadata read must not erase or turn a failed receipt into a success.
        return { task: id, metadataUnavailable: true, claimedOnChain: verified };
      }
    }
    return { task: id, metadataUnavailable: true, claimedOnChain: verified };
  };
  const taskClaim = key === "mint" && fn === "claimTask" ? await describeTaskClaim(Number(a[0])) : undefined;
  const taskClaims = key === "mint" && fn === "claimTasks" && Array.isArray(a[1])
    ? await Promise.all(a[1].map((id) => describeTaskClaim(Number(id)))) : undefined;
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
    ...(packSettlement ? { packSettlement } : {}),
    ...(drawSettlement ? { drawSettlement } : {}),
    ...(queueSettlement ? { queueSettlement } : {}),
    ...(fusionSettlement ? { fusionSettlement } : {}),
    ...(upgradeSettlement ? { upgradeSettlement } : {}),
    ...(tierUpgradeSettlement ? { tierUpgradeSettlement } : {}),
    ...(wheelResult ? { wheelResult } : {}),
    ...(historicalStateProblem ? { historicalStateProblem } : {}),
    ...(feeDistributions.length ? { feeDistributions } : {}),
    ...(nativeFeeDistributions.length ? { nativeFeeDistributions } : {}),
    ...(nativeClaim ? { nativeClaim } : {}),
    ...(routerNativeClaim ? { routerNativeClaim } : {}),
    ...(taskClaim ? { taskClaim } : {}),
    ...(taskClaims ? { taskClaims } : {}),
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
  const model = { negativeAbs, negativeRel, positiveAbs, negativeAbsSum, positiveAbsSum,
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
      + (m.positiveRel + (positiveOnly ? m.negativeRel : 0n)) * positiveRelative) / BPS_DENOM,
    x: (m.positiveAbsSum + (positiveOnly ? m.negativeAbsSum : -m.negativeAbsSum)) * WAD / BPS_DENOM,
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
    const score = BigInt(await ctx.read("rules", "score", [n.traits]));
    const t = n.traits;
    return {
      tokenId: BigInt(id),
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
      usable: n.everMinted && same(n.owner, account) && !n.locked && !n.upgradeLocked && !n.externalLocked,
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
  const cfg = normalizeConfig(await ctx.read("rules", "getConfig"));
  const maxReforges = Number(await ctx.read("rules", "maxReforges"));
  const [negativeAffixBps, positiveAbsoluteAffixBps] = await ctx.read("rules", "affixRollRates");
  cfg.negativeAffixBps = BigInt(negativeAffixBps);
  cfg.positiveAbsoluteAffixBps = BigInt(positiveAbsoluteAffixBps);
  const inventory = await loadInventory(ctx, account, maxTokens);
  const usable = inventory.tokens.filter((t) => t.usable);
  const sameQuality = ctx.fusionSameQuality;
  const groupKeys = sameQuality ? [0, 1, 2, 3, 4] : ["any"];
  const groups = [];
  for (const key of groupKeys) {
    const members = usable.filter((t) => key === "any" || t.quality === key);
    if (!members.length) continue;
    const perPosition = Array.from({ length: 8 }, (_, p) => members.filter((t) => t.position === p));
    const have = perPosition.flatMap((l, p) => (l.length ? [p] : []));
    const missing = [0, 1, 2, 3, 4, 5, 6, 7].filter((p) => !have.includes(p));
    const group = { key, members, perPosition, have, missing, complete: missing.length === 0 };
    if (group.complete) group.best = bestSetOf(cfg, perPosition);
    groups.push(group);
  }
  // Upgrade and set-gap views always use real quality tiers, whatever the fusion rule is.
  const byQuality = [0, 1, 2, 3, 4].map((quality) => {
    const members = usable.filter((t) => t.quality === quality);
    const perPosition = Array.from({ length: 8 }, (_, p) => members.filter((t) => t.position === p));
    return { quality, members, perPosition, missing: [0, 1, 2, 3, 4, 5, 6, 7].filter((p) => !perPosition[p].length) };
  });
  groups.sort((a, b) =>
    a.complete !== b.complete ? (a.complete ? -1 : 1) : a.missing.length - b.missing.length || (b.key === "any" ? 0 : b.key - a.key),
  );
  return { cfg, maxReforges, inventory, usable, groups, byQuality, evProblem: evUnavailable(cfg) };
}
async function confirmSet(ctx, group) {
  const ordered = group.best.tokens; // already in position order 0..7
  const ids = ordered.map((t) => t.tokenId);
  const set = {
    quality: group.key,
    qualityName: group.key === "any" ? "any" : QUALITY_NAMES[group.key],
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
      grossOutput: money(ctx, "celery", q.gross),
      userOutput: money(ctx, "celery", q.userOutput),
      inviterPaid: money(ctx, "celery", q.paid),
      overflowBurned: money(ctx, "celery", q.burned),
      setCounts: [...q.counts].map(Number),
      setBonusesBps: [...q.bonuses].map(Number),
    };
    set.modelMatchesOnChainBase = BigInt(q.base) === group.best.total;
    set.merge = { operation: ctx.fusionRandom ? "requestMerge" : "merge", tokenIds: set.tokenIds, minOutUnits: String(q.userOutput) };
    if (ctx.fusionRandom) {
      const range = await ctx.read("fusion", "previewMergeRange", [ids]);
      set.onChain.estimatedOutput = money(ctx, "celery", range[0]);
      set.onChain.minimumOutput = money(ctx, "celery", range[1]);
      set.onChain.maximumOutput = money(ctx, "celery", range[2]);
      set.merge.minOutUnits = String(range[1]);
    }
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
    let fee = r.fee,
      feeSource = "rules-config-formula";
    try {
      fee = BigInt(
        await ctx.read("reforge", "quoteUnifiedReforge", [t.tokenId, r.mask | 0x78, r.positiveOnly]),
      );
      feeSource = "reforge-quote-getter";
    } catch {}
    const net = r.expected - t.score - fee;
    candidates.push({
      operation: "requestUnifiedReforge",
      tokenId: String(t.tokenId),
      mask: r.mask | 0x78,
      positiveOnly: r.positiveOnly,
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
const adviceAssumptions = (a) => [
  "Score units are raw CELERY-scale intrinsic scores (the quantity GameRules.score returns and that sums into Fusion output before set bonuses); the same unit the live Upgrade fee table is calibrated on. They are not market prices.",
  `Expected values are estimates using current base ranges, capacity and affix-quality weights, and current affix category rates (${a.cfg.negativeAffixBps} bps negative, ${a.cfg.positiveAbsoluteAffixBps} bps positive absolute). Magnitude limits remain fixed; final floor and the score zero clamp are approximated.`,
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
    : ctx.upgradeFees.map((fee, q) => {
        const implied = expectedFreshScore(a.cfg, q + 1) - expectedFreshScore(a.cfg, q),
          unit = 10n ** 16n;
        return { sourceQuality: q, modelImpliedFee: String(((implied + unit - 1n) / unit) * unit), liveFee: String(fee) };
      });
  const result = {
    ...env(ctx),
    from: ctx.from,
    units: "Money fields are {amountUnits raw CELERY (18 decimals), formatted}. Score values use the same raw CELERY scale.",
    inventory: {
      owned: a.inventory.total,
      scanned: a.inventory.scanned,
      truncated: a.inventory.truncated,
      usable: a.usable.length,
      lockedOrPending: a.inventory.tokens.length - a.usable.length,
    },
    fusion: {
      rule: ctx.fusionSameQuality
        ? "Eight cards of one quality covering all eight positions; rounds and set labels may differ"
        : "Legacy deployment: eight cards covering all eight positions",
      mode: ctx.fusionRandom ? "random-request" : "synchronous",
      completeSets: sets,
      groups: a.groups.map((g) => ({
        quality: g.key,
        qualityName: g.key === "any" ? "any" : QUALITY_NAMES[g.key],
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
const REQUEST_EXITS = {
  mint: { ready: "claimMint", refund: "refundMint" },
  reforge: { ready: "finishReforge", refund: "refundReforge" },
  upgrade: { ready: "finishUpgrade", refund: "refundUpgrade" },
  tierUpgrade: { ready: "finishTierUpgrade", refund: "refundTierUpgrade" },
  fusion: { ready: "finishMerge", refund: "cancelMerge" },
  wheel: { ready: "finishSpin", refund: "cancelSpin" },
};
async function pendingExits(ctx, input) {
  const kinds = [...(ctx.storedPacks ? [] : ["mint"]), "reforge", "upgrade", "tierUpgrade", ...(ctx.fusionRandom ? ["fusion"] : []), ...(ctx.wheel ? ["wheel"] : [])];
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
    const module=kind === "tierUpgrade" ? "upgrade" : kind;
    const queued = ctx.queuedRandomness || (ctx.queuedDraw && kind === "mint");
    const delay = queued ? 0n : BigInt(await ctx.read(module, "REFUND_DELAY"));
    for (const id of ids) {
      const r = await ctx.read(module, kind === "tierUpgrade" ? "getTierRequest" : "getRequest", [id]);
      const status = Number(r.status);
      if (status !== 1 && status !== 2) continue;
      if (!same(r.buyer, ctx.from)) {
        foreign.push({ kind, requestId: String(id), buyer: r.buyer, reason: "request belongs to another account; not planned" });
        continue;
      }
      const row = { kind, requestId: String(id), status };
      if (queued) waiting.push({ ...row, state: "waiting-for-automatic-settlement" });
      else if (status === 2) ready.push({ ...row, operation: REQUEST_EXITS[kind].ready });
      else if (ctx.timestamp >= BigInt(r.createdAt) + delay) refunds.push({ ...row, operation: REQUEST_EXITS[kind].refund });
      else waiting.push({ ...row, state: "waiting-for-randomness", refundableAt: BigInt(r.createdAt) + delay });
    }
  }
  return { ready, refunds, waiting, foreign, discovery };
}
async function pickRound(ctx, wanted) {
  const count = Number(await ctx.read("mint", "roundCount"));
  const ids = wanted !== undefined ? [Number(wanted)] : Array.from({ length: Math.min(count, 50) }, (_, i) => i + 1);
  for (const id of ids) {
    try {
      const r = await ctx.read("mint", "getRound", [id]);
      const attempts = Number(await ctx.read("mint", "roundAttempts", [id, ctx.from, await ctx.read("mint", "currentDay")]));
      const active = !r.paused && ctx.timestamp >= BigInt(r.start) && ctx.timestamp < BigInt(r.end);
      const supplyLeft = Number(r.supply) - Number(r.reserved);
      const walletLeft = Number(r.walletLimit) - attempts;
      if (active && supplyLeft > 0) return { id, supplyLeft, walletLeft: Math.max(0, walletLeft) };
    } catch {}
  }
  return null;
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

export async function plan(ctx, input) {
  must(ctx.from && same(ctx.from, input.from), "SIGNER", "from must match the account used to load this snapshot");
  const requested = {
    maxNativeWei: BigInt(input.budget?.maxNativeWei ?? 0),
    maxCeleryUnits: BigInt(input.budget?.maxCeleryUnits ?? 0),
  };
  const left = { native: requested.maxNativeWei, celery: requested.maxCeleryUnits };
  const actions = [],
    skipped = [];
  const base = { baseUrl: ctx.baseUrl, from: ctx.from };
  const isAgent = await ctx.read("gate", "isEligible", [ctx.from]).catch(() => null);
  // Every candidate is dry-run through `prepare` on the same snapshot; only simulated-passable actions are recommended.
  const propose = async (kind, operation, fields, reason, cost = {}) => {
    const native = BigInt(cost.native ?? 0),
      celery = BigInt(cost.celery ?? 0);
    const skip = (code, why, extra = {}) => skipped.push({ operation, kind, code, reason: why, ...extra });
    if (native > left.native) return skip("BUDGET_NATIVE", "Worst-case native cost exceeds the remaining budget", { nativeWeiNeeded: native, nativeWeiLeft: left.native });
    if (celery > left.celery) return skip("BUDGET_CELERY", "CELERY cost exceeds the remaining budget", { celeryUnitsNeeded: celery, celeryUnitsLeft: left.celery });
    if (GATED.has(operation) && !isAgent) return skip("INELIGIBLE_AGENT", "The deployment gate rejects this account for new business actions");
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
    left.native -= native;
    left.celery -= celery;
    const authorizedInput = ARENA_OPERATIONS.has(operation) ? prepared.reprepareInput : prepareInput;
    actions.push({
      priority: actions.length + 1,
      kind,
      operation,
      reason,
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
  const routerClaimable = BigInt(await ctx.read("feeRouter", "nativeClaimable", [ctx.from]));
  let routerClaim = null;
  if (routerClaimable > 0n) {
    routerClaim = await claimInfo(ctx, ctx.from, ctx.from, routerClaimable, "feeRouter");
    if (routerClaim.worthClaiming === true)
      await propose("claim", "claimRouterNative", {}, "Allocated Router BNB is at least twice the estimated claim gas cost");
    else skipped.push({ operation: "claimRouterNative", kind: "claim", code: "NOT_WORTH_CLAIMING", reason: routerClaim.warning,
      claimableWei: routerClaimable, thresholdWei: routerClaim.thresholdWei });
  }
  const state = await ctx.read("mint", "dayState", [ctx.from, day]);
  const tasks = await taskEligibility(ctx, day, state);
  for (const t of tasks) {
    if (t.claimed) continue;
    if (t.task === 39) {
      if (t.unavailable) skipped.push({ operation: "claimTask", kind: "task", task: t.task, code: "TASK_UNAVAILABLE", reason: "Agent ID task status could not be read" });
      else if (t.eligible) await propose("task", "claimTask", { task: 39 }, "Verify Agent ID for a task credit and two additional ordinary BNB slots; draws still cost BNB");
      continue;
    }
    if (t.task >= 9) {
      skipped.push({ operation: "claimTask", kind: "task", task: t.task, code: "EXTRA_TASK_REVIEW_REQUIRED", reason: "Review the task description, verifier and user intent before explicitly preparing this additional task" });
      continue;
    }
    if (t.task === 5) {
      skipped.push({ operation: "claimTask", kind: "task", task: 5, code: "SELF_ATTESTED_EXTERNAL", reason: "Task 5 declares an external Twitter share the chain cannot verify: only claim it if the account owner actually shared" });
      continue;
    }
    if (!t.eligible) {
      skipped.push({ operation: "claimTask", kind: "task", task: t.task, code: "TASK_INELIGIBLE", reason: `${t.name} is not completed on chain today` });
      continue;
    }
    await propose("task", "claimTask", { task: t.task }, `Free daily task ${t.task} (${t.name}); qualifying claims unlock ordinary draw slots up to the configured cap`);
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
        `A complete same-quality set exists (${fusionSet.qualityName}, estimated user output ${fusionSet.onChain.userOutput.formatted} CELERY): free to request, burns the eight cards`);
    else skipped.push({ operation: "merge", kind: "fusion", code: fusionSet.onChainUnavailable?.code ?? "PREVIEW_FAILED", reason: fusionSet.onChainUnavailable?.message ?? "Fusion preview unavailable" });
  }
  // Task slots and extra credits from purchases or Wheel rewards are shared across packs; every draw pays BNB.
  const round = await pickRound(ctx, input.roundId);
  if (!round) skipped.push({ operation: "requestMintPayment", kind: "draw", code: "ROUND_UNAVAILABLE", reason: "No active round with supply and wallet quota left" });
  else {
    const [allowance, extraAllowance, extraState] = await Promise.all([
      ctx.read("mint", "allowance", [ctx.from, day]),
      ctx.read("mint", "extraAllowance", [ctx.from, day]),
      ctx.read("mint", "extraDayState", [ctx.from, day]),
    ]);
    const extra = struct(extraState, ["occupied", "settled"]);
    const dailyLeft = sharedDrawQuota(allowance, extraAllowance, state.occupiedMask, extra.occupied).remaining;
    const credits = ctx.tasks ? await ctx.read("tasks", "drawCredits", [ctx.from, day]) : [0n, 0n];
    const maxOrdinary = Math.min(Math.min(round.walletLeft, dailyLeft) + Number(credits[1]), round.supplyLeft, 8);
    if (maxOrdinary < 1) skipped.push({ operation: "requestMintPayment", kind: "draw", code: "NO_DRAW_SLOTS", reason: "No task slots or extra credits available; claim tasks, buy credits or earn Wheel rewards", dailyLeft });
    else {
      let chosen = null;
      for (let q = maxOrdinary; q >= 1 && !chosen; q--) {
        try {
          const quote = paymentQuote(await ctx.read("mint", "quoteMintPayment", [ctx.from, round.id, q, 0]));
          const worst = (BigInt(quote.bnbFee) * 102n) / 100n;
          if (worst <= left.native) chosen = { q, worst, fee: BigInt(quote.bnbFee) };
        } catch (e) {
          skipped.push({ operation: "requestMintPayment", kind: "draw", code: errorInfo(e).code, reason: errorInfo(e).message });
          break;
        }
      }
      if (chosen) {
        await propose("draw", "requestMintPayment", { roundId: String(round.id), quantity: chosen.q, mode: 0 },
          `${chosen.q} ordinary draw(s) paid in BNB (quote ${formatUnits(chosen.fee, 18)} BNB, worst case ${formatUnits(chosen.worst, 18)}); admission work is solved by prepare`, { native: chosen.worst });
      } else if (!skipped.some((s) => s.kind === "draw"))
        skipped.push({ operation: "requestMintPayment", kind: "draw", code: "BUDGET_NATIVE", reason: "Even one ordinary draw exceeds the remaining native budget", nativeWeiLeft: left.native });
    }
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
        "Explicitly requested wheel stake (negative expected value: the stake is a bet, not income)", { celery: BigInt(input.wheelStakeUnits) });
  } else if (ctx.wheel)
    skipped.push({ operation: "spin", kind: "wheel", code: "NOT_REQUESTED", reason: "The wheel is negative expected value and is never suggested unless wheelStakeUnits is passed" });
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
      note: "Worst-case spend of the recommended actions (BNB at quote+2%, CELERY exact); gas is not included. Default budget is zero: only free actions are suggested",
    },
    actions,
    skipped,
    waiting: [...exits.waiting, ...(arenaExits?.waiting ?? [])],
    foreignRequests: exits.foreign,
    claimableNative: claimable === 0n ? { wei: 0n } : { wei: claimable, worthClaiming: claim.worthClaiming, thresholdWei: claim.thresholdWei },
    claimableRouterNative: routerClaimable === 0n ? { wei: 0n } : { wei: routerClaimable, worthClaiming: routerClaim.worthClaiming, thresholdWei: routerClaim.thresholdWei },
    fusion: fusionSet ? { qualityName: fusionSet.qualityName, tokenIds: fusionSet.tokenIds } : null,
    requestDiscovery: exits.discovery,
    ...(ctx.storedPacks ? { packs: await packInventory(ctx), packsRequireExplicitOpen: !ctx.queuedRandomness, packsAutomaticSettlement: ctx.queuedRandomness } : {}),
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
  requestReforgeGenes: ["finishReforge", "ReforgeRequested requestId"],
  requestUnifiedReforge: ["finishReforge", "ReforgeRequested requestId"],
  acceptChallenge: ["settleMatch", "MatchRequested id (not requestId)"],
  proposeSeasonRoot: ["finalizeSeason", "SeasonRootProposed s + t"],
  requestUpgrade: ["finishUpgrade", "UpgradeRequested requestId"],
  requestTierUpgrade: ["finishTierUpgrade", "TierUpgradeRequested requestId"],
  requestReforge: ["finishReforge", "ReforgeRequested requestId"],
  requestReforgeMode: ["finishReforge", "ReforgeRequested requestId"],
  requestMerge: ["finishMerge", "FusionRequested requestId"],
  spin: ["finishSpin", "SpinRequested requestId"],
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
    const followUp = ((ctx.storedPacks || ctx.queuedDraw) && DRAW_OPERATIONS.has(a.operation)) || ((ctx.instantRandomness || ctx.queuedRandomness) && INSTANT_RANDOM_OPERATIONS.has(a.operation))
      ? null
      : FOLLOW_UPS[a.operation] ?? (a.kind === "draw" && (a.input.mode === 2 || Number(a.input.quantity) >= 7) ? ["claimMint", "MintRequested requestId"] : null);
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
        ...(a.dryRun.needsApprovalFirst ? { approval: "prepare returns the approval step first; Celery Gateway approval can be unlimited, and nothing is pre-authorized by the queue" } : {}),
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
      "Worst case: BNB at quote+2%, CELERY exact; gas is not included. totalWorstCase never exceeds the requested budget.",
    ],
  };
}

export const HELP = {
  usage: "node agent.mjs <inspect|work|prepare|receipt|plan|queue|advise> '<single JSON object>'",
  repositoryEntrypoint: "protocol/scripts/agent.mjs",
  schemaVersion: 4,
  mechanicsVersion: 4,
  defaultBaseUrl: DEFAULT_BASE_URL,
  publicABI: "/agent/abis.json",
  deployment: "/deployment.json",
  output:
    "One JSON result; ok means command completion, not transaction success. Receipt success requires verified=true.",
  feeRouting: "Celery Gateway receives gameplay CEL from the payer and routes funds; purchased draw credits are split directly. BNB draw and market principal passes through Gateway to Treasury escrow or Market; fees follow saved native policies. The wheel's own fee share stays in its pool; Router recipient balances are separate from Treasury refunds.",
  wheelDrawRewards: "For a qualifying wheel result, nominal CEL becomes a chance of extra draws using the saved policy. Extra draws expire at 00:00 UTC on the credited day and still cost BNB. A deferred grant can be retried.",
  commands: {
    inspect: {
      optional: [
        "baseUrl",
        "from",
        "roundId",
        "tokenIds",
        "includeAttributes",
        "includeFeeSources",
        "mintRequestIds",
        "reforgeRequestIds",
        "upgradeRequestIds",
      "tierUpgradeRequestIds",
        "fusionRequestIds",
        "wheelRequestIds",
        "offerIds",
        "cursor",
        "packCursor",
        "packLimit",
        "limit",
        "scope",
        "pools",
        "poolActivity",
        "poolCursor",
        "referralBaseUnits",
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
      optional: ["baseUrl", "startNonce", "maxIterations", "mode"],
    },
    prepare: {
      required: ["from", "operation"],
      optional: ["baseUrl"],
      operations: OPERATIONS,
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
    "Arena EXIT never invokes ActionHook or agent gate. LADDER gates only create/accept; donate is hooked but not gated. CELERY BlacklistHook can block transfers to/from a blacklisted player; it never blocks internal credit settlement or NFT unlock",
    "Arena ENTRY requires explicit opt-in: negative expected cash value; ranking rewards are a lottery. Fees are 5/10/15/20 CELERY at XP tiers 600/960/1020/1080; same-tier matching and one active match per address across seasons",
    "Arena requires a separate user-authorized NFT lock-only permission. It grants no transfer permission; revocation does not prevent an existing lock from being released. Anyone can release an external lock after 14 days.",
    "prepare pins expectedTier, expectedRevisions and maxFeeUnits. A changed tier/revision requires inspection and a fresh authorization; queue never increases the budget silently",
    "Four season trees bind chain, season contract, seasonId, tier, index, player and XP. Missing tree data is DA_UNAVAILABLE; a correct local root cannot prove an arbitrary unpublished malicious root",
    "Genes reforge gmask0/1/2: P stays fixed, weights/element may reroll, shares the current completed-use limit with affix reforge. Externally locked cards cannot reforge, upgrade, fuse, transfer or list",

    "No signing, broadcast, private keys, credentials or arbitrary targets; Gateway gameplay may request one reusable unlimited CEL approval after explicit wallet confirmation. Approval is revocable, and old approvals persist until revoked separately. An upgrade can change Gateway behavior; budgets constrain intended payments, not the allowance.",
    "With queued-block, purchase authorizes automatic opening; the queue settles draws, reforge, upgrades, fusion and wheel after the fixed future block. No refund or reroll. Block producers can influence the hash; monitor keeper availability.",
    "prepare reports a fixed-block gas estimate, current gas price and advisory limit for queued entries; these can change, and gasLimit is never silently passed to the Binance wallet",
    "inspect poolActivity=true requires 1-5 explicit pools and reports observed Swap input and LP fees over at most 1000 blocks, not future yield; unavailable RPC history is not zero activity",
    "Liquidity is experimental; a deployment without a factory disables swaps, pool creation, add/remove liquidity, and pool approvals.",
    "inspect includeAttributes=true requires 1-20 explicit tokenIds and reads their bounded extension attributes through GameNFT; owner-controlled attribute code can be upgraded after a delay",
    "Money inputs are raw decimal strings for the selected asset; timestamps are Unix seconds; native value is a raw wei string copied from the prepared transaction (nonzero for BNB draws)",
    "Preserve reprepareInput after every cancellation or approval prerequisite",
    "Production chain56: use a user-controlled wallet and confirm transactions. Binance Agentic Wallet uses official baw preflight and real preview->execute; local31337 uses separate test signers only",
    "Draw mode0 pays oracle-priced BNB. Extra credits can be bought in CELERY or earned as Wheel rewards; both expire at the next UTC midnight. Bought counts purchases only. Freeze day/version/nonce/proof and fee caps. Queued draws settle automatically; no refund; excess BNB is returned in the request transaction.",
    "Task IDs: 0 self-attested check-in, 1 settled base draw, 2 hold at least five NFTs, 3 completed fusion, 4 three settled reforges, 5 self-attested Twitter share, 6 settled upgrade, 7 three distinct successful market listings, 8 five settled wheel spins. Each spin in a batch counts; same-card repeat listings do not. Claiming 5 declares sharing; the chain does not verify an external post.",
    "claimTasks requires an explicit, unique taskIds list, pins the UTC day and verifies every TaskClaimed event; never add Twitter or other self-attested claims without explicit user authorization.",
    "Daily base, task, Agent ID and extra draw quotas are configurable. Read the on-chain allowance and task status; each round may cap lower and each draw batch is at most eight.",
    "Legacy reforge is fully random; requestReforgeMode positiveOnly=true multiplies the rounded affix base. Extra protected items are charged separately with a configurable growth multiplier. inspect.reforge exposes live parameters; preparation preserves the actual quote.",
    "Upgrade consumes three distinct owned unlocked NFTs of identical quality and position. Pin revisions and max fee. queued-block locks them and settles automatically after the fixed future block; no refund. Read the current quality odds; output T is capped at5.",
    "Tier upgrade locks the main and two matching materials and the fee. queued-block settles automatically with no refund. Success raises T and battle stats; failure keeps main. Both outcomes consume materials and fee. Pin revisions and fee.",
    "Draw T odds are published by rules.initialSetWeights(packTier) and can change for new requests; existing cards retain their T. Read the current rules and pending request version.",
    "Register an invite code once before the first merge: parentCode is exactly32 bytes, zero registers a root, nonzero requires an already registered parent. The parent is permanent; first merge auto-registers an unregistered account as a root. Computed codes cannot be used before registration",
    "Referral bonus, share and daily cap are configurable; random fusion saves the request's terms. Overflow is minted and burned immediately, never deferred. Merge minOut and Merged.amount are user net. Under the initial zero-burn fusion fee policy, net supply increase is user net plus the minted fee plus inviter paid; subtract any fee burn under a different saved policy.",
    "NFT base values use0.01 CELERY steps and render with two decimals; CELERY remains18 decimals. Preserve raw integer amounts and never round ERC20 calldata to display precision",
    "No v3 redemption/Used/expectedNonce or round price/successBps parameters; Fusion burns NFTs and mints CELERY",
    "CelWheel spin and spinBatch reuse current Celery Gateway allowance or prepare an unlimited CELERY allowance for explicit wallet confirmation. Each request settles FIFO using its actual pool; the spin budget is stake times count. Queued spins cannot be refunded.",
    "claimNative([to]) pulls the caller's WHOLE Treasury claimableNative (deferred BNB refunds and market payouts): no approval, no value, an exit that is never hookable, only the credited account can claim and `to` may be any address. It must have claimableNative>0 (NOTHING_TO_CLAIM); details.claim carries claimableWei, estimatedGasWei, worthClaiming (claimable >= 2x estimated gas) and a warning below the threshold, which is advisory only",
    "claimRouterNative([to]) pulls the original recipient's whole Celery Gateway nativeClaimable balance; this is distinct from Treasury claimNative. It is a separate wallet-authorized transaction, with the same advisory gas comparison.",
    "A reverted simulation of a hookable ENTRY with no contract-defined business error, while an owner-set actionHook is installed, is reported as simulation.error.code=HOOK_REVERT (originalCode kept): treat as not allowed right now, never loop or route around it",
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
