-- Additive: store first name, purpose, and referrer on login tokens so one
-- magic link can both verify a new subscriber and sign them in.
-- Safe to re-run if columns already exist (skip the failing ALTER and continue).

ALTER TABLE login_tokens ADD COLUMN first_name TEXT;
ALTER TABLE login_tokens ADD COLUMN purpose TEXT;
ALTER TABLE login_tokens ADD COLUMN referrer TEXT;
