# PICKSY System Architecture

## Architecture principles

- Keep PICKSY independent from MORO WAVES and DailySong: separate repository, configuration, data, credentials, and generated files.
- Prefer a local-first production pipeline to avoid per-video rendering fees.
- Keep provider integrations behind small interfaces so services can be replaced.
- Persist every agent decision with evidence and timestamps.
- Make publishing idempotent and approval-gated.

## Proposed application shape

The implementation should be validated before committing to a framework, but the intended shape is:

- Desktop shell: lightweight macOS application.
- UI: React + TypeScript.
- Local orchestration: a local service responsible for jobs, files, and integrations.
- Media rendering: FFmpeg-based pipeline.
- Database: SQLite for local workflow and analytics records.
- Optional cloud components: only where required for remote dashboard access, OAuth callbacks, or scheduled tasks.

Do not introduce a paid cloud dependency merely for convenience. Compare free/local options first and document trade-offs.

## Logical modules

### Product intelligence
- Discovery adapters
- Product identity and ASIN registry
- Evidence snapshots
- Scoring and eligibility rules

### Content pipeline
- Script generation
- Scene planning
- Voice generation adapter
- Caption generation
- FFmpeg renderer
- Render validation

### Publishing
- YouTube OAuth integration
- Upload and scheduling
- Duplicate detection
- Retry and status tracking

### Learning loop
- YouTube analytics ingestion
- Affiliate reporting import
- Creative experiment tracking
- Product and category performance models
- Strategy recommendations

### Application services
- Job queue and scheduler
- Local database
- Secure credential storage
- Structured logs
- Settings and cost visibility

## Data boundaries

- Product facts must retain source and retrieval time.
- Generated scripts must reference the product facts they rely on.
- Each video render must record asset provenance and renderer version.
- Analytics must reference the published video and its creative experiment.
- Credentials must be stored in the operating system's secure credential store, not SQLite or repository files.

## Initial data entities

- Product
- ProductEvidence
- ProductScore
- ContentConcept
- Script
- VideoJob
- MediaAsset
- Approval
- PublishedVideo
- PerformanceSnapshot
- AffiliateReport
- Experiment
- AgentDecision
- JobRun

## Privacy and asset handling

Use only product images and media whose source and permitted usage are understood. Keep downloaded source assets and rendered files in a dedicated PICKSY workspace, never in DailySong folders. Provide configurable retention and cleanup after publication.
