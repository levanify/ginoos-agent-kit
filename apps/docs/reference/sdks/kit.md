---
editLink: false
---

<!-- Written by `pnpm reference`. A check fails if it is changed by hand. Seal: abf55f5f01961059 -->

# Agent Kit: everything it offers

Version 0.3.1: 3 tools, 3 endpoints, 190 functions, 1 command, 1 panel. [About Agent Kit](/integrate/kit)

Each entry has a test that uses it. [catalogue.json](https://github.com/levanify/ginoos-agent-kit/blob/main/catalogue.json) names them.

## Tools for agents

Agents call these over MCP.

| | |
| --- | --- |
| `kit_home` | Show recent work, or find a project, file, site, table base, whiteboard or video by name. |
| `kit_reference` | Create an opaque internal link using a qualified read tool and its exact locator fields. |
| `kit_resolve` | Open an internal link as the current viewer. |

## HTTP endpoints

What the server answers: your own code, its own pages, and signing in.

- `GET /.well-known/oauth-protected-resource/mcp`
- `GET /healthz`
- `POST /mcp`

## Functions

What the packages export.

### `@agent-kit/database`

- `FILES_STEP`
- `bucketFrom`
- `isSqlite`
- `openDatabase`
- `openFiles`
- `roleStep`

### `@agent-kit/database/effect`

- `ChangeIdReused`
- `ConstraintViolation`
- `Database`
- `DatabaseErrors`
- `DatabaseNotOpened`
- `DatabaseUnavailable`
- `FILES_STEP`
- `FileTooLarge`
- `Files`
- `JOBS_CALL_STEP`
- `JOBS_STEP`
- `Jobs`
- `LockTimeout`
- `ONCE_STEP`
- `QueryFailed`
- `SerializationFailure`
- `StorageUnavailable`
- `UniqueViolation`
- `bucketSettings`
- `databaseSettings`
- `forgetReceipts`
- `isSqlite`
- `job`
- `once`
- `printOf`
- `receiptsIn`
- `repeating`
- `roleStep`

### `@agent-kit/database/effect/testing`

- `jobsDone`
- `testLayer`
- `testUrl`

### `@agent-kit/database/testing`

- `failOnce`
- `testDatabase`

### `@agent-kit/product`

- `contractOf`
- `itemsOf`
- `readContract`

### `@agent-kit/product/check`

- `checkContract`
- `checkTools`
- `differences`
- `inspect`
- `toolDifferences`

### `@agent-kit/product/effect`

- `Conflict`
- `Ids`
- `Invalid`
- `Logs`
- `NotAllowed`
- `NotFound`
- `Reply`
- `Respond`
- `SettingsWrong`
- `SignedOut`
- `Stopping`
- `TooLarge`
- `TooMany`
- `Unavailable`
- `action`
- `actionRoutes`
- `answerLine`
- `answerMcp`
- `bridge`
- `closing`
- `cookie`
- `describe`
- `dropping`
- `email`
- `events`
- `explain`
- `handlerOf`
- `httpApp`
- `inputJsonSchema`
- `int`
- `isAbout`
- `isRefusal`
- `isoDate`
- `isoDateTime`
- `isoDateTimeOffset`
- `keeping`
- `makeLanes`
- `mcpRoute`
- `newId`
- `nothing`
- `oneOf`
- `openApiRoute`
- `perform`
- `problemText`
- `product`
- `reading`
- `record`
- `recorded`
- `refusal`
- `refusedTool`
- `reply`
- `respond`
- `route`
- `sameOrigin`
- `sayRefusal`
- `settings`
- `shapeIn`
- `startsWith`
- `streamed`
- `telling`
- `traceOf`
- `trimmed`
- `typedQuery`
- `undescribed`
- `url`
- `urlOf`
- `usualRefusals`
- `uuid`
- `webHandler`
- `withDefault`
- `within`

### `@agent-kit/product/effect/node`

- `files`
- `runProduct`
- `serve`
- `serveStdio`
- `textFile`

### `@agent-kit/product/effect/outbound`

- `AddressRefused`
- `NoAnswer`
- `isPublicAddress`
- `publicLookup`
- `sendPublic`

### `@agent-kit/product/effect/schema`

- `dropping`
- `email`
- `explain`
- `inputJsonSchema`
- `int`
- `isoDate`
- `isoDateTime`
- `isoDateTimeOffset`
- `keeping`
- `nothing`
- `oneOf`
- `problemText`
- `reading`
- `record`
- `shapeIn`
- `startsWith`
- `telling`
- `trimmed`
- `url`
- `urlOf`
- `uuid`
- `withDefault`

### `@agent-kit/product/effect/testing`

- `askMcp`
- `callRoute`
- `callTool`
- `contractCases`
- `listTools`

### `@agent-kit/product/html/jsx-dev-runtime`

- `Fragment`
- `jsx`
- `jsxDEV`
- `jsxs`
- `raw`

### `@agent-kit/product/html/jsx-runtime`

- `Fragment`
- `jsx`
- `jsxDEV`
- `jsxs`
- `raw`

### `@agent-kit/product/page`

- `panelPage`

### `@agent-kit/product/panel`

- `PREFIX_META`
- `toolName`

### `@agent-kit/product/testing`

- `showPanel`

### `@agent-kit/testing`

- `FAULTS`
- `atEnd`
- `attempted`
- `cleanEnvironment`
- `freePort`
- `guard`
- `listening`
- `misbehaving`
- `must`
- `pooled`
- `pretendStorage`
- `recorded`
- `until`

### `@agent-kit/testing/browser`

- `openBrowser`
- `openTab`

### `@agent-kit/testing/effect`

- `heard`
- `sweep`

### `@agent-kit/testing/failures`

- `STUBBORN`
- `failureTests`

### `@agent-kit/testing/program`

- `ready`

### `@agent-kit/testing/vitest`

- `tests`

## Commands

What you can run in a terminal.

- `pnpm plugins`

## Panels

What a chat app can show beside the conversation, and what works in it.

- `kit_home`
