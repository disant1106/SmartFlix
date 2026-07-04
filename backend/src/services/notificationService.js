async function queueNotification(conn, { userId, orderId = null, channel = 'email', recipient, template, payload }) {
    await conn.query(`
        INSERT INTO notification_outbox
            (user_id, order_id, channel, recipient, template, payload)
        VALUES (?, ?, ?, ?, ?, ?)
    `, [userId, orderId, channel, recipient, template, JSON.stringify(payload)]);
}

module.exports = { queueNotification };
