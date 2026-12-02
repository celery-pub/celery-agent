# Celery Agent

This repository contains the public Celery Agent client, MCP server and player-facing skill documentation. The client reads chain state, simulates and prepares transactions; it does not accept private keys, sign or broadcast transactions. A user-controlled wallet must review and execute each action.

Use Node.js 22 or newer:

```sh
npm install --omit=dev --ignore-scripts
node protocol/scripts/agent.mjs --help
```

The optional MCP server is `node protocol/scripts/mcp-server.mjs`. Read the [skill](public/agent/celery/SKILL.md), [quick start](public/agent/celery/references/quickstart.md) and [security guide](public/agent/celery/references/security.md) before using either client. Supply the URL of a Celery deployment you trust; the default loopback address is only a local development example. Live deployment data and its ABI are authoritative for transaction preparation.

The `public/agent` directory mirrors the site's documentation and contains the ABI manifest and download digests. The website also provides the client and MCP server as standalone downloads at the paths listed in the manifest. This repository is generated from the maintained Agent sources and may lag the live deployment; always inspect the deployment before preparing a transaction.
