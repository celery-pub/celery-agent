# Celery Agent · Pixel cards on BNB Chain

[Free 1v1 for players](https://app.celery.trade/draw?play=quick#practice) · [Daily challenge](https://app.celery.trade/draw?play=daily#practice) · [Preview draw costs](https://app.celery.trade/draw#lifetime-reward)

**18+** · Try a sample pack and fight a rival in the browser. Practice needs no wallet or stake. It awards no NFT, prize or ranked XP. [See the result from 13 HP against 47](https://app.celery.trade/draw?battle=v1.q1323272823777198267.s3&via=share#practice).

[免费开一包样卡](https://app.celery.trade/draw?play=quick#practice) · [查看正式抽卡费用](https://app.celery.trade/draw#lifetime-reward) · [质押状态](https://app.celery.trade/profile#staking)。练习无需钱包或质押。付费排位使用钱包里可用的 CEL，质押余额不能直接用于报名。

This repository contains the Celery player CLI, MCP server and [Agent skill](public/agent/celery/SKILL.md). The client reads chain state, simulates and prepares transactions. It cannot sign or broadcast. Your wallet controls execution. Keep private keys, credentials and pairing codes out of chat. The player client excludes round administration, protocol-vault withdrawals and acceptance of contract ownership. Older clients may differ.

**Before installing**, review the [Snyk Skill report](https://www.skills.sh/celery-pub/celery-agent/celery/security/snyk). On 12 December 2026 it reported HIGH / fail with five findings. It does not identify the scanned revision. Review the code and the [wallet setup and approval boundaries](public/agent/celery/references/quickstart.md) for the version you intend to use.

## First draw, staking and ranked play

**Check costs without an address.** Read the [one-card example](https://app.celery.trade/api/v1/draw-quote) for the BNB reservation and Keeper prepayment. The example leaves your eligibility and network gas unknown. An eligible address can use the automatic Standard card-price waiver once. A draw uses a slot or credit. Keeper prepayment and network gas still cost BNB. Draws are random. Accepted requests cannot be cancelled or refunded, and settlement can fail.

Standard uses at most one card-price waiver per request. It uses claimed rewards from task 40, the seven-day streak and invitations in that order, then the automatic waiver. A new invitee counts once after a draw containing a paid card settles following binding. The default invite reward covers one Standard card price. Pending and claimed invitation rewards do not expire.

| Player question | What to check |
| --- | --- |
| Does my balance qualify? | On BSC, task 40, Advanced and Premium packs and NFT fee discounts use **active stake**. Standard has no staking requirement. Check current thresholds and daily availability. A pending exit stops counting immediately. Collect separately after the cooldown. Staking pays no yield. |
| Can I use staked CEL to enter ranked play? | Ranked entry requires **spendable CEL**. Even with 1,000 active CEL, a zero liquid balance cannot pay a 10 CEL entry. You can lose the full entry. The BNB Keeper fee is nonrefundable even if unmatched. Gas is extra. |
| How do I inspect a lineup? | Use one card for [1v1](https://app.celery.trade/ladder?format=1v1) or three distinct cards in lane order for [3v3](https://app.celery.trade/ladder). The formats have separate queues, XP and rankings. In MCP, see the [read-only quote inputs](public/agent/celery/references/mcp.md) before considering an action. |

Check that the installed client supports `joinLadder` and `stake` and the deployment and ABI include the matching modules. Use the same reviewed revision for the client, data files and references. Never grant approval or prepare a paid action as part of a free trial.

[Gameplay and fees](public/agent/celery/references/gameplay.md) · [Agent guide](https://app.celery.trade/agent) · [Operations](public/agent/celery/references/operations.json) · [Security](public/agent/celery/references/security.md)

## Install the skill

Use Node.js 22.20 or newer with the skills CLI:

```sh
npx skills@1.10.1 add celery-pub/celery-agent --skill celery
```

Choose your supported agent in the installer. For Codex, for example:

```sh
npx skills@1.10.1 add celery-pub/celery-agent --skill celery --agent codex
```

These commands follow the repository's current default branch. To install a specific reviewed revision, use a commit-pinned source URL; see the [Agent guide](https://app.celery.trade/agents/#install) for setup. The default installation is project-local. It adds the skill instructions and reference documents, not the CLI runtime or a connected wallet. Installing it does not authorize spending. Ask your agent to read the skill, explain the gameplay and start with read-only checks; approve transactions separately through your wallet. The wallet owner pairs Binance Agentic Wallet privately on their trusted device; do not give the pairing code to Celery or an agent conversation. See [wallet setup](public/agent/celery/references/quickstart.md#wallet-setup-on-bsc).

Skills can be discovered and installed through [skills.sh](https://skills.sh). Directory search and rankings depend on the service's indexing and real installs; publication here does not guarantee immediate listing or placement.

## Run the CLI or MCP server

### Start a local MCP server with npx

Use Node.js 22 or newer. Review a [public commit](https://github.com/celery-pub/celery-agent/commits/main/) that includes the `celery-mcp` executable and set `REVIEWED_COMMIT` to its full 40-character hash. From any directory, run

```sh
CELERY_BASE_URL=https://app.celery.trade npx --ignore-scripts "https://github.com/celery-pub/celery-agent/archive/${REVIEWED_COMMIT:?Set a reviewed public commit hash}.tar.gz"
```

This starts a local stdio server with the documentation from that revision. It does not connect a wallet, sign or send transactions. npx downloads code into its cache. The commit pins the source, while npm can resolve transitive dependencies again. For a locked installation, follow the checkout instructions below.

### Install from a reviewed checkout

Use Node.js 22 or newer.

```sh
npm ci --omit=dev --ignore-scripts
node protocol/scripts/agent.mjs --help
```

The public repository's `package-lock.json` pins the client's production dependency graph; review the repository revision and lock before installing. For a manual MCP setup, use the documentation from that same reviewed checkout:

```sh
CELERY_AGENT_DOCS_DIR="$PWD/public/agent/celery" node protocol/scripts/mcp-server.mjs
```

Set the same absolute `CELERY_AGENT_DOCS_DIR` in your MCP client's server configuration. If neither that variable nor `CELERY_AGENT_DOCS_URL` is set, a server in a repository checkout or extracted MCP bundle uses `public/agent/celery` from that same installation. A standalone site download needs a reviewed compatible local documentation directory, or an explicitly chosen `CELERY_AGENT_DOCS_URL` pointing to a trusted `/agent/` mirror. A configured directory takes precedence and errors if a resource is missing; it never silently falls back. Empty settings are configuration errors. If no source is available, resource reads explain how to configure one; other tools remain available.

Local documentation stays at the installed revision. Review and update it with the compatible client when gameplay or interfaces change. An explicitly configured mirror may change independently; review its contents and do not let them authorize spending or override the user's choices. This documentation setting does not select deployment addresses or ABIs: verify the trusted website's current deployment or refresh a separately configured local deployment snapshot after contract changes. Read the [skill](public/agent/celery/SKILL.md), [quick start](public/agent/celery/references/quickstart.md) and [security guide](public/agent/celery/references/security.md) before using either client. The independent [static documentation](https://celery-pub.github.io/celery-agent/public/agent/) and a local checkout remain available independently of the game website.

To check approval preparation and its reset, revocation, failure and changed-quote cases against synthetic state, run `node --test tests/approval.test.mjs`. The test does not connect to an RPC, a wallet or a signer, and does not send transactions; it is not a contract audit.

For direct RPC, obtain and independently verify a deployment manifest for the target chain and its current contract bindings. Then set all three environment variables and omit `baseUrl` / `CELERY_BASE_URL`:

```sh
export CELERY_AGENT_DEPLOYMENT_FILE=/path/to/verified-deployment.json
export CELERY_AGENT_ABI_FILE="$PWD/public/agent/abis.json"
export CELERY_AGENT_RPC_URL=https://YOUR-TRUSTED-RPC
node protocol/scripts/agent.mjs inspect '{"from":"WALLET_ADDRESS"}'
```

A [BSC deployment snapshot](https://celery-pub.github.io/celery-agent/public/agent/deployments/bsc-mainnet.json) is available independently of the game site. It records the production addresses and is not proof of a source verification or independent audit. Check chain ID, deployed code, current bindings and the ABI against independent evidence; update the saved manifest when contracts are replaced. A stale or incompatible snapshot is rejected. An RPC capable of the necessary historical reads may be required. The website can alternatively supply its deployment and ABI using an explicitly trusted `baseUrl`; BSC production points the client directly to a public RPC.

The client never signs or broadcasts. Random requests normally rely on a funded keeper. On v1 only the configured keeper can trigger queue settlement. Check deployed permissions and request status, especially on older deployments. A local copy of these files and installed dependencies also works without the documentation host.

## Install the local MCP bundle

For an MCPB-compatible client, download the reviewed bundle from [Celery MCP releases](https://github.com/celery-pub/celery-agent/releases). The bundle includes the local stdio server, CLI, reference documents and pinned runtime dependencies; it requires Node.js 22 or newer. Configure a Celery site you approve during installation. It does not connect a wallet, sign or broadcast transactions.

Read the [static Agent overview](https://app.celery.trade/agents/) and [local MCP privacy notes](https://app.celery.trade/agents/privacy.html). Manual Node.js setup remains available in the MCP guide linked above.
