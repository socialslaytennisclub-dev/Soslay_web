-- Kategori "Tennis Social" jadi segmen padel: hanya label yang berubah, slug tetap 'social'
-- (direferensikan sessions.type_slug). Sama dengan activityTypes di src/content/activity.ts.
update activity_types set label = 'Padel Social' where slug = 'social';
