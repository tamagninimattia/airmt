-- =====================================================================
--  MIGRAZIONE: ordine dei preferiti del Giornale (si riordinano trascinandoli)
--  Da eseguire una volta nel SQL Editor. Si puo' rieseguire senza danni.
--  Lo schema aggiornato (contabilita_schema.sql) include gia' questa colonna.
-- =====================================================================

alter table favorites add column if not exists sort_order int not null default 0;
