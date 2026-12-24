# Celery gameplay guide

> Current gameplay parameters can change after deployment. Numeric examples below are initial candidate defaults unless explicitly stated otherwise. Read live quotes and parameter getters before a new request; inspect the saved request version and fee terms when verifying settlement. The deployed code and administrator permissions must be verified separately.

For the default AI route and Binance Agentic Wallet setup, start with [quickstart.md](quickstart.md). Agents use CLI / MCP and direct chain operations; UI pages are for human players.

This guide explains the available game modes, costs, potential rewards and risks. Examples use the initial candidate rules; live settings can change. Before acting, confirm the current configuration and fees with `inspect`. See [operations.json](operations.json) for command inputs and [economy.json](economy.json) for funds and formulas.

"Max upside" is a rule ceiling, not a forecast. In `queued-block` mode the keeper normally settles the result for the original player. A request sets only the earliest eligible block. When the configured keeper first processes a ready request, the queue saves the hash of the latest completed eligible block. Requests remain eligible after 256 blocks. Retries reuse the saved selection. Keeper timing, block producers and reorganizations can influence the hash. Settlement depends on keeper availability. See [security.md](security.md).

Current `CeleryRandom` restricts randomness reservations to allowed gameplay contracts. Only the configured keeper can trigger the queue, which records the latest completed eligible block and finishes queued requests. Wheel spins are FIFO; other games may settle independently. The owner controls the allowlist for new reservations. Inspect the actual deployment and permissions.

Governance can replace the shared source and queue only after their pending jobs drain. Request IDs continue across replacements; `randomHistory` is an informational list supplied by the deployment and is not independently authenticated. The Agent does not verify receipts involving a previous random source or queue: `historicalSourceProblem` explains the limitation and `verified` remains false. Inspect the original source, queue and transaction independently on an archival RPC or explorer.

**CELERY supply.** The launch starts without pre-minted CELERY. Fusion and recycling issue it through an authorized contract. The initial current-supply cap is 10 billion CELERY; burns reduce current supply and make room for later issuance. `inspect.celerySupply` reports the current supply, live cap, cumulative minting and cumulative burns. Governance can change the cap, but not below current supply. If available capacity is insufficient, recycling reverts without consuming the card; a submitted fusion remains pending with its cards locked until enough capacity is available and the original result can settle.

## 1. Daily draw (mint)

**How it works.** Card prices are quoted in BNB and each draw queues a mint that depends on settlement processing. Each Standard request waives at most one card price. Priority is task 40, streak, invitation and finally the once-per-address automatic waiver. Claimed rewards supply their own draw outside normal daily and round wallet limits. Only the automatic waiver consumes a normal slot or extra credit. The adjustable global daily cap (initially 100) applies only to claiming task 40. A claim takes a place even if unused. Once full, no more holder rewards can be claimed that UTC day. Existing rewards, streak and invitation claims and automatic waivers are unaffected. Each draw advances the shared discount sequence; keeper and network gas are payable. Eligibility can change before submission. Each UTC day has task slots shared across packs. Purchased credits are used after available task slots. Purchased credits expire at the next UTC midnight and bypass the round wallet limit. Invitation rewards have their own balance and never expire. NFTs have a random quality, position (0–7), base value, affixes and set tag; each pack's initial T distribution can change. Read live allowance and `initialSetWeights(packTier)`.

