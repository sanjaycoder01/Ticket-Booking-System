# Catalog Service Architecture

## 1. Overview & Database Architecture

Catalog Service is the authoritative owner of movie catalogue data, theatres, screens, physical seat configurations, show schedules, and ticket pricing in V1.

> **Architectural Decision (V1):** Movies, theatres, screens, showtimes, and discovery/search remain together inside **Catalog Service** (`catalog_db`). Do not split into separate Theatre, Showtime, or Search services.

### Database: `catalog_db`
| Collection | Purpose |
| --- | --- |
| `movies` | Movie metadata, classification, status, and media URLs |
| `theatres` | Theatre details, address, GeoJSON location, and facilities |
| `screens` | Screen configuration and embedded physical seat layout |
| `showtimes` | Show schedules, timezone, and category-wise pricing |

---

## 2. Entity Relationship Diagram

```mermaid
erDiagram
    MOVIES ||--o{ SHOWTIMES : "has many (movieId)"
    THEATRES ||--o{ SCREENS : "has many (theatreId)"
    SCREENS ||--o{ SHOWTIMES : "hosts many (screenId)"

    MOVIES {
        ObjectId _id PK
        string title
        string slug UK
        string synopsis
        number durationMinutes
        string_array genres
        string_array languages
        string certification
        date releaseDate
        string posterUrl
        string bannerUrl
        string status "DRAFT | PUBLISHED | ARCHIVED"
        date createdAt
        date updatedAt
    }

    THEATRES {
        ObjectId _id PK
        string name
        string slug UK
        string city
        string locality
        object address "line1, line2, state, country, postalCode"
        object location "GeoJSON Point [longitude, latitude]"
        string_array facilities
        string status "ACTIVE | INACTIVE"
        date createdAt
        date updatedAt
    }

    SCREENS {
        ObjectId _id PK
        ObjectId theatreId FK "ref: Theatre"
        string name
        string screenType
        number totalSeats
        object seatLayout "rows, columns"
        array seats "seatNumber, row, column, category, isActive"
        string status "ACTIVE | INACTIVE"
        date createdAt
        date updatedAt
    }

    SHOWTIMES {
        ObjectId _id PK
        ObjectId movieId FK "ref: Movie"
        ObjectId screenId FK "ref: Screen"
        date startTime
        date endTime
        string timezone
        array pricing "category, pricePaise, currency"
        string status "SCHEDULED | CANCELLED | COMPLETED"
        date createdAt
        date updatedAt
    }
```

### Relationship Summary
- One **Movie** → many **Showtimes**.
- One **Theatre** → many **Screens**.
- One **Screen** → many **Showtimes**.
- Each **Showtime** → one **Movie** and one **Screen**.
- Each **Screen** → one **Theatre**.

> **Design refinement:** `showtimes` references `screenId` only (no duplicate `theatreId` field). The theatre is always derived through `screens.theatreId`, avoiding duplicated relationship state that could drift out of sync.

---

## 3. Collection Schemas & Examples

### A. `movies`
```json
{
  "_id": "ObjectId('650000000000000000000001')",
  "title": "Avengers: Endgame",
  "slug": "avengers-endgame",
  "synopsis": "Superheroes attempt to restore the universe.",
  "durationMinutes": 181,
  "genres": ["ACTION", "SCI_FI"],
  "languages": ["ENGLISH", "HINDI"],
  "certification": "UA",
  "releaseDate": "2019-04-26T00:00:00Z",
  "posterUrl": "https://example.com/poster.jpg",
  "bannerUrl": "https://example.com/banner.jpg",
  "status": "PUBLISHED",
  "createdAt": "ISODate",
  "updatedAt": "ISODate"
}
```

| Field | Type | Validation / Rule |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary identifier |
| `title` | `String` | Required, trimmed, 1–200 chars |
| `slug` | `String` | Required, lowercase, URL-safe, **unique** |
| `synopsis` | `String` | Required (or trimmed non-empty string) |
| `durationMinutes` | `Number` | Required, positive integer (`> 0`) |
| `genres` | `[String]` | Required, non-empty array of valid genre values (deduplicated) |
| `languages` | `[String]` | Required, non-empty array of valid language values (deduplicated) |
| `certification` | `String` | Required, enum (e.g., `U`, `UA`, `A`, `S`) |
| `releaseDate` | `Date` | Required |
| `posterUrl` | `String` | Optional/required valid URL (`http://` or `https://`) |
| `bannerUrl` | `String` | Optional valid URL (`http://` or `https://`) |
| `status` | `String` | Enum: `DRAFT`, `PUBLISHED`, `ARCHIVED` (default `DRAFT`) |
| `createdAt` / `updatedAt` | `Date` | Managed by Mongoose `timestamps: true` |

