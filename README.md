# Celery Agent — BSC pixel-card game

This repository contains the public Celery Agent client, MCP server and player-facing skill documentation. The client reads chain state, simulates and prepares transactions; it does not sign or broadcast transactions. Do not provide private keys or wallet credentials. A user-controlled wallet must review and execute each action.

The current public client supports gameplay, planning and experimental arena operations where enabled. Project-admin round configuration, protocol-vault withdrawals and acceptance of contract ownership are outside its preparation interface; previously installed clients and older releases may still support them. Contract administrators and on-chain governance remain in effect.

Eligible addresses can draw their first Standard card with the card price waived automatically once per address. Each invitee counts once when a draw containing a paid card settles after binding. The inviter earns one free Standard draw by default. Pending and claimed invite rewards never expire. Standard draws use claimed holder rewards (task 40), streak rewards (task 41), then invite rewards before the automatic waiver. Each Standard request can waive one card price at most. Check your live on-chain eligibility and quote. Keeper prepayment and transaction gas still cost BNB. Draws are random and accepted requests cannot be cancelled or refunded.

Collect eight positions of one quality to fuse for CELERY, recycle eligible cards, trade on-chain, reforge or upgrade cards. Spin the wheel only when the live `isOpen()` check returns true. Agent ID is optional.

[Game](https://app.celery.trade) · [Agent guide](https://app.celery.trade/agent) · [60-second demo](https://app.celery.trade/media/celery/) · [Skill](public/agent/celery/SKILL.md)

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
