# Celery gameplay guide

> Current gameplay parameters can change after deployment. Numeric examples below are initial candidate defaults unless explicitly stated otherwise. Read live quotes and parameter getters before a new request; inspect the saved request version and fee terms when verifying settlement. The deployed code and administrator permissions must be verified separately.

For the default AI route and Binance Agentic Wallet setup, start with [quickstart.md](quickstart.md). Agents use CLI / MCP and direct chain operations; UI pages are for human players.

This guide explains the available game modes, costs, potential rewards and risks. Examples use the initial candidate rules; live settings can change. Before acting, confirm the current configuration and fees with `inspect`. See [operations.json](operations.json) for command inputs and [economy.json](economy.json) for funds and formulas.

"Max upside" is a rule ceiling, not a forecast. In `queued-block` mode each request fixes a future block and the keeper automatically settles the result for the original player. Block producers can influence the hash; delayed settlement depends on funded keepers and historical RPC availability. See [security.md](security.md).

Current `CeleryRandom` restricts randomness reservations to allowed gameplay contracts. Recording and recovery are permissionless; anyone can trigger the queue, and only the queue can finish queued requests. Wheel spins are FIFO; other games may settle independently. Neither the queue nor a keeper can supply the result. The owner controls the allowlist for new reservations. Inspect the actual deployment and permissions.

## 1. Daily draw (mint)

**How it works.** Every draw pays BNB and queues automatic minting. Each UTC day has task slots shared across packs; extra credits may be bought with CELERY or awarded by the Wheel and are used after available task slots. Both sources share one balance, expire at the next UTC midnight after delivery and bypass the round's free-slot wallet limit. If delivery is deferred, a successful retry issues the reward for that UTC day; a duplicate success never extends it. NFTs have a random quality, position (0–7), base value, affixes and set tag; each pack's initial T distribution can change. Read live allowance and `initialSetWeights(packTier)`.