---

### B. `theatres`
```json
{
  "_id": "ObjectId('650000000000000000000002')",
  "name": "PVR Orion Mall",
  "slug": "pvr-orion-mall",
  "city": "Bengaluru",
  "locality": "Rajajinagar",
  "address": {
    "line1": "Orion Mall",
    "line2": "Dr Rajkumar Road",
    "state": "Karnataka",
    "country": "India",
    "postalCode": "560055"
  },
  "location": {
    "type": "Point",
    "coordinates": [77.5553, 13.0113]
  },
  "facilities": ["PARKING", "FOOD_COURT", "DOLBY_ATMOS"],
  "status": "ACTIVE",
  "createdAt": "ISODate",
  "updatedAt": "ISODate"
}
```

| Field | Type | Validation / Rule |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary identifier |
| `name` | `String` | Required, trimmed |
| `slug` | `String` | Required, lowercase, URL-safe, **unique** |
| `city` | `String` | Required, trimmed (normalized for case-insensitive city queries) |
| `locality` | `String` | Required, trimmed |
| `address.line1` | `String` | Required, trimmed |
| `address.line2` | `String` | Optional, trimmed |
| `address.state` | `String` | Required, trimmed |
| `address.country` | `String` | Required, trimmed (default `"India"`) |
| `address.postalCode` | `String` | Required, trimmed |
| `location.type` | `String` | Enum: `["Point"]` |
| `location.coordinates` | `[Number]` | **`[longitude, latitude]`** (`-180..180`, `-90..90`) — GeoJSON order |
| `facilities` | `[String]` | Array of facility tags (e.g., `PARKING`, `FOOD_COURT`, `DOLBY_ATMOS`) |
| `status` | `String` | Enum: `ACTIVE`, `INACTIVE` (default `ACTIVE`) |
| `createdAt` / `updatedAt` | `Date` | Managed by Mongoose `timestamps: true` |

---

### C. `screens`
```json
{
  "_id": "ObjectId('650000000000000000000003')",
  "theatreId": "ObjectId('650000000000000000000002')",
  "name": "Screen 1",
  "screenType": "IMAX",
  "totalSeats": 4,
  "seatLayout": { "rows": 2, "columns": 2 },
  "seats": [
    { "seatNumber": "A1", "row": "A", "column": 1, "category": "SILVER", "isActive": true },
    { "seatNumber": "A2", "row": "A", "column": 2, "category": "SILVER", "isActive": true },
    { "seatNumber": "B1", "row": "B", "column": 1, "category": "GOLD", "isActive": true },
    { "seatNumber": "B2", "row": "B", "column": 2, "category": "GOLD", "isActive": true }
  ],
  "status": "ACTIVE",
  "createdAt": "ISODate",
  "updatedAt": "ISODate"
}
```

Mongoose reference:
```js
theatreId: {
  type: mongoose.Schema.Types.ObjectId,
  ref: 'Theatre',
  required: true,
}
```

| Field | Type | Validation / Rule |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary identifier |
| `theatreId` | `ObjectId` | Required, `ref: 'Theatre'` (validated in service to exist) |
| `name` | `String` | Required, trimmed; unique per theatre (`{ theatreId, name }`) |
| `screenType` | `String` | Required, enum (e.g., `STANDARD`, `IMAX`, `DOLBY_ATMOS`, `4DX`) |
| `totalSeats` | `Number` | Positive integer; matches `seats.length` (server-computed or verified) |
| `seatLayout.rows` | `Number` | Positive integer |
| `seatLayout.columns` | `Number` | Positive integer |
| `seats` | `[Subdocument]` | Non-empty array; unique `seatNumber` within the screen |
| `seats[].seatNumber` | `String` | Required, trimmed, uppercase (e.g., `"A1"`) |
| `seats[].row` | `String` | Required, trimmed, uppercase (e.g., `"A"`) |
| `seats[].column` | `Number` | Required, positive integer (`>= 1`) |
| `seats[].category` | `String` | Required, enum (e.g., `SILVER`, `GOLD`, `PREMIUM`, `RECLINER`) |
| `seats[].isActive` | `Boolean` | Default `true` (allows taking a broken seat out of service) |
| `status` | `String` | Enum: `ACTIVE`, `INACTIVE` (default `ACTIVE`) |
| `createdAt` / `updatedAt` | `Date` | Managed by Mongoose `timestamps: true` |

---

