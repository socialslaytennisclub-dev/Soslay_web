-- Pegawai PA NVG berganti nama tampil: Dinan → Wanda (id tetap "dinan").
update office_agents set name = 'Wanda' where id = 'dinan' and name = 'Dinan';
