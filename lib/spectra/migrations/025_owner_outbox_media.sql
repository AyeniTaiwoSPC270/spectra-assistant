-- A file that could not be sent is kept on disk until it is, and the row points at it.
-- media_meta holds what the transport needs besides the bytes (kind, mimetype, name,
-- caption, title). The file is deleted when the row is sent, failed, cancelled or pruned.
ALTER TABLE owner_outbox ADD COLUMN media_path TEXT;
ALTER TABLE owner_outbox ADD COLUMN media_meta TEXT;
