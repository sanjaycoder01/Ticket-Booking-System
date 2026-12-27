# Identity Service Architecture

## 1. Overview & Responsibilities

Identity Service is the authoritative owner of user identity and authentication in the Movie Ticket Booking platform.

- User registration (`CUSTOMER` role assigned by default)
- User login and credential verification (`bcrypt`, with dummy-hash timing equalization)
- JWT access token issuance (`iss: identity-service`) and local verification (signature, expiry, issuer, role allowlist)
- User profile lookup (`/api/v1/users/me`)
- Role-based authorization middleware (`CUSTOMER`, `ADMIN`)
- Distributed, Redis-based **Leaky Bucket** rate limiting with **joint multi-bucket atomicity**

---

## 2. Data Storage Separation

Identity Service deliberately uses **two different stores** for two different responsibilities:

| Store | Purpose | Persistence | Data Stored |
| --- | --- | --- | --- |
| **MongoDB** (`identity_db`) | Source of truth for user identity | Permanent | `users` collection (`_id`, `name`, `email`, `passwordHash`, `role`, `isActive`, `isEmailVerified`, `createdAt`, `updatedAt`) |
| **Redis** | Shared rate-limit state across all Identity Service instances | Temporary (TTL-managed) | Leaky bucket hashes (`level`, `last_leak_ms`) only — **no** user records, **no** passwords, **no** JWTs, **no** plaintext emails |

### MongoDB Unique Constraint
- Index: `db.users.createIndex({ email: 1 }, { unique: true })`
- Prevents duplicate emails even under concurrent registration requests (MongoDB error `11000` maps to `409 Conflict`).

---

## 3. API Endpoints & Contracts

| Method | Endpoint | Auth | Rate Limits Applied | Success | Key Error Codes |
| --- | --- | --- | --- | --- | --- |
| `GET` | `/health` | Public | None (exempt) | `200` | — |
| `POST` | `/api/v1/auth/register` | Public | IP-based (1 key) | `201` | `400`, `409`, `429` |
| `POST` | `/api/v1/auth/login` | Public | IP + Account (**atomic 2-key Lua**) | `200` | `400`, `401`, `403`, `429` |
| `GET` | `/api/v1/users/me` | Bearer JWT | IP-based (1 key) | `200` | `401`, `429` |

---

## 4. Redis-Based Rate Limiting (Atomic Multi-Bucket Leaky Bucket)

### How Leaky Bucket Works
- Each bucket starts empty (`level = 0`) and fills by **`+1`** for each accepted request.
- Requests drain ("leak") continuously at `leakPerMinute / 60000` req/ms.
- If `level + 1 > capacity`, the bucket **overflows** → **`429 Too Many Requests`**.

### Two Independent Limits

1. **IP-based limit (`scope: ip`)**
   - Redis key: `<prefix>:ip:<client-ip>` (e.g., `rl:ip:::1`).
   - Protects `/api/v1/*` against bursts or credential spraying across many accounts.
   - Behind a reverse proxy/API Gateway, configure `TRUST_PROXY` explicitly (default `false` so spoofed `X-Forwarded-For` headers are ignored).

2. **Account-based limit (`scope: account`)**
   - Redis key: `<prefix>:account:login:<sha256(normalizedEmail)>`.
   - Protects `POST /api/v1/auth/login` against distributed brute-force attacks across many IPs.
   - **Runs before MongoDB lookup**, so nonexistent emails are rate-limited identically to real accounts (prevents user enumeration).
   - Email is trimmed, lowercased, and **SHA-256 hashed** so plaintext PII is never stored in Redis.
   - If `req.body.email` is missing or not a string, only the IP bucket is evaluated so validation cleanly returns `400`.

### Joint All-or-Nothing Atomicity (No Partial Consumption)
Previously, running IP and account limits as two separate Redis `EVAL` calls meant an IP slot could be consumed even when the account bucket rejected the request with `429`.

Now `POST /api/v1/auth/login` runs **one single atomic Lua script (`MULTI_LEAKY_BUCKET_LUA`)** passing both keys:
1. Reads and drains **both** buckets first (without incrementing).
2. Checks whether **both** have capacity (`level + 1 <= capacity`).
3. **Only if BOTH allow:** increments both buckets by `+1` and refreshes both TTLs.
4. **If EITHER overflows:** neither bucket consumes capacity; returns the blocking scope and longest `Retry-After`.

*(Trade-off: all-or-nothing atomicity avoids penalizing shared NAT IPs when a single account is locked. If distributed spam floods from one IP on locked accounts, edge/API Gateway IP throttling complements this layer.)*

### Request Evaluation Flow

