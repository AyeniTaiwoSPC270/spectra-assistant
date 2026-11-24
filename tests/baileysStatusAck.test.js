import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Baileys 7.0.0-rc14 never acks WhatsApp's new top-level <status> stanzas, so the
 * server closes the stream every ~50 minutes with "Stream Errored (ack)" and holds
 * back inbound messages behind the unacked status. The fix is upstream PR #2883,
 * applied here as patches/@whiskeysockets+baileys+7.0.0-rc14.patch by postinstall.
 *
 * This test fails loudly if a reinstall drops the patch: without it the reconnect
 * loop returns.
 */
test("the installed Baileys acks top-level status stanzas", () => {
  const source = readFileSync(
    new URL("../node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /const handleStatus = async \(node\)/, "handleStatus is present");
  assert.match(source, /ws\.on\('CB:status'/, "status stanzas are listened for");
  assert.match(source, /\['status', handleStatus\]/, "offline status nodes go through the queue");
  assert.match(source, /await sendMessageAck\(node\)/, "the status stanza is acked");
});