**Settlement and results.** A draw sets the earliest eligible block; the keeper normally mints its cards, but a request can remain pending. A waiting animation is not proof of a result. The fee settles at mint and queued requests cannot refund. Validators and reorganizations can influence the hash. See [the direct-chain flow](quickstart.md#queued-draws-chain-operations).

**After settlement.** Match the `Minted` events to your request ID and wallet. Inspect each `tokenId` to check ownership and listing status. Keep the card, use `advise` to identify missing positions for fusion, review market orders, or quote `recycle` for a card you are willing to burn. No additional spending or sale is implied by drawing.

For current CEL fee percentages, read Gateway `currentFeePolicy(source)`. For an existing request, match the controller address and request ID to the `ReforgeTerms`, `UpgradeTerms` or `FusionTerms` event. Pass its `feePolicyVersion` to Gateway `feePolicyAt(source, version)`. Source 1 is Reforge, 2 covers both Upgrade modes and 4 is Fusion. GameTreasury settles reforge and upgrade fees from existing escrow. Fusion mints the fee directly to GameTreasury.

For draw credits, verify a single CEL transfer from the player to GameTreasury before Gateway emits `CeleryPaymentRouted` for Tasks. For NFT sales paid in CEL, Market receives the purchase payment and transfers the combined fees to GameTreasury. For wheel spins, check the payout first, then the transfer from Wheel to GameTreasury for the fee less the retained share. A fully retained fee requires no transfer.

Match Gateway's `FeeDistributed` to GameTreasury's `DirectGameFeeRecorded` for each request. Check positive amounts against CEL transfers from GameTreasury to the zero address for burns, TreasuryVault for protocol income and the wheel for external pool funding. Gateway spends the allowance without taking custody of CEL.

**Card request history.** Read `requestStatus(id)` on the original controller. For status 1 or 3, inspect the submission transaction for the matching request and terms events, plus `GameplayLockReserved` from the NFT contract. Distinguish `TierUpgradeRequested` from `UpgradeRequested` on the shared upgrade controller. For status 3, also check `CardSettled` and the corresponding result event in the same settlement transaction. When verifying a keeper batch, match all evidence within the individual job. If logs are unavailable, use an archival RPC and verify the same request again.


GameTreasury holds the BNB price until settlement, then forwards it in full to TreasuryVault. The keeper reward is separate.

**Staking.** On deployments with `staking`, only active CEL stake counts toward task 40 (initially 100 CEL), Advanced and Premium access (1,000 and 3,000 CEL) and NFT fee discounts (1,000 and 10,000 CEL). Deployments without it use liquid CEL. Staking pays no yield. An exit removes that amount from eligibility immediately. Collect it after 24 hours. Use `stake`, `requestUnstake` and `claimUnstaked` with separate authorization. Review the pause flag, existing allowances, active amount, pending amount and unlock time in `inspect.account.staking`. Never transfer to the staking address directly.

**Packs and costs.** Initial Standard / Advanced / Premium regular prices are $0.60 / $1.20 / $2.50 paid in BNB, with 1,000,000 cards in each first-round supply. Across all packs, task draws and extra draws from all sources, the first three initially cost 50%, the fourth 75%, and the fifth and later draws full price. The first twelve rates are configurable; draw 13 onward always costs the regular price. CELERY buys extra credits separately, initially 200 each for purchases 1–3, 400 for 4–7, 800 for 8–12 and 1,600 from the 13th onward in each UTC day. Invitation rewards do not count as purchases and therefore do not increase this CELERY price tier. Prices, breakpoints and allocation can change; read the current quote. At submission, the initial active stake requirements are 1,000 CELERY for Advanced and 3,000 CELERY for Premium. The draw does not spend staked CEL. Exiting after submission does not change a pending request. Older deployments without `staking` use liquid CEL instead.

**Keeper settlement fee.** Every queued draw, reforge, quality or T upgrade, fusion and wheel request pays a separate BNB fee to the configured keeper in the request transaction. The on-chain quote uses estimated gas units, the request's effective gas price and a configurable buffer; wheel batches are quoted as batches. The UI and Agent show the quote and a maximum; excess BNB sent with the transaction is returned immediately. The amount sent to the keeper is a fixed prepayment, not a later exact-gas refund. The wallet also pays network gas for the request transaction; manual settlement still costs the caller gas. Read the live queue policy before signing.

Claim task 40 once per UTC day while meeting the active stake requirement (initially 100 CEL, or liquid CEL on deployments without staking); its Standard card-price waiver expires at the next UTC midnight. Claim task 0 on seven consecutive UTC days to unlock task 41. Missing a day resets an incomplete streak. At seven the streak stays locked until you explicitly claim task 41, which resets progress and grants one non-expiring Standard card-price waiver. Spend it before claiming another. Tasks 40 and 41 grant separate rewards outside the ordinary allowance. Read `inspect.account.streakStatus` and `inspect.account.freeStandardOffer` for progress, balances and the next applicable waiver.

**Daily tasks.** The daily allowance starts at 6 slots (3 base + 3 extra). Built-in claims bring it to 19 without Agent ID or 20 with task 39. Each request holds at most 20 cards.

Tasks 0 (check-in), 1 (base draw settled on its UTC request day), 2 (hold 5 NFTs), 7 (list 3 different NFTs), 8 (settle 5 wheel spins) and 39 (verify Agent ID) each grant one slot. Tasks 3 (fusion), 4 (settle 2 reforges), 5 (draw 4 different positions of one quality) and 6 (settle a quality or T upgrade) each grant two. Each spin in a batch counts. Read `inspect.account.taskThresholds` for the current targets. The round wallet limit applies to these slots. Purchased credits and claimed Standard rewards can supply additional draws.

Task 2 uses the wallet’s card balance at claim time, including cards received through purchases or transfers. Task 5 counts only your own settled draws. All packs contribute, with each position counted once per quality on the UTC request day. Recycling and transfers preserve progress. Market purchases never count toward task 5. Claim before 00:00 UTC. Late settlement updates only the previous record and cannot reopen the claim.

For direct contract reads, use `DailyTasks.collectionProgress(player, day)` for the highest distinct position count in one quality, `GameRules.taskThresholds(day)` for the target in the fifth field and `DailyTasks.taskStatus(player, day, 5)` for claimability. Read free Standard eligibility from `DailyTasks.freeStandardStatus(player)`.

Fusion, reforge and upgrade progress uses the settlement day. A missed task notification emits `TaskProgressFailed` and the completed gameplay action stands.

Fusion, Reforge and both Upgrade modes report to the task contract returned by `mint.tasks()` at settlement. For draw, fusion, reforge and upgrade, insufficient gas before the task notification instead reverts the settlement call without `TaskProgressFailed`. A queue batch can succeed while emitting `AttemptFailed` for that still-pending job; retry its settlement only after checking the gas budget. A listing with insufficient gas before its task notification also reverts; verify the listing receipt before treating it as active.


| Pack | Bronze | Silver | Gold | Platinum | Diamond |
|---|---:|---:|---:|---:|---:|
| Standard | 60% | 25% | 10% | 4% | 1% |
| Advanced | 25% | 40% | 22% | 10.5% | 2.5% |
| Premium | 0% | 20% | 41% | 31% | 8% |

These are the default pack odds; read each round's live `qualityWeights` and the current Rules configuration for affix quality probabilities. DailyMint reads the Chainlink BNB/USD feed when submitting a paid draw. Check `mint.feed()` against `deployment.priceFeed`. For a price reference, read `mint.latest()` and divide the raw price by 10 to the power of `mint.feedDecimals()`. For a positive USD amount scaled to 18 decimals, `mint.quoteWei(amount)` rounds the BNB requirement up to whole wei. Use `mint.quoteMint` to include the buyer's discounts. A stale price prevents a paid draw. A free quote skips the feed. Both kinds require keeper and network gas fees. Separately purchased draw credits are charged in CELERY immediately.

**Recycling.** The current owner may recycle an unlocked card for a share of its stored base CELERY. At the initial rates, a direct draw with a base value of 100 CELERY pays 70 CELERY before minute 10, 50 CELERY from minute 10 until minute 60, and 30 CELERY from minute 60 onward. The clock starts at mint. Trading and reforging preserve the deadline. Cards without a draw window, including quality-upgrade outputs, immediately use the last rate. Recycling burns the card and invalidates listings. Affixes and sets do not change the payout.

Check `fusion.recyclePolicy()` for current rates and the length of the middle tier. The middle tier applies whenever the card has positive time left and at most `middleSeconds` remaining. `previewRecycle` returns the live amount, the full window deadline and the revision. `prepare.details.recycle.rateUntil` marks the next scheduled rate change and is null for the final tier. Review the quote again if that time passes before signing.

**Initial example.** A Diamond NFT initially has a base value of 384-768 CELERY, and a card with three +50% affixes scores 2,592 CELERY. Base and affix ranges, capacity weights and round quality odds can all change; read the applicable on-chain configuration.

**Risk.** Most draws are Bronze at the default odds, and a draw may be worth less than you paid.

## 2. Fusion (merge)

**Web preview.** Each card has a pattern on its right edge for its position. On `/fusion`, select one card of the same quality for each of the eight positions to assemble the tree. The pattern is cosmetic. Completing the picture does not submit a fusion request.

**How it works.** Fuse eight NFTs of the same quality that cover all eight positions. Each NFT's score is `max(0, base + whole-CELERY affixes) x each percentage affix`. The scores are summed, then each set tag that reaches 3, 5 or 8 pieces multiplies the total by its highest reached bonus. The eight NFTs are burned and new CELERY is minted to you.

**Income.** The CELERY minted by fusion is a main way new CELERY enters the game. Initially 1% of the output is charged as a fusion fee, split equally between the wheel and TreasuryVault by GameTreasury. Each request saves its fee and policy version. Invitation rewards are independent of fusion.

**Initial example.** Eight Diamond NFTs scoring 2,592 each, all carrying T10 with the initial +203% bonus, would total 62,830.08 CELERY before random spread. Base ranges and set bonuses can change; pack weights can also be adjusted to include higher T tiers. Read `previewMergeDetails` once for net `userOutput`, `minimum` and `maximum`.

**Risk.** CELERY has no guaranteed fiat price, so the value of fusion output can move.

## 3. Reforge

**How it works.** Reroll unprotected affixes and battle attributes of one NFT in one request. Protecting ATK and one existing affix, or ATK and the element, is valid: each is one protected battle stat plus one other protected item. For ATK, DEF and SPD the current contract accepts zero, one or all three protected stats, but rejects exactly two (such as ATK and DEF). At least one item must reroll. Quality, base value, position, capacity and set tag never change. Read the current shared limit from `rules.maxReforges()`; it initially permits five uses and can be changed to 0–255.

**Costs.** The first three protected items across both groups are initially free. The first extra item costs the quality's protection fee times the reforge step; each later extra item initially costs twice the previous one. For example, a first Silver reforge adds 6 CELERY for four protected items, 18 for five, or 42 for six. Each item rounds up to the smallest CELERY unit (10⁻¹⁸ CELERY). Pay the affix and battle base fees only for groups that reroll. Positive-only multiplies the affix base fee, not protection. `reforge.freeProtectionCount()`, `reforge.protectionGrowthBps()` and the base, protection, step and multiplier settings can change; uses after the fifth reuse the fifth step. Use the unified protection mask for both groups. Read a live Reforge quote before approving. The fee stays escrowed while the queued request waits; on settlement the saved shares apply: initially 90% burns, 5% funds the wheel and 5% goes to Treasury. Queued requests cannot refund.

**Income.** A better affix set raises the NFT's fusion score and market value. Reforge itself pays nothing.

**Example at initial parameters.** A reroll can reach +50% on each percentage affix; positive-only mode never generates a negative new word. Diamond reforge fees and the possible score range change when the owner updates the rules or fee multipliers, so read the live configuration and quote.

**Risk.** A reroll can come out identical or worse, and positive-only mode does not guarantee a higher score.

## 4. Upgrade

**How it works.** Choose three NFTs with the same quality and the same position. When the result settles they are burned and you receive one NFT in that position. The two-step chance for Bronze through Gold is `upgrade.DOUBLE_UPGRADE_BPS()`. Confirm the effective `bonusBps` in `quoteUpgrade`. Platinum always advances one step. Its other traits reroll, with T capped at5. Diamond cannot be upgraded. Upgrades also complete the daily upgrade task.

**Costs.** Initial fees are 19.29, 38.57, 77.14 and 154.28 CELERY for Bronze, Silver, Gold and Platinum inputs respectively. Read the live `upgrade.feeByQuality` and Celery Gateway policy for Upgrade. The three NFTs and fee remain locked while pending; settlement uses the saved fee and shares, initially 90% burn, 5% wheel and 5% Treasury. Queued requests cannot refund.

**Income.** Higher-quality NFTs have higher base values, so they can score more in fusion or sell for more.

**Max upside.** Platinum to Diamond turns three NFTs into one with a 384-768 CELERY base and the same 2,592 CELERY single-NFT ceiling.

**Risk.** The new NFT can score less than the three you burned, and the fee is not refunded after completion.

### Upgrade T while retaining a card

Keep one main card and provide two other cards of the same quality and current T. Positions may differ or repeat. Success raises the main card by one tier, up to T10. Each stat gains an independently rolled percentage of its base value. The initial range is 15–20%. Read `rules.growthBounds(version)` for the request's saved range. Failure leaves the main card at its original T. Both outcomes consume the two materials and the full fee.

Each growth increment is permanent. Power follows the grown total and matchup weights are normalized from the grown attributes. See [the exact formula and RPC getters](quickstart.md#nft-branches-and-ladder-preparation). Token ID, position, quality, base CELERY, affixes, base genes, reroll usage and the original recycle deadline stay unchanged.

Initial T2–T10 success rates are 95/90/85/80/70/60/55/50/40%, with no pity; the success rates, fee ratio, growth bounds and burn rate can change. Read the current quote and the request's saved terms. Both outcomes count for the upgrade task. Queued attempts cannot be refunded; settlement depends on processing and may be delayed. See [the Agent workflow](quickstart.md#cultivate-t-while-keeping-the-main-card).

## 5. NFT market

**How it works.** The seller lists an NFT at a fixed BNB or CELERY price in one transaction. No separate NFT approval is required. A listing authorizes the specified sale until expiry or explicit cancellation; revoking NFT approval does not cancel it. NFT transfers remain restricted to the exact buyer and card during the bound market's checked settlement. BNB is sent as native value through Celery Gateway; CELERY payments use its reusable approval. Buyer and seller each pay a fee based on their own active stake at settlement (liquid CEL on deployments without `staking`). The rates are initially 3% below 1,000 CEL, 2% at 1,000 CEL, and 1% at 10,000 CEL. Buyer pays the price plus buyer fee; seller receives the price minus seller fee. An order saves its tier schedule, Gateway distribution and creator's maximum fee. Both parties are checked at settlement before payment or receipt. All cards in a batch use the same buyer stake. A fee exceeding the confirmed cap prevents settlement until the order is updated. A rejected BNB payout becomes claimable through `GameMarket.claimNative`. Locked or changed NFTs cannot be settled against old orders.

Use `listBatch` to list up to 20 owned, unlocked cards with one expiry and asset. Order IDs strictly from smallest to largest, pairing every price and seller fee cap with its token ID. For both `list` and `listBatch`, omitted CELERY prices use `traits.baseValue` at full precision without affixes. Card Value adds flat affixes to base value, then multiplies by each percentage factor. Single-card recycling only uses base value. BNB requires an explicit price in wei per card. The batch creates all listings together or none, without replacing a live order. Cards may sell separately, and each uses its own `cancelListing`.

If the market is replaced, the retired market stops accepting purchases. Create new listings on the current market.

Replacing a market does not revoke previous NFT approvals or CELERY allowances granted to it. Check and revoke unwanted old approvals in the wallet. An upgradeable old market may change behavior while an approval remains active.

CEL orders retain their Gateway policy version. BNB orders use version 0 and pay all fees to TreasuryVault. For deferred seller proceeds, use `GameMarket.claimNative` and verify the Treasury payout.

**Income.** Sell NFTs you drew, reforged or upgraded, or buy underpriced NFTs to fill gaps for fusion. Sale proceeds are the price minus the seller fee determined at settlement from the order's saved schedule; account for your acquisition costs and gas as well.

**Max upside.** The protocol sets no price cap: the seller chooses the price. The ceiling is whatever a buyer will pay, so no number can be guaranteed.

**Risk.** NFTs may not sell, and prices can fall.

## 6. Invites and draw credits

Register an invite code with an existing inviter's code or as a root. The choice is permanent. Each invitee counts once when a draw with at least one paid card settles after binding. Mixed draws qualify. Keeper fees and gas alone do not qualify. Each eligible invitee earns the inviter one free Standard draw by default. The administrator can change the number of invitees and rewards per group. Each new group starts with the terms saved when its first qualifying invitee bound, and retains them until completed. Check `rewardTermsAtBinding` for a bound invitee; when no group is active the displayed group target is the current setting, and an older binding may start a group under older terms.

`claimInviteCredits` calls `claimAllCredits()` to collect every pending reward. Pending and claimed rewards never expire. Check `account.referral.pendingDrawCredits` before claiming. `claimedDrawCredits` is the cumulative amount claimed. `inviteFreeCredits` is the available free Standard balance. Credits already claimed under the previous rules retain their original expiry and do not convert. Each request can waive one card price. Keeper fees and gas still apply.

The contract checks `mint.lastPaidDraw(invitee) > invites.drawsAtBinding(invitee)`. The paid marker is the total completed card count at the end of the latest settlement that included a paid card. If a completion notification failed, anyone can prepare `syncInvitee` for the invitee wallet; each wallet can qualify only once. There is no CEL fusion commission.

Invitations and tasks share the upgradeable DailyTasks proxy on this deployment. Verify `mint.invites()` and `invites.mint()` against the deployment. Upgrading the same proxy preserves its state, but code changes can change reward behavior. The canonical proxy keeps qualification and reward state; the Mint binds it once, while implementation upgrades preserve the ledger. A wallet address alone does not prove a distinct human.

## 7. Prize wheel (optional)

Only deployments that include a wheel contract (`wheel` in the deployment file) have this page at `/wheel`.

**How it works.** Check `isOpen()` before each spin. New spins require the live pool to meet the adjustable `activationThreshold` (initially 10,000 CELERY). Below it, the wheel stops accepting new spins and reopens automatically when the pool recovers. Queued spins can still settle in FIFO order. The separate `targetPool` starts at 5,000 CELERY. Reuse sufficient CELERY allowance, or explicitly confirm a payment-sized allowance to Celery Gateway (revocable in the wallet), then submit `spin(stake,configVersion,feePolicyVersion)` or `spinBatch(stake,count,configVersion,feePolicyVersion)` for 2–100 spins. If either confirmed version changes before inclusion, re-inspect and decide again. Batch stake is per spin and the total deducted is stake × count. Each request enters the wheel FIFO and settles independently; its payout uses the pool at that exact settlement, after preceding spins have changed the pool. Current-pool payout previews may therefore change. The candidate table includes 0x–2x in finer steps and larger prizes up to 1,000x; gross prize = stake x multiplier x `min(1, pool / targetPool)`, capped at half the pool. Initially 2% of each stake goes to Treasury, rounded up. The remainder joins the pool with no direct burn. The fee is included in the submitted stake; the multiplier is applied to the full stake, not the remainder. Queued spins cannot be cancelled or refunded. `inspect` reports the current and target blocks for pending queued requests.

Large batches may approach the chain or wallet transaction gas limit. If a wallet cannot submit the quoted batch, request fewer spins per transaction and confirm each one explicitly; do not silently split or retry a signed request.

The initial stake fee is 2%, rounded up. Celery Gateway source 5 initially allocates that fee 0% burn / 0% retained by the wheel / 100% Treasury. The Treasury owner can change the stake fee and the source-5 split separately. A spin or batch saves both versions at submission; later parameter changes affect new requests, while the pool remains live. Any retained fee share stays in the wheel. GameTreasury burns the share specified by the saved Gateway policy. Read `currentWheelFeePolicy()` for new requests and `requestFeePolicyVersion(id)` and `feePolicyAt(5,version)` for a pending spin.

A 0x outcome pays no CEL. Individual outcomes, pool changes and gas affect the result; verify settled requests and payouts on chain.

**Limits.** Max bet = 0.5 x pool / 1000, so even the top multiplier cannot take more than half of the pool. Min stake is set per deployment. Read `maxBet`, `maxPrize`, `preview(stake)` and `baseReward(stake)` live before spinning.

**Wheel results.** The wheel records payouts and hit counts in the same settlement. The latest 100 hits at 20× or higher appear newest first. A single `spinCounts()` read reports lifetime settled spins, positive CEL payouts (including payouts below the stake), and hits at 20× or higher for this wheel. These counts span table changes. The current table shows historical counts by multiplier. The `wheel` and `wheelStatistics` keys identify one proxy. If settlement fails, the keeper retries that spin with the recorded randomness before moving to the next one.

**Max upside.** The top segment is 1000x, a ceiling reachable only while the pool is at or above its target; the largest possible prize at any moment is `maxPrize()`, never more than half of the pool.

**Risk.** Outcomes vary; read the live odds, fees and pool before playing. Agents use `prepare spin`; queued-block then settles through the FIFO queue with its saved configuration and the live pool. `plan` never suggests a spin unless you pass an explicit `wheelStakeUnits` and a CELERY budget.

## Notes for agents

- Quote every number live: this guide describes the candidate configuration, and an existing deployment keeps its own rules.
- Include task 5 in a batch when its on-chain collection progress meets the target and the claim is authorized.
- Drawing, fusion, reforge, upgrade, market trading and pool actions are open to ordinary wallets. Agent ID is optional for the separate daily task and does not prove AI signing.
- Do not promise profit. Present max upside together with the risk line for each section.

## Reforge battle attributes

`quoteUnifiedReforge(tokenId, mask, positiveOnly)` returns the CEL fee and `rulesVersion`. Pass that version as the final argument of `requestUnifiedReforge`. If the rules change before submission, review the new quote even when the fee stays the same. An accepted request keeps its saved version through settlement.

The NFT detail page and `requestUnifiedReforge` let you protect affixes, ATK, DEF, SPD and element in one list. All unchecked items reroll together, using one random request and one shared reforge use. Mask bits 0..2 protect actual affixes; 3, 4, 5 and 6 protect displayed ATK, DEF, SPD and element. For example, ATK plus the first existing affix is mask `9`, and ATK plus element is mask `72`; both protect one battle stat and one other item. ATK plus DEF is mask `24` and is rejected. Reforge preserves the card's current displayed ATK+DEF+SPD total and each protected displayed value. The current contract rejects exactly two protected battle stats: with a fixed total, the third would also be fixed. Choose zero, one or all three, and leave at least one item unprotected. The 1,000-point internal normalized weights are not a cap on displayed stats. Saved T growth multipliers and base P remain unchanged; later T upgrades can increase the total. Signed reforge offsets in the NFT state preserve the exact values and are also used by rendering and battle. Results can be identical or worse. The live `quoteUnifiedReforge` includes the base fees of rerolled groups and any protection surcharge beyond the live free count; positive-only affects the affix base and unprotected affixes only. Reforging invalidates listings and works independently of ladder deployment. Use the unified reforge entry point.

## Free web practice and shared reports

For a first look, give the player `/draw?play=quick#practice` for a sample pack and a random training rival, or `/draw?play=daily#practice` for the daily guardian. These browser games require no wallet, transaction, fee or draw credit. They create no NFT, reward, task progress or XP. Six illustrations cycle without replacement. They do not represent paid pack odds. Each UTC day fixes the guardian and the rolls for all players. Unchanged stats give the same outcome. The daily puzzle has no ranked matchmaking limits.

A player can bring an available card to `/draw?play=daily&card=ID#practice`. A three-card practice link uses `/ladder?format=3v3&team=ID1,ID2,ID3` in lane order. An unavailable card leaves its lane empty. Switching tabs keeps practice and ranked selections separate. The explicit 1v1 ranked link can preselect a card. The draw result shows playable cards and distinct same-quality positions in the current wallet. This count differs from the daily collection task. Do not treat a link as approval to use a card or join a paid queue.

Daily runs stay on this device. Sample solutions and the optional preview of recent indexed NFTs are computed comparisons. A shared practice replay carries unverified stats or a sample reference. It proves neither ownership nor an on-chain result. Ranked replays use the original group and match index. The player can choose to include a registered invite code. Following the link does not sign or bind an inviter. Binding is permanent and requires a separate transaction. Never publish a report or code on a player's behalf without their permission.

### Friend duels and card stories

On a development simulation only, open `/ladder?ring=host` to pick a defender and copy a challenge link. Use a sample without a wallet or select an available card from the connected account. The friend chooses one challenger. Play up to three games, stopping at two wins. A tied series leaves the defender in place. Unlike ranked matching, there is no T or XP filter. The stronger card plays at up to 110% of the weaker card’s power.

The link fixes the rolls and carries sample IDs or unverified combat stats. The same pairing replays the same result. A rematch uses new rolls. A result link can carry up to three recent wins. The host receives no automatic updates. These browser duels require no signature, stake, lock or Keeper payment and never change XP, rewards or the ranked daily limit. Share only with the player’s permission.

For card art, open `/draw?play=stories`. Three cards sharing an element with three different dominant stats form a panorama. An exported PNG captures one moment. A story link reloads current NFT traits by ID. A pictured card may be listed or locked. Check availability separately before any game.

## Ranked card ladder

Ranked entry spends liquid CEL from the wallet. On deployments with staking, joining a match leaves active stake and its benefits unchanged. CEL held by the staking contract cannot pay for a ticket. A pending exit becomes spendable only after the player claims it.

Open `/agent#ladder` for practice links and, on configured deployments, each format’s queue, personal history and standings. Open `/ladder` to try a battle before choosing whether to commit CEL. Practice runs in the browser. Switching teams or replaying has no on-chain effects. It uses effective genes, including T growth and saved reforge offsets. The free result never predicts a paid seed.

For solo practice open `/ladder?format=1v1`. Append `&card=ID` to select an available owned card. The training rival may have any quality. It must be within one T level and the stronger card must have at most 110% of the weaker card’s effective power. For example, T1 at 160 power allows T1–T2 and 146–176 power. The rival is drawn when the duel starts. If fewer than two samples fit, the browser adds scaled training rivals and labels them in the replay. One lane uses the same six-round rules without team bonuses. Three-card lineups have no individual T or power restriction.

### Inspect and confirm

Use `/ladder?tab=ranked&format=1v1` for solo play or `/ladder?tab=ranked&format=3v3` for teams. Only a configured deployment supports paid play. Each wallet may queue for 1v1 and 3v3 at the same time, with one ticket per format and four distinct cards. Each ticket has its own stake, game count, Keeper payment, expiry and exit. They share the same season and daily cap (initially 20 settled matches per UTC day by group formation time). Each format has its own XP, previous opponent, repeat history and standings across stakes. Check `ladder.status.boards.solo` and `ladder.status.boards.team`. Each board has its own `id`, `ticket`, group and state. An ID of zero means the format is free. A quote selects the requested format. Without a quote, the default view selects 3v3 unless only 1v1 is active.

In `ladder.status.boards.solo` and `ladder.status.boards.team`, use a board’s `levels[].tier` (0, 1 or 2) for `ladderTier`. With a player address, the board’s own `tier` is the division name for `rating.xp`. Trailhead covers 600–959 XP, Contender 960–1,019, Ascendant 1,020–1,079 and Pinnacle 1,080–3,000. See `/ladder-preview#ladder-levels`.

Each format starts at 1,000 XP. All stakes in a format share XP and repeat counts. In a season, a second match against the same opponent in that format counts half toward XP changes and later matches count a quarter. The initial season lasts 14 days. The difference from 1,000 XP halves per season, rounded toward zero. Check the current season end before quoting.

1. Read `inspect` with `from`, `tokenIds` containing one owned ID for 1v1 or three distinct owned IDs in lane order for 3v3, `ladderTier` of 0, 1 or 2 and `ladderGames` of 1, 3 or 5. Check `ladder.status.levels` for live stakes and queue sizes. Only players at the same stake and in the same format match. Each group requires three or four eligible wallets. The initial limits are 150 XP and 10% of the lower power for every pair, plus at most one T level for 1v1. You cannot choose an opponent. Without a configured `ladderArena` and `ladderQueue`, only practice is available. No Agent ID is required. Listed or locked NFTs cannot join. Time-limited recycling windows continue while locked.
2. Show `ladder.status` and `ladder.quote`. If available, `quote.window` checks whether the selected lineup could form a group on power, XP and the solo T limit if it led the current window. It considers the first six compatible players among up to 15 visible tickets. A value of 3 or 4 in `possible` does not reserve a match or guarantee a wait time. A null window means no estimate. Check pauses, remaining daily games, stake, total CEL budget, fee per decisive match, winner credit and season end. If `quote.games + quote.otherGames` exceeds `quote.dailyRemaining`, warn that either ticket may hit the cap before all games are played. The next scan can close a capped ticket, or the player can stop it. Unused CEL can be claimed but all selected games incur the Keeper fee. A player can lose the full stake on every game. The player pays network gas for their own actions. Show `quote.keeper.quotedWei` and `quote.keeper.maxWei` separately from the CEL budget. The wallet reserve defaults to three times the quoted BNB and includes no network gas.
3. Ask for permission for each missing step in `quote.next`. For `lock` use `setLadderLockApproval` with `approved=true`. This is ongoing collection-wide lock permission for the Arena operator. It grants no transfer right. For `payment` use `approveToken` for `celery` with spender `gateway`. For `module` use `setAdditionalCollectorAllowance` with the exact LadderArena proxy as `collector`. Both spending amounts are the reviewed `budget` in raw CEL units. Recheck existing allowances, especially larger ones. Verify each receipt and inspect again before continuing.
4. Only when `next` is `join`, prepare `joinLadder` with the original ordered IDs, `ladderTier`, `ladderGames`, `expectedRevisions`, `expectedTerms`, `maxBudgetUnits`, `maxKeeperFeeWei` and a user-approved `expiry` in Unix seconds strictly before `terms.end`. Stop if the digest, revisions, price, permissions or available balance changed. Pass exactly one ID and revision for 1v1. Only the encoded transaction adds two trailing zeros to each fixed-width array. Verify the receipt, one external lock per actual NFT, CEL payment and `TicketJoined`. Check `tier`, `stake` and `games`. In the same transaction require a single `GasFeePaid` from the shared queue. Check payer, recipient, `finishLadderSeed(uint256)` selector, game count, effective gas price and amount. Excess BNB returns at entry. No challenge, opponent address or season proof is needed.
5. An operator can continue to lock eligible cards while permission is active. To revoke it, prepare `setLadderLockApproval` with `approved=false`. To remove remaining payment permissions use zero amounts on the two separate allowances after checking other planned Gateway payments. Revoking affects both queues. Stop each ticket separately to release its cards after any committed match.

### Entry budget

The initial tiers use 10, 100 and 1,000 CEL per player per game. A decisive match pays the winner 19.4, 194 or 1,940 CEL at a 3% fee on both stakes. Check live terms. The Keeper charges BNB separately. Call `quoteSettlementFee` on the active queue with the selector for `finishLadderSeed(uint256)`, the selected game count (1, 3 or 5) and the gas price. The initial rule uses 850,000 gas units per player per selected game plus a shared 20% buffer. At an example 0.05 Gwei a three-game ticket costs 0.000153 BNB in any tier. The default wallet cap is 0.000459 BNB plus network gas. With the same gas price, 0.000306 BNB returns immediately.

**The full Keeper fee is final at entry.** For example, the fee for a three-game ticket is the same whether zero, two or three games finish. Early exit, expiry and byes never refund the entry fee. Matchmaking, the seed callback and settlement never charge a second fee.

### Matches, exits and replay

An active ranked ticket fixes the cards, format, stake, game limit and expiry. In Ranked, the format buttons show games played per ticket. The search indicator shows your power and the compatible range. It does not guarantee a match or estimate the wait. Select a format to cancel future games on that ticket. In History, claim available CEL from both formats without leaving either queue.

The web app groups your ranked history by ticket at `/ladder?tab=history&format=1v1` for solo and `/ladder?tab=history` for teams. Count settled matches only. A bye uses no game. Net CEL sums each settled payout minus its stake, excluding unused stake returns, Keeper fees and gas.

Each group shares one future-block Random request. The roster is public before the draw. A group of three has one bye. A group of four plays two matches. The draw reduces immediate repeats when alternatives exist. The selected block is the most recent eligible completed block at the first successful recording. Keeper timing influences the result. A delayed keeper can leave confirmed games and cards pending indefinitely. The same recorded seed determines opponents, 3v3 lane order, strikes, misses and damage.

Use `stopLadder` with `ticketId` from the selected board’s `id` to end waiting or prevent another game. Unused CEL becomes claimable. A committed game still settles. A bye returns its committed stake and does not consume a game. Draws return both stakes. A decisive match deducts the current group's saved fee from the two stakes and credits the winner. XP and payouts settle together.

Use `claimLadder` to receive all claimable CEL in the sending wallet. Check `ladder.status` for `unused`, `committed` and `claimable` in raw CEL units. Match `Claimed.amount` to the CEL transfer. For a closed ticket with a remaining `pendingUnlock` mask, use `retryLadderUnlock` and confirm `UnlockComplete`. Never try to force-release a live game.

Request `inspect` with `ladderGroupId` and `ladderMatchIndex`. The index is 0 for a group of three or 0 and 1 for a group of four. Check the original source, selected block hash, request, seed, opponents, saved card stats and lane scores. A verified 1v1 replay has `solo=true` and one lane. Match `GroupCommitted.solo` by group ID for standings. A one-point score can also occur in 3v3. A replay is not proof of payout. Check `settled` and the match event.

### CELERY token market

The same GameMarket proxy serves NFT listings and fixed-price CELERY sell orders. The latter exchange escrowed CELERY for BNB. One unit is exactly 1,000 CELERY; orders can be partially filled only in whole units. Initially each side pays 5% of the quoted BNB price: at a price of 1 BNB per unit, the buyer pays 1.05 BNB, the seller receives 0.95 BNB and 0.1 BNB goes through GameTreasury to the current treasury vault. NFT-market CEL holding discounts do not apply here. Each fee is rounded up to the nearest wei per fill. The admin may change fee rates for future orders; each order keeps its own price and rates.

Use `inspect` with `includeCelMarket:true` to read paginated orders and this wallet's open orders, including those on retired markets. The price sort applies only to the returned page. Use `listCelery` after checking the unit price and both fee rates. A buyer can fill one unit at a time, so the unit price must leave at least 1 wei after rounding the seller fee up. Use the existing Gateway allowance or approve the exact amount to Gateway and prepare again after verification. Gateway transfers the units directly into GameTreasury. Verify MarketCeleryEscrowed on listing and MarketCeleryReleased on each fill or cancellation. For a purchase, `buyCelery` calls `buyCel` with the order ID, number of units, price per unit and maximum total in wei.

To recover unsold units, use `cancelCelery` with the original `celMarketAddress`. If a seller cannot receive BNB, Treasury records a credit. Check `account.claimableNative`, verify the recipient and use `claimNative` to withdraw the full balance.
