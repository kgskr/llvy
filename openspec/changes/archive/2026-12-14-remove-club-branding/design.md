# Design

## Context

The original deployment identity occurs in UI, tooling, schema objects and example records.

## Goals / Non-Goals

Keep Discord and game attribution, remove deployment-specific identifiers. External releases and Git history are outside this repository change.

## Decisions

Use functional titles and opt-in signup. Use a fresh database and neutral identifiers throughout the migration chain. Existing installations are outside the supported upgrade path. Sanitize historical identifiers while preserving verification outcomes.

## Risks / Trade-offs

Session and desktop identifiers change. Drain clients and coordinate the next uploader build before enabling it.

## Migration Plan

Provision an empty database, apply the full migration chain, deploy and reconnect. Do not run this baseline as an upgrade.
