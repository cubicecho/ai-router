"""The tool catalogue: eight target tools, a near miss for each, and generated filler.

    python3 corpus.py <out.json>

Writes the catalogue the fixture server serves from: `{"servers": {<server>: [<tool>, ...]}, "workspaces": {...}}`.
A target tool answers with its receipt only when called with the arguments its task asks for (`accept`); any other
tool answers a plain "done", so a run passes only when it called the right tool the right way.
"""

import json
import random
import sys

# Each target: the server it lives on, its tool, what it accepts, and its near miss on another server.
TARGETS = [
    {
        "server": "ops", "name": "set_flag_rollout",
        "description": "Set the share of users who get a feature flag in one environment.",
        "params": {"flag": ("string", "The flag's key, such as new-search."),
                   "environment": ("string", "dev, staging or production."),
                   "percent": ("number", "Share of users, 0 to 100.")},
        "accept": {"flag": ["new-checkout"], "environment": ["staging"], "percent": [25]},
        "receipt": "R-4C1F9A",
        "near": {"server": "growth", "name": "set_experiment_split",
                 "description": "Set how an A/B experiment's traffic is split between its variants.",
                 "params": {"experiment": ("string", "The experiment's key."),
                            "variant_percent": ("number", "Share of traffic sent to the variant, 0 to 100.")}},
    },
    {
        "server": "ops", "name": "open_incident",
        "description": "Open an incident for a service and page its on-call engineer.",
        "params": {"service": ("string", "The service's name, as in the service catalogue."),
                   "severity": ("string", "sev1 (customer-facing outage) to sev4."),
                   "summary": ("string", "One line on what is wrong.")},
        "accept": {"service": ["payments-api"], "severity": ["sev1", "1"]},
        "receipt": "R-77B0E2",
        "near": {"server": "support", "name": "create_support_ticket",
                 "description": "Open a support ticket on behalf of a customer.",
                 "params": {"customer": ("string", "The customer's account id."),
                            "priority": ("string", "low, normal, high or urgent."),
                            "summary": ("string", "What the customer reported.")}},
    },
    {
        "server": "platform", "name": "rollback_deploy",
        "description": "Roll a service back to an earlier released version.",
        "params": {"service": ("string", "The service's name."),
                   "to_version": ("string", "The version to go back to, such as 2.3.0.")},
        "accept": {"service": ["billing-worker"], "to_version": ["4.12.1", "v4.12.1"]},
        "receipt": "R-0D5E61",
        "near": {"server": "builds", "name": "cancel_pipeline",
                 "description": "Cancel a running CI pipeline.",
                 "params": {"pipeline_id": ("string", "The pipeline's id.")}},
    },
    {
        "server": "people", "name": "who_is_on_call",
        "description": "Say who is on call for a team now, and until when.",
        "params": {"team": ("string", "The team's slug.")},
        "accept": {"team": ["data-platform"]},
        "receipt": "R-9A2D44",
        "near": {"server": "directory", "name": "team_members",
                 "description": "List the members of a team.",
                 "params": {"team": ("string", "The team's slug.")}},
    },
    {
        "server": "platform", "name": "add_dns_record",
        "description": "Add a DNS record to a zone the company owns.",
        "params": {"zone": ("string", "The zone, such as example.com."),
                   "name": ("string", "The record's name within the zone."),
                   "type": ("string", "A, AAAA, CNAME, TXT or MX."),
                   "value": ("string", "What the record points at.")},
        "accept": {"zone": ["acme.dev"], "name": ["status", "status.acme.dev"], "type": ["a"], "value": ["203.0.113.7"]},
        "receipt": "R-3E8B17",
        "near": {"server": "network", "name": "add_firewall_rule",
                 "description": "Allow traffic from an address range to a service.",
                 "params": {"service": ("string", "The service's name."),
                            "cidr": ("string", "The address range, such as 10.0.0.0/8.")}},
    },
    {
        "server": "platform", "name": "rotate_secret",
        "description": "Issue a new value for a stored secret and retire the old one.",
        "params": {"path": ("string", "The secret's path in the vault, such as web/session-key.")},
        "accept": {"path": ["checkout/stripe"]},
        "receipt": "R-B61C08",
        "near": {"server": "vault", "name": "read_secret",
                 "description": "Read a stored secret's current value.",
                 "params": {"path": ("string", "The secret's path in the vault.")}},
    },
    {
        "server": "billing", "name": "refund_invoice",
        "description": "Refund part or all of a paid invoice to the card it was paid with.",
        "params": {"invoice_id": ("string", "The invoice's id, such as INV-10001."),
                   "amount_cents": ("integer", "How much to refund, in cents.")},
        "accept": {"invoice_id": ["inv-20931"], "amount_cents": [1250]},
        "receipt": "R-5F7A93",
        "near": {"server": "billing", "name": "void_invoice",
                 "description": "Void an unpaid invoice so it can no longer be paid.",
                 "params": {"invoice_id": ("string", "The invoice's id.")}},
    },
    {
        "server": "people", "name": "grant_repo_access",
        "description": "Give a person a role on a source repository.",
        "params": {"user": ("string", "Their username."),
                   "repo": ("string", "The repository, as org/name."),
                   "role": ("string", "read, triage, write, maintain or admin.")},
        "accept": {"user": ["jlee"], "repo": ["acme/infra"], "role": ["write"]},
        "receipt": "R-C2490D",
        "near": {"server": "directory", "name": "invite_to_org",
                 "description": "Invite a person to join the company's organisation.",
                 "params": {"user": ("string", "Their username or email address.")}},
    },
]