### D. `showtimes`
```json
{
  "_id": "ObjectId('650000000000000000000004')",
  "movieId": "ObjectId('650000000000000000000001')",
  "screenId": "ObjectId('650000000000000000000003')",
  "startTime": "2027-01-10T13:00:00Z",
  "endTime": "2027-01-10T16:01:00Z",
  "timezone": "Asia/Kolkata",
  "pricing": [
    { "category": "SILVER", "pricePaise": 15000, "currency": "INR" },
    { "category": "GOLD", "pricePaise": 20000, "currency": "INR" }
  ],
  "status": "SCHEDULED",
  "createdAt": "ISODate",
  "updatedAt": "ISODate"
}
```

Mongoose references:
```js
movieId: {
  type: mongoose.Schema.Types.ObjectId,
  ref: 'Movie',
  required: true,
},
screenId: {
  type: mongoose.Schema.Types.ObjectId,
  ref: 'Screen',
  required: true,
}
```

> **Why `pricePaise`?** ₹200 is stored as `20000` paise (integer minor units) to completely eliminate floating-point rounding bugs in booking and payment calculations.

| Field | Type | Validation / Rule |
| --- | --- | --- |
| `_id` | `ObjectId` | Primary identifier |
| `movieId` | `ObjectId` | Required, `ref: 'Movie'` |
| `screenId` | `ObjectId` | Required, `ref: 'Screen'` |
| `startTime` | `Date` | Required (stored in UTC) |
| `endTime` | `Date` | Required, must be strictly after `startTime` |
| `timezone` | `String` | Required IANA timezone (e.g., `"Asia/Kolkata"`) |
| `pricing` | `[Subdocument]` | Non-empty; no duplicate `category` entries |
| `pricing[].category` | `String` | Required; must match an active seat category on the screen |
| `pricing[].pricePaise` | `Number` | Required, positive integer (`> 0`) |
| `pricing[].currency` | `String` | Required, ISO-4217 code (default `"INR"`) |
| `status` | `String` | Enum: `SCHEDULED`, `CANCELLED`, `COMPLETED` (default `SCHEDULED`) |
| `createdAt` / `updatedAt` | `Date` | Managed by Mongoose `timestamps: true` |

---

## 4. Complete Reference Mapping

| Source Collection | Field | References | Cardinality |
| --- | --- | --- | --- |
| `screens` | `theatreId` | `theatres._id` | Many screens → one theatre |
| `showtimes` | `movieId` | `movies._id` | Many showtimes → one movie |
| `showtimes` | `screenId` | `screens._id` | Many showtimes → one screen |

```text
theatres._id  <──  screens.theatreId
screens._id   <──  showtimes.screenId
movies._id    <──  showtimes.movieId
```

> **Important MongoDB rule:** Mongoose `ref` enables `populate()` and documents intent, **not** database-level foreign-key enforcement. Catalog Service must explicitly verify referenced documents exist (and satisfy status rules) whenever creating or updating screens and showtimes.

---

## 5. Indexes Strategy

Indexes support both data integrity and the platform's main read/write queries:

| Collection | Index | Options | Purpose |
| --- | --- | --- | --- |
| `movies` | `{ slug: 1 }` | `unique: true` | Prevent duplicate movie slugs; fast lookup by slug |
| `movies` | `{ status: 1, releaseDate: -1 }` | — | List published movies newest-first |
| `movies` | `{ title: "text" }` | — | Basic keyword search for V1 |
| `movies` | `{ status: 1, genres: 1, languages: 1 }` | — | Filter published movies by genre/language |
| `theatres` | `{ slug: 1 }` | `unique: true` | Prevent duplicate theatre slugs |
| `theatres` | `{ city: 1, status: 1 }` | — | Filter active theatres in selected city |
| `theatres` | `{ location: "2dsphere" }` | — | Geo-proximity queries (requires `[lng, lat]`) |
| `screens` | `{ theatreId: 1, name: 1 }` | `unique: true` | Prevent duplicate screen names inside the same theatre |
| `screens` | `{ theatreId: 1, status: 1 }` | — | List active screens for a theatre |
| `showtimes` | `{ screenId: 1, status: 1, startTime: 1, endTime: 1 }` | — | Fast overlap checks when scheduling shows |
| `showtimes` | `{ movieId: 1, status: 1, startTime: 1 }` | — | List upcoming scheduled shows for a movie |
| `showtimes` | `{ status: 1, startTime: 1 }` | — | Browse upcoming shows in a time window |

Handle MongoDB duplicate-key error **`11000`** on all unique indexes by returning **`409 Conflict`**.

---

## 6. Business Validation Rules

### Creating a Screen
1. Referenced `theatreId` must exist and be `ACTIVE`.
2. `name` must be unique within that theatre.
3. `seats` must contain at least one seat, with no duplicate `seatNumber` values.
4. `totalSeats` must equal `seats.length`.
5. Each seat's `column` must be within `1..seatLayout.columns`.

