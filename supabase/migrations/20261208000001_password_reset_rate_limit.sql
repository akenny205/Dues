-- Rate limit for the "Forgot password" page (src/app/forgot-password/page.tsx).
--
-- Supabase's project-wide limit is 30 auth emails an hour, shared by every
-- user. Without a per-person cap, one person (by accident or on purpose)
-- could burn the whole hour's budget and block everyone else's resets. The
-- page calls claim_password_reset_slot() before asking Supabase to send the
-- email, and only sends if it returns allowed = true.
--
-- Limits (rolling 1-hour window, only *allowed* requests are counted so a
-- blocked user hitting the button again doesn't extend their own lockout):
--   * 3 per email address
--   * 10 per client IP (stops one person cycling through many addresses;
--     looser than per-email because campus/office networks share an IP)
--
-- Privacy: neither the email nor the IP is stored — only SHA-256 hashes,
-- and rows older than a day are deleted on every call.
--
-- No account enumeration: the result depends only on how often this
-- email/IP has been submitted, never on whether an account exists.
--
-- Limitation: this guards the app's own form. The Supabase /recover
-- endpoint is still public (anon key), so a determined attacker could call
-- it directly; Supabase's own per-email 60s cooldown and project-wide
-- limit still apply there. Supabase CAPTCHA protection would close that.

CREATE TABLE IF NOT EXISTS public.password_reset_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email_hash text NOT NULL,
  ip_hash text,
  requested_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS password_reset_requests_email_idx
  ON public.password_reset_requests (email_hash, requested_at);
CREATE INDEX IF NOT EXISTS password_reset_requests_ip_idx
  ON public.password_reset_requests (ip_hash, requested_at);
CREATE INDEX IF NOT EXISTS password_reset_requests_requested_at_idx
  ON public.password_reset_requests (requested_at);

-- Only reachable through the SECURITY DEFINER function below.
ALTER TABLE public.password_reset_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.password_reset_requests FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_password_reset_slot(p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  email_limit CONSTANT int := 3;
  ip_limit CONSTANT int := 10;
  win CONSTANT interval := interval '1 hour';
  v_email text := lower(trim(coalesce(p_email, '')));
  v_email_hash text;
  v_headers json;
  v_ip text;
  v_ip_hash text;
  v_count int;
  v_oldest timestamptz;
BEGIN
  IF v_email = '' THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'invalid', 'retry_after_seconds', 0);
  END IF;

  v_email_hash := encode(sha256(convert_to(v_email, 'UTF8')), 'hex');

  -- Client IP as seen by Supabase's API gateway (PostgREST exposes the
  -- request headers). Missing outside a PostgREST request: skip the IP check.
  BEGIN
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  EXCEPTION WHEN others THEN
    v_headers := NULL;
  END;
  v_ip := nullif(trim(coalesce(
    v_headers->>'cf-connecting-ip',
    split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1)
  )), '');
  IF v_ip IS NOT NULL THEN
    v_ip_hash := encode(sha256(convert_to(v_ip, 'UTF8')), 'hex');
  END IF;

  -- Serialize concurrent claims for the same email so two simultaneous
  -- submits can't both squeeze under the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended('pwreset:' || v_email_hash, 0));

  DELETE FROM password_reset_requests WHERE requested_at < now() - interval '1 day';

  SELECT count(*), min(requested_at) INTO v_count, v_oldest
  FROM (
    SELECT requested_at FROM password_reset_requests
    WHERE email_hash = v_email_hash AND requested_at > now() - win
    ORDER BY requested_at DESC
    LIMIT email_limit
  ) recent;
  IF v_count >= email_limit THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'email_limit',
      'retry_after_seconds', greatest(1, ceil(extract(epoch FROM (v_oldest + win - now())))::int)
    );
  END IF;

  IF v_ip_hash IS NOT NULL THEN
    SELECT count(*), min(requested_at) INTO v_count, v_oldest
    FROM (
      SELECT requested_at FROM password_reset_requests
      WHERE ip_hash = v_ip_hash AND requested_at > now() - win
      ORDER BY requested_at DESC
      LIMIT ip_limit
    ) recent;
    IF v_count >= ip_limit THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'ip_limit',
        'retry_after_seconds', greatest(1, ceil(extract(epoch FROM (v_oldest + win - now())))::int)
      );
    END IF;
  END IF;

  INSERT INTO password_reset_requests (email_hash, ip_hash) VALUES (v_email_hash, v_ip_hash);
  RETURN jsonb_build_object('allowed', true, 'reason', null, 'retry_after_seconds', 0);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_password_reset_slot(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_password_reset_slot(text) TO anon, authenticated;
