# Proposal

## Why

The locked dependency tree has 18 npm audit entries, including critical Next.js and cross-spawn advisories.

## What Changes

Update the framework, matching tooling and affected dependency chains. Verify the locked install and existing behavior.

## Capabilities

### New Capabilities

- `production-build-verification` preserves named module exports for compiled regression tests.

### Modified Capabilities

None. Dependency maintenance preserves existing requirements.

## Impact

The npm manifest and lockfile affect builds and runtime. Next.js build configuration preserves export names. API and database behavior stay unchanged.
