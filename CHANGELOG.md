## [0.56.1](https://github.com/cubicecho/ai-router/compare/v0.56.0...v0.56.1) (2026-12-11)


### Bug Fixes

* **tools:** full tool names in the loader's server overview, and bare names when unique ([95de7b7](https://github.com/cubicecho/ai-router/commit/95de7b7e48b6d17281ce2f8d50332977ea16dad0))

# [0.56.0](https://github.com/cubicecho/ai-router/compare/v0.55.0...v0.56.0) (2026-12-11)


### Features

* **tools:** search detail levels and a server overview, and servers kept warm ([e1a71e7](https://github.com/cubicecho/ai-router/commit/e1a71e7e815dc6522b77759455eac2525d7498cf))

# [0.55.0](https://github.com/cubicecho/ai-router/compare/v0.54.1...v0.55.0) (2026-12-11)


### Features

* **tools:** loader mode for a workspace's tools door ([a9ccdb7](https://github.com/cubicecho/ai-router/commit/a9ccdb7c10e84d497106f70b0ea22feebc68b3e4))

## [0.54.1](https://github.com/cubicecho/ai-router/compare/v0.54.0...v0.54.1) (2026-12-11)


### Bug Fixes

* **tools:** list output schemas and answer 2025 clients in their shape ([09c80ac](https://github.com/cubicecho/ai-router/commit/09c80ac3fa5561c3eaae646ebc009fb64bc57743))

# [0.54.0](https://github.com/cubicecho/ai-router/compare/v0.53.0...v0.54.0) (2026-12-11)


### Features

* **tools:** MCP's Tasks extension on a workspace's /mcp/w/<workspace> ([2b5860a](https://github.com/cubicecho/ai-router/commit/2b5860a53a9a68c3b624ae75c48b48f36cf2cbb4))

# [0.53.0](https://github.com/cubicecho/ai-router/compare/v0.52.0...v0.53.0) (2026-12-11)


### Features

* **tools:** per-workspace overrides of a server ([c9ed199](https://github.com/cubicecho/ai-router/commit/c9ed199ce7dba6b1e40b85fa269469a12adfeba1))
* **web:** edit a workspace's overrides of a server from its Servers card ([aa72969](https://github.com/cubicecho/ai-router/commit/aa7296943bad97986e5af986fedf42691e89868c))

# [0.52.0](https://github.com/cubicecho/ai-router/compare/v0.51.0...v0.52.0) (2026-12-11)


### Bug Fixes

* **pools:** cap a pool at 32 targets, and read the pools list under the cost cap ([b60677f](https://github.com/cubicecho/ai-router/commit/b60677fda21eb9f827d62ef55f7265ee283b0de7))


### Features

* **admin-mcp:** offer pools, pool_load and save_pool ([bd89ce2](https://github.com/cubicecho/ai-router/commit/bd89ce28f9bef36166a42f5ea452090740a9a09b))
* **pools:** serve pools on /v1 ([4b9de69](https://github.com/cubicecho/ai-router/commit/4b9de6920507f06020bc0d31e507a3966ba30449))
* **web:** add a Pools tab in Settings, and pools to the runner picker ([5c1eed7](https://github.com/cubicecho/ai-router/commit/5c1eed78ac11c9da151edf4d70010012c9cc08bf))
* **workspaces:** take a pool as an agent-core or opencode runner's model ([1a4da7c](https://github.com/cubicecho/ai-router/commit/1a4da7ce2ce6a933fef101b4625dd90a855f88a1))

# [0.51.0](https://github.com/cubicecho/ai-router/compare/v0.50.0...v0.51.0) (2026-12-11)


### Features

* deploy-docker-worker skill ([6aa1c03](https://github.com/cubicecho/ai-router/commit/6aa1c03813b1c487e12b5d8e120cfaca9c924983))
* runs reach the app at their worker's AI_ROUTER_URL ([652a520](https://github.com/cubicecho/ai-router/commit/652a520adabdf47db3ab607fa1a20df448702991))


### BREAKING CHANGES

* AI_ROUTER_PUBLIC_URL is removed. The claim's modelsUrl and mcpUrl are now modelsPath and
mcpPath, so a worker must run the same release as the app.

# [0.50.0](https://github.com/cubicecho/ai-router/compare/v0.49.0...v0.50.0) (2026-12-11)


### Features

* **servers:** the builtin server kind and its migration ([7f94777](https://github.com/cubicecho/ai-router/commit/7f9477758715b10c87af81ba65a8f6095e5f8848))
* **tools:** the built-in agents server, made on every start and served in-process ([a4a96c8](https://github.com/cubicecho/ai-router/commit/a4a96c8c70c5a2cbd6c2ac53246fc277f8fec92d))
* **web:** show the built-in agents server read-only, with a Built in badge ([9a8e4b8](https://github.com/cubicecho/ai-router/commit/9a8e4b898b012512b8e67f71174127b22dea7f40))

# [0.49.0](https://github.com/cubicecho/ai-router/compare/v0.48.0...v0.49.0) (2026-12-11)


### Bug Fixes

* **admin-mcp:** servers answers its runtime and workspaces, not its activity log ([089acac](https://github.com/cubicecho/ai-router/commit/089acac531b4001ee69ee4aac3becd13d69bf62b))


### Features

* **admin-mcp:** serve the management API as MCP tools at /admin/mcp ([c294a7e](https://github.com/cubicecho/ai-router/commit/c294a7efb0eeeb25325cc500e229e0cb49478d11))
* **admin-mcp:** servers' on switch, server_activity and clear_server_activity ([ce9243d](https://github.com/cubicecho/ai-router/commit/ce9243da77887b9ea7e254963e1c7cef2574e083))
* **web:** show /admin/mcp and its claude mcp add command in Settings → General ([2c9c874](https://github.com/cubicecho/ai-router/commit/2c9c874cef2f733cce3ef9dd86c65df0a9322af0))

# [0.48.0](https://github.com/cubicecho/ai-router/compare/v0.47.0...v0.48.0) (2026-12-11)


### Features

* **servers:** turn a server on and off without deleting it ([9883657](https://github.com/cubicecho/ai-router/commit/98836573860d3394629f2e4fef4229bd26a5ec69)), closes [#120](https://github.com/cubicecho/ai-router/issues/120)
* **web:** a server's on switch on the Servers page ([5564933](https://github.com/cubicecho/ai-router/commit/55649337f782a5e7bab435578747b45dcfcc3e4e)), closes [#120](https://github.com/cubicecho/ai-router/issues/120)

# [0.47.0](https://github.com/cubicecho/ai-router/compare/v0.46.0...v0.47.0) (2026-12-11)


### Features

* **tools:** keep each server's newest calls in an activity log ([bcb6bb8](https://github.com/cubicecho/ai-router/commit/bcb6bb88d3ab50bb2211564894d69cbdfe894cad))
* **web:** an Activity tab on a server's page ([906e49c](https://github.com/cubicecho/ai-router/commit/906e49c47eae3bb118924e56d484a6ebecaa1a13))

# [0.46.0](https://github.com/cubicecho/ai-router/compare/v0.45.0...v0.46.0) (2026-12-11)


### Features

* **tools:** hear the servers' notifications and hold subscriptions on them ([a1544c6](https://github.com/cubicecho/ai-router/commit/a1544c62114070386210f914b40b907097bf1fd3))
* **tools:** relay notifications and resource subscriptions on /mcp/w ([aedfe9b](https://github.com/cubicecho/ai-router/commit/aedfe9b2af64d8af6bd3d24d44a3f893dcc349b9))

# [0.45.0](https://github.com/cubicecho/ai-router/compare/v0.44.0...v0.45.0) (2026-12-11)


### Code Refactoring

* remove the /agents door ([2dac4af](https://github.com/cubicecho/ai-router/commit/2dac4af4424089649058db691e64e6456fd1760f))


### BREAKING CHANGES

* /agents/models, /agents/chat/completions and /agents/tasks/:id/stop are
gone. Call run_agent on root /mcp, follow the task with tasks/get, and stop it with
tasks/cancel.

# [0.44.0](https://github.com/cubicecho/ai-router/compare/v0.43.0...v0.44.0) (2026-12-11)


### Features

* **agent-tools:** run_agent answers at once for clients without Tasks ([3eca731](https://github.com/cubicecho/ai-router/commit/3eca73157728d1916885677c32148be2b1a82ed6)), closes [#138](https://github.com/cubicecho/ai-router/issues/138)
* **models:** count /v1 usage per day, provider, model and workspace ([13e95fa](https://github.com/cubicecho/ai-router/commit/13e95fabb1ce103cbafb28674b3c8c30ab03ea8f)), closes [#119](https://github.com/cubicecho/ai-router/issues/119)
* **tools:** pass a server's question to the client whose call caused it ([531d127](https://github.com/cubicecho/ai-router/commit/531d127defbc72098105cb701914f525f59e3cc0)), closes [#118](https://github.com/cubicecho/ai-router/issues/118)
* **tools:** serve 2025-era clients of /mcp/w in sessions bound to their workspace ([2a728c1](https://github.com/cubicecho/ai-router/commit/2a728c19dd56ab2b4a0047d8264ee39f3bf965f5))
* **web:** show /v1 usage on the Providers page and a workspace's General tab ([2e252d5](https://github.com/cubicecho/ai-router/commit/2e252d559be1525261a4d712b9b4b6889e27a568)), closes [#119](https://github.com/cubicecho/ai-router/issues/119)

# [0.43.0](https://github.com/cubicecho/ai-router/compare/v0.42.0...v0.43.0) (2026-12-11)


### Features

* **servers:** list a server's capabilities and try its tools, resources and prompts over GraphQL ([532e063](https://github.com/cubicecho/ai-router/commit/532e063243dd70394d020b445315e939d362e6e8)), closes [#120](https://github.com/cubicecho/ai-router/issues/120)
* **web:** try a server's tools, resources and prompts from its page ([ab53508](https://github.com/cubicecho/ai-router/commit/ab53508f2910dd13549e9bc0ac5abf4c736e5bdf)), closes [#120](https://github.com/cubicecho/ai-router/issues/120)

# [0.42.0](https://github.com/cubicecho/ai-router/compare/v0.41.0...v0.42.0) (2026-12-11)


### Features

* **servers:** an isolation setting on each server, none or handle ([b700561](https://github.com/cubicecho/ai-router/commit/b7005612764799eaf86287c52cd2dd54a1656590))
* **tools:** session handles for a server isolated by handle ([bfc1883](https://github.com/cubicecho/ai-router/commit/bfc188300421fc6cff77c824835178267df5bae8))
* **web:** choose a server's isolation in its edit dialog ([d18e544](https://github.com/cubicecho/ai-router/commit/d18e5441e67ded3d5dc6fd82a089c6592d8ef17d))

# [0.41.0](https://github.com/cubicecho/ai-router/compare/v0.40.0...v0.41.0) (2026-12-11)


### Features

* **servers:** serve a server's runtime and restart it ([f4bf8c1](https://github.com/cubicecho/ai-router/commit/f4bf8c175dbb7341297ef96f42ae8245033c1348))
* **web:** show each server's runtime on the Servers page, with Restart ([a74d267](https://github.com/cubicecho/ai-router/commit/a74d26755e8bec7376564ede9d4fcd2d37d560f6))

# [0.40.0](https://github.com/cubicecho/ai-router/compare/v0.39.0...v0.40.0) (2026-12-11)


### Features

* **providers:** turn a provider on and off, and send sealed headers of its own ([2768ff7](https://github.com/cubicecho/ai-router/commit/2768ff72887b2b14613113030de7ac34356f9406)), closes [#119](https://github.com/cubicecho/ai-router/issues/119)
* **servers:** paste a config when adding a server ([e631d1f](https://github.com/cubicecho/ai-router/commit/e631d1ff34b4a01af9b6b6c48101fc69b1d9c7f3))
* **servers:** read a pasted MCP config into server fields ([32f874b](https://github.com/cubicecho/ai-router/commit/32f874b900daf9b2a4086dda8a0070618f6e0309))
* **web:** a provider's on switch and its headers on the Providers page ([da98e1e](https://github.com/cubicecho/ai-router/commit/da98e1e48323d67188d74c2b1b29427ea6dd5eda)), closes [#119](https://github.com/cubicecho/ai-router/issues/119)

# [0.39.0](https://github.com/cubicecho/ai-router/compare/v0.38.0...v0.39.0) (2026-12-11)


### Features

* **models:** keep provider model lists for a minute, say why one is skipped, and serve llama.cpp's /props ([075eaeb](https://github.com/cubicecho/ai-router/commit/075eaebc2c2fccf59bbe45ab8852c0c607b30ba4))
* **web:** show each provider's models on /v1, or why it is left out ([fe753cb](https://github.com/cubicecho/ai-router/commit/fe753cb672bd829c6064d89f9a71cfd14504b0e8))

# [0.38.0](https://github.com/cubicecho/ai-router/compare/v0.37.0...v0.38.0) (2026-12-11)


### Features

* **runs:** stop runs past a running time limit, and prune old run events ([42c0573](https://github.com/cubicecho/ai-router/commit/42c0573645304ed11b858e58e613e80f53f5982b))

# [0.37.0](https://github.com/cubicecho/ai-router/compare/v0.36.0...v0.37.0) (2026-12-11)


### Features

* **tasks:** a task queued again prefers the worker that last ran it ([7d9b346](https://github.com/cubicecho/ai-router/commit/7d9b346fa446f7a4eb38672f0e5492a4f83eb014))
* the Machines page shows each worker's own MCP servers ([f436960](https://github.com/cubicecho/ai-router/commit/f436960b5396ba3e6c36eecfe55b6d1cf486bc73))
* **tools:** completions on /mcp/w/<workspace> ([4edf114](https://github.com/cubicecho/ai-router/commit/4edf114454dbae0d77363295384d52c17c692455))
* **tools:** merged server instructions on /mcp/w/<workspace> ([7f9db69](https://github.com/cubicecho/ai-router/commit/7f9db69b3d796699d7369358a794ca2715212066))
* **tools:** stop an idle command server's child, start it on the next request ([6f9ac18](https://github.com/cubicecho/ai-router/commit/6f9ac182a39eb56454869ae710ce45ddd1910cd1)), closes [#118](https://github.com/cubicecho/ai-router/issues/118)
* **worker:** MCP servers of the worker's own, from WORKER_SERVERS ([015324c](https://github.com/cubicecho/ai-router/commit/015324ccc553befb0777b3bdf44a53fe3f653638))

# [0.36.0](https://github.com/cubicecho/ai-router/compare/v0.35.0...v0.36.0) (2026-12-11)


### Features

* **models:** /v1 forwards any JSON POST that names a model, and serves GET /models/<id> ([88010e2](https://github.com/cubicecho/ai-router/commit/88010e2cb9f9bf889b7c71cf6d7cc2ee05fcdf0a)), closes [#118](https://github.com/cubicecho/ai-router/issues/118)

# [0.35.0](https://github.com/cubicecho/ai-router/compare/v0.34.0...v0.35.0) (2026-12-11)


### Features

* **tools:** prompts and resources on /mcp/w/<workspace>, namespaced by server ([5ed82c7](https://github.com/cubicecho/ai-router/commit/5ed82c7af651cc17c49c0e7032c989dc1719f31a)), closes [#118](https://github.com/cubicecho/ai-router/issues/118)
* **web:** attach to an opencode run's terminal ([a8a18b5](https://github.com/cubicecho/ai-router/commit/a8a18b5233c516ef99847deaf96f7c3ea94aa02c))
* **web:** pick opencode runners on a workspace's Models tab ([6f95fe3](https://github.com/cubicecho/ai-router/commit/6f95fe358eba733cf8c9cf49caccbd1a235ee26b))

# [0.34.0](https://github.com/cubicecho/ai-router/compare/v0.33.0...v0.34.0) (2026-12-11)


### Features

* edit a server's env and headers one key at a time ([dd62c1b](https://github.com/cubicecho/ai-router/commit/dd62c1b7588d1156a2afb8bff8dc7c72f0c64474))
* switch the models, tools and agents parts on and off ([7492aea](https://github.com/cubicecho/ai-router/commit/7492aeaee02399bb2e08de608a11f00dc76885ed))
* the opencode harness word, and session affinity for every harness that keeps one ([38a5db7](https://github.com/cubicecho/ai-router/commit/38a5db765c7c0e57a8ccddceda8623f564d07651))
* **web:** a Connect card with client snippets for each part ([2952676](https://github.com/cubicecho/ai-router/commit/2952676faea7c7243e6505c9b61ea11bf9a3be33))
* **web:** a toast for every action's outcome ([c2ad7a9](https://github.com/cubicecho/ai-router/commit/c2ad7a99a0ea03a41aa3fa4fe5ccc1d6cb287258))
* **web:** empty states that link to where the thing is made ([bcbe103](https://github.com/cubicecho/ai-router/commit/bcbe103de7889bae2eafe77ee20b63785af94178))
* **web:** list workspaces in one place, the sidebar ([22b9d2c](https://github.com/cubicecho/ai-router/commit/22b9d2c6796fc0c21ad3787dac19dc3e4a20f144))
* **web:** one save pattern for a workspace's servers, workers and runners ([0e04ac0](https://github.com/cubicecho/ai-router/commit/0e04ac031248b7886d8c3184313aece37d4d6299))
* **web:** search the Providers, MCP servers and Machines lists ([a43e2cc](https://github.com/cubicecho/ai-router/commit/a43e2ccc6da43b17bab2bfd35af7125d73a122b4))
* **web:** shell polish: tooltips, a theme picker, a status line and a provider test timeout ([1b20913](https://github.com/cubicecho/ai-router/commit/1b209136e557e65fc671aeeba3449a18ac047b7f))
* **worker:** an opencode run sends the run's system prompt in place of opencode's ([4b43b8a](https://github.com/cubicecho/ai-router/commit/4b43b8af2867529a140d665b12f1927a173f9802))
* **worker:** opencode's attached terminal stays open between a task's runs ([f667ab2](https://github.com/cubicecho/ai-router/commit/f667ab253a37fe0cddbf38f191d18fbbd7569e3a))
* **worker:** the opencode harness, over the HTTP API of one opencode serve per worker ([3c54c4d](https://github.com/cubicecho/ai-router/commit/3c54c4d2b8698c8acc0642d95d26955716671d3d))

# [0.33.0](https://github.com/cubicecho/ai-router/compare/v0.32.1...v0.33.0) (2026-12-09)

### Bug Fixes

* **build:** copy protocol/ into the app image, which the server imports ([a6f30f0](https://github.com/cubicecho/ai-router/commit/a6f30f03ff2efff3e6b3726b85f36fdc8d5176a0))
* **models:** pass a runner's x-task-id back on /v1 ([9f762e1](https://github.com/cubicecho/ai-router/commit/9f762e1d6baea79b879802e7ece62aa9051bce66))
* **runs:** finish a run against Postgres's own start time, not a millisecond copy ([7746195](https://github.com/cubicecho/ai-router/commit/77461956323b7175de6597c9438ac92c491127ae))
* **web:** /v1 is the app's, not a workspace's ([2cd179f](https://github.com/cubicecho/ai-router/commit/2cd179f0fab0b23c3fb7ef67c67f68ca7afcbfeb))
* **web:** draw no row for an exchange that ended well, and the reason for one that didn't ([5a2de8c](https://github.com/cubicecho/ai-router/commit/5a2de8c6868297417cef35e2fd76643064472eb2))
* **web:** name the default agent's runner once in its hint ([878566d](https://github.com/cubicecho/ai-router/commit/878566dc6ed679de8a931e9109f9cb1d263e6ae5))
* **web:** read at most 100 runs on the task page, which keeps it under the cost cap ([ec11b88](https://github.com/cubicecho/ai-router/commit/ec11b8884b67e7426285955e66e1057f6e093264))
* **worker:** send terminal bytes as a body fetch's types accept ([cc82699](https://github.com/cubicecho/ai-router/commit/cc826995606f7de0934e9902f2f81bbba55e38eb))

### Code Refactoring

* call spaces workspaces everywhere ([b73f14a](https://github.com/cubicecho/ai-router/commit/b73f14a2b3889de9faf83f0751f0e40dcf2c50da))
* **graphql:** drop the task mutations, subscriptions, Run.timeline and Task.history ([161184d](https://github.com/cubicecho/ai-router/commit/161184db5e2943f8055ec4da0d571ed583832586))

### Features

* **agent-tools:** root /mcp with list_agents, run_agent and the Tasks extension ([96460d2](https://github.com/cubicecho/ai-router/commit/96460d276bbceb06005f346d4ac3675109833e2f))
* **agents:** /agents, an OpenAI-shaped door for agents that streams run events ([5ae4b3a](https://github.com/cubicecho/ai-router/commit/5ae4b3af9e643204aec48665beffde10d12abd0e))
* **db:** workspaces, task system prompts, no space models ([f763b5c](https://github.com/cubicecho/ai-router/commit/f763b5c0ff292dc45a8f46885b1bcdc7ce9ade4d))
* keep Claude Code open between a task's runs ([c6ac32b](https://github.com/cubicecho/ai-router/commit/c6ac32b549f17876d37b57d9ee256f7fa32501d2))
* **models:** /v1 for every provider's models, /mcp/w/<workspace> for a workspace's tools ([05ca9c7](https://github.com/cubicecho/ai-router/commit/05ca9c748d0ea39b02cded2a193335404c162fb3))
* **models:** serve a space's /v1 and test providers ([4ec40ad](https://github.com/cubicecho/ai-router/commit/4ec40ada591701812cb900eb97ce18f02687d726))
* **runs:** Attach doors for a run's terminal, keys and size ([590a71f](https://github.com/cubicecho/ai-router/commit/590a71fd394613ae1eda33edacde860ec8a14c2a))
* **runs:** Run.timeline, a run's events with each stretch of tokens folded ([a185fa0](https://github.com/cubicecho/ai-router/commit/a185fa051df9a75d1c2e3ba7b53566c79be26c9c))
* **spaces:** pick a space's runners from what its workers run ([6607a74](https://github.com/cubicecho/ai-router/commit/6607a74bf7db94ea895b7786ffe1f335015b49f6))
* start ai-router again as one app on server-kit and postgres ([f3689c4](https://github.com/cubicecho/ai-router/commit/f3689c4c11a6fdd110a8f9a88ff927399a118580))
* **tasks:** link messages to their runs and read a task's history a page at a time ([385954c](https://github.com/cubicecho/ai-router/commit/385954c13ac1d1c95f4d15c45aed9b047a2bb476))
* **tasks:** runners on /v1 and task tools on /mcp, as door hooks ([525d6e0](https://github.com/cubicecho/ai-router/commit/525d6e0d00cf9abc42c43e84c14e3b35ab2f7510))
* **tasks:** start a task from a conversation with the caller's prompt ([b60730c](https://github.com/cubicecho/ai-router/commit/b60730cd21816cfce6011156e1a51904e2563085))
* **tasks:** tasks, the atomic claim, and the worker doors ([2c0e896](https://github.com/cubicecho/ai-router/commit/2c0e896d54f510e32468d9b0c12c69f559784c39))
* **tools:** serve a space's servers' tools on /s/<space>/mcp ([101f4e4](https://github.com/cubicecho/ai-router/commit/101f4e4a82bf85aa586a6a57ba501dc391af529a))
* **web:** a workspace opens its settings, and Attach moves to Machines ([4020043](https://github.com/cubicecho/ai-router/commit/4020043ecd35fdaa7ebbf0363776bc09fd25881c))
* **web:** a workspace's page in tabs, and servers called MCP servers ([fb31b11](https://github.com/cubicecho/ai-router/commit/fb31b115f0658bddefbec9364d0ef4fd37130f46))
* **web:** Attach on Machines follows a later run that takes the terminal over ([0a89bb3](https://github.com/cubicecho/ai-router/commit/0a89bb31bb6703984c7058fc237f81fc9b09572d))
* **web:** Attach, the run's Claude Code terminal in xterm ([bcd0308](https://github.com/cubicecho/ai-router/commit/bcd03088e44bd55d5164648a6a90b1d017c85b65))
* **web:** follow GraphQL subscriptions over Yoga's SSE on /graphql ([4cb6694](https://github.com/cubicecho/ai-router/commit/4cb66944793f8ddf784b06061d67fc61bceb42b4))
* **web:** list the spaces in the sidebar and move the setup pages into Settings tabs ([dd13157](https://github.com/cubicecho/ai-router/commit/dd13157054534977cdd6a9c5ef9c71cc4fcd2a6a))
* **web:** machines page with each worker's presence, harnesses, spaces and running tasks ([5bcd951](https://github.com/cubicecho/ai-router/commit/5bcd951bc59d096a237a572a4d172ad6328c9fec))
* **web:** page the task page, ten runs at a time, with "Load earlier runs" ([e73e4a3](https://github.com/cubicecho/ai-router/commit/e73e4a3d69a5880378d353890a5a448ff6cc1252))
* **web:** providers and servers pages: add, edit, test and delete, with write-only secrets ([991a7dc](https://github.com/cubicecho/ai-router/commit/991a7dc9b8fcad8e03c33bcf064a3536fef77fff))
* **web:** space settings: models, runners, servers, workers, door URLs; create and delete spaces ([691eba3](https://github.com/cubicecho/ai-router/commit/691eba30441470ace845b66d98191642e79b93d4))
* **web:** the space's task list and the task page, live ([43b0759](https://github.com/cubicecho/ai-router/commit/43b07595bade37dbdccbef6e5b871e6529307327))
* **worker:** add the worker protocol and the ai-router-worker program ([42c9021](https://github.com/cubicecho/ai-router/commit/42c902169546ae3984b18cba6587cc3e6fc3472d))
* **worker:** run the claude harness, Claude Code in a pseudo-terminal ([efe176a](https://github.com/cubicecho/ai-router/commit/efe176a564b5c375adc38ed5c6deedc67a6cf6e5))
* **workspaces:** no default runner; every agent is <workspace>/<runner> ([196a775](https://github.com/cubicecho/ai-router/commit/196a775eba54b5dd2c8faa693e7629007f8d4a35))

### BREAKING CHANGES

* **web:** /workspaces/<slug>/tasks/<id> is gone.
* **db:** a space's system prompt and its models are gone, and
  model_not_offered is never answered.
* ai-router no longer fronts the three services; it is a new
  app with its own database and no auth.
* GraphQL types, fields and arguments named for spaces
  are named for workspaces; a worker says workspaces in its hello and
  reads WORKER_WORKSPACES instead of WORKER_SPACES; the web app's pages
  move from /spaces to /workspaces.
* **workspaces:** no default runner; every agent is <workspace>/<runner>
* **graphql:** startTask, sendToTask, stopTask, closeTask, retryTask,
  taskChanged, runEventAdded, Run.timeline and Task.history are gone.
* **models:** the /s/<workspace>/v1 and /s/<workspace>/mcp doors are
  gone, with the runner models on /v1 and the task tools on the workspace's
  MCP door.
* **agent-tools:** the workspace door's start_task, get_task and
  send_to_task (createTaskTools) are gone; run_agent replaces them.

## [0.32.1](https://github.com/cubicecho/ai-router/compare/v0.32.0...v0.32.1) (2026-12-08)

### Bug Fixes

* **tools:** address mcp-router 7's servers and workspaces by id ([c53a2e0](https://github.com/cubicecho/ai-router/commit/c53a2e0dcd8bd371122cb7e4bcd7c222edae097b))

# [0.32.0](https://github.com/cubicecho/ai-router/compare/v0.31.0...v0.32.0) (2026-12-07)

### Bug Fixes

* **agents:** keep the choice queries' keys clear of record ids ([c4cb2ed](https://github.com/cubicecho/ai-router/commit/c4cb2ed25f496baf4d486b8509965f9e6f2d176e))
* **agents:** refresh the lists a workspace delete or a draft discard changes ([b988d3d](https://github.com/cubicecho/ai-router/commit/b988d3d78da3da0cc3b83341216e5af6fe61aac3))
* **auth:** limit how long a provider request may take, and check its replies ([a74e179](https://github.com/cubicecho/ai-router/commit/a74e179058ac58ae2344c54b7264e3b7dcfbd91e))
* **auth:** read a cookie with malformed escapes as no cookie ([0bffab7](https://github.com/cubicecho/ai-router/commit/0bffab71d534ec57d366bacca1eebaab9ef650a4))
* **auth:** refuse a next path that a browser reads as another origin ([5289738](https://github.com/cubicecho/ai-router/commit/5289738ddf28fe0de85450cd07382516df26f660))
* **login:** say what the operator sets when sign-in isn't set up ([623b7c6](https://github.com/cubicecho/ai-router/commit/623b7c68b4c6994e70a2eb49bd413a1c8402bf41))
* **models:** accept only an http or https base URL for a provider ([eb78981](https://github.com/cubicecho/ai-router/commit/eb78981b5623f418369e7c7364ea135f99d4ff78))
* **models:** ask before clearing a provider's API key ([a0e6f31](https://github.com/cubicecho/ai-router/commit/a0e6f31f52265758058e37b19eb33482057d6629))
* **models:** edit a pool's targets in a form that asks before discarding changes ([72333b1](https://github.com/cubicecho/ai-router/commit/72333b11f8b6d1a8c4f162f17b7e67e7f2c8ff19))
* **operations:** stop boot on a missing operations folder or a repeated fragment ([0dfbade](https://github.com/cubicecho/ai-router/commit/0dfbade68e83b496388d9fcb07bcded9aa17ff31))
* **proxy:** answer a failed upstream call in the door's format, and log it ([a3da049](https://github.com/cubicecho/ai-router/commit/a3da0499eefd965be7318e5997e388dd48b71f59))
* **server:** answer every unhandled error as GraphQL, not Express's HTML ([357b8ce](https://github.com/cubicecho/ai-router/commit/357b8ce855afd3b9b29a6f4e82e4a63ac50997ce))
* **tools:** ask before turning an MCP server or workspace off ([99c1c53](https://github.com/cubicecho/ai-router/commit/99c1c53d84feb137f1d6139a69af8fdcb7d7a2ec))
* **tools:** keep workspace members whose server the dialog doesn't know ([b87b228](https://github.com/cubicecho/ai-router/commit/b87b228d5e1cd83daea68d1a3cb7c630a3d27042))
* **tools:** learn when a sign-in from the blocked-window link finishes ([6cb89bd](https://github.com/cubicecho/ai-router/commit/6cb89bd65f72772a82ba989e04dc0b124f5c090d))
* **upstreams:** keep the base URL's path when joining an upstream's paths ([bb5c4de](https://github.com/cubicecho/ai-router/commit/bb5c4de72eb556f49c982a3ac73f1d5531294edc))
* **web:** come back to the page's tab and filters after signing in ([d802c31](https://github.com/cubicecho/ai-router/commit/d802c31028e3c8d033fa238a6eadb0d9d9f1af86))
* **web:** leave a deleted record's page without asking for the record again ([210298d](https://github.com/cubicecho/ai-router/commit/210298d57b5de91ff724ecd26b522e2782e838a9))
* **workers:** read the clock in an effect, not during render ([0778785](https://github.com/cubicecho/ai-router/commit/0778785b39e9bcc94d010473f05e039c4440ccc8))

### Features

* **deploy:** give mcp-router its key from .env, with no setup by hand ([899a360](https://github.com/cubicecho/ai-router/commit/899a36076f5fc871011a1f3bd300444065afe793))
* **deploy:** run the UI and its three services together from docker-compose.stack.yml ([e394354](https://github.com/cubicecho/ai-router/commit/e3943546ba3974330aa49db6337babf0387210b5))
* **models:** edit a provider's headers as name and value rows ([542e86a](https://github.com/cubicecho/ai-router/commit/542e86a6ef3a68d145b48e6ecb5fecfc167bb51a))

# [0.31.0](https://github.com/cubicecho/ai-router/compare/v0.30.0...v0.31.0) (2026-12-07)

### Features

* make ai-router a UI over agent-router, llm-router and mcp-router ([886f162](https://github.com/cubicecho/ai-router/commit/886f1623b05358669355bc81c7d42c527c118a41))

### BREAKING CHANGES

* the router server, its /v1 and /mcp endpoints, the database
  and migrations, the worker package and run-as-child are removed. Apps that
  called ai-router's /v1 or /mcp now call agent-router, llm-router or
  mcp-router. The deployment needs AGENT_ROUTER_URL, LLM_ROUTER_URL and
  MCP_ROUTER_URL with their credentials instead of DATABASE_URL.

# [0.30.0](https://github.com/cubicecho/ai-router/compare/v0.29.0...v0.30.0) (2026-12-06)

### Features

* **discovery:** announce each MCP endpoint and watch by endpoint ([7c9f661](https://github.com/cubicecho/ai-router/commit/7c9f661151b623d407842a06ec3d40c455edd388))

### BREAKING CHANGES

* **discovery:** /.well-known/ai-catalog.json and /mcp/server-card are no
  longer served. The LanServer GraphQL type loses cardName and description,
  gains name and needsCredentials, makes version nullable, and its key is
  now the instance name and host the machine's mDNS host name.

# [0.29.0](https://github.com/cubicecho/ai-router/compare/v0.28.0...v0.29.0) (2026-12-05)

### Features

* **agents:** keep an agent's calls to other agents in its session ([af376ca](https://github.com/cubicecho/ai-router/commit/af376caa077c1aea97dcb88a0f4141d238061b85)), closes [cubicecho/mcp#3](https://github.com/cubicecho/mcp/issues/3)

# [0.28.0](https://github.com/cubicecho/ai-router/compare/v0.27.1...v0.28.0) (2026-12-04)

### Features

* **agents:** pass the app's artifact tool to the run's loop ([8ddec72](https://github.com/cubicecho/ai-router/commit/8ddec722e6e5fd100d8eec67f23362a870400d05))

## [0.27.1](https://github.com/cubicecho/ai-router/compare/v0.27.0...v0.27.1) (2026-12-04)

### Bug Fixes

* **agents:** take an app tool named record_artifact ([6a5c1bf](https://github.com/cubicecho/ai-router/commit/6a5c1bf0c3a03cbc9753b0265fd5aaed42e974e2))

# [0.27.0](https://github.com/cubicecho/ai-router/compare/v0.26.0...v0.27.0) (2026-12-02)

### Features

* hold the database lock with server-kit's holdPostgresLock ([f6d371c](https://github.com/cubicecho/ai-router/commit/f6d371c6a0acadcb4bebfcfadac6d35a052f1639))

# [0.26.0](https://github.com/cubicecho/ai-router/compare/v0.25.0...v0.26.0) (2026-12-02)

### Features

* move from pg to postgres-js 4 ([ef37c08](https://github.com/cubicecho/ai-router/commit/ef37c0823fc0438ba7f200c5a21a1091b6ab1492))

# [0.25.0](https://github.com/cubicecho/ai-router/compare/v0.24.0...v0.25.0) (2026-12-01)

### Features

* use server-kit for the database, columns, limits, errors and HTTP ([0656153](https://github.com/cubicecho/ai-router/commit/065615343992b647b0bb44d1619347f8640fc3f6))

# [0.24.0](https://github.com/cubicecho/ai-router/compare/v0.23.0...v0.24.0) (2026-12-01)

### Bug Fixes

* **db:** survive a dropped Postgres connection, and stop when the lock's drops ([01ac998](https://github.com/cubicecho/ai-router/commit/01ac99835e43cead72d7c0caa0cbe101f7df61f3))

### Features

* let people introspect the admin API in production ([d77e419](https://github.com/cubicecho/ai-router/commit/d77e419145032d80d6e9ad21c450576b1ac52e75))

# [0.23.0](https://github.com/cubicecho/ai-router/compare/v0.22.0...v0.23.0) (2026-12-01)

### Features

* require Postgres 18 ([fa8b96e](https://github.com/cubicecho/ai-router/commit/fa8b96e9637b02d978bd3ee8b115ab02b4a6c2d6))

### BREAKING CHANGES

* the router needs Postgres 18 or later. 18 can't read 17's
  files and its image mounts the volume at /var/lib/postgresql, so upgrade
  the volume before starting the new compose file: see "Upgrading from
  Postgres 17" in the README.

# [0.22.0](https://github.com/cubicecho/ai-router/compare/v0.21.2...v0.22.0) (2026-12-01)

### Features

* API keys a person's own tools call the admin API with ([4e69b92](https://github.com/cubicecho/ai-router/commit/4e69b92b5ce5bfe0891cfb7dfc43ae1bb91c5787))

## [0.21.2](https://github.com/cubicecho/ai-router/compare/v0.21.1...v0.21.2) (2026-12-01)

### Bug Fixes

* **discovery:** drop a found server that can no longer be reached ([919f37f](https://github.com/cubicecho/ai-router/commit/919f37f54a46b691e2a7717cbd4b2e2b6b26a61a))

## [0.21.1](https://github.com/cubicecho/ai-router/compare/v0.21.0...v0.21.1) (2026-12-01)

### Bug Fixes

* **web:** move the Workers page off the worker doors' path ([6da127b](https://github.com/cubicecho/ai-router/commit/6da127b33af3c74af56ad56c2e04d9b0d7d913ea))

# [0.21.0](https://github.com/cubicecho/ai-router/compare/v0.20.0...v0.21.0) (2026-12-01)

### Bug Fixes

* **web:** keep a worker's name readable beside its facts ([a655727](https://github.com/cubicecho/ai-router/commit/a655727b7c0de6a14176c9420166da330c41a6d8))
* **workers:** keep runs that come at once within a worker's cap ([2d9f774](https://github.com/cubicecho/ai-router/commit/2d9f774f1de30f0e4abd1ff207a5c5830a73bbbe))
* **workers:** refuse to delete a worker with a run going on it ([78fbac6](https://github.com/cubicecho/ai-router/commit/78fbac61e5b3d244bc8de0f24556c7ede69c1a84))

### Features

* **workers:** limits of concurrent runs, per worker and per workspace ([1109385](https://github.com/cubicecho/ai-router/commit/11093858edcc9e0ee6e078d71e7a59a3ccab1f3a))
* **workers:** run a workspace on a set of workers, by load ([5ed927f](https://github.com/cubicecho/ai-router/commit/5ed927f072cc734808b395d40778708b83d6fe73))
* **workers:** send a conversation back to the worker it last ran on ([7b4a4c9](https://github.com/cubicecho/ai-router/commit/7b4a4c9edc0f1c45b7984061578a5dd056bdbc46))

# [0.20.0](https://github.com/cubicecho/ai-router/compare/v0.19.0...v0.20.0) (2026-11-28)

### Features

* **discovery:** advertise /mcp and suggest MCP servers found on the LAN ([c48cdb6](https://github.com/cubicecho/ai-router/commit/c48cdb6a804170668aa534530e3d7cafadc61dd5))

# [0.19.0](https://github.com/cubicecho/ai-router/compare/v0.18.0...v0.19.0) (2026-11-26)

### Bug Fixes

* **workers:** fail at once the runs a restarted worker lost ([e45ade7](https://github.com/cubicecho/ai-router/commit/e45ade79ed4a31a619fe3de014bb854b72f3cd3d)), closes [#67](https://github.com/cubicecho/ai-router/issues/67)
* **worker:** stop a run when the model door says the router dropped it ([81f601b](https://github.com/cubicecho/ai-router/commit/81f601b952aa1432a5aadb611919f901df3fdff4))

### Features

* **web:** a Workers page, and a workspace's worker ([2ce6c0e](https://github.com/cubicecho/ai-router/commit/2ce6c0eac8c68017d65c6966b38601d1957f4c88))
* **web:** choose an agent's model from the pools and providers' models ([c589703](https://github.com/cubicecho/ai-router/commit/c589703e946a057690a72b2fab01736aba022e3a))
* **web:** show whether a worker is online, and its local servers ([c2c5989](https://github.com/cubicecho/ai-router/commit/c2c5989faecb63f72ef38d1cc997251a9a62aac8))
* **worker:** a Docker image for the worker program ([b64cf06](https://github.com/cubicecho/ai-router/commit/b64cf06ded864a1d8096b9cef3635952c1074a4f))
* **worker:** a worker package that runs on Node 22 ([4d78e76](https://github.com/cubicecho/ai-router/commit/4d78e768ec428e35a6d8eb097003c743fe1c46ce)), closes [#71](https://github.com/cubicecho/ai-router/issues/71)
* **worker:** a worker that dials the router and runs its loops ([16d2d60](https://github.com/cubicecho/ai-router/commit/16d2d60ca02d345b56f0ec90efff06a97531d24d))
* **worker:** add the workdir server, a work dir per repo ([cadf8c3](https://github.com/cubicecho/ai-router/commit/cadf8c3df17b2da57694ee2db99527cee03efec9))
* **workers:** add workers, worker keys and a workspace's worker ([6670c5d](https://github.com/cubicecho/ai-router/commit/6670c5d771a69ae8da8ca49e5885a0fc1ff8a13f))
* **workers:** define the worker protocol both ends share ([10570a4](https://github.com/cubicecho/ai-router/commit/10570a40208e24009e795995fcc4b65c851feac6))
* **workers:** run a workspace's runs on its worker ([018dbc8](https://github.com/cubicecho/ai-router/commit/018dbc84e190686c03e9624d6b60722b18146418))

# [0.18.0](https://github.com/cubicecho/ai-router/compare/v0.17.0...v0.18.0) (2026-11-24)

### Features

* **agents:** file a called agent's events under the call that ran it ([4dcf857](https://github.com/cubicecho/ai-router/commit/4dcf8570d57c90ab3a8ef1f3712c32792727fe27))
* **agents:** forward a server's question to whoever called the agent ([5b63184](https://github.com/cubicecho/ai-router/commit/5b631848ffa85555f10d5c9e5f72be4219ba86f3)), closes [#34](https://github.com/cubicecho/ai-router/issues/34)

# [0.17.0](https://github.com/cubicecho/ai-router/compare/v0.16.0...v0.17.0) (2026-11-22)

### Features

* **agents:** a run calls a server's tool as an MCP task, so agents can call agents ([b5efb14](https://github.com/cubicecho/ai-router/commit/b5efb14dde477f8f2fbc1299f40fcb558a8d5b9f)), closes [#51](https://github.com/cubicecho/ai-router/issues/51)
* **workspaces:** copy a workspace's agents and MCP servers into a new one ([23513f1](https://github.com/cubicecho/ai-router/commit/23513f13b66b1b3c0b69f7ba2508a4ec1d0ad2cf)), closes [#45](https://github.com/cubicecho/ai-router/issues/45)
* **workspaces:** every agent reaches the workspace's servers unless turned off ([22fe709](https://github.com/cubicecho/ai-router/commit/22fe709ac78dc12657ee036ba7922b11c750c3c3)), closes [#46](https://github.com/cubicecho/ai-router/issues/46)
* **workspaces:** turn off single tools of a workspace's server for one agent ([72df5f4](https://github.com/cubicecho/ai-router/commit/72df5f47e1a2a1645d35d442074547d89b51c552)), closes [#47](https://github.com/cubicecho/ai-router/issues/47)

# [0.16.0](https://github.com/cubicecho/ai-router/compare/v0.15.0...v0.16.0) (2026-11-21)

### Features

* **agents:** /mcp answers an agent call as an MCP task ([37aa32d](https://github.com/cubicecho/ai-router/commit/37aa32d7351f64e3c1069fcde40f85e7cc0ee764)), closes [#50](https://github.com/cubicecho/ai-router/issues/50)

# [0.15.0](https://github.com/cubicecho/ai-router/compare/v0.14.0...v0.15.0) (2026-11-21)

### Features

* **agents:** an agent locks request fields with lockedFields ([8083368](https://github.com/cubicecho/ai-router/commit/8083368561f616b45826fa84c7c0fc5ae443a204))

# [0.14.0](https://github.com/cubicecho/ai-router/compare/v0.13.0...v0.14.0) (2026-11-21)

* feat(agents)!: drop override policies ([906bcfe](https://github.com/cubicecho/ai-router/commit/906bcfe84bd7120523ecc044569797051f8bebec)), closes [agent-core#245](https://github.com/agent-core/issues/245)

### Features

* **web:** group the sidebar, with Users and Settings at its foot ([9aa5432](https://github.com/cubicecho/ai-router/commit/9aa543294fe46d4138da2a30d16b02b8e0821a11))

### BREAKING CHANGES

* the GraphQL OverridePolicy type, the overridePolicies and
  overridePolicy queries, the createOverridePolicy, updateOverridePolicy,
  deleteOverridePolicy and setAgentOverridePolicy mutations, and
  Agent.overridePolicy are removed. Every request field the router doesn't
  read now passes to the agent's model instead of being refused.

# [0.13.0](https://github.com/cubicecho/ai-router/compare/v0.12.0...v0.13.0) (2026-11-20)

* feat(agents)!: a workspace decides which MCP servers each agent uses ([50c3de5](https://github.com/cubicecho/ai-router/commit/50c3de59148ae3c09d7df67eea31904ff9e2d5bb))

### BREAKING CHANGES

* an agent's tools.servers is ignored, and an agent in a
  workspace reaches no MCP servers until a person grants them on the
  workspace's Agents tab. Existing workspaces start with none.

# [0.12.0](https://github.com/cubicecho/ai-router/compare/v0.11.0...v0.12.0) (2026-11-20)

### Features

* **web:** one look for every list, tab and title ([3c8409d](https://github.com/cubicecho/ai-router/commit/3c8409dbad729eea8a682de7ff04d16c55312a02)), closes [#41](https://github.com/cubicecho/ai-router/issues/41)

# [0.11.0](https://github.com/cubicecho/ai-router/compare/v0.10.0...v0.11.0) (2026-11-20)

* feat(agents)!: run agents on agent-core 7's prompt spec ([913a814](https://github.com/cubicecho/ai-router/commit/913a814aff62f492abd496e42985959ec8f8bae3))

### Features

* **web:** edit prompt parts by name, with the modes apps may use and the layout ([4056cc5](https://github.com/cubicecho/ai-router/commit/4056cc59b48c01a842d3dfced2f67f50eb27f645))

### BREAKING CHANGES

* apps send ai_router's fields as agent_core, and read
  progress and the model list's agent marker under agent_core too. The
  task field is removed: send the job as the user message, or as an app
  part. System messages are always taken, after the agent's parts.

# [0.10.0](https://github.com/cubicecho/ai-router/compare/v0.9.0...v0.10.0) (2026-11-19)

### Features

* **runs:** a session's title, how it went and how long it took ([ed0846c](https://github.com/cubicecho/ai-router/commit/ed0846c00d5431de933a8fb4b5b215ea5ef7c7c7))
* **web:** session rows show their title, failures and time ([bdd23a1](https://github.com/cubicecho/ai-router/commit/bdd23a180acca275a9975492247b66b149ebabf6))

# [0.9.0](https://github.com/cubicecho/ai-router/compare/v0.8.0...v0.9.0) (2026-11-19)

### Features

* **runs:** record each run's session, and list sessions ([c46a5a2](https://github.com/cubicecho/ai-router/commit/c46a5a276beaa3177689f15fa6dc7cfb9a9549fe)), closes [#38](https://github.com/cubicecho/ai-router/issues/38)
* **web:** a Sessions tab on the runs screen ([f1c02f6](https://github.com/cubicecho/ai-router/commit/f1c02f6e2904dc8ba2d2161086e9f7909b567c8c)), closes [#38](https://github.com/cubicecho/ai-router/issues/38)

# [0.8.0](https://github.com/cubicecho/ai-router/compare/v0.7.0...v0.8.0) (2026-11-19)

### Bug Fixes

* one RunnableAgent, from start.ts, after merging the cancel and MCP work ([d0a70e2](https://github.com/cubicecho/ai-router/commit/d0a70e2441a5c8801a3613a09344c6c085acea35))

### Features

* **mcp:** offer agents as MCP tools on /mcp ([0df5f90](https://github.com/cubicecho/ai-router/commit/0df5f90698d8422b3fb6e1b9bcdb58eef7706e76)), closes [#31](https://github.com/cubicecho/ai-router/issues/31)
* **models:** check pool targets' health in the background, and weigh targets ([9264e0f](https://github.com/cubicecho/ai-router/commit/9264e0ff43310f51ac2e8379f4622b1a8673e865)), closes [#29](https://github.com/cubicecho/ai-router/issues/29)
* **models:** count usage per pool, and show it on the pool page ([9ec7ebc](https://github.com/cubicecho/ai-router/commit/9ec7ebc411ed71ec8ee74c5deea895285f5020f1)), closes [#23](https://github.com/cubicecho/ai-router/issues/23)
* **models:** let people price models and pools, and show cost beside usage ([35078a7](https://github.com/cubicecho/ai-router/commit/35078a7c419e7f17e74f1475dc2b4e04c5ca1871)), closes [#30](https://github.com/cubicecho/ai-router/issues/30)
* **policies:** several override policies, chosen per agent, with a UI ([7196f56](https://github.com/cubicecho/ai-router/commit/7196f56055f19d7e29ab48e3ee6c9f6b41ffea8c)), closes [#28](https://github.com/cubicecho/ai-router/issues/28)
* **runs:** cancel a running or waiting run with POST /runs/<id>/cancel ([2d027b2](https://github.com/cubicecho/ai-router/commit/2d027b242ed919d6135edacb517b4f040c56591a)), closes [#27](https://github.com/cubicecho/ai-router/issues/27)

# [0.7.0](https://github.com/cubicecho/ai-router/compare/v0.6.0...v0.7.0) (2026-11-19)

### Bug Fixes

* **tools:** reconnect an SSE server that lost the session, and knock on its stream for a login ([9dda76a](https://github.com/cubicecho/ai-router/commit/9dda76ab6874c968b64d70646dc33ba43a64658e)), closes [#21](https://github.com/cubicecho/ai-router/issues/21)
* **web:** the shared tab bar keeps the tabs at their own width, under the title ([2d45d02](https://github.com/cubicecho/ai-router/commit/2d45d029ccf80c3c99542de257f38cf781ed3e9c))

### Features

* **agents:** answer GET /v1/models/{id} with the list's entry, and model_not_found otherwise ([7032826](https://github.com/cubicecho/ai-router/commit/7032826f3438e987e4c6e207b618c05adb333483)), closes [#16](https://github.com/cubicecho/ai-router/issues/16)
* **agents:** give each /v1/models entry the context_length its model reads ([3a1ad8b](https://github.com/cubicecho/ai-router/commit/3a1ad8b762ec62425521bf9f557b5f3976b1d3f7))
* **agents:** ignore unknown stream_options keys when the router ignores unlisted fields ([6c5da32](https://github.com/cubicecho/ai-router/commit/6c5da3251e1618bea605652b5898b13ba13d0d35)), closes [#24](https://github.com/cubicecho/ai-router/issues/24)
* **agents:** prune app tools that duplicate the agent's own instead of refusing them ([d69b130](https://github.com/cubicecho/ai-router/commit/d69b130dafdc3354373f2ed923d4b9923a2f39b8)), closes [#15](https://github.com/cubicecho/ai-router/issues/15)
* **settings:** choose whether /v1 refuses or ignores request fields the policy doesn't list ([8e44873](https://github.com/cubicecho/ai-router/commit/8e44873c4438c83afb590ed179dbdf3be76c143d))
* **tools:** record which run made an admin-server tool call, and show it on the Activity tab ([ff55d8c](https://github.com/cubicecho/ai-router/commit/ff55d8c32d09f1cdde6542a81422726ab0461120)), closes [#20](https://github.com/cubicecho/ai-router/issues/20)
* **web:** drop section headings that repeat their tab's name, keeping descriptions ([0f9fd8e](https://github.com/cubicecho/ai-router/commit/0f9fd8ee6b8915a4e552d97ad6456159bcc7e253)), closes [#25](https://github.com/cubicecho/ai-router/issues/25)

# [0.6.0](https://github.com/cubicecho/ai-router/compare/v0.5.1...v0.6.0) (2026-11-19)

### Features

* **runs:** keep each run's input, and store its events folded ([6239974](https://github.com/cubicecho/ai-router/commit/6239974a778aad3e92db31f08463e59c13c13431))
* **settings:** let an admin set the app-tool cap on a Settings page ([c8dfafa](https://github.com/cubicecho/ai-router/commit/c8dfafa95c9c52a6b4a36a5c07a2c648995b8cb0))
* **tools:** reach servers over SSE, and add HTTP servers with secret headers ([204c6a0](https://github.com/cubicecho/ai-router/commit/204c6a00e7c27e5b2cb51806dc06b3df110a71df))
* **web:** add HTTP servers as their own choice, with headers and SSE ([b6bd7a0](https://github.com/cubicecho/ai-router/commit/b6bd7a0a625773249e81729f8095913707b77828))
* **web:** show a run's input first, and runs and timelines in cards ([61c6e73](https://github.com/cubicecho/ai-router/commit/61c6e7345e7a775ace43c77f3d99740e79069565))

## [0.5.1](https://github.com/cubicecho/ai-router/compare/v0.5.0...v0.5.1) (2026-11-19)

### Bug Fixes

* **web:** pages use the page column, so the body is inset under the title ([fbda9bf](https://github.com/cubicecho/ai-router/commit/fbda9bf7a88657d6b2051554a006a19fd1a4b26f)), closes [cubicecho/cubeui#542](https://github.com/cubicecho/cubeui/issues/542)

# [0.5.0](https://github.com/cubicecho/ai-router/compare/v0.4.0...v0.5.0) (2026-11-19)

### Bug Fixes

* **web:** the first Refresh of a provider's models asks the provider again ([1a80f56](https://github.com/cubicecho/ai-router/commit/1a80f569f8ffb97abe4d144f7cd12bf338e6ce4a))

### Features

* **web:** provider, pool and MCP server pages open in tabs, full width ([c4af8a9](https://github.com/cubicecho/ai-router/commit/c4af8a9d1cf28c0cd68de2b2afbb84cc5ff789f9))
* **web:** runs are list rows, and the run page has Timeline, Details and Raw events tabs ([0719ae0](https://github.com/cubicecho/ai-router/commit/0719ae09c1c43a82d2a2f17e0cdc8ef99b86fc9d))
* **web:** Servers is MCP Servers, at /mcp-servers, and the cubeui tabs are installed ([1c2429a](https://github.com/cubicecho/ai-router/commit/1c2429aa9d665a19018ad95d0de5e75c156ea8e2))
* **web:** tabSearch keeps a detail page's open tab in the address bar ([fa8cbf9](https://github.com/cubicecho/ai-router/commit/fa8cbf98588ac5423c90d590267edfe746798ad5))
* **web:** the agent editor is a form, with the JSON a switch away ([78d753a](https://github.com/cubicecho/ai-router/commit/78d753a14b54c8d9fe74c4b99ae789ee87bdd98c))
* **web:** the agent page has Overview, Drafts, History, Workspaces, Runs and Usage tabs ([c9937db](https://github.com/cubicecho/ai-router/commit/c9937dbe0bfc316163ff3399440f2f17cc6e92df))
* **web:** the providers, pools and MCP Servers lists run full width ([54fc74d](https://github.com/cubicecho/ai-router/commit/54fc74d1aa1332a7668bfe1bc0a328a4f309de7b))
* **web:** the workspace page is tabbed, Agents, Keys, MCP and Usage, at full width ([41630ec](https://github.com/cubicecho/ai-router/commit/41630ec11ceed4eebcdc12fa270b58557b57c7a6))
* **web:** the workspaces and users lists run full width, with counts on each row ([48051db](https://github.com/cubicecho/ai-router/commit/48051db46f1abfa875a638a9628f704b0583353d))

# [0.4.0](https://github.com/cubicecho/ai-router/compare/v0.3.0...v0.4.0) (2026-11-18)

### Features

* **agents:** agent-core 6, whose run events name an exchange where they said step ([2fac95e](https://github.com/cubicecho/ai-router/commit/2fac95e8265430a4904f53901c617a9c9d0416e0))

# [0.3.0](https://github.com/cubicecho/ai-router/compare/v0.2.0...v0.3.0) (2026-11-18)

### Bug Fixes

* **admin:** a run reaches only its own workspace's instances of a server ([3f0d6a6](https://github.com/cubicecho/ai-router/commit/3f0d6a6e7b88e8813d728a888345e2ee9aa10da2))

### Features

* **admin:** the admin server ai-router, connected in process ([d847b25](https://github.com/cubicecho/ai-router/commit/d847b25749d75f9db0b43e6df4f2164cb49fa1f6))
* **agents:** drafts from agent runs, discarding them, and auto-promote ([3bbd463](https://github.com/cubicecho/ai-router/commit/3bbd463501b3021c795f43b5c036e851566ab344))
* **db:** admin-server roles on server entries, and who saved a revision ([ee0f1db](https://github.com/cubicecho/ai-router/commit/ee0f1db3cb08edb499c3c5be8a71da356f1e5852))
* **graphql:** permissions read from casl abilities, with roles for agent runs ([2a3e410](https://github.com/cubicecho/ai-router/commit/2a3e4109c99975283e8c34d6ee98860a490db968))
* **tools:** the admin server's row, with a built-in transport, and roles on its entries ([5b40946](https://github.com/cubicecho/ai-router/commit/5b40946422e59901a90b03d152779b8e6bb4acfb))
* **web:** the admin server marked built in, and roles on its workspace entries ([6a5a8ca](https://github.com/cubicecho/ai-router/commit/6a5a8ca92290d23dfc1d5fee591863a1ca16e09f))

# [0.2.0](https://github.com/cubicecho/ai-router/compare/v0.1.2...v0.2.0) (2026-11-18)

### Features

* **models:** a pool sends a call on when its target can't be reached ([804bf67](https://github.com/cubicecho/ai-router/commit/804bf67845798d147b7972cddcd8e03199a460b3))

# [0.2.0](https://github.com/cubicecho/ai-router/compare/v0.1.2...v0.2.0) (2026-11-18)

### Features

* **models:** a pool sends a call on when its target can't be reached ([804bf67](https://github.com/cubicecho/ai-router/commit/804bf67845798d147b7972cddcd8e03199a460b3))

## [0.1.2](https://github.com/cubicecho/ai-router/compare/v0.1.1...v0.1.2) (2026-11-18)

### Bug Fixes

* **tools:** starting a server login sends the server's header secrets ([073226f](https://github.com/cubicecho/ai-router/commit/073226f2604dd3317ed171d1f28b7e62b02b3b4e))

## [0.1.1](https://github.com/cubicecho/ai-router/compare/v0.1.0...v0.1.1) (2026-11-18)

### Bug Fixes

* **auth:** only failed sign-ins count against the limit ([a31dd61](https://github.com/cubicecho/ai-router/commit/a31dd61bc87da819807686f0613261d0e8f944e0))

# [0.1.0](https://github.com/cubicecho/ai-router/compare/v0.0.0...v0.1.0) (2026-11-18)

* feat!: run on Postgres only; PGlite is for the tests ([b2f1985](https://github.com/cubicecho/ai-router/commit/b2f1985c61754138f1d0b6eeb6f1d79a1ce0315d))

### Bug Fixes

* **agents:** let the default policy take llama.cpp's repeat_penalty ([779d83f](https://github.com/cubicecho/ai-router/commit/779d83fa92e3e792c1323d1dff550cf0959b6c76))
* **models:** free a pool slot when the caller gives up without reading the answer ([8f1992c](https://github.com/cubicecho/ai-router/commit/8f1992c513b888d01bfd803e07704c4da42b29fd))
* **models:** no break-off warning when the caller cancels with a read waiting ([8f67b68](https://github.com/cubicecho/ai-router/commit/8f67b6874d8b168500a553d07f4c3287f2186aa5))
* **usage:** write counts and calls whose provider, server or workspace was deleted before the write ([e55dfa0](https://github.com/cubicecho/ai-router/commit/e55dfa0cee22dbf7ddfcce6c993e9731aa8e7655))
* **web:** the pools page loads again, and a pool's targets load whole ([771975d](https://github.com/cubicecho/ai-router/commit/771975df0c263f32777840db2abc5d50663c8fb5))

### Features

* **agents:** a run with an Idempotency-Key outlives its connection ([a77c6a3](https://github.com/cubicecho/ai-router/commit/a77c6a3c79df344dbe4051bec742b625a5355944))
* **agents:** agents, revisions and rollback, warnings, and the default override policy ([0494e2b](https://github.com/cubicecho/ai-router/commit/0494e2b258a20810372acd2ab0c3fe336bf6a96c))
* **agents:** app tools, handed back and resumed as the same run ([8dcfffc](https://github.com/cubicecho/ai-router/commit/8dcfffc684baac00a257de915a445693921dc8d8))
* **agents:** conversations, named by X-Conversation-Id ([df88cac](https://github.com/cubicecho/ai-router/commit/df88caccc20d8eb024498610eb0b415c0ec688f7))
* **agents:** progress events in the answer, with ai_router.progress ([24ffac5](https://github.com/cubicecho/ai-router/commit/24ffac56cd4127dfea4d0fdd61d1838aa80593e3))
* **agents:** run agents on the agents endpoint /v1 ([cfe14d7](https://github.com/cubicecho/ai-router/commit/cfe14d7ad64e514ffab9b308855fbdb9e5dc7713)), closes [agent-core#224](https://github.com/agent-core/issues/224)
* **agents:** store run events, and serve run records at /runs ([8aa42eb](https://github.com/cubicecho/ai-router/commit/8aa42eb3cd3ceda0662b274b87df0e6c70fd5855))
* attribute tool and model calls to the agent run that made them ([8f8eb04](https://github.com/cubicecho/ai-router/commit/8f8eb04ffe2225202284fe56003a71ff6d25ad8b))
* **models:** providers, pools and forwarding, for agent runs ([6851022](https://github.com/cubicecho/ai-router/commit/6851022dba4d80fb7fb9cf7a0aec1507edec91e2)), closes [agent-core#224](https://github.com/agent-core/issues/224)
* one name rule for every router name, as the old routers have it ([bffb991](https://github.com/cubicecho/ai-router/commit/bffb99106311471616a8a97fe777ceb30c7993c3))
* scaffold the router's server: database, sign-in, roles, workspaces and keys ([af95cb0](https://github.com/cubicecho/ai-router/commit/af95cb0eabd94e545a0cd1d82afe48dca4ba86de))
* **tools:** MCP servers, installs, instances and server login, for agent runs ([17c5621](https://github.com/cubicecho/ai-router/commit/17c5621b5c114a2f070c46141d05391f53ddfd35))
* **tools:** shared groups for mounted folders, and a user id per workspace instance ([ff02ce7](https://github.com/cubicecho/ai-router/commit/ff02ce7174494af76e9d3651c18437094ad72a22))
* **tools:** the shapes a server is stored and run with, and the MCP SDK ([6d75e79](https://github.com/cubicecho/ai-router/commit/6d75e79923c2b196b992cce623217fe64cbc2579))
* **web:** agents, their history, and which agents a workspace offers ([7e2d2ec](https://github.com/cubicecho/ai-router/commit/7e2d2ec5b73b49d05dd8f2d176a58780a3c24cc5))
* **web:** providers, pools and usage pages ([773019b](https://github.com/cubicecho/ai-router/commit/773019bcf645e6926dbab43c992100170f0d520c))
* **web:** runs pages ([a8062d7](https://github.com/cubicecho/ai-router/commit/a8062d7ecc06e04fb2f7493be660e7fd7da3cb7b))
* **web:** servers, registries, server entries and activity pages ([cd91168](https://github.com/cubicecho/ai-router/commit/cd9116800cbf723c12b0e51e084ad920ce223e2b))
* **web:** the UI shell: sign-in, workspaces and their keys, users ([9d4ba4c](https://github.com/cubicecho/ai-router/commit/9d4ba4c7c19030a4f42f505e62a20ee295d328e5))
* **web:** waiting and expired runs, and stored events on the run page ([adfe8ca](https://github.com/cubicecho/ai-router/commit/adfe8caa8c6e023b391ad235a047f14bcdd2519f))

### BREAKING CHANGES

* a router that ran on PGlite under DATA_DIR no longer
  starts. Nothing has been released yet.
