ALTER TABLE meetings ADD COLUMN focus TEXT;
ALTER TABLE meeting_connections ADD COLUMN comparison TEXT CHECK (comparison IS NULL OR json_valid(comparison));
