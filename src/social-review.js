// In-process private review only. This module has no delivery path and does
// not issue a post_reply grant, H2H receipt or transport-specific message.
import { randomUUID } from "node:crypto";
import { artifactSha256, assertEnvelope, authorizeOperation } from "./protocol.js";

const identifier = value => typeof value === "string" && /^[A-Za-z0-9._:@/-]{1,256}$/.test(value);

function snapshot(input, principalId) {
  const { brief, proposal, destination } = structuredClone(input);
  assertEnvelope(brief);
  assertEnvelope(proposal);
  if (!identifier(principalId) || brief.kind !== "brief" || proposal.kind !== "reply_proposal" ||
      proposal.message_id === brief.message_id || proposal.thread_id !== brief.thread_id ||
      proposal.relation.message_id !== brief.message_id || proposal.sender.human_id !== principalId ||
      proposal.audience.kind !== "humans" || proposal.audience.ids.length !== 1 ||
      proposal.audience.ids[0] !== principalId || proposal.policy.classification !== "direct" ||
      proposal.policy.forwarding !== "deny" || !proposal.artifact.summary.trim()) {
    throw new Error("Private reply proposal required");
  }
  // Stable destination identifiers supplied by the host, never a URL to visit.
  const keys = ["platform", "account", "target", "audience"];
  if (!destination || Object.keys(destination).length !== keys.length ||
      !keys.every(key => Object.hasOwn(destination, key) && identifier(destination[key])) ||
      !["direct", "connections", "public"].includes(destination.audience) ||
      (brief.policy.classification !== "public" && destination.audience !== "direct")) {
    throw new Error("Invalid or broader audience");
  }
  return { brief, proposal, destination, principalId };
}

function checkFresh({ brief, proposal }, authority, deadline) {
  const now = authority.now();
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(deadline) || now >= deadline ||
      [brief, proposal].some(e => authority.revokedIds.has(e.message_id))) {
    throw new Error("Expired or revoked");
  }
}

async function authorize(review, authority, deadline) {
  checkFresh(review, authority, deadline);
  for (const [envelope, operation] of [[review.brief, "draft_reply"], [review.proposal, "read"]]) {
    const decision = await authorizeOperation(structuredClone(envelope), {
      ...authority, principalId: review.principalId, operation, now: new Date(authority.now())
    });
    if (!decision.allowed) throw new Error(decision.reason);
  }
  // A grant on a brief does not grant access to an account, target or audience.
  if (await authority.verifyDestination(structuredClone(review)) !== true) {
    throw new Error("Destination not permitted");
  }
  checkFresh(review, authority, deadline);
}

// The host supplies trusted, live policy callbacks, identity and a shared
// revocation set. A private proposal remains untrusted input, never a grant.
export async function reviewSocialReply(input, principalId, checks) {
  const authority = { now: Date.now, ...checks };
  if (!(authority.revokedIds instanceof Set)) throw new Error("Revocation state required");
  for (const key of ["verifyGrant", "verifyAudience", "verifySourceAccess"]) {
    const check = checks[key];
    if (typeof check !== "function") throw new Error("AUTHORITY_UNAVAILABLE");
    authority[key] = async request => (await check(request)) === true;
  }
  const review = snapshot(input, principalId);
  const { brief, proposal, destination } = review;
  const deadline = Math.min(authority.now() + 300_000,
    Date.parse(brief.policy.expires_at), Date.parse(proposal.policy.expires_at));
  await authorize(review, authority, deadline);
  const revision = artifactSha256(review);
  if (artifactSha256(snapshot(input, principalId)) !== revision) throw new Error("Review changed");
  const challenge = Object.freeze({ id: randomUUID(), revision, principalId, deadline });
  const preview = {
    text: proposal.artifact.summary,
    destination: Object.freeze({ ...destination }),
    ...challenge,
    // Private reviewer metadata only. Never expand links or append to text.
    sources: Object.freeze([...brief.artifact.sources, ...proposal.artifact.sources]
      .map(({ id, coverage }) => Object.freeze({ id, coverage }))),
    limitations: Object.freeze([...(brief.artifact.limitations ?? []), ...(proposal.artifact.limitations ?? [])])
  };
  let consumed = false;
  let cancelled = false;
  return {
    preview: Object.freeze(preview),
    cancel() { cancelled = true; },
    async confirm(current, actor, proof) {
      if (consumed || cancelled) throw new Error("Review closed");
      consumed = true; // Consume before awaiting, including denial and concurrent attempts.
      const candidate = snapshot(current, actor);
      if (artifactSha256(candidate) !== revision) throw new Error("Review changed");
      checkFresh(candidate, authority, deadline);
      if (await authority.verifyLocalReview(challenge, proof) !== true) throw new Error("Confirmation required");
      await authorize(candidate, authority, deadline);
      if (cancelled) throw new Error("Review closed");
      checkFresh(candidate, authority, deadline);
      if (artifactSha256(snapshot(current, actor)) !== revision) throw new Error("Review changed");
      return Object.freeze({ status: "reviewed_locally", revision, sent: false });
    }
  };
}
