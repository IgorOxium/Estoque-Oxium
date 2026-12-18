-- OXIUM Estoque - Suporte a login simplificado por nome de usuário (username)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username text;

-- Preencher username a partir de auth.users.raw_user_meta_data quando disponível (Supabase Auth)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'auth'
      AND table_name = 'users'
      AND column_name = 'raw_user_meta_data'
  ) THEN
    UPDATE public.profiles p
    SET username = lower(btrim(u.raw_user_meta_data->>'username'))
    FROM auth.users u
    WHERE u.id = p.id
      AND p.username IS NULL
      AND NULLIF(btrim(u.raw_user_meta_data->>'username'), '') IS NOT NULL;
  END IF;
END;
$$;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_username_format;

ALTER TABLE public.profiles
  ADD CONSTRAINT chk_profiles_username_format
  CHECK (username IS NULL OR username ~ '^[a-z0-9._-]{3,40}$');

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_username_lower
  ON public.profiles (lower(username))
  WHERE username IS NOT NULL;
