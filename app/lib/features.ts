/**
 * The Uber Eats integration only receives new orders and prints them on the
 * kitchen printer, so the Orders board, new-order notifications and alert sound
 * are always on (staff can still hide the board in Settings).
 *
 * Menu sync to Uber (store picker and upload on the Menu Items page) is not part
 * of that scope and stays off. Set NEXT_PUBLIC_UBER_MENU_SYNC=1 at build time to
 * show it (UAT only; it is never shown in production).
 */
export const UBER_MENU_SYNC_ENABLED = process.env.NEXT_PUBLIC_UBER_MENU_SYNC === "1";
