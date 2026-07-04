# Smart Movie Ticket Booking System with Dynamic Pricing and AI-Based Seat Recommendation

## DBMS Project Report

---

## Abstract

The Smart Movie Ticket Booking System is a database-driven web application designed to automate and enhance the process of movie ticket reservations. The system allows users to browse movies, select show timings, view seat availability, and book tickets efficiently through an interactive web interface. Unlike traditional booking systems, this project integrates intelligent features such as dynamic ticket pricing and smart seat recommendation to improve user experience and operational efficiency.

The dynamic pricing module adjusts ticket costs based on seat category and show timing, simulating real-world cinema pricing strategies. The intelligent seat recommendation feature suggests optimal seats based on availability and viewing preference, minimizing booking conflicts and improving customer satisfaction.

The system is developed using **Node.js with Express** for the backend API, **HTML/CSS/JavaScript** for the frontend interface, and **MySQL** for database management. It implements core DBMS concepts including entity relationships, primary and foreign keys, normalization, and transaction handling. The project ensures data integrity by preventing double booking through pessimistic locking and trigger-based concurrency guards, and maintains real-time seat status updates.

Additionally, the system provides an administrative module for managing movies, show schedules, and revenue tracking.

---

## Chapter 1: Problem Understanding, Identification of Entity and Relationships

### 1.1 Introduction

The Smart Movie Ticket Booking System with Dynamic Pricing and AI-Based Seat Recommendation is a database-driven application developed to automate and enhance the process of movie ticket reservation. In modern cinema management systems, manual booking and traditional reservation methods often lead to inefficiencies such as double booking, lack of real-time seat tracking, and improper revenue management.

This project provides an intelligent and automated platform where users can browse available movies, select show timings, choose seats, and complete bookings efficiently.

### 1.2 Motivation

The motivation behind developing this system is to solve common issues found in traditional and basic online movie booking systems:
- Manual errors in ticket booking
- Double booking of seats
- Lack of intelligent seat suggestion
- Fixed ticket pricing without demand analysis
- Poor revenue tracking and management

### 1.3 Scope

The scope of the Smart Movie Ticket Booking System includes:
- User registration and login system
- Displaying available movies and show timings
- Real-time seat availability tracking
- Intelligent seat recommendation
- Dynamic pricing based on seat category and timing
- Booking confirmation and ticket generation
- Admin panel for managing movies, shows, and revenue

### 1.4 Problem Statement

Traditional ticket booking systems lack automation, intelligence, and efficient data handling mechanisms. There is a need for a system that:
- Prevents seat duplication during booking
- Maintains real-time seat availability
- Implements flexible pricing strategies
- Ensures data integrity and consistency
- Provides structured database storage

### 1.5 Project Requirements

**Functional Requirements:**
- Users must be able to register and login
- Users must be able to view movies and show timings
- Users must be able to select and book seats
- System must prevent double booking
- System must calculate ticket price dynamically
- Admin must be able to add/update movies and shows

**Non-Functional Requirements:**
- Data integrity must be maintained
- System should ensure transaction consistency
- Database must be normalized up to 3NF
- System must support concurrency control
- Efficient query processing

**Software Requirements:**
- Front-End: HTML, CSS, JavaScript
- Back-End: Node.js with Express.js
- Database: MySQL
- Connectivity: mysql2 (Node.js MySQL driver)
- Platform: Cross-platform (Windows/macOS/Linux)

### 1.6 Identification of Entity and Relationships

**Entities:**
1. User
2. Movie
3. Theatre
4. Show
5. Seat
6. Booking
7. Payment

**Entities and Attributes:**
- User (user_id, name, email, password, role)
- Movie (movie_id, movie_name, genre, duration_min, language, rating, base_price)
- Theatre (theatre_id, theatre_name, location, total_screens)
- Show (show_id, movie_id, theatre_id, show_time, show_date, price_multiplier)
- Seat (seat_id, show_id, seat_number, seat_category, status)
- Booking (booking_id, user_id, show_id, seat_number, total_price, booking_date)
- Payment (payment_id, booking_id, amount, payment_mode, payment_date)

