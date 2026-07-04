async function getSeatsForShow(conn, showId) {
    const [rows] = await conn.query(`
        SELECT ss.screen_seat_id AS seat_id, ss.screen_seat_id, sh.show_id,
               ss.seat_number, ss.seat_category, ss.row_label, ss.seat_index, ss.is_accessible,
               CASE
                   WHEN EXISTS (
                       SELECT 1 FROM order_seats os
                       JOIN orders o ON o.order_id = os.order_id
                       WHERE os.show_id = sh.show_id AND os.screen_seat_id = ss.screen_seat_id
                         AND o.status = 'confirmed'
                   ) OR EXISTS (
                       SELECT 1 FROM booking b
                       WHERE b.show_id = sh.show_id AND b.seat_number = ss.seat_number
                   ) THEN 'booked'
                   WHEN EXISTS (
                       SELECT 1 FROM seat_hold_items shi
                       JOIN seat_holds h ON h.hold_id = shi.hold_id
                       WHERE shi.show_id = sh.show_id AND shi.screen_seat_id = ss.screen_seat_id
                         AND h.status = 'active' AND h.expires_at > NOW()
                   ) THEN 'held'
                   ELSE 'available'
               END AS status
        FROM shows sh
        JOIN screen_seats ss ON ss.screen_id = sh.screen_id
        WHERE sh.show_id = ? AND sh.status = 'scheduled'
        ORDER BY ss.row_label, ss.seat_index
    `, [showId]);
    return rows;
}

module.exports = { getSeatsForShow };
