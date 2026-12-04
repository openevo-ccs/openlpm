-- 260: two lookup functions for e-mail addresses, added before the addresses are hidden (migration 261).
--
-- Migration 261 hides the email column of users from signed-in accounts, after a 2026-12-04 finding that any
-- signed-in account could read every address. These functions go live first so the app version that uses them
-- works before and after 261. On their own they change nothing anyone can see.
--   visible_user_emails(ids)  the addresses a person may see: their own; all of them for a site admin; the members and
--                             pending invitees of spaces where they are owner or maintainer; and the people they
--                             shared one of their own portfolios with.
--   find_user_by_email(addr)  one account by its exact address (id, name, avatar), for invite-by-address and portfolio
--                             sharing. It cannot list addresses.

-- The addresses a person may see.
CREATE OR REPLACE FUNCTION public.visible_user_emails(p_user_ids UUID[])
RETURNS TABLE(user_id UUID, email TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.email
  FROM users u
  WHERE auth.uid() IS NOT NULL
    AND u.id = ANY(p_user_ids)
    AND (
      u.id = auth.uid()
      OR is_admin()
      OR EXISTS (
        SELECT 1 FROM project_members pm
        WHERE pm.user_id = u.id
          AND has_project_role(pm.project_id, ARRAY['owner', 'maintainer']::project_member_role[])
      )
      OR EXISTS (
        SELECT 1 FROM project_member_requests r
        WHERE r.user_id = u.id
          AND r.status = 'pending'
          AND has_project_role(r.project_id, ARRAY['owner', 'maintainer']::project_member_role[])
      )
      OR EXISTS (
        SELECT 1 FROM portfolio_shares ps
        JOIN portfolios p ON p.id = ps.portfolio_id
        WHERE ps.user_id = u.id AND p.owner_id = auth.uid()
      )
    );
$$;

REVOKE ALL ON FUNCTION public.visible_user_emails(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visible_user_emails(UUID[]) TO authenticated;

-- 3. One account by its exact address.
CREATE OR REPLACE FUNCTION public.find_user_by_email(p_email TEXT)
RETURNS TABLE(id UUID, name TEXT, avatar_url TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.name, u.avatar_url
  FROM users u
  WHERE auth.uid() IS NOT NULL
    AND length(trim(coalesce(p_email, ''))) > 3
    AND lower(u.email) = lower(trim(p_email))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_user_by_email(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_user_by_email(TEXT) TO authenticated;