**Relationships:**
- One User can make many Bookings (1:N)
- One Movie can have many Shows (1:N)
- One Theatre can host many Shows (1:N)
- One Show contains many Seats (1:N)
- One Booking is associated with one Payment (1:1)

---

## Chapter 2: Design of Relational Schemas, Creation of Database and Tables

### 2.1 Table Descriptions

| Table | Attribute | Data Type | Constraints |
|-------|-----------|-----------|-------------|
| **users** | user_id | INT | PK, Auto Increment |
| | name | VARCHAR(50) | NOT NULL |
| | email | VARCHAR(50) | UNIQUE, NOT NULL |
| | password | VARCHAR(255) | NOT NULL |
| | role | ENUM('user','admin') | DEFAULT 'user' |
| **movies** | movie_id | INT | PK, Auto Increment |
| | movie_name | VARCHAR(100) | NOT NULL |
| | genre | VARCHAR(30) | NOT NULL |
| | base_price | INT | CHECK (> 0) |
| **theatre** | theatre_id | INT | PK, Auto Increment |
| | theatre_name | VARCHAR(50) | NOT NULL |
| | location | VARCHAR(50) | NOT NULL |
| **shows** | show_id | INT | PK, Auto Increment |
| | movie_id | INT | FK → movies |
| | theatre_id | INT | FK → theatre |
| | show_time | VARCHAR(20) | NOT NULL |
| | show_date | DATE | NOT NULL |
| | price_multiplier | DECIMAL(3,2) | DEFAULT 1.00 |
| **seats** | seat_id | INT | PK, Auto Increment |
| | show_id | INT | FK → shows |
| | seat_number | VARCHAR(5) | NOT NULL |
| | seat_category | ENUM | Silver/Gold/Platinum |
| | status | VARCHAR(10) | DEFAULT 'available' |
| **booking** | booking_id | INT | PK, Auto Increment |
| | user_id | INT | FK → users |
| | show_id | INT | FK → shows |
| | seat_number | VARCHAR(5) | NOT NULL |
| | total_price | INT | NOT NULL |
| **payment** | payment_id | INT | PK, Auto Increment |
| | booking_id | INT | FK → booking |
| | amount | INT | NOT NULL |
| | payment_mode | VARCHAR(20) | NOT NULL |

### 2.2 DDL Commands

```sql
CREATE DATABASE smart_movie_booking;
USE smart_movie_booking;

CREATE TABLE users(
    user_id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(50) NOT NULL,
    email VARCHAR(50) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    role ENUM('user', 'admin') DEFAULT 'user'
);

CREATE TABLE movies(
    movie_id INT PRIMARY KEY AUTO_INCREMENT,
    movie_name VARCHAR(100) NOT NULL,
    genre VARCHAR(30) NOT NULL,
    base_price INT CHECK (base_price > 0)
);

CREATE TABLE theatre(
    theatre_id INT PRIMARY KEY AUTO_INCREMENT,
    theatre_name VARCHAR(50) NOT NULL,
    location VARCHAR(50) NOT NULL
);

CREATE TABLE shows(
    show_id INT PRIMARY KEY AUTO_INCREMENT,
    movie_id INT,
    theatre_id INT,
    show_time VARCHAR(20) NOT NULL,
    show_date DATE NOT NULL,
    price_multiplier DECIMAL(3,2) DEFAULT 1.00,
    FOREIGN KEY (movie_id) REFERENCES movies(movie_id),
    FOREIGN KEY (theatre_id) REFERENCES theatre(theatre_id)
);

CREATE TABLE seats(
    seat_id INT PRIMARY KEY AUTO_INCREMENT,
    show_id INT,
    seat_number VARCHAR(5) NOT NULL,
    seat_category ENUM('Silver', 'Gold', 'Platinum') DEFAULT 'Silver',
    status VARCHAR(10) DEFAULT 'available',
    FOREIGN KEY (show_id) REFERENCES shows(show_id)
);

CREATE TABLE booking(
    booking_id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT,
    show_id INT,
    seat_number VARCHAR(5) NOT NULL,
    total_price INT NOT NULL,
    booking_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id),
    FOREIGN KEY (show_id) REFERENCES shows(show_id)
);

CREATE TABLE payment(
    payment_id INT PRIMARY KEY AUTO_INCREMENT,
    booking_id INT,
    amount INT NOT NULL,
    payment_mode VARCHAR(20) NOT NULL,
    payment_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (booking_id) REFERENCES booking(booking_id)
);
```

