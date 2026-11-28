/**
 * Uber Eats app functionality is deprecated for now (a new strategy is planned).
 *
 * Off hides the Uber-facing parts of the admin app: the Orders delivery board,
 * new-order notifications and alert sound, the Settings toggle, and the Menu
 * Items sync/store picker. The integration itself is untouched: the API routes
 * (webhook, menu, stores, test), app/lib/uber-eats*.ts, infra and stored data.
 *
 * Set NEXT_PUBLIC_UBER_FEATURES=1 at build time to bring the UI back.
 */
export const UBER_FEATURES_ENABLED = process.env.NEXT_PUBLIC_UBER_FEATURES === "1";
