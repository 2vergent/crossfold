# ADR 0004: Local Object Storage for Document Processing

- Status: accepted for local development
- Date: 2026-12-16
- Decision owner: project owner

## Context

Milestone 4 needs uploads stored separately from PostgreSQL metadata and should exercise the S3 API used by the later system. Crossfold runs dependencies locally in Docker Compose; application processes remain local until Milestone 7.

## Decision

Use Garage v2.6.0 as the local S3-compatible object store, with one node, a named persistent Docker volume, and a bucket/key dedicated to Crossfold documents. Access it through the AWS SDK for JavaScript v3 so application code depends on S3 operations rather than Garage-specific APIs.

The single-node setup is for development and experiments only. It has no replica and does not provide production durability. Garage's own [quick start](https://garagehq.deuxfleurs.fr/documentation/quick-start/) describes this mode as a tutorial deployment without redundancy. Do not place irreplaceable or personal documents in it.

## Alternatives considered

- **Garage:** selected. The project documents S3-compatible access and a single-node Docker setup with an automatically created bucket/key. This is enough to exercise a real S3 client locally with limited Compose configuration.
- **MinIO:** viable S3-compatible storage with broader operational features. Its current Compose deployment needs additional image/configuration choices for this single-node learning use, so it does not reduce the initial setup burden here. Revisit if a later compatibility or operational requirement favors it.
- **Filesystem storage:** simplest local implementation, but it would bypass the S3 protocol and make later object-store integration less representative.

## Consequences

- Documents use stable opaque object keys; original filenames remain in PostgreSQL metadata.
- Upload code is tested against Garage, while the S3 SDK endpoint and credentials are configuration values.
- Local Compose persists Garage data until the named volume is deliberately removed.
- S3 compatibility is not complete for every AWS feature; this slice uses only basic bucket/object operations and multipart upload.
- A single local Garage node is not an availability or backup strategy.

## Revisit when

Crossfold needs a production storage target, object versioning/retention, a feature outside Garage's S3 compatibility, or a measured reason to compare another local backend.