---

## Chapter 3: Queries

### 3.1 Aggregate Functions, Constraints, Sets

```sql
-- Total revenue
SELECT SUM(total_price) AS total_revenue FROM booking;

-- Average ticket price per movie
SELECT m.movie_name, AVG(b.total_price) AS avg_price
FROM booking b JOIN shows s ON b.show_id = s.show_id
JOIN movies m ON s.movie_id = m.movie_id GROUP BY m.movie_name;

-- Count bookings per user
SELECT u.name, COUNT(b.booking_id) AS total_bookings
FROM users u LEFT JOIN booking b ON u.user_id = b.user_id GROUP BY u.name;

-- Movies with price > 200 (SET operation)
SELECT movie_name FROM movies WHERE base_price > 200
UNION
SELECT movie_name FROM movies WHERE genre = 'Sci-Fi';
```

### 3.2 Subqueries, Joins, Views

```sql
-- Subquery: users who have booked tickets
SELECT name FROM users WHERE user_id IN (SELECT DISTINCT user_id FROM booking);

-- JOIN: booking details with movie, theatre, and payment info
SELECT b.booking_id, u.name, m.movie_name, t.theatre_name, b.seat_number,
       b.total_price, p.payment_mode
FROM booking b
JOIN users u ON b.user_id = u.user_id
JOIN shows s ON b.show_id = s.show_id
JOIN movies m ON s.movie_id = m.movie_id
JOIN theatre t ON s.theatre_id = t.theatre_id
LEFT JOIN payment p ON b.booking_id = p.booking_id;

-- VIEW: Revenue by movie
CREATE VIEW vw_movie_revenue AS
SELECT m.movie_name, COUNT(b.booking_id) AS total_bookings,
       COALESCE(SUM(b.total_price), 0) AS revenue
FROM movies m LEFT JOIN shows s ON m.movie_id = s.movie_id
LEFT JOIN booking b ON s.show_id = b.show_id
GROUP BY m.movie_name;
```

### 3.3 Functions, Triggers, Cursors

```sql
-- Dynamic Pricing Function
DELIMITER $$
CREATE FUNCTION fn_calculate_price(p_base INT, p_multiplier DECIMAL(3,2), p_category VARCHAR(10))
RETURNS INT DETERMINISTIC
BEGIN
    DECLARE cat_mult DECIMAL(3,2);
    SET cat_mult = CASE p_category
        WHEN 'Silver' THEN 1.0
        WHEN 'Gold' THEN 1.5
        WHEN 'Platinum' THEN 2.0
        ELSE 1.0
    END;
    RETURN ROUND(p_base * p_multiplier * cat_mult);
END$$
DELIMITER ;

-- Trigger: Prevent Double Booking
DELIMITER $$
CREATE TRIGGER trg_prevent_double_booking
BEFORE INSERT ON booking
FOR EACH ROW
BEGIN
    DECLARE v_status VARCHAR(10);
    SELECT status INTO v_status FROM seats
    WHERE show_id = NEW.show_id AND seat_number = NEW.seat_number;
    IF v_status = 'booked' THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Seat is already booked.';
    END IF;
END$$
DELIMITER ;
```

---

## Chapter 4: Normalization

### 4.1 Normalization — 1NF, 2NF, 3NF

All tables satisfy:
- **1NF**: Atomic values, unique rows, single-valued columns
- **2NF**: No partial dependencies (all non-key attributes depend on the entire primary key)
- **3NF**: No transitive dependencies

### 4.2 Normalization and deliberate snapshots

- **4NF**: No independent multi-valued dependencies exist
- The Phase 3 transactional model targets 3NF/BCNF for users, theatres, screens, shows, orders and payments. Order-seat and order-food rows deliberately snapshot names and prices so historical receipts remain correct after catalogue changes.

---

## Chapter 5: Concurrency Control and Recovery

