# Tasks

## 1. Dependency maintenance

- [x] 1.1 Update affected dependencies and inspect the lockfile.
- [x] 1.2 Verify npm ci, npm audit and npm audit --omit=dev.
- [x] 1.3 Run npm run check, review documentation and validate OpenSpec.
- [x] 1.4 Preserve production export names and document the build setting.

Node.js 24.21.0 clean install and both audits passed with zero advisories. The full check passed with 1,100 tests passed and 97 skipped, compiled action checks and mocked upload UI. OpenSpec 1.4.1 passed full strict validation. OpenSpec 2.3.0 passed this change and reported the same 20 pre-existing failures across the repository.
