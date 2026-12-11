"""Puts the catalogue on an ai-router and makes a folder per condition.

    python3 setup.py <ai-router url> <conditions dir>

Writes catalogue.json beside this file, adds each of its servers to ai-router as a command server running
fixture-server.ts, and makes the workspaces `bench-small` (20 tools) and `bench-large` (200). Servers and workspaces
already there by name are kept, so it can run again. Each condition is `<arm>__<size>`:

- `search`: Claude Code as it ships: MCP tools deferred behind its tool search.
- `eager`: ENABLE_TOOL_SEARCH=false, so every tool's full schema is in every request.
- `loader`: the same servers in a workspace in loader mode (`<workspace>-loader`): `search_tools`, `load_tools` and
  `call_tool` only.
- `loader-hook`: loader mode, and a UserPromptSubmit hook (`ai-router-worker/tools-hook.ts --mode load`) that adds the
  door's five best matches for the prompt, with their definitions, before the first turn.
"""

import json
import pathlib
import shutil
import sys
import urllib.request

import corpus

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
HOOK = REPO / "ai-router-worker" / "tools-hook.ts"
# arm: (env, whether its workspace is in loader mode, whether it has the prompt hook)
ARMS = {"search": ({}, False, False), "eager": ({"ENABLE_TOOL_SEARCH": "false"}, False, False),
        "loader": ({}, True, False), "loader-hook": ({}, True, True)}
SIZES = {"small": "bench-small", "large": "bench-large"}


def gql(url, query, variables=None):
    body = json.dumps({"query": query, "variables": variables or {}}).encode()
    req = urllib.request.Request(f"{url}/graphql", body, {"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as r:
        answer = json.load(r)
    if answer.get("errors"):
        raise SystemExit(f"GraphQL: {answer['errors']}")
    return answer["data"]


def main():
    url, conds = sys.argv[1].rstrip("/"), pathlib.Path(sys.argv[2]).resolve()
    catalogue = corpus.build()
    cat_path = HERE / "catalogue.json"
    cat_path.write_text(json.dumps(catalogue, indent=1))
    node = shutil.which("node")
    have = gql(url, "{ servers { id name } workspaces { id slug } }")
    server_ids = {s["name"]: s["id"] for s in have["servers"]}
    workspace_ids = {w["slug"]: w["id"] for w in have["workspaces"]}

    missing = [name for name in catalogue["servers"] if name not in server_ids]
    if missing:
        made = gql(url, "mutation($v: [CreateServerInput!]!) { createServers(values: $v) { id name } }", {"v": [
            {"name": name, "kind": "command", "command": node,
             "args": [str(HERE / "fixture-server.ts"), str(cat_path), name]} for name in missing]})
        server_ids.update({s["name"]: s["id"] for s in made["createServers"]})

    workspaces = [(slug, servers, mode) for slug, servers in catalogue["workspaces"].items()
                  for slug, mode in ((slug, "list"), (f"{slug}-loader", "loader"))]
    for slug, servers, mode in workspaces:
        if slug in workspace_ids:
            continue
        made = gql(url, "mutation($v: CreateWorkspaceInput!) { createWorkspace(values: $v) { id } }",
                   {"v": {"slug": slug, "name": slug, "toolMode": mode}})
        workspace_ids[slug] = made["createWorkspace"]["id"]
        gql(url, "mutation($v: [CreateWorkspaceServerInput!]!) { createWorkspaceServers(values: $v) { serverId } }",
            {"v": [{"workspaceId": workspace_ids[slug], "serverId": server_ids[s]} for s in servers]})

    for arm, (env, is_loader, has_hook) in ARMS.items():
        for size, slug in SIZES.items():
            door = f"{url}/mcp/w/{slug}-loader" if is_loader else f"{url}/mcp/w/{slug}"
            d = conds / f"{arm}__{size}"
            (d / ".claude").mkdir(parents=True, exist_ok=True)
            (d / ".mcp-config.json").write_text(json.dumps(
                {"mcpServers": {"acme": {"type": "http", "url": door}}}, indent=1))
            settings = {"env": env}
            if has_hook:
                command = f"{node} {HOOK} --url {door} --mode load --limit 5 --timeout 10000"
                settings["hooks"] = {"UserPromptSubmit": [{"hooks": [{"type": "command", "command": command}]}]}
            (d / ".claude" / "settings.json").write_text(json.dumps(settings, indent=1))
    print(f"{len(catalogue['servers'])} servers, workspaces {', '.join(catalogue['workspaces'])}; conditions in {conds}")


if __name__ == "__main__":
    main()