```mermaid
sequenceDiagram
    participant Client
    participant Identity as Identity Service
    participant Redis as Shared Redis (Single Atomic Lua)
    participant Mongo as MongoDB (identity_db)

    Client->>Identity: POST /api/v1/auth/login { email, password }
    Identity->>Redis: EVAL MULTI_LEAKY_BUCKET_LUA [ipKey, accountKey]
    alt Either bucket would overflow
        Redis-->>Identity: { allowed: 0, blockingIndex, retryAfterMs, ... } (NO bucket charged)
        Identity-->>Client: 429 Too Many Requests (X-RateLimit-Scope: ip | account)
    else Both buckets allow
        Redis-->>Identity: { allowed: 1, 0, 0, ipRem, accRem } (BOTH charged atomically)
        Identity->>Mongo: Find user by normalized email
        Mongo-->>Identity: User document (or null -> dummy bcrypt.compare)
        Identity-->>Client: 200 OK (JWT) or 401 Unauthorized
    end
```

### Handling Expired Keys & Old Key Formats
- Missing or expired keys return `{ false, false }` from `HMGET`, safely initializing `{ level = 0, last_leak_ms = now_ms }`.
- Stale hash formats (e.g., old Token Bucket keys containing `tokens` / `last_refill_ms`) return `nil` for `level` / `last_leak_ms` and reset safely to `level = 0`.
- Negative levels are clamped to `0`.

### `Retry-After` Rounding Precision
Inside Lua, wait time uses exact `leak_per_minute` and a small floating-point epsilon:

```lua
local retry_ms = math.max(1, math.ceil((overflow * 60000 / leak_per_minute) - 1e-9))
```

This prevents IEEE-754 inaccuracies (e.g., `12000.000000000002 ms`) from rounding `Retry-After` up to `13` instead of `12` seconds.

### Response Headers & Body (`429`)
- `X-RateLimit-Scope`: blocking scope on `429`, or most constrained scope on allowed requests (`ip` | `account`)
- `X-RateLimit-Limit`: configured capacity for that scope
- `X-RateLimit-Remaining`: free slots left (`floor(capacity - level)`)
- `Retry-After`: seconds until enough space leaks for 1 request (minimum `1`)
- Body:
  ```json
  {
    "success": false,
    "message": "Too many requests. Please try again later."
  }
  ```

---

## 5. Configuration, Leak Rates, TTL & Outage Policy

| Environment Variable | Default | Purpose |
| --- | --- | --- |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Shared Redis connection URL |
| `TRUST_PROXY` | `false` | Express proxy trust (`false` \| `true` \| hop count \| subnet) |
| `RATE_LIMIT_KEY_PREFIX` | `rl` | Prefix for all rate-limit keys |
| `RATE_LIMIT_IP_CAPACITY` | `10` | Max burst capacity per client IP |
| `RATE_LIMIT_IP_LEAK_PER_MINUTE` | `10` | IP requests drained per minute (`1` every `6s`) |
| `RATE_LIMIT_ACCOUNT_CAPACITY` | `5` | Max burst login capacity per user account |
| `RATE_LIMIT_ACCOUNT_LEAK_PER_MINUTE` | `5` | Account requests drained per minute (`1` every `12s`) |
| `RATE_LIMIT_FAIL_MODE` | `closed` in prod, `open` in dev/test | Behavior when Redis is unavailable |

### TTL & Automatic Cleanup
Every evaluation sets `PEXPIRE` to:

$$\text{ttlMs} = \max\left(60{,}000,\ \left\lceil \frac{\text{capacity}}{\text{leakRatePerMs}} \times 2 \right\rceil\right)$$

- Default buckets (`10 @ 10/min` and `5 @ 5/min`) fully drain in `60s`, so `TTL = 120s` (auto-deleted by Redis when idle).

### Explicit Redis Outage Policy (`RATE_LIMIT_FAIL_MODE`)
| Environment / Mode | Behavior on Redis Error | Rationale |
| --- | --- | --- |
| **Production default (`closed`)** | Returns `503 Service Unavailable` | Prevents brute-force bypass during a Redis outage |
| **Dev/Test default (`open`)** | Logs warning and allows request | Keeps local development resilient when Redis isn't started |
| Override `open` in production | Allowed with explicit startup warning | Use only if availability outweighs auth protection |

---

## 6. Security Baseline Summary

- Password hashing: `bcrypt` (default `12` rounds, minimum `10`), 72-byte UTF-8 input limit enforced.
- Login runs a dummy `bcrypt.compare` when an email is not found to reduce timing-based user enumeration.
- `passwordHash` excluded by default (`select: false`) and never returned in API responses.
- Public registration ignores client-supplied `role` and always assigns `CUSTOMER`.
- JWT contains only `{ sub, role }`, signed with `iss: 'identity-service'`, verified for signature, algorithm (`HS256`), issuer, expiry, and `role ∈ { CUSTOMER, ADMIN }` (upgradeable to `RS256` asymmetric keys inside `src/utils/token.js`).
- Secrets (`JWT_SECRET`, `MONGODB_URI`, `REDIS_URL`) live only in environment variables.
