ALTER TABLE meetings ADD COLUMN operator_brief TEXT;
ALTER TABLE meetings ADD COLUMN preparation_prompt TEXT;
ALTER TABLE meetings ADD COLUMN research_brief TEXT CHECK (research_brief IS NULL OR json_valid(research_brief));
