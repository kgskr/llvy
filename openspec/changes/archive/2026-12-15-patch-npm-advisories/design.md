# Design

## Context

Next.js and its tooling use matching minor ranges. The Blob SDK indirectly pins an affected Zod release.

## Goals / Non-Goals

Resolve the current production and development advisories while retaining the existing application contracts. Deployment is outside the local verification scope.

## Decisions

Keep Next.js packages aligned. Prefer compatible lockfile updates and scope any necessary override to the affected parent. Avoid a forced Blob downgrade.

## Risks / Trade-offs

Build output and SDK internals may change. Verify with a clean install, both npm audits and the full project check including compiled desktop actions and upload UI.

Next.js 16.5.1 shortens module exports by default. The compiled desktop test found zero approval actions after the upgrade. Disable Turbopack export name mangling to keep the production artifact testable without relying on generated aliases. This may increase bundle size. Keep all existing runtime assertions.
