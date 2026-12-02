-- Platform admins can open any organization (see the organizations SELECT policy),
-- so they need to be able to read that organization's virtual accounts too.
-- Writes go through the efincash-proxy edge function using the service role,
-- so SELECT is the only policy required here.
CREATE POLICY "virtual_accounts_select_platform_admins"
  ON public.virtual_accounts FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));