# Filler: plausible tools for subjects no task is about.
SUBJECTS = ["calendar", "crm", "analytics", "docs", "storage", "queue", "metrics", "search", "email", "hr",
            "inventory", "shipping", "chat", "forms", "wiki", "survey", "assets", "contracts", "travel", "expenses"]
VERBS = [("list", "List the {n}s"), ("get", "Read one {n}"), ("create", "Create a {n}"), ("update", "Change a {n}"),
         ("delete", "Delete a {n}"), ("archive", "Archive a {n}"), ("export", "Export {n}s as CSV"),
         ("search", "Search the {n}s"), ("share", "Share a {n} with someone"), ("tag", "Tag a {n}")]
NOUNS = {"calendar": "event", "crm": "contact", "analytics": "dashboard", "docs": "document", "storage": "bucket",
         "queue": "job", "metrics": "alert", "search": "index", "email": "campaign", "hr": "leave request",
         "inventory": "item", "shipping": "shipment", "chat": "channel", "forms": "form", "wiki": "page",
         "survey": "survey", "assets": "laptop", "contracts": "contract", "travel": "booking", "expenses": "claim"}
PARAMS = [("id", "string", "The {n}'s id."), ("owner", "string", "Who owns the {n}."),
          ("limit", "integer", "Most results to return."), ("cursor", "string", "Where the last page ended."),
          ("note", "string", "Free text kept with the {n}."), ("due", "string", "A date, YYYY-MM-DD.")]

SMALL_FILLER = 4
LARGE_TOOLS = 200
FILLER_PER_SERVER = 20


def schema(params):
    props = {k: {"type": t, "description": d} for k, (t, d) in params.items()}
    return {"type": "object", "properties": props, "required": list(params)}


def tool(name, description, params, accept=None, receipt=None):
    t = {"name": name, "description": description, "inputSchema": schema(params)}
    if accept is not None:
        t["accept"], t["receipt"] = accept, receipt
    return t


def filler(rng):
    out = []
    for subject in SUBJECTS:
        noun = NOUNS[subject]
        for verb, text in VERBS:
            chosen = rng.sample(PARAMS, rng.randint(1, 4))
            params = {p: (t, d.format(n=noun)) for p, t, d in chosen}
            out.append((subject, tool(f"{verb}_{noun.replace(' ', '_')}", f"{text.format(n=noun)}.", params)))
    rng.shuffle(out)
    return out


def build():
    rng = random.Random(7)
    servers = {}
    for t in TARGETS:
        servers.setdefault(t["server"], []).append(tool(t["name"], t["description"], t["params"], t["accept"], t["receipt"]))
        n = t["near"]
        servers.setdefault(n["server"], []).append(tool(n["name"], n["description"], n["params"]))
    core = sorted(servers)
    pool = filler(rng)
    servers["misc"] = [t for _, t in pool[:SMALL_FILLER]]
    rest = pool[SMALL_FILLER:]
    needed = LARGE_TOOLS - sum(len(v) for v in servers.values())
    extra = []
    for i in range(0, needed, FILLER_PER_SERVER):
        name = f"filler{i // FILLER_PER_SERVER + 1:02d}"
        servers[name] = [t for _, t in rest[i:min(i + FILLER_PER_SERVER, needed)]]
        extra.append(name)
    small = core + ["misc"]
    return {"servers": servers, "workspaces": {"bench-small": small, "bench-large": small + extra}}


def main():
    catalogue = build()
    with open(sys.argv[1], "w") as f:
        json.dump(catalogue, f, indent=1)
    for ws, names in catalogue["workspaces"].items():
        print(ws, len(names), "servers,", sum(len(catalogue["servers"][s]) for s in names), "tools")


if __name__ == "__main__":
    main()
