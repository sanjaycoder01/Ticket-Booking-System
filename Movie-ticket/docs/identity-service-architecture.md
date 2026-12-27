# Identity Service Architecture

## 1. Overview & Responsibilities

Identity Service is the authoritative owner of user identity and authentication in the Movie Ticket Booking platform.

- User registration (`CUSTOMER` role assigned by default)
- User login and credential verification (`bcrypt`)
- JWT access token issuance and local verification
- User profile lookup (`/api/v1/users/me`)
- Role-based authorization middleware (`CUSTOMER`, `ADMIN`)
- Distributed, Redis-based **Leaky Bucket** rate limiting for authentication APIs

---

## 2. Data Storage Separation

Identity Service deliberately uses **two different stores** for two different responsibilities:

| Store | Purpose | Persistence | Data Stored |
| --- | --- | --- | --- |
| **MongoDB** (`identity_db`) | Source of truth for user identity | Permanent | `users` collection (`_id`, `name`, `email`, `passwordHash`, `role`, `isActive`, `isEmailVerified`, `createdAt`, `updatedAt`) |
| **Redis** | Shared rate-limit state across all Identity Service instances | Temporary (TTL-managed) | Leaky bucket counters (`level`, `last_leak_ms`) only — **no** user records, **no** passwords, **no** JWTs, **no** plaintext emails |

### MongoDB Unique Constraint
- Index: `db.users.createIndex({ email: 1 }, { unique: true })`
- Prevents duplicate emails even under concurrent registration requests (MongoDB error `11000` maps to `409 Conflict`).

---

## 3. API Endpoints

| Method | Endpoint | Auth | Rate Limits Applied |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | None (exempt so health probes always pass) |
| `POST` | `/api/v1/auth/register` | Public | IP-based |
| `POST` | `/api/v1/auth/login` | Public | IP-based **+** Account-based (independent) |
| `GET` | `/api/v1/users/me` | Bearer JWT | IP-based |

---

## 4. Redis-Based Rate Limiting (Distributed Leaky Bucket)

### How Leaky Bucket Works
- Each bucket starts empty (`level = 0`) and fills by **`+1`** for each accepted request.
- Requests drain ("leak") out continuously at a fixed rate (`leakPerMinute / 60000` req/ms).
- If `level + 1 > capacity`, the bucket **overflows** and the request is rejected with **`429 Too Many Requests`**.

### Why Shared Redis?
An in-memory `Map` works only for a **single** Identity Service process. With multiple instances behind a load balancer, each instance would maintain its own separate bucket—effectively multiplying the allowed limit by the replica count. Storing buckets in **shared Redis** ensures all instances enforce the exact same limits.

### Two Independent Limits

1. **IP-based limit (`scope: ip`)**
   - Protects `/api/v1/*` (including `/auth/register`, `/auth/login`, and `/users/me`) from high-volume bursts or credential spraying across many accounts from one IP.
   - Redis key: `<prefix>:ip:<client-ip>` (e.g., `rl:ip:203.0.113.10`).
   - Note: Configure Express `trust proxy` deliberately once deployed behind the API Gateway so `req.ip` reflects the real client IP without allowing spoofed `X-Forwarded-For` headers.

2. **Account-based limit (`scope: account`)**
   - Protects `POST /api/v1/auth/login` from distributed brute-force attacks targeting a single user account from many different IPs.
   - Redis key: `<prefix>:account:login:<sha256(normalizedEmail)>`
   - Email is normalized (`trim().toLowerCase()`) and hashed with **SHA-256** so plaintext PII is never stored in Redis keys.
   - If `req.body.email` is missing or not a string, the account limiter is skipped so request validation cleanly returns `400 Bad Request` instead of sharing a single bucket for malformed payloads.

Both limits are **completely independent**:
- Overflowing the IP bucket blocks that IP with `429`, even for a fresh email.
- Overflowing the account bucket blocks login attempts for that email with `429`, even from a fresh IP.
- Other users/IPs remain unaffected.

### Request Evaluation Flow

```mermaid
sequenceDiagram
    participant Client
    participant Identity as Identity Service
    participant Redis as Shared Redis (Lua)
    participant Mongo as MongoDB (identity_db)

    Client->>Identity: POST /api/v1/auth/login { email, password }
    Identity->>Redis: EVAL LeakyBucket (rl:ip:<client-ip>)
    alt IP bucket overflows
        Redis-->>Identity: { allowed: 0, remaining: 0, retryAfterMs }
        Identity-->>Client: 429 Too Many Requests (X-RateLimit-Scope: ip)
    else IP bucket allowed
        Redis-->>Identity: { allowed: 1, remaining, 0 }
        Identity->>Redis: EVAL LeakyBucket (rl:account:login:<sha256>)
        alt Account bucket overflows
            Redis-->>Identity: { allowed: 0, remaining: 0, retryAfterMs }
            Identity-->>Client: 429 Too Many Requests (X-RateLimit-Scope: account)
        else Account bucket allowed
            Redis-->>Identity: { allowed: 1, remaining, 0 }
            Identity->>Mongo: Find user by normalized email
            Mongo-->>Identity: User document
            Identity-->>Client: 200 OK (JWT) or 401 Unauthorized
        end
    end
```

### Atomic Operations (Redis Lua Script)
A naive `GET` → compute in Node.js → `SET` sequence suffers from **race conditions**: two concurrent requests (on the same or different instances) can read the same bucket level and both pass, exceeding capacity.

