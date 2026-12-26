/** What the laptop's Rabtix can do. While that isn't known yet (not connected) it neither has nor lacks a thing. */
type Conn = { features(): string[] | null };
export const has = (conn: Conn, feature: string): boolean => conn.features()?.includes(feature) === true;
export const lacks = (conn: Conn, feature: string): boolean => conn.features()?.includes(feature) === false;
