// Optional cross-repository smoke. Use a trusted sibling checkout of TipTap.
// Only synthetic local profiles are read. No external account access or delivery.
import assert from "node:assert/strict";
import { InMemoryStore } from "../../TipTap/apps/api/dist/store.js";
import { OpenMindCardExchange } from "../../TipTap/apps/api/dist/openmind-card.js";
import { H2H_VERSION, artifactSha256 } from "../src/protocol.js";
import { reviewSocialReply } from "../src/social-review.js";

const store = new InMemoryStore();
const now = Date.parse("2026-12-11T10:00:00Z");
const expiresAt = now + 60_000;
function member(displayName) {
  const { id } = store.createOrGetAppleUser({ appleUserId: "synthetic-" + displayName, displayName });
  store.updateProfile(id, { is18Plus: true, title: displayName + " role", bio: "EXCLUDED" });
  return id;
}
const owner = member("Alice");
const reader = member("Bob");
const invite = store.createDirectConnectInvite(owner);
const { connection } = store.acceptDirectConnectInvite(reader, invite.token);
const exchange = new OpenMindCardExchange(store, connection.id, () => now);
function optIn(actor, receive) {
  const choice = { offer: ["displayName", "title"], receive, expiresAt };
  exchange.confirm(actor, exchange.preview(actor, choice));
}

// Do not construct even a private brief until this specific recipient can
// read the allowed projection. No access to the owner's raw profile here.
function prepare() {
  const share = exchange.readForReview(reader);
  if (!share) throw new Error("No shared card");
  const { card, approvalRevision } = share;
  const cardGrant = "fixture:card:" + approvalRevision;
  assert.deepEqual(card, { displayName: "Alice" });
  assert.deepEqual(exchange.read(owner), { title: "Bob role" });
  const digest = artifactSha256(card);
  const source = {
    id: "card", provider: "tiptap-local", uri: "urn:tiptap:synthetic:card",
    coverage: "partial", supplied_by: "authorized_connector", sha256: digest
  };
  const base = {
    protocol: H2H_VERSION, thread_id: connection.id, sent_at: new Date(now).toISOString(),
    audience: { kind: "humans", ids: [reader] }, intent: { type: "inform" }
  };
  const policy = {
    classification: "direct", forwarding: "deny", expires_at: new Date(expiresAt).toISOString()
  };
  const brief = {
    ...base, kind: "brief", message_id: "synthetic-card",
    sender: { human_id: owner, agent_id: "demo:owner" },
    policy: { ...policy, permitted_operations: ["draft_reply"], grant_ref: cardGrant },
    artifact: {
      summary: JSON.stringify(card), sources: [source],
      limitations: ["Mutually selected fields only. No permission to redistribute."]
    }
  };
  const proposal = {
    ...base, kind: "reply_proposal", message_id: "synthetic-draft",
    sender: { human_id: reader, agent_id: "demo:reader" },
    policy: { ...policy, permitted_operations: ["read"], grant_ref: "fixture:draft" },
    relation: { type: "responds_to", message_id: brief.message_id },
    // Independent synthetic text. No automatic copy of any profile values.
    artifact: { summary: "Synthetic follow-up draft.", sources: [] }
  };
  const destination = { platform: "tiptap", account: reader, target: owner, audience: "direct" };
  const input = { brief, proposal, destination };
  // The trusted fixture host fixes the input digests before review.
  const grants = new Map([
    [cardGrant, ["draft_reply", artifactSha256(brief)]],
    ["fixture:draft", ["read", artifactSha256(proposal)]]
  ]);
  const checks = {
    now: () => now, revokedIds: new Set(),
    verifyGrant({ principalId, grantRef, operation, envelope }) {
      const grant = grants.get(grantRef);
      return principalId === reader && grant?.[0] === operation && grant[1] === artifactSha256(envelope);
    },
    verifyAudience: ({ principalId, audience }) =>
      principalId === reader && audience.ids.length === 1 && audience.ids[0] === reader,
    verifySourceAccess({ principalId }) {
      const current = exchange.readForReview(principalId);
      return current !== null && current.approvalRevision === approvalRevision &&
        artifactSha256(current.card) === digest;
    },
    verifyDestination: ({ destination: d }) => d.platform === "tiptap" && d.account === reader &&
      d.target === owner && d.audience === "direct",
    verifyLocalReview: (challenge, click) => click?.id === challenge.id &&
      click.revision === challenge.revision && click.actor === reader
  };
  return { input, start: () => reviewSocialReply(input, reader, checks) };
}

const click = ({ preview }) => ({ actor: reader, id: preview.id, revision: preview.revision });
optIn(owner, ["title"]);
assert.throws(prepare, /No shared card/);
optIn(reader, ["displayName"]);
const { input, start } = prepare();
assert(!JSON.stringify(input).includes("EXCLUDED"));
const session = await start();
assert.equal(session.preview.text, input.proposal.artifact.summary);
assert.deepEqual(session.preview.destination, input.destination);
const outcome = await session.confirm(input, reader, click(session));
assert.equal(outcome.status, "reviewed_locally");
assert.equal(outcome.sent, false);

for (const change of ["text", "target"]) {
  const review = await start();
  const edited = structuredClone(input);
  if (change === "text") edited.proposal.artifact.summary += " ";
  else edited.destination.target = "another-recipient";
  await assert.rejects(review.confirm(edited, reader, click(review)), /Review changed/);
}
const pending = await start();
const beforeRenewal = await start();
exchange.withdraw(owner);
await assert.rejects(pending.confirm(input, reader, click(pending)), /SOURCE_ACCESS_DENIED/);
await assert.rejects(start(), /SOURCE_ACCESS_DENIED/);
assert.throws(prepare, /No shared card/);
// Same recipient and content, but a different authorization. Neither the
// outstanding review nor the previous brief may be silently reactivated.
optIn(owner, ["title"]);
optIn(reader, ["displayName"]);
await assert.rejects(beforeRenewal.confirm(input, reader, click(beforeRenewal)), /SOURCE_ACCESS_DENIED/);
await assert.rejects(start(), /SOURCE_ACCESS_DENIED/);
const fresh = prepare();
assert.equal(fresh.input.brief.artifact.summary, input.brief.artifact.summary);
const renewed = await fresh.start();
assert.notEqual(renewed.preview.revision, session.preview.revision);
const reviewed = await renewed.confirm(fresh.input, reader, click(renewed));
assert.equal(reviewed.status, "reviewed_locally");
assert.equal(reviewed.sent, false);
console.log("PASS: two-sided selection, exact local review, withdrawal, identical reapproval. Sent: false.");