### 5.1 Transaction Management

Booking uses explicit `START TRANSACTION`, `COMMIT`, and `ROLLBACK` for ACID compliance.

### 5.2 Pessimistic Locking

`SELECT ... FOR UPDATE` locks the seat row to prevent concurrent double booking.

### 5.3 Trigger-Based Guard

`trg_prevent_double_booking` fires BEFORE INSERT on booking as a secondary safeguard.

### 5.4 Recovery

EXIT HANDLERs catch SQL exceptions and automatically rollback. SAVEPOINTs enable partial rollback.

---

## Chapter 6: Front-End and Back-End Implementation

### 6.1 Technology Stack

| Component | Technology |
|-----------|-----------|
| Frontend | HTML5, CSS3 (dark cinema theme), Vanilla JavaScript |
| Backend | Node.js v14+, Express.js |
| Database | MySQL 8.0 |
| API | RESTful JSON API |

### 6.2 Backend Architecture

The backend is built with Express.js and exposes RESTful endpoints:

- **Authentication**: `/api/register`, `/api/login`
- **Movies**: `/api/movies` (GET)
- **Shows**: `/api/shows?movie_id=X` (GET)
- **Seats**: `/api/seats?show_id=X` (GET), `/api/seats/recommend` (GET)
- **Seat hold**: `/api/holds` (POST) — atomically reserves multiple seats for five minutes
- **Order confirmation**: `/api/orders` (POST) — converts one hold into an idempotent, multi-seat transaction
- **Admin**: `/api/admin/revenue`, `/api/admin/movie`, `/api/admin/show`

### 6.3 Booking Transaction (Backend)

```javascript
// Pessimistic locking in Node.js
await conn.beginTransaction();
const [seatRows] = await conn.query(
    'SELECT ... FROM seats WHERE show_id = ? AND seat_number = ? FOR UPDATE',
    [show_id, seat_number]
);
// Check availability, insert booking, update seat, insert payment
await conn.commit();
```

### 6.4 Frontend Pages

1. **index.html** — Movie listing with ratings, genres, and dynamic pricing
2. **shows.html** — Show timings with theatre info and price multipliers
3. **seats.html** — Interactive seat map with AI recommendation highlights
4. **auth.html** — User login and registration
5. **bookings.html** — Booking history
6. **admin.html** — Admin dashboard with revenue analytics

### 6.5 AI-Based Seat Recommendation

The recommendation algorithm considers:
- Seat category preference (Gold prioritized for best experience)
- Center position preference (seats closer to middle of row)
- Real-time availability

```sql
SELECT * FROM seats
WHERE show_id = ? AND status = 'available'
ORDER BY
    CASE seat_category WHEN 'Gold' THEN 1 WHEN 'Platinum' THEN 2 WHEN 'Silver' THEN 3 END,
    ABS(CAST(SUBSTRING(seat_number, 2) AS UNSIGNED) - 5) ASC
LIMIT ?;
```

### 6.6 Dynamic Pricing Formula

```
Final Price = base_price × time_multiplier × category_multiplier
```

| Category | Multiplier |
|----------|-----------|
| Silver | 1.0× |
| Gold | 1.5× |
| Platinum | 2.0× |

Time multipliers (price_multiplier in shows table) range from 0.75× (morning) to 1.40× (prime time).

---

## Chapter 7: Results and Discussions

The Smart Movie Ticket Booking System has been successfully implemented as a full-stack web application with the following results:

1. **Double Booking Prevention**: Pessimistic locking via `SELECT FOR UPDATE` and trigger-based guards ensure no two users can book the same seat simultaneously.

2. **Dynamic Pricing**: Ticket prices adjust based on show timing and seat category, simulating real-world cinema pricing.

3. **AI Recommendation**: The system recommends optimal seats based on viewing position and category preference.

4. **Admin Analytics**: Revenue dashboards provide insights by movie and theatre.

5. **Data Integrity**: All operations use transactions with automatic rollback on failure, ensuring ACID compliance.

6. **Normalization**: The core model uses normalized screen, seat, show, order and payment entities, with documented purchase-time snapshots for audit correctness.

---

*Project developed as part of DBMS Course.*
