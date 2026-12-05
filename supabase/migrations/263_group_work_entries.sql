SET search_path = public, extensions;

-- Work a whole group keeps together (Susan Hanisch, 2026-12-05: "Aufgabe 2: Unterrichtsmethoden ... wird als Gruppe bearbeitet und
-- eingereicht"). Aufgabe 1 is personal work (student_work_entries, migration 192): one row per student. Aufgabe 2 belongs to the group,
-- so its answers live here: one row per group and answer, which every member of the group can read and change.
--
-- `kind` and `entry_key` are plain TEXT like in student_work_entries, so a later group task adds a kind without a migration.
-- Kinds used by Aufgabe 2: method_judgment (a method rated for a Lernziel), method_goal_note (the note for one Lernziel),
-- method_proposal (a method the group adds), reflection, meta (the names that go into the file).
--
-- Owners and maintainers of the project can read everything (to follow the seminar), but only members write.

CREATE TABLE IF NOT EXISTS group_work_entries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  entry_key TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, kind, entry_key)
);

CREATE INDEX IF NOT EXISTS idx_group_work_entries_group ON group_work_entries(group_id);
CREATE INDEX IF NOT EXISTS idx_group_work_entries_project_kind ON group_work_entries(project_id, kind);

ALTER TABLE group_work_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Group members read their group's work" ON group_work_entries
  FOR SELECT USING (is_group_member(group_id));

CREATE POLICY "Group members write their group's work" ON group_work_entries
  FOR INSERT WITH CHECK (is_group_member(group_id) AND is_project_member(project_id));

CREATE POLICY "Group members change their group's work" ON group_work_entries
  FOR UPDATE USING (is_group_member(group_id)) WITH CHECK (is_group_member(group_id) AND is_project_member(project_id));

CREATE POLICY "Group members remove their group's work" ON group_work_entries
  FOR DELETE USING (is_group_member(group_id));

CREATE POLICY "Owners and maintainers can read all group work" ON group_work_entries
  FOR SELECT USING (has_project_role(project_id, ARRAY['owner', 'maintainer']::project_member_role[]));

-- Data API grants extend automatically via migration 006's ALTER DEFAULT PRIVILEGES.
