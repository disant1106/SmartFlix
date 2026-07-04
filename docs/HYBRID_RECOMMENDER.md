# SmartFlix hybrid movie recommender

## What it combines

`SmartFlix Hybrid Ranker v1` ranks each available movie using five independently visible signals:

1. Catalogue quality from the movie rating
2. Explicit content preferences such as genre, language, duration and show period
3. Behaviour affinity from opted-in views, recommendation clicks and completed bookings
4. User-based collaborative filtering using cosine similarity between user–movie interaction vectors
5. Popularity from confirmed and legacy bookings

The API returns a `score_breakdown`, short recommendation reasons and model metadata. This makes the result explainable and testable rather than presenting an opaque “AI score.”

## Collaborative filtering

Interaction strengths are weighted by intent: a confirmed order is stronger than a legacy booking, which is stronger than a click or view. The service builds sparse user–movie vectors, finds users with overlapping taste through cosine similarity and scores unseen movies selected by those neighbours. Candidate scores are normalized before being blended into the final rank.

Passive impressions are excluded because seeing a recommendation is not evidence of liking it. Behaviour and booking histories participate in collaborative filtering only for users who explicitly enable personalization.

## Cold starts

Guests and users without enabled preferences receive a deterministic ranking from catalogue quality and booking popularity. Users with preferences but insufficient neighbour data still receive content- and behaviour-based results; collaborative influence grows naturally as eligible interaction data accumulates.

## Admin visibility

The admin dashboard reports recommendation click-through rate, opted-in users, collected learning signals and the number of profiles with enough booking history for collaborative matching. Zero is a valid early-stage value—it indicates insufficient consented data, not a fabricated model result.

## Production scaling path

The portfolio implementation calculates its small interaction matrix on request. At production scale, interaction aggregation and nearest-neighbour generation should move to a scheduled job or feature store, with versioned model snapshots cached in Redis or a recommendation database. Offline precision/recall evaluation and online A/B tests should gate weight changes.
