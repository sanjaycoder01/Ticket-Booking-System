# Movie Ticket Booking Microservices

A BookMyShow-style movie ticket booking platform built to learn and apply real-world microservices and distributed-systems concepts: Domain-Driven Design (DDD), database-per-service, REST and event-driven communication (RabbitMQ), Saga orchestration, Transactional Outbox, idempotency, retries/timeouts, and Docker containerization.

> Reference specification: [Master-prompt.md](./Master-prompt.md) · [Bussiness_capability.md](./Bussiness_capability.md) · [mermaid-diagram.png](./mermaid-diagram.png)

## V1 Scope

- User registration, login, and profile management
- Browse/search movies, theatres, and showtimes by city
- View seat layout and place a 5-minute concurrency-safe seat hold
- Simulated payment processing and idempotency
- Booking confirmation and cancellation with simulated refund
- Electronic ticket with QR code and simulated email notification

Out of scope for V1: real payment gateways, real email/SMS providers, F&B ordering, loyalty/rewards, recommendations, and dynamic pricing.

## Microservices

| Service | Responsibility | Database |
| --- | --- | --- |
| `identity-service` | Registration, login, bcrypt, JWT, user profiles | `identity_db` |
| `catalog-service` | Movies, cities, theatres, screens, showtimes, pricing, search | `catalog_db` |
| `inventory-service` | Seat availability, 5-min holds, expiration, confirmation | `inventory_db` |
| `booking-service` | Booking lifecycle and Saga orchestration | `booking_db` |
| `payment-service` | Simulated payments, idempotency, refunds | `payment_db` |
| `notification-service` | Event consumption, ticket + QR generation, simulated notifications | `notification_db` |

## Architecture Principles

- One business responsibility and one owned database per service
- No cross-service database access and no shared business-logic packages
- Client traffic enters through `api-gateway`; internal calls use direct REST or RabbitMQ events
- Booking workflows use Saga orchestration with compensating refunds on partial failure

## Planned Tech Stack

- **Runtime / Framework:** Node.js, Express.js (JavaScript)
- **Database:** MongoDB with Mongoose
- **Auth:** JWT and bcrypt
- **Messaging:** RabbitMQ
- **Testing:** Jest and Supertest
- **Containers:** Docker and Docker Compose

## Project Structure

```text
Movie-ticket/
├── services/
│   ├── identity-service/
│   ├── catalog-service/
│   ├── inventory-service/
│   ├── booking-service/
│   ├── payment-service/
│   └── notification-service/
├── api-gateway/
├── infrastructure/
│   ├── docker/
│   └── rabbitmq/
├── docs/
├── Master-prompt.md
├── Bussiness_capability.md
├── mermaid-diagram.png
└── README.md
```

## Current Status

- **Phase 1: Project Foundation** — directory skeleton, `.gitignore`, and project overview created. No services, dependencies, Docker, or RabbitMQ configs have been added yet.
- **Next:** Phase 2 — Identity Service.
