-- Didaktische Strategien per Lernziel, rebuilt from the method space (Dustin, 2026-12-05).
--
-- Until now the "Didaktische Strategien" box of a Lernziel in the EvoMentor Thüringen view read two things out of the Lernziel's own
-- JSON (content.didaktische_strategien): three method names with a one-line description, and ONE free-text note on possible
-- misconceptions. Both came from EvoMentor DE v1.2 and had no link to the MethodsBase, so a change Susan Hanisch makes to a method
-- there never reached the Lernziel.
--
-- These two tables hold the replacement. Nothing in lpm_data_objects is changed: the old content stays where it is, and the view falls
-- back to it for a Lernziel that has no rows here.
--
--   lernziel_method_suggestions   3 to 5 method suggestions per Lernziel (kind 'suggestion') and one link to a Basiskonzept (kind
--                                 'concept_link'). Each row names the method by its MethodsBase id (OE-METHOD-...), so the method's
--                                 name, tags (learning approaches) and full description are read live from methodsbase_snapshot and
--                                 follow every edit in the Base Repo Explorer. What a row adds is the part that belongs to the pair
--                                 method + Lernziel: why it fits, a lesson example, and what to watch for. All in German.
--   lernziel_misconceptions       2 to 4 possible student misconceptions per Lernziel: the wrong idea, the right idea, why it matters
--                                 for this Lernziel, and where the entry comes from (basis_kind / basis_ref).
--
-- Every row starts as 'draft' (drafted with AI assistance, open for review). A person flips it to 'reviewed', or to 'hidden' when it
-- should not be shown. The rows are loaded by scripts/sync_goal_method_data.mjs with the service_role key and can be reloaded when the
-- source data changes; project members can read them and nobody else can write from the app yet.

SET search_path = public, extensions;

CREATE TABLE IF NOT EXISTS lernziel_method_suggestions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lernziel_id UUID NOT NULL REFERENCES lpm_data_objects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('suggestion', 'concept_link')),
  -- 1..5 for suggestions, 0 for the one concept link.
  position SMALLINT NOT NULL CHECK (position >= 0),
  -- MethodsBase record id, as in methodsbase_snapshot.id (for example OE-METHOD-station-based-learning).
  method_id TEXT NOT NULL,
  fit TEXT CHECK (fit IN ('strong', 'possible')),
  why_de TEXT NOT NULL,
  example_de TEXT,
  watch_de TEXT,
  -- Only for the concept link: the Basiskonzept the method is tied to, in German.
  concept_label_de TEXT,
  review_status TEXT NOT NULL DEFAULT 'draft' CHECK (review_status IN ('draft', 'reviewed', 'hidden')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  data_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lernziel_id, kind, position)
);

CREATE INDEX IF NOT EXISTS idx_lz_method_sugg_project ON lernziel_method_suggestions(project_id);
CREATE INDEX IF NOT EXISTS idx_lz_method_sugg_lernziel ON lernziel_method_suggestions(lernziel_id);
CREATE INDEX IF NOT EXISTS idx_lz_method_sugg_method ON lernziel_method_suggestions(method_id);

CREATE TABLE IF NOT EXISTS lernziel_misconceptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lernziel_id UUID NOT NULL REFERENCES lpm_data_objects(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL CHECK (position >= 1),
  wrong_de TEXT NOT NULL,
  right_de TEXT NOT NULL,
  -- One German sentence: why this idea matters for exactly this Lernziel.
  why_de TEXT,
  -- Where the entry comes from. evomentor_note: the older EvoMentor free-text note. basiskonzept_list: an item of EvoMentor's Basiskonzept
  -- lists (basis_ref names it). theorybase: a TheoryBase misconception record. literature: a finding in the Evolution Education
  -- literature (basis_ref is the paper id, source_quote at most 15 words). expert_judgement: no source, the reviewer's own judgement.
  basis_kind TEXT NOT NULL CHECK (basis_kind IN ('evomentor_note', 'basiskonzept_list', 'theorybase', 'literature', 'expert_judgement')),
  basis_ref TEXT,
  source_quote TEXT,
  confidence TEXT CHECK (confidence IN ('high', 'medium', 'low')),
  needs_expert_check BOOLEAN NOT NULL DEFAULT TRUE,
  review_note TEXT,
  review_status TEXT NOT NULL DEFAULT 'draft' CHECK (review_status IN ('draft', 'reviewed', 'hidden')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  data_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lernziel_id, position)
);

CREATE INDEX IF NOT EXISTS idx_lz_misconceptions_project ON lernziel_misconceptions(project_id);
CREATE INDEX IF NOT EXISTS idx_lz_misconceptions_lernziel ON lernziel_misconceptions(lernziel_id);

ALTER TABLE lernziel_method_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE lernziel_misconceptions ENABLE ROW LEVEL SECURITY;

-- Read only for project members. The loader uses the service_role key, which bypasses these policies.
CREATE POLICY "Project members can read method suggestions per Lernziel" ON lernziel_method_suggestions
  FOR SELECT USING (is_project_member(project_id));
CREATE POLICY "Project members can read misconceptions per Lernziel" ON lernziel_misconceptions
  FOR SELECT USING (is_project_member(project_id));

-- Data API grants extend automatically via migration 006's ALTER DEFAULT PRIVILEGES.
