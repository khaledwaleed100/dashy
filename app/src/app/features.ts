/** What the laptop's Rabtix can do. While that isn't known yet (not connected) it neither has nor lacks a thing. */
// Away from home the laptop lists less: that is the road, not an old laptop, so nothing is "lacking" there.
type Conn = { features(): string[] | null; route?: () => string };
export const AWAY_HOME_ONLY = 'This works at home only.';
export const isAway = (conn: Conn): boolean => conn.route?.() === 'away';
export const has = (conn: Conn, feature: string): boolean => conn.features()?.includes(feature) === true;
export const lacks = (conn: Conn, feature: string): boolean => !isAway(conn) && conn.features()?.includes(feature) === false;
