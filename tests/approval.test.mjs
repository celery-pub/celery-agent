import test from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, parseAbi, zeroAddress } from "viem";
import { prepare, receipt, validateInput } from "../protocol/scripts/agent.mjs";

// Synthetic state only: no RPC URL, signer, wallet or network connection.
const address = (n) => `0x${n.toString(16).padStart(40, "0")}`;
const wallet = address(1), celery = address(2), gateway = address(3), mint = address(4), tasks = address(5);
const unlimited = (1n << 256n) - 1n;
const abis = {
  celery: parseAbi(["function approve(address spender, uint256 amount) returns (bool)", "event Approval(address indexed owner, address indexed spender, uint256 value)"]),
  mint: parseAbi(["function buyDrawCredits(uint256 quantity, uint64 expectedDay, uint256 maxCelery)"]),
};

function fixture() {
  const state = { allowance: 0n, quote: 100n, approvalResult: true };
  const ctx = {
    from: wallet, chainId: 56, tasks, addresses: { celery, gateway, mint, tasks }, abis,
    blockNumber: 42n, blockHash: `0x${"ab".repeat(32)}`, timestamp: 100n, upgradeFees: [],
    tokens: { celery: { address: celery, symbol: "CEL", decimals: 18 }, bnb: { address: zeroAddress, symbol: "BNB", decimals: 18 } },
    client: {
      simulateContract: async ({ functionName }) => ({ result: functionName === "approve" ? state.approvalResult : true }),
      estimateGas: async () => 100000n,
      getGasPrice: async () => 1n,
      getBalance: async () => 10n ** 18n,
    },
    read: async (key, fn) => {
      if (key === "celery" && fn === "allowance") return state.allowance;
      if (key === "celery" && fn === "balanceOf") return 10n ** 21n;
      if (["mint", "gateway"].includes(key) && fn === "paused") return false;
      if (key === "mint" && fn === "currentDay") return 1n;
      if (key === "tasks" && fn === "quoteDrawCredits") return state.quote;
      if (key === "tasks" && fn === "drawCredits") return [0n, 0n];
      if (key === "gateway" && fn === "currentFeePolicy") return [1n, 0n, 0n];
      throw Error(`Unexpected read: ${key}.${fn}`);
    },
  };
  const plan = (operation, fields = {}) => prepare(ctx, validateInput("prepare", { from: wallet, operation, ...fields }));
  return { ctx, state, plan };
}
const approval = (amountUnits) => ({ asset: "celery", spender: "gateway", amountUnits: String(amountUnits) });

test("explicit finite approval targets CELERY and the Gateway with the chosen raw amount", async () => {
  const { plan } = fixture();
  const result = await plan("approveToken", approval(100));
  assert.equal(result.status, "prepared");
  assert.equal(result.steps[0].transaction.to, celery);
  const decoded = decodeFunctionData({ abi: abis.celery, data: result.steps[0].transaction.data });
  assert.equal(decoded.functionName, "approve");
  assert.deepEqual(decoded.args, [gateway, 100n]);
  assert.equal(result.steps[0].transaction.value, "0");
  assert.throws(() => validateInput("prepare", { from: wallet, operation: "approveToken", ...approval(unlimited) }), /Unlimited approval is unsupported/);
});

test("a nonzero allowance is reset first and the new amount requires a fresh preparation", async () => {
  const { ctx, state, plan } = fixture();
  state.allowance = 50n;
  const first = await plan("approveToken", approval(100));
  assert.deepEqual(first.steps.map((step) => step.args[1]), [0n, 100n]);
  assert.equal(first.steps[0].actionable, true);
  assert.equal(first.steps[1].actionable, false);
  assert.equal(first.steps[1].simulation.status, "deferred-until-prerequisites");
  state.allowance = 0n; // Model a verified reset; no transaction is sent by this test.
  const second = await prepare(ctx, first.reprepareInput);
  assert.deepEqual(second.steps.map((step) => step.args[1]), [100n]);
  assert.equal(second.steps[0].actionable, true);
  state.allowance = 100n; // Model a verified exact approval.
  assert.equal((await prepare(ctx, first.reprepareInput)).status, "already-satisfied");
});

test("revocation prepares zero, and a later shortfall requests a finite payment-sized approval", async () => {
  const { state, plan } = fixture();
  state.allowance = unlimited;
  const revoke = await plan("approveToken", approval(0));
  assert.deepEqual(revoke.steps[0].args, [gateway, 0n]);
  state.allowance = 0n; // Model a verified revocation.
  const drawCredits = await plan("buyDrawCredits", { creditQuantity: "1" });
  assert.equal(drawCredits.status, "approval-required");
  assert.equal(drawCredits.steps[0].role, "exact-approval");
  assert.deepEqual(drawCredits.steps[0].args, [gateway, 100n]);
  assert.equal(drawCredits.steps[1].actionable, false);
});

test("a false ERC20 approval result blocks every step", async () => {
  const { state, plan } = fixture();
  state.allowance = 50n;
  state.approvalResult = false;
  const result = await plan("approveToken", approval(100));
  assert.equal(result.status, "blocked");
  assert.equal(result.steps[0].simulation.error.code, "APPROVAL_FAILED");
  assert.ok(result.steps.every((step) => !step.actionable));
});

test("receipt verification rejects reverted approvals and mismatched approval events", async () => {
  const { ctx, plan } = fixture();
  const step = (await plan("approveToken", approval(100))).steps[0];
  ctx.addresses.random = address(6);
  ctx.addresses.settlementQueue = address(7);
  const hash = `0x${"cd".repeat(32)}`;
  const event = (spender) => ({ address: celery, logIndex: 0,
    topics: encodeEventTopics({ abi: abis.celery, eventName: "Approval", args: { owner: wallet, spender } }),
    data: encodeAbiParameters([{ type: "uint256" }], [100n]) });
  const record = { status: "success", blockNumber: 42n, blockHash: ctx.blockHash, gasUsed: 100000n, logs: [event(gateway)] };
  ctx.client.getTransactionReceipt = async () => record;
  ctx.client.getTransaction = async () => ({ from: wallet, to: celery, input: step.transaction.data, value: 0n });
  ctx.client.getBlock = async () => ({ hash: ctx.blockHash, timestamp: ctx.timestamp });
  const request = { hash, confirmations: 1, expected: step.transaction };
  assert.equal((await receipt(ctx, request)).verified, true);
  record.status = "reverted";
  assert.equal((await receipt(ctx, request)).verified, false);
  record.status = "success";
  record.logs = [event(address(8))];
  assert.equal((await receipt(ctx, request)).verified, false);
});

test("a higher quote exceeds the prior cap and a fresh plan requests only the new amount", async () => {
  const { ctx, state, plan } = fixture();
  const prior = await plan("buyDrawCredits", { creditQuantity: "1" });
  assert.deepEqual(prior.steps[0].args, [gateway, 100n]);
  state.quote = 150n;
  await assert.rejects(prepare(ctx, prior.reprepareInput), (error) => error.code === "FEE_EXCEEDED");
  const fresh = await plan("buyDrawCredits", { creditQuantity: "1" });
  assert.deepEqual(fresh.steps[0].args, [gateway, 150n]);
  assert.equal(fresh.steps[1].actionable, false);
});

test("an existing unlimited grant is reused and is not silently revoked", async () => {
  const { state, plan } = fixture();
  state.allowance = unlimited;
  const result = await plan("buyDrawCredits", { creditQuantity: "1" });
  assert.equal(result.status, "prepared");
  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].method, "buyDrawCredits");
  assert.equal(result.details.payments[0].allowanceUnits, unlimited);
});
