-- 261: hide e-mail addresses from other accounts.
--
-- Found 2026-12-04 and confirmed live the same day: migration 002's policy "Authenticated users can view user profiles"
-- (auth.uid() IS NOT NULL) together with the table-wide SELECT grant of 006 let any signed-in account read every row of
-- users, address included. A test account with no project read all 99 rows and all 99 addresses (rolled-back
-- transaction, counts only). Sign-up is open, so anyone could do this. 22 of the 99 display names were also the full
-- address, because the sign-up trigger used the address as the default name.
--
-- What this migration does:
--   1. Signed-in accounts keep reading every row and every column except email (column-level grant). Names, avatars
--      and roles show wherever they did, and the "find a person by name" flows keep working.
--   2. visible_user_emails(ids) (added in migration 260) returns the addresses a person may see: their own; all of them for a site admin; the
--      members and pending invitees of spaces where they are owner or maintainer (roster work needs them); and the
--      people they shared one of their own portfolios with.
--   3. find_user_by_email(address) (added in migration 260) finds one account by its exact address, for invite-by-address and portfolio
--      sharing. It returns id, name and avatar, and it cannot list addresses.
--   4. Display names that are a full address become the part before the @, and new sign-ups get that default.
--
-- The service role (scripts, backups) keeps its own grants and is unaffected. RLS policies that match an address
-- (self-join rules, migration 035) read auth.email() from the sign-in token, so they keep working.

-- 1. Column-level read access for signed-in accounts.
REVOKE SELECT ON public.users FROM anon, authenticated;
GRANT SELECT (id, name, avatar_url, role, created_at, updated_at, blocked_at) ON public.users TO authenticated;

-- 4a. Existing display names that are a full address.
UPDATE public.users
SET name = split_part(email, '@', 1)
WHERE lower(name) = lower(email);

-- 4b. New sign-ups: same trigger as migration 013, with the part before the @ as the last fallback for the name.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER AS $$
DECLARE
  inv RECORD;
BEGIN
  INSERT INTO public.users (id, email, name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.raw_user_meta_data ->> 'name',
      NEW.raw_user_meta_data ->> 'user_name',
      split_part(NEW.email, '@', 1)
    ),
    COALESCE(
      NEW.raw_user_meta_data ->> 'avatar_url',
      NEW.raw_user_meta_data ->> 'picture'
    )
  )
  ON CONFLICT (id) DO NOTHING;

  FOR inv IN
    SELECT * FROM project_invites
    WHERE lower(email) = lower(NEW.email) AND redeemed_at IS NULL
  LOOP
    INSERT INTO project_members (project_id, user_id, role, invited_by)
    VALUES (inv.project_id, NEW.id, inv.role, inv.invited_by)
    ON CONFLICT (project_id, user_id) DO NOTHING;

    UPDATE project_invites SET redeemed_at = NOW(), redeemed_by = NEW.id WHERE id = inv.id;
  END LOOP;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Warning for later migrations: a blanket "GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated" would give the
-- email column back. Re-run this file's step 1 after any such grant.
