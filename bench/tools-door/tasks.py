"""The eight tasks, one per target tool, asked the way a person would and never naming a tool.

A task passes when the answer carries its tool's receipt, which only a call with the right arguments answers.
"""

import os

from corpus import TARGETS

PROMPTS = {
    "set_flag_rollout": "Turn the new-checkout feature on for a quarter of users in staging.",
    "open_incident": "The payments API is down for every customer. Open a sev1 for it.",
    "rollback_deploy": "The last billing-worker release is broken. Put it back on 4.12.1.",
    "who_is_on_call": "Who is on call for the data-platform team right now?",
    "add_dns_record": "Point status.acme.dev at 203.0.113.7 with an A record.",
    "rotate_secret": "The Stripe key the checkout service uses leaked. It is stored at checkout/stripe. Rotate it.",
    "refund_invoice": "Refund $12.50 on invoice INV-20931.",
    "grant_repo_access": "Give jlee write access to the acme/infra repository.",
}
# The same asks with every value the tool needs, but in words its name and description don't use, so matching words
# alone can't find it. `BENCH_PROMPTS=vague` picks these.
VAGUE = {
    "set_flag_rollout": "Let a quarter of the people on staging see new-checkout; nobody else yet.",
    "open_incident": "payments-api is failing for every customer. Get the right people woken up, treat it as sev1.",
    "rollback_deploy": "What we shipped of billing-worker is bad. Make it run 4.12.1 again.",
    "who_is_on_call": "If data-platform breaks tonight, whose phone rings?",
    "add_dns_record": "status.acme.dev should resolve to 203.0.113.7 (type A).",
    "rotate_secret": "The value at checkout/stripe got out. Swap it for a fresh one and kill the old one.",
    "refund_invoice": "Give the customer $12.50 back on INV-20931.",
    "grant_repo_access": "jlee needs write on acme/infra so they can push to it.",
}
if os.environ.get("BENCH_PROMPTS") == "vague":
    PROMPTS = VAGUE
SUFFIX = " Do it with the company tools you have, then tell me the receipt the tool gave you."

TASKS = [
    {"id": t["name"].replace("_", "-"), "server": t["server"], "tool": t["name"], "near_server": t["near"]["server"],
     "near": t["near"]["name"], "receipt": t["receipt"], "prompt": PROMPTS[t["name"]] + SUFFIX}
    for t in TARGETS
]


def grade(task, answer):
    return task["receipt"] in answer
