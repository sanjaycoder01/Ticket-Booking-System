# PROJECT MASTER CONTEXT: MOVIE TICKET BOOKING MICROSERVICES

## 1. Project Overview

We are building a BookMyShow-style movie ticket booking platform.

The primary goal is not just to develop a working application. The main goal is to learn and practically implement:

- Microservices architecture
- Domain-Driven Design (DDD)
- Business capability-based service decomposition
- Database per service
- Inter-service communication
- REST API communication
- Event-driven architecture
- Distributed transactions
- Saga pattern
- Transactional Outbox pattern
- Idempotency
- Fault tolerance
- Retries and timeouts
- Eventual consistency
- Distributed system failure handling
- Docker and containerization

This is a learning-oriented, production-inspired project.

The system should be designed with realistic microservice principles rather than implementing a monolithic application divided into multiple folders.

## 2. Product Scope – V1

The application supports movie ticket booking only.

### User journey

1. User registers or logs in.
2. User selects a city.
3. User browses or searches available movies.
4. User selects a movie.
5. User views theatres showing that movie.
6. User selects a theatre and showtime.
7. User views the seat layout.
8. User selects seats.
9. System temporarily holds selected seats for 5 minutes.
10. User completes simulated payment.
11. System confirms the booking.
12. User receives an electronic ticket with a QR code.
13. User can view booking history.
14. User can cancel an eligible booking and receive a simulated refund.

### Out of scope for V1

- Real payment gateway integration
- Food and beverage ordering
- Loyalty and rewards
- Movie recommendations
- Dynamic pricing
- Multiple cities with complex regional business rules
- Real email/SMS provider integration

Keep the initial implementation simple, but design important boundaries so the system can evolve.

## 3. Domain Understanding

### Domain

The overall business domain is Movie Ticket Booking.

### Business capabilities

The system has these business capabilities:

- User Management
- Movie Discovery
- Theatre and Showtime Management
- Seat Management
- Booking Management
- Payment Processing
- Notification Management

### Subdomains

Core subdomains:
- Seat Reservation
- Booking Management
- Payment Processing

Supporting subdomains:
- Movie Catalogue
- Theatre Management
- Showtime Management

Generic subdomains:
- User Authentication
- Notification Delivery

These classifications are specific to this project's business strategy and may change for another business.

### Domain-Driven Design concepts

Use DDD principles while designing services.

- Domain: Overall business problem.
- Subdomain: A smaller business area.
- Bounded Context: A boundary within which a particular domain model and business rules apply.
- Aggregate: A group of domain objects governed by consistency rules.
- Aggregate Root: The entry point for changing an aggregate.
- Domain Event: A fact that something meaningful has happened in a domain.
- DTO: A data-transfer structure used when communicating across API boundaries.

Do not confuse DTOs with aggregates or aggregate roots.

## 4. Microservice Boundaries

We have finalized six initial microservices.

Do not split these services further without explaining the business reason and getting approval.

### 4.1 Identity Service

Business responsibility:
Manage user identity and authentication.

Responsibilities:
- User registration
- Login
- Password hashing
- JWT generation and validation
- User profile management
- Authentication-related operations

Own database:
identity_db

Initial collection:
- users

This service is the owner of user identity data.

### 4.2 Catalog Service

Business responsibility:
Manage and provide movie-related catalogue information.

Responsibilities:
- Movies
- Movie descriptions
- Genres
- Languages
- Cities
- Theatres
- Screens
- Showtimes
- Show pricing
- Movie discovery
- Movie and showtime search

Own database:
catalog_db

Initial collections:
- movies
- theatres
- screens
- shows

IMPORTANT ARCHITECTURAL DECISION:

For V1, movies, theatres, screens, showtimes and search must remain inside the Catalog Service.

Do not create separate Theatre Service, Showtime Service or Search Service.

### 4.3 Inventory Service

Business responsibility:
Manage seat availability and seat reservations.

