/**
 * Connection options shared by the API and the migrator. Sessions run in UTC so `now()`
 * defaults and date arithmetic don't depend on the database server's time zone.
 */
export const PG_SESSION_OPTIONS = '-c TimeZone=UTC';
