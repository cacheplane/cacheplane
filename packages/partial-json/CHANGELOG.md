# Changelog

## 0.3.2

### Performance

- `materialize()` visits each node once instead of building a text fingerprint
  of every subtree, so deeply nested input no longer costs quadratic time.
  Values and structural sharing are unchanged.
- Require json-stream ^0.1.2, which parses in time proportional to the text.

## 0.3.1

### Fixed

- Materialize `__proto__` as an own enumerable data property without changing
  the result object's prototype or invoking inherited setters.
- Require json-stream ^0.1.1 so empty keys parse correctly across incremental
  chunk boundaries.

## 0.3.0 — 2026-09-01

### Added

- Re-exported `StreamErrorCode` alongside the immutable parser types from
  `@cacheplane/json-stream`.

### Changed

- **Source-breaking:** the re-exported `StreamError` now requires `code`.
  Consumers that construct or mirror the type must add it and should branch on
  `error.code` instead of matching human-readable message text.
- Updated the parser-kernel dependency to `@cacheplane/json-stream@^0.1.0`.

## 0.2.2 — 2026-08-11

### Changed

- The immutable parser API now delegates to `@cacheplane/json-stream`, which is
  the single JSON parsing kernel shared by both Cacheplane JSON packages.
- The push-style parser, event ordering, stable node identities, structural
  sharing, and existing public exports remain unchanged.

### Performance

- Removed the duplicate parser implementation from the package bundle. The
  push-style facade now ships as a smaller layer over `@cacheplane/json-stream`.

## 0.2.1 — 2026-05-06

Infrastructure-only release. No behavior changes; verifies the monorepo's
tag-routed publish pipeline.

## 0.2.0 — 2026-05-05

### Changed (breaking type renames)

- `JsonNodeStatus` → `StreamStatus`. Same value union (`'pending' | 'streaming' | 'complete'`). Migration: `sed -i '' 's/JsonNodeStatus/StreamStatus/g' your-files`.
- The internal `NodeStatus` type (`'complete' | 'incomplete'`) is no longer exported. It was an internal AST detail; consumers should not have used it. Internally it has been renamed to `AstNodeStatus` and kept un-exported.

### Why

Public API alignment with `@cacheplane/partial-markdown`, which exports an identical `StreamStatus` tristate type. Consumers using both libraries get a unified concept name.

### Migration

```diff
- import type { JsonNodeStatus } from '@cacheplane/partial-json';
+ import type { StreamStatus } from '@cacheplane/partial-json';
```

If you were importing the legacy `NodeStatus` from this package, replace with `StreamStatus`.

## 0.1.1 — initial published versions