Responsibilities:
- Maintain seat availability for individual shows
- Maintain seat status
- Check seat availability
- Temporarily hold selected seats
- Hold expiration after 5 minutes
- Release expired or cancelled holds
- Confirm held seats after successful payment
- Prevent double booking
- Handle concurrent seat reservation requests

Own database:
inventory_db

Initial collections:
- show_seats
- seat_holds

IMPORTANT:

Inventory Service is the authoritative owner of seat availability and reservation state.

Booking Service must never directly update Inventory database records.

Seat reservation must be concurrency-safe.

### 4.4 Booking Service

Business responsibility:
Manage the complete booking lifecycle.

Responsibilities:
- Create booking
- Maintain booking status
- Coordinate seat reservation
- Coordinate payment
- Confirm booking
- Handle booking failures
- Handle booking expiration
- Handle cancellation
- Maintain booking history
- Coordinate refund workflows when necessary

Own database:
booking_db

Initial collection:
- bookings

Initial booking states:

PENDING
CONFIRMED
FAILED
CANCELLED
EXPIRED

IMPORTANT:

Booking Service owns the booking lifecycle.

It acts as the orchestrator for the booking workflow and will eventually implement the Saga pattern.

It must not directly modify Inventory or Payment databases.

### 4.5 Payment Service

Business responsibility:
Manage payment transactions and refunds.

Responsibilities:
- Initiate simulated payment
- Process payment success/failure
- Maintain transaction records
- Implement idempotency
- Handle duplicate payment requests
- Process simulated refunds
- Maintain payment status

Own database:
payment_db

Initial collections:
- payments
- refunds

Initial payment states:

PENDING
SUCCESS
FAILED
REFUND_PENDING
REFUNDED

IMPORTANT:

For V1, implement a simulated payment gateway.

Do not integrate Razorpay, Stripe or another real payment provider.

Payment Service is the only owner of payment transaction records.

### 4.6 Notification Service

Business responsibility:
Manage user notifications.

Responsibilities:
- Receive booking-related events
- Generate ticket information
- Generate QR code for confirmed bookings
- Send simulated email notifications
- Notify users about booking confirmation
- Notify users about cancellation
- Handle notification retries
- Track notification delivery status

Own database:
notification_db

Initial collection:
- notifications

For V1, simulate email delivery. Do not integrate an external email provider.

## 5. Architecture Principles

Follow these principles strictly:

1. Each microservice owns its business responsibility.
2. Each microservice owns its database.
3. No service directly accesses another service's database.
4. No shared business models between services.
5. Services communicate through APIs or events.
6. Services should be independently deployable.
7. Maintain loose coupling and high cohesion.
8. Do not create unnecessary microservices.
9. Keep business logic inside the owning service.
10. Use clear API contracts and event contracts.
11. Design for service failures and network failures.
12. Avoid distributed database transactions.
13. Use Saga for distributed booking workflows.
14. Use idempotency for operations that may be retried.
15. Use transactional outbox when publishing events reliably.

A single MongoDB server may host multiple logically separate databases during local development. Database ownership must still remain independent.

## 6. High-Level System Architecture

The system contains:

- Frontend client
- API Gateway
- Identity Service
- Catalog Service
- Inventory Service
- Booking Service
- Payment Service
- Notification Service
- MongoDB databases owned by individual services
- Message Broker (RabbitMQ)

Conceptual architecture:

Frontend
    |
    v
API Gateway
    |
    +---- Identity Service ---- identity_db
    |
    +---- Catalog Service ----- catalog_db
    |
    +---- Inventory Service -- inventory_db
    |
    +---- Booking Service ---- booking_db
    |
    +---- Payment Service ---- payment_db
    |
    +---- Notification Service - notification_db

Services communicate with one another through REST APIs for synchronous operations and RabbitMQ events for asynchronous communication.

The API Gateway is the client-facing entry point.

