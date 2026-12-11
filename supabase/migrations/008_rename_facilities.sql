-- Rename the demo facilities on databases created before the new names.
-- Codes move with the rows, so every specimen keeps its links.
-- Running 002 again on an old database adds unused rows with the new codes first, so drop those.
delete from public.facilities where code = 'C-PER' and exists (select 1 from public.facilities where code = 'C-MAN');
delete from public.facilities where code = 'C-VAL' and exists (select 1 from public.facilities where code = 'C-SAN');
update public.facilities set code = 'C-PER', name = 'Pernem Rural Health Centre', town = 'Pernem', lat = 15.7213, lng = 73.7972
where code = 'C-MAN';
update public.facilities set code = 'C-VAL', name = 'Valpoi Community Health Centre', town = 'Valpoi', lat = 15.5326, lng = 74.1363
where code = 'C-SAN';
update public.facilities set name = 'Panaji Regional Diagnostic Lab' where code = 'L-PAN';