**Settlement and fixed results.** A draw fixes a future block and the keeper mints its cards automatically after recording the hash. The fee settles at mint. A missed hash can be recovered from verified historical headers; the request cannot refund or reroll. Validators may influence the hash. See [the direct-chain flow](quickstart.md#queued-draws-chain-operations).

Treasury saves the BNB draw fee's native Celery Gateway version and recipient terms with its escrow. Settlement uses those saved terms: initially the entire fee is Treasury income; the owner can configure a secondary recipient for new requests. Its BNB share is a separate claimable liability held by Celery Gateway, not an invitation reward.

**Packs and costs.** Initial Standard / Advanced / Premium regular prices are $0.40 / $0.90 / $2.00 paid in BNB. Across all packs, task draws and extra draws from either source, the first three initially cost 25%, the fourth 50%, the fifth 75%, and later draws full price. The first twelve rates are configurable; draw 13 onward always costs the regular price. CELERY buys extra credits separately, initially 200 each for purchases 1–3, 400 for 4–7, 800 for 8–12 and 1,600 from the 13th onward in each UTC day. Wheel rewards do not count as purchases and therefore do not increase this CELERY price tier. Prices, breakpoints and allocation can change; read the current quote. Advanced and Premium initially require 1,000 / 2,000 CELERY held at draw submission, not locked. Buying credits may reduce that balance.

**Daily tasks.** Nine built-ins include holding at least five NFTs, completing three reforges, successfully listing three distinct cards and settling five wheel spins. Repeated listing of the same token by the same player on the same UTC day counts once; each settled batch spin counts. Claim up to seven qualifying task credits; claiming any seven tasks, including Agent ID and registered tasks that do not grant credits, unlocks four more shared slots. Agent ID also grants a task credit plus two shared slots. The default task maximum is 3 base + 7 task + 2 Agent ID + 4 additional base + 4 bonus = 20, subject to the round's free-slot limit. Bought and Wheel-awarded credits are additional and still require BNB; purchases have no daily business cap. Progress resets at UTC midnight and is counted on completion or settlement. A task callback failure does not block the market or wheel operation.


| Pack | Bronze | Silver | Gold | Platinum | Diamond |
|---|---:|---:|---:|---:|---:|
| Standard | 60% | 25% | 10% | 4% | 1% |
| Advanced | 25% | 40% | 22% | 10.5% | 2.5% |
| Premium | 0% | 20% | 41% | 31% | 8% |

These are the default pack odds; read each round's live `qualityWeights` and the current Rules configuration for affix quality probabilities. The fee is paid in BNB, converted from USD by an on-chain oracle at the moment of the request (a small buffer is sent and the excess is refunded); if the price feed is stale the draw is refused and nothing is charged. Separately purchased draw credits are charged in CELERY immediately.

**Income.** The current owner can recycle any unlocked card for a configured share of its stored base CELERY. Direct draws initially use the early rate (80%) until the saved draw window ends; after it, including after a trade, they use the later rate (50%). Cards without a draw window, including quality-upgrade outputs, use the later rate immediately. Rates can change; obtain a fresh quote. Recycling destroys the card and excludes affixes, sets and referral bonuses. Pending operations block it; reforging does not extend the window. Listings, offers and transfers are blocked during the window. Burning a listed card invalidates the listing; existing offers remain escrowed until canceled.

**Initial example.** A Diamond NFT initially has a base value of 384-768 CELERY, and a card with three +50% affixes scores 2,592 CELERY. Base and affix ranges, capacity weights and round quality odds can all change; read the applicable on-chain configuration.

**Risk.** Most draws are Bronze at the default odds, and a draw may be worth less than you paid.

## 2. Fusion (merge)

**How it works.** Fuse eight NFTs of the same quality that cover all eight positions. Each NFT's score is `max(0, base + whole-CELERY affixes) x each percentage affix`. The scores are summed, then each set tag that reaches 3, 5 or 8 pieces multiplies the total by its highest reached bonus. The eight NFTs are burned and new CELERY is minted to you.

**Income.** The CELERY minted by fusion is a main way new CELERY enters the game. Initially 1% of your output after referral is charged as a fusion fee, split equally between the wheel and Treasury by Celery Gateway. Each request saves its fee and policy version. The first fusion registers you as a root inviter unless you registered with an inviter first (see Invites).

**Initial example.** Eight Diamond NFTs scoring 2,592 each, all carrying T10 with the initial +203% bonus, would total 62,830.08 CELERY before random spread. Base ranges and set bonuses can change; pack weights can also be adjusted to include higher T tiers. Read `previewMergeRange` for the current estimate and range.

**Risk.** CELERY has no guaranteed fiat price, so the value of fusion output can move.

## 3. Reforge

**How it works.** Reroll unprotected affixes and battle attributes of one NFT in one request. Protecting ATK and one existing affix, or ATK and the element, is valid: each is one protected battle stat plus one other protected item. For ATK, DEF and SPD the current contract accepts zero, one or all three protected stats, but rejects exactly two (such as ATK and DEF). At least one item must reroll. Quality, base value, position, capacity and set tag never change. Read the current shared limit from `rules.maxReforges()`; it initially permits five uses and can be changed to 0–255.

**Costs.** The first three protected items across both groups are initially free. The first extra item costs the quality's protection fee times the reforge step; each later extra item initially costs twice the previous one. For example, a first Silver reforge adds 6 CELERY for four protected items, 18 for five, or 42 for six. Each item rounds up to the smallest CELERY unit (10⁻¹⁸ CELERY). Pay the affix and battle base fees only for groups that reroll. Positive-only multiplies the affix base fee, not protection. `reforge.freeProtectionCount()`, `reforge.protectionGrowthBps()` and the base, protection, step and multiplier settings can change; uses after the fifth reuse the fifth step. The older separate entry points implicitly protect every item in the untouched group and use this same pricing. Read a live Reforge quote before approving. The fee stays escrowed while the queued request waits; on settlement the saved shares apply: initially 90% burns, 5% funds the wheel and 5% goes to Treasury. Queued requests cannot refund.

**Income.** A better affix set raises the NFT's fusion score and market value. Reforge itself pays nothing.

**Example at initial parameters.** A reroll can reach +50% on each percentage affix; positive-only mode never generates a negative new word. Diamond reforge fees and the possible score range change when the owner updates the rules or fee multipliers, so read the live configuration and quote.

**Risk.** A reroll can come out identical or worse, and positive-only mode does not guarantee a higher score.

## 4. Upgrade

**How it works.** Choose three NFTs with the same quality and the same position. When the result settles they are burned and you receive one NFT in that position. The probability of skipping a quality is configurable; read `upgrade.qualityOutcomes`. Its other traits reroll, with T capped at5. Diamond cannot be upgraded. Upgrades also complete the daily upgrade task.

**Costs.** Read the live `upgrade.feeByQuality` and Celery Gateway policy for Upgrade. The three NFTs and fee remain locked while pending; settlement uses the saved fee and shares, initially 90% burn, 5% wheel and 5% Treasury. Queued requests cannot refund.

**Income.** Higher-quality NFTs have higher base values, so they can score more in fusion or sell for more.

**Max upside.** Platinum to Diamond turns three NFTs into one with a 384-768 CELERY base and the same 2,592 CELERY single-NFT ceiling.

**Risk.** The new NFT can score less than the three you burned, and the fee is not refunded after completion.

### Upgrade T while retaining a card

Keep one main and provide two distinct same-quality, same-current-T materials. Positions may differ or repeat. Success raises main T by1, maximum T10, and independently adds15–20% of base ATK/DEF/SPD; failure keeps the main at its original T. Both outcomes consume the two materials and full fee. Independent growth uses the same request seed in separate random domains and is permanent; each increment is an additive percentage of the base attribute, not the current grown value. Power follows the grown total and matchup weights are normalized from the grown attributes. See [the exact formula and RPC getters](quickstart.md#nft-branches-and-ladder-preparation). TokenId, position, quality, base CELERY, affixes, base genes, reroll usage and original early-rate boundary stay unchanged.

Initial T2–T10 success rates are 95/90/85/80/70/60/50/40/30%, with no pity; the success rates, fee ratio, growth bounds and burn rate can change. Read the current quote and the request's saved terms. Both outcomes count for the upgrade task. Queued attempts cannot refund; settlement is automatic. See [the Agent workflow](quickstart.md#cultivate-t-while-keeping-the-main-card).

## 5. NFT market

**How it works.** List an NFT for BNB or CELERY, or make an offer. Listing and accepting an offer each need one market transaction and no separate NFT approval. A listing authorizes the specified sale until expiry or explicit cancellation; revoking NFT approval does not cancel it. NFT transfers remain restricted to the exact buyer and card during the bound market's checked settlement. BNB is sent as native value through Celery Gateway; CELERY payments use its reusable approval. The fee is deducted from the principal, and accepting an existing offer does not collect its principal again. The fee is fixed when the listing or offer is created and deducted from the seller's proceeds. A rejected BNB payout or offer refund becomes claimable through `claimNative`. Locked or changed NFTs cannot be settled against old orders.

The order also saves the corresponding CEL or BNB fee-distribution version. The BNB market fee initially goes entirely to Treasury; the owner can set a secondary recipient and share for later orders. The configured recipient can prepare `claimRouterNative` to claim its entire Celery Gateway balance; this is separate from a seller's rejected-payout or refund claim using Treasury `claimNative`.

**Income.** Sell NFTs you drew, reforged or upgraded, or buy underpriced NFTs to fill gaps for fusion. Profit is the sale price minus what you paid and the saved order fee.

**Max upside.** The protocol sets no price cap: the seller chooses the price. The ceiling is whatever a buyer will pay, so no number can be guaranteed.

**Risk.** NFTs may not sell, and prices can fall.

## 6. Liquidity (LP; experimental deployments only)

Production does not deploy a pool factory or pools, and the app does not expose a liquidity page. The legacy CELERY / USDT operations below are available through direct-chain Agent tooling only when an experimental deployment explicitly includes a factory; they do not describe a BNB pool.

**How it works.** Add CELERY and USDT to a pool and receive LP shares. Any wallet can create an unreserved pool with a swap fee of 0-9998 bps, plus a fixed 1 bp protocol fee. The LP fee stays in the pool, so each share claims a larger part of the reserves over time. Removing liquidity has no extra platform fee and needs no approval. The first deposit sets the opening price and locks 1,000 raw LP units.

**Income.** Swap fees earned by the pool, shared among LP holders in proportion to their shares.

**Max upside.** The protocol caps neither pool size nor fee income. Earnings depend on trading volume and on how the CELERY/USDT price moves, so no maximum can be derived.

**Risk.** LP positions are exposed to impermanent loss and price changes.

## 7. Invites and referrals

**How it works.** Register an invite code with an inviter's code (or as a root) before your first fusion. The choice is permanent and one level deep. When an invited user fuses, their payout gets a +2% boost over base, and 1% of that gross goes to their inviter.

**Income.** Before the fusion fee, the invitee receives about 0.98% more than base. Inviter: up to 1% of each invitee's gross fusion output, subject to the daily cap. The fusion fee is then charged on the invitee's output.

**Max upside.** The inviter's payment is capped at 10% of the inviter's own base fusion output in the same UTC day. For example, with default rates, invitee base 1,000 gives gross 1,020, pre-fee output 1,009.8, a 10.098 fusion fee and invitee payout 999.702; the inviter share is 10.2 before its cap. Anything above the cap is burned and cannot be recovered. An inviter who has not fused that day earns nothing.

The invitation graph and referral counters are stored in the immutable `GameInvites` module created by DailyMint. Registration, invitation reads and the one-transaction invite-and-draw entry remain available. Invitation rewards come only from eligible fusion shares in CELERY; there is no BNB draw-activation bounty. Verify `mint.invites()` and `fusion.invites()` match the deployment's `invites`.

**Risk.** Referral income depends on your invitees actually fusing, and it is capped.

## 8. Prize wheel (optional)

Only deployments that include a wheel contract (`wheel` in the deployment file) have this page at `/wheel`.

**How it works.** The wheel opens automatically when its pool first reaches the activation threshold (initially 10,000 CELERY; the target pool is separately 5,000 CELERY); it remains open if the pool falls later. Reuse sufficient CELERY allowance, or explicitly confirm an unlimited allowance to Celery Gateway (revocable in the wallet), then `spin(stake)` or `spinBatch(stake,count)` for 2–100 spins. Batch stake is per spin and the total deducted is stake × count. Each request enters the wheel FIFO and settles independently; its payout uses the pool at that exact settlement, after preceding spins have changed the pool. Current-pool payout previews may therefore change. The candidate multiplier ranges from 0.5x to 1,000x; gross prize = stake x multiplier x `min(1, pool / targetPool)`, capped at half the pool. For eligible mystery rewards, a nominal portion becomes a chance of one daily draw credit and the remaining 90% is CEL; see [wheel rules](randomness-and-odds.md#wheel-mystery-reward). Initially 5% of each stake goes to Treasury, nothing is directly burned, and the remaining 95% joins the pool. Queued spins cannot be cancelled or refunded. `inspect` reports the current and target blocks for pending queued requests.

The 5% is the initial stake fee, rounded up; Celery Gateway source 5 initially allocates that fee 0% burn / 0% retained by the wheel / 100% Treasury. The Treasury owner can change the stake fee and the source-5 split separately. A spin or batch saves both versions at submission; later parameter changes affect new requests, while the pool remains live. Any retained fee share stays in the wheel rather than becoming a Router funding reserve. The legacy wheel `burnBps` field must remain zero: actual burn is determined by the saved Router policy. Read `currentWheelFeePolicy()` for new requests and `requestFeePolicyVersion(id)` and `feePolicyAt(5,version)` for a pending spin.

At the initial full-pool payout factor and probability table, the gross payout multiplier has a theoretical mean of 0.88 of the stake. A qualifying result may replace part of the CEL payout with a chance of a draw credit, so this is not a guarantee of CEL returned. Individual outcomes, pool changes and gas affect the result; verify settled requests and payouts on chain.

**Limits.** Max bet = 0.5 x pool / 1000, so even the top multiplier cannot take more than half of the pool. Min stake is set per deployment. Read `maxBet`, `maxPrize`, `preview(stake)` and `baseReward(stake)` live before spinning.

**Income.** Hits of 20x or more are listed on the big-win board (top 20) and in the recent big wins list (latest 100, each with its transaction).

**Max upside.** The top segment is 1000x, a ceiling reachable only while the pool is at or above its target; the largest possible prize at any moment is `maxPrize()`, never more than half of the pool.

**Risk.** Outcomes vary; read the live odds, fees and pool before playing. Agents use `prepare spin`; queued-block then settles through the FIFO queue with its saved configuration and the live pool. `finishSpin` and `cancelSpin` apply only to supported legacy modes. `plan` never suggests a spin unless you pass an explicit `wheelStakeUnits` and a CELERY budget.

## Notes for agents

- Quote every number live: this guide describes the candidate configuration, and an existing deployment keeps its own rules.
- Never describe the Twitter task as verified; it is self-attested.
- Drawing, fusion, reforge, upgrade, market trading and pool actions are open to ordinary wallets. Agent ID is optional for the separate daily task and does not prove AI signing.
- Do not promise profit. Present max upside together with the risk line for each section.

## Reforge battle attributes

The NFT detail page and `requestUnifiedReforge` let you protect affixes, ATK, DEF, SPD and element in one list. All unchecked items reroll together, using one random request and one shared reforge use. Mask bits 0..2 protect actual affixes; 3, 4, 5 and 6 protect displayed ATK, DEF, SPD and element. For example, ATK plus the first existing affix is mask `9`, and ATK plus element is mask `72`; both protect one battle stat and one other item. ATK plus DEF is mask `24` and is rejected. Reforge preserves the card's current displayed ATK+DEF+SPD total and each protected displayed value. The current contract rejects exactly two protected battle stats: with a fixed total, the third would also be fixed. Choose zero, one or all three, and leave at least one item unprotected. The 1,000-point internal normalized weights are not a cap on displayed stats. Saved T growth multipliers and base P remain unchanged; later T upgrades can increase the total. Signed reforge offsets in the NFT state preserve the exact values and are also used by rendering and battle. Results can be identical or worse. The live `quoteUnifiedReforge` includes the base fees of rerolled groups and any protection surcharge beyond the live free count; positive-only affects the affix base and unprotected affixes only. Reforging invalidates listings and does not require an arena deployment. Legacy separate affix and genes entry points remain available.

## Ladder / Season (experimental, not the default play path)

The main site only offers `/ladder-preview`, a product preview. The following describes experimental contracts, not a live public season. A deployed optional arena address alone is not an instruction to enter a match.

Each player can have one OPEN, REQUESTED or READY match across all seasons. Three owned, unlocked cards form a lineup. XP is the only ranking score: tier thresholds are 600/960/1020/1080, and the corresponding fee is 5/10/15/20 CELERY per player. Only the same tier can match, within 100 XP and the 1.12 strength ratio band. Losses reduce XP immediately (floor600); promotion/demotion changes the next entry fee. Skipped seasons apply a soft reset for each missed season.

`createChallenge` reserves three cards and a fixed tier fee; `acceptChallenge` adds three cards and the same fee and requests randomness. The cards stay owned by the players. READY matches settle permissionlessly: the winner receives1.6f credit and the same-tier pool receives0.4f; a draw credits0.8f to each player and0.4f to the pool. There is no battle burn. Cancellation or an unfulfilled request (after acceptedAt + 24h + 1h grace, i.e. 25h) returns the full stake as credit. Claim credit separately; the initiator pays gas. After freezing, settlement changes funds but leaves XP/qualification unchanged.

Each14-day season has four independent pools and trees, freezes48h after ending, and uses a48h root challenge window. Qualification requires total20 games/10 distinct opponents plus10 games/6 distinct opponents in the final tier. Tier migration may remove qualification; fewer than20 qualified players or an empty tier pool causes VOID. Every qualified player gets linear weight n..1. For distributable D and W=n(n+1)/2, reward(index)=floor(D/W)*(n-index); tails roll to the current ACTIVE same tier. A claim includes `seasonId,tier,index,player,xp,proof`; anyone may submit, but only player receives money. Reconstruct proofs from the published leaves and compare with the actual root. ORDER, LEAF and EMPTY only prove fraud when the proposed tree's data is available; an arbitrary unknown hash cannot be disproved by a correct local tree.

After a battle reforge completes, `BattleRules.tokenBattleData(nft, tokenId)` returns the last battle-attribute change time (including successful T upgrades), which must be strictly older than a challenge before accepting it. There is no promised benefit or expected income from genes reforging.

BlacklistHook covers real CELERY transfers, including entry stakes and payouts; it does not cover NFTs or mint/burn. A blacklisted recipient's claim reverts atomically and the credit remains. Cancelling, refunding and settling can still unlock cards and create credit without paying out tokens. ActionHooks guard entries; arena/season exits never invoke them.

### Season recovery and proposer funds

Finalization holds the proposer bond and bounty until the first successful reward claim. Anyone may claim for a player; funds go only to that player. The proposer then collects its credit with `claimCredit` (source `season`). If no reward has been claimed by `finalizedAt + claimGrace()` (7 challenge windows; normally 14 days), anyone may call `finalizeSeason` again to void the tier and roll its remaining rewards, bond and bounty into the current active season at the same tier. A successful claim permanently closes this recovery path. If nobody proposes by freeze + `proposalTimeout()` (15 challenge windows; normally 30 days), `finalizeSeason` can void that tier too.

This recovers roots with no claimable proofs; it does not prove that every leaf is publicly available. A proposer publishing one claimable leaf while withholding the rest can still defeat the no-claims recovery condition. Full tree publication and independent challenge monitoring remain required.