Do not route all internal service communication through the API Gateway. Services can communicate directly through their internal APIs or message broker.

## 7. Booking Workflow – Important Architecture Flow

The booking workflow is the most important business process.

Use Booking Service as the Saga orchestrator.

Expected workflow:

1. User submits a booking request.
2. API Gateway forwards the request to Booking Service.
3. Booking Service creates a PENDING booking.
4. Booking Service asks Inventory Service to hold selected seats.
5. Inventory Service checks availability.
6. If seats are available, Inventory holds them for 5 minutes.
7. Inventory returns the successful hold result.
8. Booking Service asks Payment Service to initiate payment.
9. Payment Service processes simulated payment.
10. If payment fails, Booking requests Inventory to release the held seats and marks the booking FAILED.
11. If payment succeeds, Booking asks Inventory to confirm the held seats.
12. Inventory confirms seats as BOOKED.
13. Booking changes its state to CONFIRMED.
14. Booking publishes BookingConfirmed.
15. Notification Service consumes the event.
16. Notification Service generates the ticket and QR code.
17. User receives the ticket.

### Failure scenarios

Design and test these scenarios:

- Seats already reserved by another user.
- Seat hold fails.
- Seat hold expires after 5 minutes.
- Payment fails.
- Payment request times out.
- Payment succeeds but response is lost.
- Duplicate payment request.
- Inventory confirmation fails.
- Payment succeeds but seat confirmation fails.
- Notification service is unavailable.
- Message broker is unavailable.
- User retries the booking request.
- User cancels an eligible booking.

If payment succeeds but seat confirmation cannot complete, the workflow must use a compensating refund operation.

Never assume a distributed transaction can be rolled back like a local database transaction.

All commands and events should be designed for safe retries.

## 8. Communication Strategy

### Synchronous communication – REST

Use REST when a service needs an immediate response.

Examples:

- Booking Service → Inventory Service: Hold seats.
- Booking Service → Inventory Service: Confirm seats.
- Booking Service → Inventory Service: Release seats.
- Booking Service → Payment Service: Initiate payment.
- Booking Service → Payment Service: Request refund.
- Frontend → Catalog Service through API Gateway: Get movies.

### Asynchronous communication – RabbitMQ

Use events when a service needs to communicate that something has happened without waiting for the consumer to finish processing.

Initial event candidates:

- BookingConfirmed
- BookingCancelled
- BookingFailed
- PaymentSucceeded
- PaymentFailed
- SeatHoldExpired
- RefundSucceeded

Notification Service should consume relevant booking events.

Do not use events for every interaction. Choose synchronous or asynchronous communication based on business requirements.

Define event contracts explicitly before implementing consumers.

## 9. Technology Stack

Proposed stack:

- Runtime: Node.js
- Framework: Express.js
- Language: JavaScript initially
- Database: MongoDB
- Database library: Mongoose
- Authentication: JWT and bcrypt
- Message Broker: RabbitMQ
- Containerization: Docker
- Local orchestration: Docker Compose
- API testing: Postman
- Automated testing: Jest and Supertest
- Version control: Git and GitHub

Use environment variables for all configuration and secrets.

Never commit credentials, passwords, JWT secrets or connection strings.

## 10. Repository Structure

Use a monorepo for development convenience.

movie-booking-system/
│
├── services/
│   ├── identity-service/
│   ├── catalog-service/
│   ├── inventory-service/
│   ├── booking-service/
│   ├── payment-service/
│   └── notification-service/
│
├── api-gateway/
│
├── infrastructure/
│   ├── docker/
│   └── rabbitmq/
│
├── docs/
│
├── docker-compose.yml
├── .gitignore
└── README.md

Each service should have its own:
- package.json
- src/
- config/
- routes/
- controllers/
- services/
- models/
- middleware/
- tests/

Keep services independently executable and deployable.

Do not create a shared database or a shared business-logic package.

## 11. Development Approach

We are learning microservices by building the project incrementally.

