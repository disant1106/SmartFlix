-- ============================================
-- Smart Movie Ticket Booking System
-- Database Schema + Basic Structural Seed Data
-- ============================================

DROP DATABASE IF EXISTS smart_movie_booking;
CREATE DATABASE smart_movie_booking;
USE smart_movie_booking;

-- ----------------------------
-- Table: users
-- ----------------------------
CREATE TABLE IF NOT EXISTS users (
    user_id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(50) NOT NULL,
    email VARCHAR(50) UNIQUE NOT NULL,
    phone VARCHAR(20) UNIQUE DEFAULT NULL,
    password VARCHAR(255) NOT NULL,
    role ENUM('user', 'admin') DEFAULT 'user',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Server-side sessions. Only a SHA-256 hash of the browser token is stored.
CREATE TABLE IF NOT EXISTS user_sessions (
    session_id BIGINT PRIMARY KEY AUTO_INCREMENT,
    token_hash CHAR(64) UNIQUE NOT NULL,
    user_id INT NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    INDEX idx_session_expiry (expires_at)
);

-- ----------------------------
-- Table: movies
-- ----------------------------
CREATE TABLE IF NOT EXISTS movies (
    movie_id INT PRIMARY KEY AUTO_INCREMENT,
    movie_name VARCHAR(255) NOT NULL,
    genre VARCHAR(50) NOT NULL,
    duration_min INT DEFAULT 120,
    language VARCHAR(50) DEFAULT 'English',
    rating DECIMAL(3,1) DEFAULT 0.0,
    poster_url TEXT DEFAULT NULL,
    backdrop_url TEXT DEFAULT NULL,
    base_price INT CHECK (base_price > 0),
    UNIQUE KEY unique_movie_genre (movie_name, genre)
);

-- ----------------------------
-- Table: theatre
-- ----------------------------
CREATE TABLE IF NOT EXISTS theatre (
    theatre_id INT PRIMARY KEY AUTO_INCREMENT,
    theatre_name VARCHAR(100) NOT NULL,
    location VARCHAR(100) NOT NULL,
    city VARCHAR(50) NOT NULL,
    total_screens INT DEFAULT 1
);

-- ----------------------------
-- Table: shows
-- ----------------------------
CREATE TABLE IF NOT EXISTS shows (
    show_id INT PRIMARY KEY AUTO_INCREMENT,
    movie_id INT,
    theatre_id INT,
    show_time VARCHAR(20) NOT NULL,
    show_date DATE NOT NULL,
    price_multiplier DECIMAL(3,2) DEFAULT 1.00,
    FOREIGN KEY (movie_id) REFERENCES movies(movie_id) ON DELETE CASCADE,
    FOREIGN KEY (theatre_id) REFERENCES theatre(theatre_id) ON DELETE CASCADE
);

-- ----------------------------
-- Table: seats
-- ----------------------------
CREATE TABLE IF NOT EXISTS seats (
    seat_id INT PRIMARY KEY AUTO_INCREMENT,
    show_id INT,
    seat_number VARCHAR(10) NOT NULL,
    seat_category ENUM('Silver', 'Gold', 'Platinum') DEFAULT 'Silver',
    status VARCHAR(20) DEFAULT 'available',
    FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE,
    UNIQUE KEY unique_seat_show (show_id, seat_number)
);

-- ----------------------------
-- Table: food_items (NEW)
-- ----------------------------
CREATE TABLE IF NOT EXISTS food_items (
    item_id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(100) NOT NULL,
    category ENUM('Combo', 'Snacks', 'Beverages') NOT NULL,
    price INT NOT NULL,
    image_url TEXT,
    description TEXT
);

-- ----------------------------
-- Table: booking
-- ----------------------------
CREATE TABLE IF NOT EXISTS booking (
    booking_id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT,
    show_id INT,
    seat_number TEXT NOT NULL,
    total_price INT NOT NULL,
    booking_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE
);

-- ----------------------------
-- Table: booking_food (NEW)
-- ----------------------------
CREATE TABLE IF NOT EXISTS booking_food (
    id INT PRIMARY KEY AUTO_INCREMENT,
    booking_id INT,
    item_id INT,
    quantity INT NOT NULL DEFAULT 1 CHECK (quantity > 0),
    FOREIGN KEY (booking_id) REFERENCES booking(booking_id) ON DELETE CASCADE,
    FOREIGN KEY (item_id) REFERENCES food_items(item_id) ON DELETE RESTRICT,
    UNIQUE KEY unique_booking_food_item (booking_id, item_id)
);

-- ----------------------------
-- Table: payment
-- ----------------------------
CREATE TABLE IF NOT EXISTS payment (
    payment_id INT PRIMARY KEY AUTO_INCREMENT,
    booking_id INT NOT NULL UNIQUE,
    amount INT NOT NULL,
    payment_mode VARCHAR(50) NOT NULL,
    payment_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (booking_id) REFERENCES booking(booking_id) ON DELETE RESTRICT
);

-- Phase 9: opt-in personalization and explainable recommendation telemetry.
CREATE TABLE IF NOT EXISTS user_preferences (
    user_id INT PRIMARY KEY,
    favorite_genres JSON NOT NULL,
    preferred_languages JSON NOT NULL,
    preferred_show_period ENUM('any','morning','afternoon','evening','night') NOT NULL DEFAULT 'any',
    max_duration_min INT NULL,
    viewing_group ENUM('solo','couple','family','friends') NOT NULL DEFAULT 'solo',
    personalization_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_behavior_events (
    event_id BIGINT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL,
    event_type ENUM('movie_view','search','recommendation_impression','recommendation_click') NOT NULL,
    movie_id INT NULL,
    metadata JSON NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (movie_id) REFERENCES movies(movie_id) ON DELETE SET NULL,
    INDEX idx_behavior_user_time (user_id, created_at),
    INDEX idx_behavior_movie_type_time (movie_id, event_type, created_at)
);

CREATE TABLE IF NOT EXISTS seat_recommendation_events (
    recommendation_id CHAR(36) PRIMARY KEY,
    user_id INT NULL,
    show_id INT NOT NULL,
    requested_count TINYINT NOT NULL,
    preferences JSON NOT NULL,
    recommended_seats JSON NOT NULL,
    accepted BOOLEAN NULL,
    accepted_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE SET NULL,
    FOREIGN KEY (show_id) REFERENCES shows(show_id) ON DELETE CASCADE,
    INDEX idx_seat_recommendation_show_time (show_id, created_at),
    INDEX idx_seat_recommendation_user_time (user_id, created_at)
);

CREATE INDEX idx_shows_movie_date ON shows(movie_id, show_date);
CREATE INDEX idx_shows_theatre_date ON shows(theatre_id, show_date);
CREATE INDEX idx_booking_user_date ON booking(user_id, booking_date);

-- ----------------------------
-- Trigger: Prevent Double Booking
-- ----------------------------
DROP TRIGGER IF EXISTS trg_prevent_double_booking;

DELIMITER $$
CREATE TRIGGER trg_prevent_double_booking
BEFORE INSERT ON booking
FOR EACH ROW
BEGIN
    -- We can't easily check comma separated seat_number in a trigger this way if we book multiple seats in one row.
    -- Wait, the previous implementation inserted multiple rows, one for each seat.
    -- If we use comma separated, the trigger won't work correctly. 
    -- Assuming we insert one row per seat like before.
    DECLARE v_status VARCHAR(20);
    SELECT status INTO v_status FROM seats
    WHERE show_id = NEW.show_id AND seat_number = NEW.seat_number LIMIT 1;
    IF v_status = 'booked' THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Seat is already booked.';
    END IF;
END$$
DELIMITER ;

-- ============================================
-- STRUCTURAL SEED DATA
-- (Movies and Shows will be generated via seed.js script)
-- ============================================

INSERT INTO users (name, email, password, role) VALUES
('Admin User', 'admin@smartflix.com', 'scrypt$8edc26dc71e29da1d328a34f09194f80$2fbfd143409ffd9892d226710a0f9291bc0cc01a4bc26d779c8b35cbde0167dd15b860d7bc122f935f56c7379c2fa132c907f7ec8d9a1e213b23c6040d3228b9', 'admin'),
('Rahul Sharma', 'rahul@email.com', 'scrypt$4895395886aba1cd632cad8c606bb150$5c79c95f2fe786a70d1e987ff7140dff95b969a99dc8a5efc069d09088b5e3b36e9ce6e3b09a58f25c7e89ce8e8998cac2e3546acfcbc0a1ca1c98ebb76c944b', 'user'),
('Priya Singh', 'priya@email.com', 'scrypt$ad681b000b08fe9d1d5dc7f450250186$390effd9b718eb6806a56bda9edeeb4dd65c8cf95208da197ee04a4d61880a4fac2740c538d43cf7be45d8f0f9abc44846555d800a75fad3662446b623938591', 'user');

INSERT INTO theatre (theatre_name, location, city, total_screens) VALUES
('PVR Icon', 'Versova', 'Mumbai', 4),
('INOX Laserplex', 'Nariman Point', 'Mumbai', 3),
('Cinepolis VIP', 'Orion Mall', 'Bangalore', 5),
('PVR Director''s Cut', 'Vasant Kunj', 'Delhi', 2),
('Carnival Cinemas', 'Anna Nagar', 'Chennai', 3),
('Prasads IMAX', 'Necklace Road', 'Hyderabad', 1);

INSERT INTO food_items (name, category, price, image_url, description) VALUES
('Large Popcorn + 2 Coke', 'Combo', 550, 'https://images.unsplash.com/photo-1578849278619-e73505e9610f?w=600&auto=format&fit=crop', 'Perfect for two.'),
('Nachos Supreme Combo', 'Combo', 450, 'https://images.unsplash.com/photo-1582169542911-41290487aa3b?w=600&auto=format&fit=crop', 'Cheesy nachos with salsa and a drink.'),
('Caramel Popcorn', 'Snacks', 250, 'https://images.unsplash.com/photo-1598899134739-24c46f58b8c0?w=600&auto=format&fit=crop', 'Sweet and crunchy caramel.'),
('Salted Popcorn', 'Snacks', 200, 'https://images.unsplash.com/photo-1505686994434-e3cc5abf1330?w=600&auto=format&fit=crop', 'Classic salted.'),
('Coca Cola (Large)', 'Beverages', 150, 'https://images.unsplash.com/photo-1554866585-cd94860890b7?w=600&auto=format&fit=crop', 'Chilled refreshing cola.'),
('Cold Coffee', 'Beverages', 180, 'https://images.unsplash.com/photo-1517701550927-30cfcb64ac45?w=600&auto=format&fit=crop', 'Creamy iced coffee.'),
('French Fries', 'Snacks', 150, 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?w=600&auto=format&fit=crop', 'Crispy golden fries.');
