# H2H

**Human-to-Human, powered by AI agents.** H2H makes AI-mediated human communication short, evidence-aware, permissioned, and personally interpretable.

A2A connects agents. H2H connects the humans behind them.

## What it is

H2H is an experimental **semantic extension** of [Agent2Agent (A2A) v1.0.1](https://a2a-protocol.org/v1.0.1/specification/), not a new agent transport. A sender authorizes an agent to share a small structured *knowledge brief*. A recipient's personal agent interprets that same brief **privately** in the context available to that recipient. A reply is never posted merely because an agent proposed it.

First use case: long Claude/ChatGPT conversations shared into Slack. A useful short brief is posted to the thread; teammates can ask their personal AI what it means for them.

## Protocol at a glance

Human A -> Personal Agent A -> H2H Brief -> A2A or MCP -> Personal Agent B -> Human B

- Sender, audience, intent, sources, claims, limitations and permission policy are explicit.
- Personal memories are **not** exchanged as part of the H2H message.
- Evidence distinguishes source-backed assertions from inference or unverified claims.
- A policy document inside a message is **not** authorization: a receiver must verify grants and resource ACLs separately.
- Sharing, interpreting, drafting, posting and forwarding are separate actions.
- Delivery, machine interpretation and human acknowledgment are separate receipts.
- Revocation blocks future retrieval/processing when enforced; it cannot erase already-exposed copies.

## Repository status

**Draft H2H 0.1 plus an installable, single-workspace Slack Bolt pilot.** The Slack implementation supports a message shortcut, explicit consent, review-to-publish, allowlisted public channels, Slackbot/private fallback handoff and retraction. It has NOT been installed or deployed, and it is NOT a production authorization service, OAuth MCP server or complete A2A agent.

- [Protocol](spec/0.1/PROTOCOL.md)
- [JSON Schema](schema/h2h-envelope.schema.json)
- [Threat model](docs/THREAT_MODEL.md)
- [Implementation roadmap](docs/ROADMAP.md)
- [Illustrative brief](examples/brief.json)
- [Slack pilot operator guide](docs/SLACK_PILOT.md)

## Try the reference implementation

Requires Node.js 22 or newer and a dependency install.

~~~sh
npm install
npm test
npm run demo
npm run demo:h2h  # synthetic Alice/Bob: one approved brief, two private mock assessments
~~~

The demo uses fictional data and never posts to Slack. For the real Socket Mode Slack pilot, read [docs/SLACK_PILOT.md](docs/SLACK_PILOT.md), install the Slack manifest, set workspace credentials and channel allowlist, then run `npm run slack`. Bare Claude/ChatGPT links are not readable transcripts; author-supplied text is required.

## Design principle

The shared artifact is about **what was said and why it might matter**. The receiving human's agent decides what it means **to that human**, without revealing their memory to the sender.

Contributions: experimental project; versioned schemas and compatibility tests are required before changes to the wire format.

## Local social reply review

Run `node scripts/demo-social-review.js` for a synthetic review and `npm test`
for the evidence. The reference [reviewSocialReply](src/social-review.js)
pairs an H2H brief with the reviewing human's direct, private
`reply_proposal`. Display `preview.text` verbatim as untrusted plain text,
the entire destination (platform, account, target, audience), source coverage
and limitations. No links are fetched. Only the proposal summary is draft text.
The host must inspect that text for unwanted disclosure before confirming.

The host supplies the authenticated principal, a live revocation set and
independent callbacks for grants, audience, source access, destination and the
reviewer's explicit confirmation. Bind the latter to the challenge ID, principal,
revision and deadline. The synthetic callbacks in the demo are fixtures only.
Call `confirm(current, actor, proof)` with the latest input, or `cancel()`.
A review is single use and expires after five minutes or either policy's
earlier expiry. Access is checked at preview and again at confirmation.

The sole success result is `reviewed_locally` with `sent: false`. It carries no
posting authority. This code has no network, account connection, UI or delivery
handler and does not change Slack or H2H 0.1. A deployed sender would require
a separately authorized operation with fresh approval and delivery evidence.

### Optional TipTap smoke test

The [cross-repository walkthrough](scripts/smoke-tiptap-review.js) uses a
trusted sibling checkout of [TipTap PR #195](https://github.com/advatar/TipTap/pull/195)
at [e5f81dd3](https://github.com/advatar/TipTap/commit/e5f81dd3ad099e16cc38fb08f8b7b616dc324538).
With Node 24 and npm 11, start in this H2H checkout.

```sh
(cd ../TipTap && npm ci --workspace @meetnow/api && npm run build -w @meetnow/api)
node scripts/smoke-tiptap-review.js
```

The test creates two fictional members in memory. A single opt-in cannot
produce a brief. After both opt in, the recipient sees only the selected
display name and the other member sees only the selected title. A separate
synthetic reply stays private. Changing a single space or substituting a target
invalidates review. Withdrawing the card blocks both an outstanding
confirmation and a fresh review of the old brief. A fresh opt-in by either
person changes the approval revision, even for identical card values. The host
binds that revision to its grant and rechecks it on every read. Only a newly
prepared brief can use the new approvals.
This demonstrates a local composition with fixture authority checks. It
does not install an adapter, connect an account or deliver a reply.