Identity Service executes the entire leaky-bucket update inside a **single Redis Lua script** via `EVAL`. Because Redis executes Lua scripts atomically on its single-threaded command loop, no other command can interleave between reading, leaking, checking overflow, writing, and setting the TTL.

```lua
-- KEYS[1] = bucket key
-- ARGV[1] = capacity
-- ARGV[2] = leak rate (requests drained per ms)
-- ARGV[3] = current timestamp (ms)
-- ARGV[4] = incoming request weight (1)
-- ARGV[5] = TTL (ms)

local data = redis.call('HMGET', KEYS[1], 'level', 'last_leak_ms')
local level = tonumber(data[1])
local last_leak_ms = tonumber(data[2])

if level == nil or last_leak_ms == nil then
  level = 0
  last_leak_ms = now_ms
end

local elapsed_ms = math.max(0, now_ms - last_leak_ms)
level = math.max(0, level - (elapsed_ms * leak_rate_per_ms))
last_leak_ms = now_ms

local allowed = 0
local retry_after_ms = 0

if (level + requested) <= capacity then
  level = level + requested
  allowed = 1
else
  local overflow = (level + requested) - capacity
  retry_after_ms = math.ceil(overflow / leak_rate_per_ms)
end

redis.call('HSET', KEYS[1], 'level', string.format('%.6f', level), 'last_leak_ms', tostring(last_leak_ms))
redis.call('PEXPIRE', KEYS[1], ttl_ms)

return { allowed, math.max(0, math.floor(capacity - level)), retry_after_ms }
```

### Response Contract (`429 Too Many Requests`)

Headers set on every evaluated request:
- `X-RateLimit-Scope`: `ip` or `account`
- `X-RateLimit-Limit`: configured bucket capacity
- `X-RateLimit-Remaining`: integer free slots left in that bucket (`floor(capacity - level)`)

Additional header & body when rejected:
- `Retry-After`: seconds until enough space leaks for 1 request (`ceil(retryAfterMs / 1000)`, minimum `1`)
- Status: `429 Too Many Requests`
- Body:
  ```json
  {
    "success": false,
    "message": "Too many requests. Please try again later."
  }
  ```

---

## 5. Configuration, Leak Rates & TTL Cleanup

All limits are configured via environment variables (no code changes needed to tune limits):

| Environment Variable | Default | Purpose |
| --- | --- | --- |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Shared Redis connection URL |
| `RATE_LIMIT_KEY_PREFIX` | `rl` | Prefix for all rate-limit keys |
| `RATE_LIMIT_IP_CAPACITY` | `10` | Max burst capacity per client IP |
| `RATE_LIMIT_IP_LEAK_PER_MINUTE` | `10` | IP requests drained per minute (`1` every `6s`) |
| `RATE_LIMIT_ACCOUNT_CAPACITY` | `5` | Max burst login capacity per user account |
| `RATE_LIMIT_ACCOUNT_LEAK_PER_MINUTE` | `5` | Account requests drained per minute (`1` every `12s`) |
| `RATE_LIMIT_FAIL_MODE` | `open` | Behavior when Redis is unavailable (`open` or `closed`) |

### Leak Formula
$$\text{leakRatePerMs} = \frac{\text{leakPerMinute}}{60{,}000}$$

Example defaults:
- **IP bucket:** capacity `10`, leak `10 / 60000` req/ms → `1` drains every **6 seconds**, full drain in **60 seconds**.
- **Account bucket:** capacity `5`, leak `5 / 60000` req/ms → `1` drains every **12 seconds**, full drain in **60 seconds**.

### Expiry & Automatic Cleanup
Every Lua execution refreshes the key's expiration using `PEXPIRE`:

$$\text{ttlMs} = \max\left(60{,}000,\ \left\lceil \frac{\text{capacity}}{\text{leakRatePerMs}} \times 2 \right\rceil\right)$$

- For default values (`10` @ `10/min` and `5` @ `5/min`), the time to fully drain is `60s`, so `TTL = 120 seconds` (2× full drain time).
- Inactive IP/account buckets are evicted automatically by Redis—no cron jobs or manual cleanup required.
- Because `ttlMs` is always at least `2×` the full drain period, a key never expires while it could still be throttling a client.

### Redis Outage Behavior (`RATE_LIMIT_FAIL_MODE`)
| Mode | Behavior on Redis Error | Trade-off |
| --- | --- | --- |
| `open` (default for local dev) | Log warning and allow request | High availability; briefly relaxes brute-force protection |
| `closed` (strict production option) | Return `503 Service Unavailable` | Strict protection; logins fail while Redis is down |

---

## 6. Security Baseline Summary

- Password hashing: `bcrypt` (default `12` rounds, minimum `10`), 72-byte UTF-8 input limit enforced.
- `passwordHash` excluded by default (`select: false`) and never returned in responses.
- Public registration always assigns `CUSTOMER` (never accepts client-supplied `role`).
- Login returns generic `401 Invalid email or password` for unknown emails or wrong passwords; `isActive` (`403`) is checked only after password verification.
- JWT carries only `{ sub, role }` claims (`HS256` initially; upgradeable to `RS256` asymmetric keys inside `src/utils/token.js`).
- Secrets (`JWT_SECRET`, `MONGODB_URI`, `REDIS_URL`) live only in environment variables.
