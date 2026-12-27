# Standard Microservice Folder Template

Every microservice under `Movie-ticket/services/` follows this exact folder structure. Keeping the layout consistent makes each service easy to navigate, test, review, and containerize—while keeping every service strictly independent.

## Directory Structure

```text
<service-name>/
├── src/
│   ├── config/        # Environment variable loading, validation, DB & broker connections
│   ├── routes/        # Express route definitions & middleware wiring
│   ├── controllers/   # HTTP layer: parse req, call service, format res & status codes
│   ├── services/      # Business logic, domain rules, orchestration, external API calls
│   ├── models/        # Mongoose schemas/models for THIS service's database only
│   ├── middleware/    # Auth verification, request validation, centralized error handler
│   ├── app.js         # Builds and exports the Express app (no port binding — used by tests)
│   └── server.js      # Entry point: loads config, connects dependencies, starts HTTP server
├── tests/             # Jest & Supertest unit and integration tests
├── .env.example       # Required environment variable keys (never real secrets)
├── package.json       # Service-specific dependencies and npm scripts
└── Dockerfile         # Added during containerization phase
```

> **Note:** At the template stage, only the empty directories (`src/*/` and `tests/`) are scaffolded. `app.js`, `server.js`, `package.json`, `.env.example`, and `Dockerfile` are created incrementally as each service is implemented.

## Layer Responsibilities

| Folder / File | Responsibility | What Must NOT Go Here |
| --- | --- | --- |
| `src/config/` | Read `process.env`, expose typed defaults, connect to MongoDB (and later RabbitMQ) | Route handlers or business rules |
| `src/routes/` | Map HTTP method + path → middleware → controller | Inline business logic or DB queries |
| `src/controllers/` | Extract params/body/headers, call `services/`, return HTTP responses | Direct Mongoose model calls or complex logic |
| `src/services/` | Core business rules, state transitions, calls to own `models/` or other services' APIs | `req` / `res` Express objects |
| `src/models/` | Mongoose schemas belonging exclusively to this service's database | Schemas from another service's domain |
| `src/middleware/` | Cross-cutting HTTP concerns (auth, validation, error handling, request logging) | Domain workflows |
| `src/app.js` | Register middleware, routes, health endpoint, and error handler; export `app` | `app.listen()` or DB connection side effects |
| `src/server.js` | Bootstrap config, connect to DB, start listening, handle graceful shutdown | Route definitions or business logic |
| `tests/` | Unit tests for `services/` and integration tests against `app.js` with Supertest | Real production credentials or cross-service DB reads |

## Request Flow

```text
HTTP Request → routes/ → middleware/ → controllers/ → services/ → models/ → Service's own DB
```

## Optional Folders (Add Only When Needed)

Avoid creating empty folders until a service actually needs them:

- `src/events/` — RabbitMQ publishers, consumers, and event contracts (Booking, Payment, Notification, Inventory)
- `src/clients/` — HTTP clients for calling another service's REST API (e.g., Booking calling Inventory/Payment)
- `src/utils/` — Pure helper functions specific to that service (e.g., QR code helper in Notification)

## Architectural Guardrails

1. **Database per service:** Never connect to or query another service's MongoDB database.
2. **No shared business code:** Do not create a `shared/` package for domain models or business logic—duplicate small DTO/contract shapes explicitly instead of coupling services.
3. **Own `package.json`:** Each service manages only the dependencies it needs.
4. **Testability:** Separating `app.js` from `server.js` lets Supertest exercise routes without opening a live TCP port.
5. **No secrets in Git:** Commit `.env.example` only; keep real `.env` files ignored by root `.gitignore`.
6. **Health endpoint:** Every service exposes `GET /health` to verify it is running (useful for Docker and orchestration later).

## Service-Specific Databases

| Service | Database |
| --- | --- |
| `identity-service` | `identity_db` |
| `catalog-service` | `catalog_db` |
| `inventory-service` | `inventory_db` |
| `booking-service` | `booking_db` |
| `payment-service` | `payment_db` |
| `notification-service` | `notification_db` |
