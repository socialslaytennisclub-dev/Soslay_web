-- Modul Kantor: status "off" (pulang). Pegawai yang disuruh pulang owner keluar kantor dan tidak terlihat
-- di meja sampai pergantian hari WIB (diatur di tampilan). Hanya melonggarkan check status yang sudah ada.

alter table office_status drop constraint if exists office_status_status_check;
alter table office_status
  add constraint office_status_status_check check (status in ('waiting', 'review', 'working', 'blocked', 'idle', 'off'));
