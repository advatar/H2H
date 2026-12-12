// Synthetic host only. A real integration must verify user presence, target
// access, identity, source permissions and revocation independently.
import { readFileSync } from "node:fs";
import { reviewSocialReply } from "../src/social-review.js";

const load = name => JSON.parse(readFileSync(new URL("../examples/" + name + ".json", import.meta.url)));
const principal = "demo:bob";
const input = {
  brief: load("brief"),
  proposal: load("reply-proposal"),
  destination: { platform: "linkedin", account: principal, target: "demo:alice", audience: "direct" }
};
const review = await reviewSocialReply(input, principal, {
  revokedIds: new Set(),
  verifyGrant: ({ principalId }) => principalId === principal,
  verifyAudience: ({ principalId }) => principalId === principal,
  verifySourceAccess: ({ sources }) => sources.every(source => source.provider === "author-submitted-demo"),
  verifyDestination: ({ destination }) => destination.account === principal && destination.target === "demo:alice",
  verifyLocalReview: (challenge, simulatedClick) => simulatedClick === challenge.id
});
// Tests cover the exact private preview. Keep its text out of logs.
const result = await review.confirm(input, principal, review.preview.id);
console.log(JSON.stringify({ status: result.status, sent: result.sent }));