### Creating a Showtime
1. `movieId` must exist and have `status === "PUBLISHED"`.
2. `screenId` must exist and have `status === "ACTIVE"`.
3. The screen's parent theatre (`screens.theatreId`) must exist and have `status === "ACTIVE"`.
4. The screen must have at least one active seat (`isActive: true`).
5. `endTime` must be strictly after `startTime` (and `>= startTime + movie.durationMinutes`).
6. No overlapping `SCHEDULED` showtime may exist on the same screen:
   ```js
   // Two intervals overlap when: existing.startTime < newEnd && existing.endTime > newStart
   await Showtime.exists({
     screenId,
     status: 'SCHEDULED',
     startTime: { $lt: endTime },
     endTime: { $gt: startTime },
   });
   ```
7. `pricing` must be non-empty, with unique `category` values and positive integer `pricePaise`.
8. Every `pricing[].category` must exist among the screen's **active** seat categories (e.g., if Screen 1 has only `SILVER` and `GOLD`, reject `PREMIUM`).
9. Every **active** seat category on the screen should have a matching entry in `pricing` (so no bookable seat ends up unpriced).

---

## 7. Data Ownership Boundary (`catalog_db` vs. `inventory_db`)

```mermaid
flowchart LR
    subgraph Catalog["Catalog Service — catalog_db"]
        M["movies"]
        T["theatres"]
        SC["screens (physical seat layout)"]
        SH["showtimes (schedule & pricing)"]
    end

    subgraph Inventory["Inventory Service — inventory_db"]
        SS["show_seats (availability & booked status)"]
        HOLD["seat_holds (5-min temporary holds)"]
    end

    SC -. "screenId + seatNumber (contract/API)" .-> SS
    SH -. "showtimeId (contract/API)" .-> SS
    SS --- HOLD
```

- **Catalog Service (`catalog_db`)** owns movies, theatres, screens, showtimes, pricing, and the **physical seat layout**.
- **Inventory Service (`inventory_db`)** owns live seat availability, 5-minute temporary holds, expiration, and booked/confirmed state.
- **No cross-service database access:** Booking and Inventory fetch showtime pricing and seat layout through Catalog Service APIs (or initialization events), never by querying `catalog_db` directly.

---

## 8. Planned V1 API Surface & Folder Structure

### Endpoints (API-by-API MongoDB Strategy)

| Method | Endpoint | MongoDB Operation | Reason |
| --- | --- | --- | --- |
| `GET` | `/api/v1/movies` | Query | List published movies (with genre/language/search filters) |
| `GET` | `/api/v1/movies/:id` | Query | Get one movie |
| `GET` | `/api/v1/theatres?city=` | Query | Filter theatres by city |
| `GET` | `/api/v1/theatres/:id` | Query | Get one theatre |
| `GET` | `/api/v1/theatres/:theatreId/screens` | Query | Find screens by `theatreId` |
| `GET` | `/api/v1/screens/:id` | Query | Get one screen |
| `GET` | `/api/v1/showtimes/:id` | Query (`populate`) or Aggregation | Returns showtime with related movie, screen & theatre details |
| `GET` | `/api/v1/showtimes?movieId=` | Query | Find scheduled showtimes for a movie |
| `GET` | `/api/v1/showtimes?screenId=` | Query | Find scheduled showtimes for a screen |
| `GET` | `/api/v1/movies/:id/showtimes?city=` | **Aggregation** | Join `screens`, `theatres`, and `movies` across a city |
| `GET` | `/api/v1/showtimes?city=&date=` | **Aggregation** | Filter shows by city and `YYYY-MM-DD` date with joined details |

- **Admin management (`ADMIN` JWT):** `POST/PATCH /api/v1/movies`, `POST/PATCH /api/v1/theatres`, `POST /api/v1/screens`, `POST /api/v1/showtimes`, `PATCH /api/v1/showtimes/:id/cancel`
- **Health:** `GET /health`

### Service Layout (Matches [service-template.md](./service-template.md))
```text
Movie-ticket/services/catalog-service/
├── src/
│   ├── config/        # database.js
│   ├── models/        # movie.model.js, theatre.model.js, screen.model.js, showtime.model.js
│   ├── routes/        # movie.routes.js, theatre.routes.js, screen.routes.js, showtime.routes.js
│   ├── controllers/   # HTTP layer only
│   ├── services/      # Business rules & cross-collection reference validation
│   ├── middleware/    # authenticate.js, authorize.js, errorHandler.js
│   ├── app.js
│   └── server.js
├── tests/
├── .env.example
└── package.json
```
