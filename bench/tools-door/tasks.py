"""The eight tasks, one per target tool, asked the way a person would and never naming a tool.

A task passes when the answer carries its tool's receipt, which only a call with the right arguments answers.
"""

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
SUFFIX = " Do it with the company tools you have, then tell me the receipt the tool gave you."

TASKS = [
    {"id": t["name"].replace("_", "-"), "server": t["server"], "tool": t["name"], "near_server": t["near"]["server"],
     "near": t["near"]["name"], "receipt": t["receipt"], "prompt": PROMPTS[t["name"]] + SUFFIX}
    for t in TARGETS
]


def grade(task, answer):
    return task["receipt"] in answer
