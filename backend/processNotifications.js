const pool = require('./db');

async function processOutbox() {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const [rows] = await conn.query(`
            SELECT notification_id, channel, recipient, template
            FROM notification_outbox
            WHERE status = 'pending'
            ORDER BY created_at
            LIMIT 50
            FOR UPDATE SKIP LOCKED
        `);
        for (const notification of rows) {
            // Provider credentials are intentionally not required locally. This
            // records deterministic delivery simulation without leaking payloads.
            console.log(`[simulated:${notification.channel}] ${notification.template} -> ${notification.recipient}`);
            await conn.query(`
                UPDATE notification_outbox
                SET status = 'simulated', attempts = attempts + 1, processed_at = NOW()
                WHERE notification_id = ?
            `, [notification.notification_id]);
        }
        await conn.commit();
        console.log(`Processed ${rows.length} notification(s).`);
    } catch (error) {
        await conn.rollback(); throw error;
    } finally { conn.release(); await pool.end(); }
}

processOutbox().catch(error => {
    console.error('Notification processing failed:', error.message);
    process.exitCode = 1;
});
