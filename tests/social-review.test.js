import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reviewSocialReply } from "../src/social-review.js";

const fixture = name => JSON.parse(readFileSync(new URL("../examples/" + name + ".json", import.meta.url)));
const actor = "demo:bob";
const clock = Date.parse("2026-12-11T10:00:00Z");
function setup() {
  const brief = fixture("brief");
  brief.policy.classification = "public";
  const proposal = fixture("reply-proposal");
  const destination = { platform: "linkedin", account: "demo:bob", target: "post:synthetic", audience: "public" };
  const input = { brief, proposal, destination };
  const checks = {
    now: () => clock,
    revokedIds: new Set(),
    verifyGrant: ({ principalId }) => principalId === actor,
    verifyAudience: () => true,
    verifySourceAccess: () => true,
    verifyDestination: ({ destination }) => destination.target === "post:synthetic",
    verifyLocalReview: (challenge, proof) => challenge.id === proof?.id &&
      challenge.revision === proof?.revision && proof?.confirmedBy === actor
  };
  return { input, checks, start: () => reviewSocialReply(input, actor, checks) };
}
const proof = ({ preview }) => ({ id: preview.id, revision: preview.revision, confirmedBy: actor });

test("private review shows the exact text, target and source limitations without sending", async () => {
  const { input, start } = setup();
  input.brief.artifact.summary = "PRIVATE BRIEF. Do not append.";
  const session = await start();
  assert.equal(session.preview.text, input.proposal.artifact.summary);
  assert.deepEqual(session.preview.destination, input.destination);
  assert.deepEqual(session.preview.sources, [{ id: "s1", coverage: "full" }]);
  assert(!JSON.stringify(session.preview).includes("PRIVATE BRIEF"));
  assert.throws(() => { session.preview.destination.target = "other"; });
  const first = session.confirm(input, actor, proof(session));
  await assert.rejects(session.confirm(input, actor, proof(session)), /closed/);
  assert.deepEqual(await first, { status: "reviewed_locally", revision: session.preview.revision, sent: false });
});

for (const field of ["text", "platform", "account", "target", "audience", "evidence", "policy"]) {
  test("changing " + field + " requires fresh review", async () => {
    const { input, start } = setup();
    const session = await start();
    if (field === "text") input.proposal.artifact.summary += " ";
    else if (field === "evidence") input.brief.artifact.sources[0].id = "other";
    else if (field === "policy") input.proposal.policy.grant_ref = "other";
    else input.destination[field] = "direct";
    await assert.rejects(session.confirm(input, actor, proof(session)));
  });
}

test("requires private, author-only reply proposal on this brief and thread", async () => {
  for (const edit of [
    p => { p.kind = "assessment"; },
    p => { p.sender.human_id = "demo:alice"; },
    p => { p.thread_id = "different"; },
    p => { p.relation.message_id = "another"; },
    p => { p.audience.ids.push("demo:alice"); }
  ]) {
    const { input, start } = setup();
    edit(input.proposal);
    await assert.rejects(start());
  }
});

test("refuses audience expansion and does not treat envelope fields as authority", async () => {
  const { input, checks, start } = setup();
  input.brief.policy.classification = "workspace";
  await assert.rejects(start(), /broader/);
  input.destination.audience = "direct";
  delete checks.verifyGrant;
  await assert.rejects(start(), /AUTHORITY_UNAVAILABLE/);
});

test("refuses missing proof, previous challenges, different actors and cancellation", async () => {
  const { input, start } = setup();
  const session = await start();
  session.cancel();
  await assert.rejects(session.confirm(input, actor, proof(session)), /closed/);
  await assert.rejects((await start()).confirm(input, actor, proof(session)), /Confirmation/);
  await assert.rejects((await start()).confirm(input, actor), /Confirmation/);
  await assert.rejects((await start()).confirm(input, "demo:alice", proof(session)));
});

for (const check of ["verifySourceAccess", "verifyGrant", "verifyAudience", "verifyDestination"]) {
  test("rechecks " + check + " on confirmation", async () => {
    const { checks, start, input } = setup();
    let allowed = true;
    checks[check] = () => allowed;
    const session = await start();
    allowed = false;
    await assert.rejects(session.confirm(input, actor, proof(session)));
  });
}

test("expires on deadline and rejects revocation during asynchronous checks", async () => {
  const { checks, start, input } = setup();
  let now = clock;
  checks.now = () => now;
  const session = await start();
  now += 300_000;
  await assert.rejects(session.confirm(input, actor, proof(session)), /Expired/);
  let revoke = false;
  checks.verifyDestination = async () => {
    if (revoke) checks.revokedIds.add(input.brief.message_id);
    return true;
  };
  const later = await start();
  revoke = true;
  await assert.rejects(later.confirm(input, actor, proof(later)), /revoked/);
});

test("rejects changes during the confirmation callback", async () => {
  const { checks, start, input } = setup();
  checks.verifyLocalReview = async () => {
    input.destination.account = "demo:alice";
    return true;
  };
  const session = await start();
  await assert.rejects(session.confirm(input, actor, proof(session)), /changed/);
});

test("accepts only explicit allow decisions, with current revocation state", async () => {
  const { checks, start } = setup();
  checks.verifySourceAccess = () => ({ allowed: false });
  await assert.rejects(start(), /SOURCE_ACCESS_DENIED/);
  delete checks.revokedIds;
  await assert.rejects(start(), /Revocation/);
});

test("cancelling in flight suppresses even a local success", async () => {
  const { input, start } = setup();
  const session = await start();
  const confirming = session.confirm(input, actor, proof(session));
  session.cancel();
  await assert.rejects(confirming, /closed/);
});
