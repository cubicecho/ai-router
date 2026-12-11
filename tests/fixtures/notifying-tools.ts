// What the notifying fixture server (`notifying-server.ts`) is started with and says, for the tests that read it.

/** The argument that starts it on the 2025 protocol only. */
export const LEGACY_FLAG = '--legacy';

/** Its resource, which `touch` marks updated. */
export const NOTIFYING_URI = 'fixture://changing';

/** The logger its log lines name. */
export const NOTIFYING_LOGGER = 'fixture';

/** The legacy server's tool that answers the URIs it holds subscriptions on and the log level it was set to. */
export const HELD_TOOL = 'held';
