-- Additive privacy hardening: stop retaining plaintext email on membership grants.
-- email_hash remains the lookup key. Kit subscriber id, form id, and granted_at stay.
-- Safe to re-run. The Worker always writes email as '' going forward.

UPDATE membership_grants SET email = '' WHERE email IS NOT NULL AND email != '';
