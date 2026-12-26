---
title: REST API
description: OpenAPI docs, authentication, CORS, and endpoint index for Sink.
---

# REST API

## OpenAPI document

Every Sink instance publishes a machine-readable OpenAPI document at `https://your-domain/_docs/openapi.json`. Import it into your API client or OpenAPI viewer.

An instance does not serve a Scalar or Swagger page itself: those pages would run third-party scripts on the same origin as your dashboard. To browse the API in a UI, use the public demo: [https://sink.cool/_docs/scalar](https://sink.cool/_docs/scalar).

## Authentication

Send your site password in the `Authorization` header:

```http
Authorization: Bearer YOUR_SITE_TOKEN
```

(`Bearer` means “here is the token”.) It must match `NUXT_SITE_TOKEN` exactly (at least 8 characters). With [Cloudflare Access](/configuration/cloudflare-access) enabled, browsers can also authenticate with a verified Access login. The [MCP endpoint](/integrations/#mcp-server) at `/api/mcp` accepts the same token, unless `NUXT_MCP_ALLOW_SITE_TOKEN` is `false`.

## CORS

Optional. Set `NUXT_API_CORS=true` at build time to allow browser apps on other sites to call `/api/**`. Login is still required. See [configuration](/configuration/#optional).

## Before you call link APIs

::: warning Storage must be ready
Until you open **Dashboard → Links** once after deploy, most `/api/link/**` calls fail with **“storage not ready” (HTTP 423)**. See [storage setup](/storage/kv-to-d1).
:::

- `upsert` creates when free; if the short code exists, returns it with `status: "existing"` (does **not** overwrite)
- `search` matches short code, URL, comment, and tags; send `slug` or `url` instead of `q` to look up one whole short code or destination URL
- `check` probes target URLs from the server
- `verify` checks how you are authenticated
- `location` returns approximate coordinates when Cloudflare provides them
- Image upload: `multipart/form-data` upload requiring both `file` and target link `slug`; requires R2 (JPEG/PNG/WebP/GIF, max 5 MB)

## Endpoint groups

Use the OpenAPI document for full request/response details.

| Group         | Routes                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------- |
| Links         | `/api/link/create`, `edit`, `upsert`, `delete`, `query`, `search`, `list`, `check`, `tags`   |
| Import/export | `/api/link/import`, `/api/link/export` — [Import and Export](/features/import-export)        |
| Storage setup | `/api/link/migration/status`, `/api/link/migration/run` — [storage setup](/storage/kv-to-d1) |
| AI            | `/api/link/ai`, `/api/link/og-ai` — [Workers AI](/features/ai)                               |
| Analytics     | `/api/stats/**`, `/api/logs/**` — [Analytics](/features/analytics)                           |
| Utilities     | `/api/verify`, `/api/location`, `/api/upload/image`, `/api/backup`                           |
| MCP           | `/api/mcp` — [MCP Server](/integrations/#mcp-server)                                         |
