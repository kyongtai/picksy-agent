# PICKSY Product Specification

## 1. Purpose

PICKSY finds useful everyday products, creates concise English YouTube Shorts around them, publishes approved content, and learns from audience and affiliate outcomes.

The product is an agent-assisted workflow, not an unattended content-spam system. It should make decisions traceable and allow the operator to review every product and video.

## 2. Initial audience and market

- Audience: US consumers interested in practical home and everyday-use products.
- Initial categories: kitchen, cleaning, storage, bathroom, and small space-saving products.
- Channel language: English.
- Video format: vertical 9:16, target duration 20–40 seconds.

## 3. Main workflow

1. Discover candidate products.
2. Verify product identity, availability, facts, asset sources, and affiliate eligibility.
3. Score candidates and explain why each was selected.
4. Recommend a small shortlist for operator approval.
5. Generate a hook, script, scene plan, voiceover, captions, and edit.
6. Validate the rendered video and metadata.
7. Present a preview for human approval.
8. Publish or schedule only after approval.
9. Collect performance and affiliate results.
10. Analyze outcomes and adjust future product and creative priorities.

## 4. Agent responsibilities

### Product Discovery
Find candidate products and preserve source URLs, ASINs, retrieval time, and evidence.

### Product Research and Verification
Confirm product identity and distinguish verified facts from unknowns. Never infer missing specifications.

### Content Planner
Create a strong opening hook, concise script, scene-by-scene plan, and clear call to action without unsupported claims.

### Video Producer
Build videos from verified source assets. Do not use generative image tools to recreate the product where that could change its real appearance. Motion, crop, zoom, transitions, graphics, and captions may be applied without altering product identity.

### Publishing Agent
Prepare metadata and publish only after explicit approval in the initial release.

### Performance Analyst
Separate reach metrics from purchase-intent and affiliate outcomes. Record sample size and uncertainty.

### Strategy Agent
Use accumulated results to update product-category priorities, hooks, pacing, and creative tests. Keep a record of why recommendations changed.

## 5. Human approval gates

Approval is required before:
- A product is promoted from candidate to production.
- A finished video is published.
- A change is made from review-first publishing to automatic publishing.

Automatic publishing is a later opt-in capability, not an initial default.

## 6. Core dashboard areas

- Overview: next run, recent activity, queue, system health.
- Discover: candidate products, evidence, scores, filters.
- Production: scripts, scene plans, render progress, preview.
- Approval: product and video review queue.
- Published: videos, links, publishing status.
- Analytics: views, retention, engagement, clicks, orders, commissions.
- Strategy: lessons learned and proposed changes.
- Settings: schedules, integrations, storage, privacy, and cost controls.

## 7. Non-functional requirements

- Local-first media processing where practical.
- No secrets in source control or logs.
- Detailed stage-by-stage logs with actionable failure reasons.
- Retry-safe jobs and duplicate-publishing protection.
- Clear separation between source facts, AI-generated copy, and operator edits.
- Local media cleanup controls and configurable retention.
- Costs and free-tier limits visible before enabling external services.

## 8. Success criteria for the first usable release

- Discover and score a batch of products with traceable evidence.
- Approve one product and generate a complete video package.
- Render a playable vertical video using verified product assets.
- Review and approve the video before upload.
- Record publishing results and import available performance metrics.
- Produce an evidence-based recommendation for the next product test.
