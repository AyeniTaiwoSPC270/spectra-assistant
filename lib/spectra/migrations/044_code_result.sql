-- What a coding session ended by saying (or why it failed), so a client that was not watching can read it.
ALTER TABLE code_sessions ADD COLUMN result_text TEXT;
