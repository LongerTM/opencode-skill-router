# Contributing to opencode-skill-router

## Requirements

- Node.js 20+ (tested on versions 20 and 22)
- Local dev: `node --check skill-router.js` and `node --test`
- All code must validate against the host OpenCode session before running.

## Design Rules

The plugin follows these core principles:

- **Single-file design**: The entire implementation is in `skill-router.js`, zero runtime dependencies. No external libraries or packages are permitted.
  
- **No network calls**: The plugin operates locally, never making HTTP requests outside the OpenCode session.

- **Never break the host session**: All hooks must be wrapped in try/catch blocks and degrade gracefully to no-op on errors. This ensures deterministic index output for prompt-cache stability and prevents session crashes.

## Tests

Tests use `node:test` (native) plus `assert/strict`. No temporary directories beyond those created in memory. Test files validate:

- Schema correctness
- Prompt parsing
- Error handling
- graceful degradation under simulated failures

## Commit Style

Use **Conventional Commits**: feat/, fix/, test/, docs/, chore/, ci/ as prefixes for clear versioning and changelog generation.
