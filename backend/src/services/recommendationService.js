const preferenceLabels = {
    viewing: 'Better viewing experience', quiet: 'Avoid loud sound', eyeStrain: 'Eye strain',
    elderly: 'Elderly users', family: 'Family seating', couple: 'Couple seating'
};

function normalizePreferences(raw = '') {
    const aliases = {
        viewing: 'viewing', better_viewing: 'viewing', better_viewing_experience: 'viewing', visual: 'viewing',
        quiet: 'quiet', avoid_loud_sound: 'quiet', loud_sound: 'quiet', sound: 'quiet',
        eye_strain: 'eyeStrain', eyestrain: 'eyeStrain', eye: 'eyeStrain',
        elderly: 'elderly', elderly_users: 'elderly', senior: 'elderly',
        family: 'family', family_seating: 'family', couple: 'couple', couple_seating: 'couple'
    };
    return [...new Set(String(raw).split(',')
        .map(value => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''))
        .map(value => aliases[value]).filter(Boolean))];
}

function parseSeat(seatNumber) {
    const match = String(seatNumber).match(/^([A-Z]+)(\d+)$/i);
    return { row: match ? match[1].toUpperCase() : 'A', col: match ? Number(match[2]) : 1 };
}

function scoreAvailableSeats(seats, preferences, learning = {}) {
    const active = preferences.length ? preferences : ['viewing'];
    const rows = [...new Set(seats.map(seat => parseSeat(seat.seat_number).row))].sort();
    const columns = seats.map(seat => parseSeat(seat.seat_number).col);
    const minCol = Math.min(...columns);
    const maxCol = Math.max(...columns);
    const idealCol = (minCol + maxCol) / 2;
    const halfWidth = Math.max((maxCol - minCol) / 2, 1);
    return seats.map(seat => {
        const { row, col } = parseSeat(seat.seat_number);
        const rowIndex = Math.max(rows.indexOf(row), 0);
        const depth = rows.length <= 1 ? 0.5 : rowIndex / (rows.length - 1);
        const center = Math.max(0, 1 - Math.abs(col - idealCol) / halfWidth);
        const aisleDistance = Math.min(col - minCol, maxCol - col);
        const aisle = Math.max(0, 1 - aisleDistance / 4);
        const mid = Math.max(0, 1 - Math.abs(depth - 0.52) / 0.52);
        const backMiddle = Math.max(0, 1 - Math.abs(depth - 0.68) / 0.68);
        let score = 50;
        const notes = [];
        const weight = preference => Number(learning.preference_multipliers?.[preference]) || 1;
        if (active.includes('viewing')) {
            score += (center * 30 + mid * 20 + (seat.seat_category === 'Gold' ? 14 : seat.seat_category === 'Platinum' ? 8 : 0)) * weight('viewing');
            notes.push('near the visual sweet spot for screen alignment');
        }
        if (active.includes('quiet')) {
            score += (depth * 22 + center * 8 - (depth < 0.35 ? 18 : 0)) * weight('quiet');
            notes.push('placed away from the loud front speaker zone');
        }
        if (active.includes('eyeStrain')) {
            score += (backMiddle * 24 + center * 10 - (depth < 0.35 ? 22 : 0)) * weight('eyeStrain');
            notes.push('reduces neck tilt compared with front rows');
        }
        if (active.includes('elderly')) {
            score += (aisle * 28 + mid * 10) * weight('elderly');
            if (seat.is_accessible) score += 20 * weight('elderly');
            notes.push('keeps access easier with aisle-friendly placement');
        }
        if (active.includes('family')) score += ((seat.seat_category === 'Platinum' ? 4 : 12) + aisle * 5) * weight('family');
        if (active.includes('couple')) score += (center * 16 + (seat.seat_category !== 'Silver' ? 10 : 0)) * weight('couple');
        return { ...seat, row, col, center, aisle, recommendationScore: score, explanation_points: notes };
    }).sort((a, b) => b.recommendationScore - a.recommendationScore);
}

function recommendSeats(seats, count, rawPreferences, learning = {}) {
    const preferences = normalizePreferences(rawPreferences);
    const requestedCount = Math.min(Math.max(Number.parseInt(count, 10) || 1, 1), 8);
    if (!seats.length) return { recommended: [], reason: 'No available seats remain for this show.', preferences: [] };
    const scored = scoreAvailableSeats(seats, preferences, learning);
    const byRow = scored.reduce((groups, seat) => {
        (groups[seat.row] ||= []).push(seat); return groups;
    }, {});
    const groups = [];
    for (const rowSeats of Object.values(byRow)) {
        rowSeats.sort((a, b) => a.col - b.col);
        for (let index = 0; index <= rowSeats.length - requestedCount; index++) {
            const group = rowSeats.slice(index, index + requestedCount);
            if (!group.every((seat, offset) => offset === 0 || seat.col === group[offset - 1].col + 1)) continue;
            groups.push({ seats: group, score: group.reduce((sum, seat) => sum + seat.recommendationScore, 0) / group.length });
        }
    }
    groups.sort((a, b) => b.score - a.score);
    const chosen = groups[0]?.seats || scored.slice(0, requestedCount);
    const normalized = chosen.sort((a, b) => a.row.localeCompare(b.row) || a.col - b.col).map(seat => ({
        seat_id: seat.screen_seat_id,
        screen_seat_id: seat.screen_seat_id,
        show_id: seat.show_id,
        seat_number: seat.seat_number,
        seat_category: seat.seat_category,
        status: 'available',
        score: Math.round(seat.recommendationScore),
        explanation_points: seat.explanation_points
    }));
    const labels = (preferences.length ? preferences : ['viewing']).map(value => preferenceLabels[value]);
    return {
        recommended: normalized,
        reason: `Matched for ${labels.join(', ')}. ${normalized.map(seat => seat.seat_number).join(', ')} ${groups[0] ? 'are available together.' : 'are the best available options.'}`,
        preferences: labels,
        requested_count: requestedCount,
        learning: learning.sample_size >= 20 ? {
            applied: true,
            sample_size: learning.sample_size,
            note: 'Preference weights include aggregate acceptance outcomes.'
        } : {
            applied: false,
            sample_size: learning.sample_size || 0,
            minimum_required: 20,
            note: 'Using deterministic weights until 20 completed outcomes exist.'
        }
    };
}

module.exports = { recommendSeats };
