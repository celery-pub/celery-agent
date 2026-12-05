# Celery Agent

This repository contains the public Celery Agent client, MCP server and player-facing skill documentation. The client reads chain state, simulates and prepares transactions; it does not accept private keys, sign or broadcast transactions. A user-controlled wallet must review and execute each action.

Use Node.js 22 or newer:

```sh
npm install --omit=dev --ignore-scripts
node protocol/scripts/agent.mjs --help
```

The optional MCP server is `node protocol/scripts/mcp-server.mjs`. Read the [skill](public/agent/celery/SKILL.md), [quick start](public/agent/celery/references/quickstart.md) and [security guide](public/agent/celery/references/security.md) before using either client. The independent [static documentation](https://celery-pub.github.io/celery-agent/public/agent/) and a local checkout remain available independently of the game website.

For direct RPC, obtain and independently verify a deployment manifest for the target chain and its current contract bindings. Then set all three environment variables and omit `baseUrl` / `CELERY_BASE_URL`:

```sh
export CELERY_AGENT_DEPLOYMENT_FILE=/path/to/verified-deployment.json
export CELERY_AGENT_ABI_FILE="$PWD/public/agent/abis.json"
export CELERY_AGENT_RPC_URL=https://YOUR-TRUSTED-RPC
node protocol/scripts/agent.mjs inspect '{"from":"WALLET_ADDRESS"}'
```

The public ABI and docs describe the current candidate, not proof of a production launch. No production addresses are supplied before launch. When a verified release is published, its optional [BSC deployment snapshot](https://celery-pub.github.io/celery-agent/public/agent/deployments/bsc-mainnet.json) is available independently of the game site. Check chain ID, deployed code, current bindings and the ABI against independently verified evidence; update the saved manifest when contracts are replaced. A stale or incompatible snapshot is rejected. An RPC capable of the necessary historical reads may be required. The website can alternatively supply its deployment and ABI using an explicitly trusted `baseUrl`.

The client never signs or broadcasts. Random requests normally require a funded keeper; the queue is permissionless, so a user may instead authorize a direct on-chain settlement. See the [manual trigger](public/agent/celery/references/quickstart.md#optional-manual-queue-trigger). A local copy of these files and installed dependencies also works without the documentation host.
