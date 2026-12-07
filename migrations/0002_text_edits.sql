-- The person can rewrite the text of a box in the app. Such a version is
-- marked `edited`, and `edits` lists the boxes whose text now differs from
-- what the script (`source`) draws: [{id, label, title, body}], so that the
-- agent can carry the texts into the script before it draws the diagram again.
ALTER TABLE versions ADD COLUMN edits TEXT;
ALTER TABLE versions ADD COLUMN edited INTEGER NOT NULL DEFAULT 0;