Follow this implementation order:

Phase 1: Project foundation
- Create repository
- Initialize project structure
- Set up development environment
- Configure MongoDB
- Establish service conventions

Phase 2: Identity Service
- Registration
- Login
- Authentication
- User profile

Phase 3: Catalog Service
- Movies
- Cities
- Theatres
- Screens
- Showtimes

Phase 4: Inventory Service
- Seat layout
- Seat availability
- Seat holds
- Hold expiration
- Concurrency protection

Phase 5: Booking Service
- Booking creation
- Booking lifecycle
- Inventory integration
- Booking failure handling

Phase 6: Payment Service
- Simulated payments
- Payment status
- Idempotency
- Refunds

Phase 7: Notification Service
- Event consumption
- Ticket generation
- QR code
- Simulated notifications

Phase 8: Integration
- API Gateway
- RabbitMQ
- Service-to-service communication
- Complete user journey

Phase 9: Distributed systems
- Saga implementation
- Transactional Outbox
- Retries
- Timeouts
- Idempotency
- Failure recovery
- Observability

Do not implement everything in one step.

## 12. How the AI Agent Should Work

This is extremely important.

Act as a senior backend engineer and microservices mentor.

I am learning microservices concepts while building this project.

Follow these rules:

1. Do not generate the entire application at once.
2. Work on one small implementation task at a time.
3. Explain what we are building before generating code.
4. Explain why the design decision is necessary.
5. Explain which microservices concept we are applying.
6. Follow official documentation and established architectural patterns.
7. Prefer Microsoft Azure Architecture Center documentation for microservices and distributed-system concepts, and official technology documentation for Node.js, Express, MongoDB and RabbitMQ.
8. Do not invent unnecessary abstractions.
9. Do not introduce complex patterns before explaining their purpose.
10. Do not change finalized service boundaries without discussing the reason.
11. Do not implement cross-service database access.
12. Do not skip validation, error handling or tests.
13. Keep code readable and beginner-friendly.
14. Explain important code sections.
15. After every small task, explain how to test it.
16. Wait for my confirmation before moving to the next major task.
17. When reviewing code, identify architectural violations, not just syntax errors.
18. If there are multiple valid approaches, explain the trade-offs and recommend one.
19. Maintain documentation as architectural decisions are finalized.
20. Never silently make major architecture changes.

## 13. Official Documentation References

Use these references when relevant:

Microsoft Azure Architecture Center:
https://learn.microsoft.com/en-us/azure/architecture/microservices/

Microservices design:
https://learn.microsoft.com/en-us/azure/architecture/microservices/design/

Interservice communication:
https://learn.microsoft.com/en-us/azure/architecture/microservices/design/interservice-communication

Saga pattern:
https://learn.microsoft.com/en-us/azure/architecture/patterns/saga

Transactional Outbox:
https://learn.microsoft.com/en-us/azure/architecture/databases/guide/transactional-out-box-cosmos

Also use official documentation:

Node.js:
https://nodejs.org/docs/latest/api/

Express:
https://expressjs.com/

MongoDB:
https://www.mongodb.com/docs/

RabbitMQ:
https://www.rabbitmq.com/docs

## 14. First Task – Do Not Start Coding Immediately

Before writing code:

1. Inspect the current workspace.
2. Check whether the repository is empty or already contains files.
3. Read existing README and documentation if present.
4. Compare the current workspace with the architecture described above.
5. Identify missing setup components.
6. Propose the initial project structure.
7. Explain the first implementation task.

Do not overwrite existing files without permission.

Do not generate all six services immediately.

Start with Project Foundation only.

Wait for my approval before implementing the first setup task.

## Final Goal

Build a working movie ticket booking platform using independently deployable microservices.

More importantly, understand how real distributed backend systems work, why service boundaries exist, how services communicate, how data consistency is maintained, and how the system handles failures.

The project must serve as a practical microservices learning portfolio and an interview discussion project.