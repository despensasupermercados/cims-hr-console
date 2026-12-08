-- The ship each welcome went to (8 Dec 2026): "once per contract" is the same ship within ABSORB_DAYS; a welcome on another
-- ship is another contract (Ida Purnama: the wrong Xcel welcome of 6 Dec would have swallowed his Getaway welcome of 9 Dec).
-- The same ALTER runs in the Worker's welcome guard (addColumn). Rows written before it carry NULL and read their ship from
-- their activity_log line.
ALTER TABLE welcome_send ADD COLUMN ship TEXT;
