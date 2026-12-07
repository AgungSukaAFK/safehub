-- =====================================================================================
-- 30 REVISI MONITORING APD (Safe Hub, permintaan user 2026-12-07)
--   1. apd_requests.planned_on = tanggal rencana kirim, diisi saat pengajuan dibuat; wajib saat diajukan.
--   2. Alasan selain Karyawan baru (berkala / rusak / hilang) wajib alasan (penjelasan >= 10 karakter) DAN minimal
--      satu foto saat diajukan. Karyawan baru tetap tanpa keduanya.
--   3. NRP (employees.code) tidak wajib: null = belum ada NRP. NIK sementara APD-NNNN (impor Populasi, 27) dikosongkan
--      dan impor Populasi tidak membuatnya lagi. Impor sertifikat/MCU/permit tetap butuh NRP untuk mencocokkan karyawan.
--   4. employee_save: NRP opsional; kolom department (Section) dipertahankan bila tidak dikirim (UI Manpower memakai Site).
--   5. run_apd_reminders & apd_link_recipient tidak bergantung pada NRP (null tidak boleh mengosongkan href / pesan log).
-- Didefinisikan ulang dari: 17 (employee_save), 24 (apd_request_save, apd_request_on_approval, run_apd_reminders),
--   27 (apd_import_population, apd_link_recipient). Hak eksekusi tidak berubah (create or replace mempertahankannya).
-- =====================================================================================

-- ---------------------------------------------------------------- 1. tanggal rencana kirim
alter table __APP__.apd_requests add column if not exists planned_on date;
comment on column __APP__.apd_requests.planned_on is 'Tanggal rencana kirim APD (planning), diisi saat pengajuan dibuat; wajib saat diajukan (30).';

-- ---------------------------------------------------------------- 3. NRP tidak wajib
alter table __APP__.employees alter column code drop not null;
comment on column __APP__.employees.code is 'NRP karyawan (opsional sejak 30; null = belum ada NRP). Unik per company bila diisi.';
alter table __APP__.employees disable trigger employees_log;
update __APP__.employees set code = null where code ~ '^APD-\d+$';
alter table __APP__.employees enable trigger employees_log;

-- ---------------------------------------------------------------- pengajuan: simpan (24 + planned_on)
create or replace function __APP__.apd_request_save(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e __APP__.employees; r __APP__.apd_requests; v_id uuid := p_id; v_code text; v_reason text := p ->> 'reason';
  v_lines jsonb := coalesce(p -> 'lines', '[]'); el jsonb; v_n integer := 0; v_type uuid; v_item uuid; v_qty integer;
  v_inc date := nullif(p ->> 'incident_on', '')::date; v_last date := nullif(p ->> 'last_received_on', '')::date;
  v_plan date := nullif(p ->> 'planned_on', '')::date;
begin
  if not __APP__.k3_writer() then raise exception 'Tidak punya akses untuk membuat pengajuan APD.' using errcode = '42501'; end if;
  select * into e from __APP__.employees where id = nullif(p ->> 'employee_id', '')::uuid;
  if e.id is null or e.status <> 'active' then raise exception 'Pilih karyawan aktif.' using errcode = 'P0001'; end if;
  if not (e.id = any (__APP__.my_employee_ids()) or (__APP__.k3_staff() and __APP__.k3_in_scope(e.company_code, e.location_id))) then
    raise exception 'Anda hanya bisa mengajukan APD untuk diri sendiri.' using errcode = '42501';
  end if;
  if coalesce(v_reason, '') not in ('new_hire', 'periodic', 'damaged', 'lost') then raise exception 'Pilih alasan pengajuan.' using errcode = 'P0001'; end if;
  if v_inc is not null and v_inc > __APP__.today_wib() then raise exception 'Tanggal kehilangan/kerusakan tidak boleh di masa depan.' using errcode = 'P0001'; end if;
  if v_last is not null and v_last > __APP__.today_wib() then raise exception 'Tanggal terakhir menerima APD tidak boleh di masa depan.' using errcode = 'P0001'; end if;
  if jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) = 0 then raise exception 'Tambahkan minimal satu APD yang diminta.' using errcode = 'P0001'; end if;
  if jsonb_array_length(v_lines) > 30 then raise exception 'Maksimal 30 baris APD per pengajuan.' using errcode = 'P0001'; end if;
  for el in select * from jsonb_array_elements(v_lines) loop
    v_type := nullif(el ->> 'type_id', '')::uuid; v_item := nullif(el ->> 'item_id', '')::uuid; v_qty := nullif(el ->> 'qty', '')::integer;
    if v_type is null or not exists (select 1 from __APP__.apd_types where id = v_type and is_active) then raise exception 'Jenis APD tidak valid.' using errcode = 'P0001'; end if;
    if v_item is not null and not exists (select 1 from __APP__.apd_items where id = v_item and type_id = v_type) then raise exception 'Barang tidak sesuai jenis APD.' using errcode = 'P0001'; end if;
    if v_qty is null or v_qty < 1 or v_qty > 500 then raise exception 'Jumlah APD 1-500.' using errcode = 'P0001'; end if;
  end loop;
  if (select count(distinct (x ->> 'type_id', coalesce(x ->> 'item_id', ''), coalesce(btrim(x ->> 'size'), ''))) from jsonb_array_elements(v_lines) x) <> jsonb_array_length(v_lines) then
    raise exception 'Ada baris APD ganda (jenis & ukuran sama). Gabungkan jumlahnya.' using errcode = 'P0001';
  end if;

  perform __APP__.set_log_extra(jsonb_build_object('apd', (select jsonb_agg(concat_ws(' ', t.name, nullif(btrim(x ->> 'size'), ''), 'x' || (x ->> 'qty')))
    from jsonb_array_elements(v_lines) x join __APP__.apd_types t on t.id = (x ->> 'type_id')::uuid)));
  if v_id is null then
    if v_plan is not null and v_plan < __APP__.today_wib() then raise exception 'Tanggal rencana kirim tidak boleh sebelum hari ini.' using errcode = 'P0001'; end if;
    v_code := __APP__.next_doc_number('APD', e.company_code, 'year');
    perform __APP__.set_log_context('create', null);
    insert into __APP__.apd_requests (company_code, location_id, code, employee_id, recipient_name, job_title, reason, negligence, incident_on,
                                      last_received_on, explanation, deduction_ack, mr_no, planned_on)
    values (e.company_code, e.location_id, v_code, e.id, e.name, e.job_title, v_reason, coalesce((p ->> 'negligence')::boolean, false), v_inc,
            v_last, nullif(btrim(p ->> 'explanation'), ''), coalesce((p ->> 'deduction_ack')::boolean, false), nullif(btrim(p ->> 'mr_no'), ''), v_plan)
    returning id into v_id;
  else
    select * into r from __APP__.apd_requests where id = v_id for update;
    if r.id is null or not __APP__.apd_request_visible(v_id) then raise exception 'Pengajuan tidak ditemukan.' using errcode = 'P0001'; end if;
    if r.status not in ('draft', 'rejected') then raise exception 'Pengajuan hanya bisa diubah saat Draf atau Ditolak.' using errcode = 'P0001'; end if;
    if r.created_by is distinct from auth.uid() and not __APP__.apd_manager() then raise exception 'Hanya pembuat pengajuan yang bisa mengubahnya.' using errcode = '42501'; end if;
    if v_plan is distinct from r.planned_on and v_plan < __APP__.today_wib() then
      raise exception 'Tanggal rencana kirim tidak boleh sebelum hari ini.' using errcode = 'P0001';
    end if;
    perform __APP__.set_log_context('update', null);
    update __APP__.apd_requests set company_code = e.company_code, location_id = e.location_id, employee_id = e.id, recipient_name = e.name,
           job_title = e.job_title, reason = v_reason, negligence = coalesce((p ->> 'negligence')::boolean, false), incident_on = v_inc,
           last_received_on = v_last, explanation = nullif(btrim(p ->> 'explanation'), ''),
           deduction_ack = coalesce((p ->> 'deduction_ack')::boolean, false), mr_no = nullif(btrim(p ->> 'mr_no'), ''), planned_on = v_plan
     where id = v_id;
    v_code := r.code;
    delete from __APP__.apd_request_lines where request_id = v_id;
  end if;
  insert into __APP__.apd_request_lines (request_id, line_no, type_id, item_id, size, qty, note)
  select v_id, x.ord, (x.v ->> 'type_id')::uuid, nullif(x.v ->> 'item_id', '')::uuid, nullif(btrim(x.v ->> 'size'), ''),
         (x.v ->> 'qty')::integer, nullif(btrim(x.v ->> 'note'), '')
    from jsonb_array_elements(v_lines) with ordinality as x(v, ord);
  perform __APP__.set_log_context('', '');
  perform __APP__.set_log_extra(null);
  return jsonb_build_object('id', v_id, 'code', v_code);
end $$;

-- ---------------------------------------------------------------- 2. hook approval: syarat diajukan (24 + alasan & foto untuk selain karyawan baru)
create or replace function __APP__.apd_request_on_approval(p_id uuid, p_outcome text)
returns void language plpgsql security definer set search_path = '' as $$
declare r __APP__.apd_requests; v_n integer; v_to uuid[];
begin
  select * into r from __APP__.apd_requests where id = p_id for update;
  if p_outcome = 'submitted' then
    if r.source <> 'app' then raise exception 'Data lama tidak melalui approval.' using errcode = 'P0001'; end if;
    if not exists (select 1 from __APP__.apd_request_lines where request_id = p_id) then raise exception 'Tambahkan APD yang diminta.' using errcode = 'P0001'; end if;
    if r.reason in ('damaged', 'lost') and r.incident_on is null then raise exception 'Isi tanggal kerusakan/kehilangan.' using errcode = 'P0001'; end if;
    if r.reason <> 'new_hire' and length(btrim(coalesce(r.explanation, ''))) < 10 then
      raise exception 'Isi alasan / penjelasan pergantian APD minimal 10 karakter.' using errcode = 'P0001';
    end if;
    v_n := __APP__.tsp_count_files('apd/' || p_id || '/');
    if r.reason <> 'new_hire' and v_n < 1 then
      raise exception 'Unggah minimal satu foto bukti sebelum mengajukan (wajib untuk alasan selain Karyawan baru).' using errcode = 'P0001';
    end if;
    if (r.reason = 'lost' or (r.reason = 'damaged' and r.negligence)) and not r.deduction_ack then
      raise exception 'Centang pernyataan bersedia dipotong gaji untuk APD yang hilang/rusak karena kelalaian.' using errcode = 'P0001';
    end if;
    if r.planned_on is null then raise exception 'Isi tanggal rencana kirim APD.' using errcode = 'P0001'; end if;
    update __APP__.apd_requests set status = 'pending_approval', evidence_count = v_n, requested_on = __APP__.today_wib() where id = p_id;
  elsif p_outcome = 'approved' then
    update __APP__.apd_requests set status = 'approved', approved_on = __APP__.today_wib() where id = p_id;
    v_to := __APP__.users_with_function(array['hse', 'scm'], r.company_code, r.location_id)
            || coalesce((select array_agg(e.profile_id) from __APP__.employees e where e.id = r.employee_id and e.profile_id is not null), '{}');
    perform __APP__.notify(v_to, 'apd_approved', 'Pengajuan APD ' || r.code || ' disetujui',
                           r.recipient_name || ' · rencana kirim ' || coalesce(to_char(r.planned_on, 'DD-MM-YYYY'), '-'),
                           '/apd/pengajuan/' || p_id, 'apd', 'apd_requests', p_id::text);
  elsif p_outcome = 'rejected' then
    update __APP__.apd_requests set status = 'rejected' where id = p_id;
  elsif p_outcome = 'cancelled' then
    update __APP__.apd_requests set status = 'draft' where id = p_id;
  end if;
end $$;

-- ---------------------------------------------------------------- 4. Manpower: NRP opsional, Section dipertahankan (17)
create or replace function __APP__.employee_save(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_company text; v_location uuid := nullif(p ->> 'location_id', '')::uuid; v_id uuid := p_id;
  v_contr uuid := nullif(p ->> 'contractor_id', '')::uuid; v_prof uuid := nullif(p ->> 'profile_id', '')::uuid;
  v_code text := nullif(btrim(coalesce(p ->> 'code', '')), '');
begin
  if not __APP__.people_manager() then
    raise exception 'Hanya HR, HSE, atau admin yang bisa mengelola data manpower.' using errcode = '42501';
  end if;
  v_company := __APP__.people_company(p);
  if v_location is null or not __APP__.k3_in_scope(v_company, v_location) then
    raise exception 'Site tidak valid atau di luar akses Anda.' using errcode = 'P0001';
  end if;
  if length(btrim(coalesce(p ->> 'name', ''))) < 2 or length(btrim(coalesce(p ->> 'job_title', ''))) < 2 then
    raise exception 'Nama dan jabatan wajib diisi.' using errcode = 'P0001';
  end if;
  if v_code is not null and length(v_code) < 2 then raise exception 'NRP minimal 2 karakter (atau kosongkan).' using errcode = 'P0001'; end if;
  if v_contr is not null and not exists (select 1 from __APP__.contractors where id = v_contr and company_code = v_company) then
    raise exception 'Mitra tidak ditemukan.' using errcode = 'P0001';
  end if;
  if v_prof is not null and not __APP__.k3_user_ok(v_prof) then
    raise exception 'Akun pengguna tidak valid.' using errcode = 'P0001';
  end if;
  if v_code is not null and exists (select 1 from __APP__.employees e where e.company_code = v_company and e.code = v_code and e.id is distinct from v_id) then
    raise exception 'NRP % sudah dipakai.', v_code using errcode = 'P0001';
  end if;
  if v_id is null then
    insert into __APP__.employees (company_code, location_id, code, name, job_title, department, employment, join_date, status, contractor_id, profile_id)
    values (v_company, v_location, v_code, btrim(p ->> 'name'), btrim(p ->> 'job_title'), nullif(btrim(p ->> 'department'), ''),
            coalesce(nullif(p ->> 'employment', ''), 'PKWTT'), nullif(p ->> 'join_date', '')::date, coalesce(nullif(p ->> 'status', ''), 'active'), v_contr, v_prof)
    returning id into v_id;
  else
    update __APP__.employees
       set location_id = v_location, code = v_code, name = btrim(p ->> 'name'), job_title = btrim(p ->> 'job_title'),
           department = case when p ? 'department' then nullif(btrim(p ->> 'department'), '') else department end,
           employment = coalesce(nullif(p ->> 'employment', ''), 'PKWTT'),
           join_date = nullif(p ->> 'join_date', '')::date, status = coalesce(nullif(p ->> 'status', ''), 'active'),
           contractor_id = v_contr, profile_id = v_prof
     where id = v_id and company_code = v_company and __APP__.k3_in_scope(company_code, location_id);
    if not found then raise exception 'Karyawan tidak ditemukan.' using errcode = 'P0001'; end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

-- ---------------------------------------------------------------- impor Populasi tanpa NIK sementara (27)
create or replace function __APP__.apd_import_population(p_company text, p_sites jsonb, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x jsonb; i jsonb; v_loc uuid; v_emp uuid; v_name text; v_job text; v_n integer;
  n_created integer := 0; n_matched integer := 0; n_sizes integer := 0; n_issues integer := 0; v_skipped jsonb := '[]'; v_bad text; v_link jsonb;
begin
  if not __APP__.people_manager() then
    raise exception 'Hanya HR, HSE, atau admin yang bisa mengimpor data karyawan.' using errcode = '42501';
  end if;
  if p_company is null or not exists (select 1 from public.companies where code = p_company and not is_group)
     or not ('*' = any (__APP__.my_company_scope()) or p_company = any (__APP__.my_company_scope())) then
    raise exception 'Perusahaan tidak valid atau di luar akses Anda.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p -> 'people') <> 'array' or jsonb_array_length(p -> 'people') = 0 then
    raise exception 'Tidak ada data karyawan di file.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p -> 'people') > 2000 then raise exception 'Maksimal 2000 karyawan per impor.' using errcode = 'P0001'; end if;
  select string_agg(distinct pp ->> 'site', ', ') into v_bad from jsonb_array_elements(p -> 'people') pp
   where not exists (select 1 from public.locations l where l.id::text = coalesce(p_sites ->> (pp ->> 'site'), ''));
  if v_bad is not null then raise exception 'Pilih lokasi untuk site: %.', v_bad using errcode = 'P0001'; end if;

  perform pg_advisory_xact_lock(hashtext('apd_import_population:' || p_company));
  alter table __APP__.employees disable trigger employees_log;
  for x in select * from jsonb_array_elements(p -> 'people') loop
    v_loc := (p_sites ->> (x ->> 'site'))::uuid;
    v_name := left(regexp_replace(btrim(coalesce(x ->> 'name', '')), '\s+', ' ', 'g'), 120);
    v_job := left(coalesce(nullif(btrim(x ->> 'job_title'), ''), 'Belum diisi'), 80);
    if length(v_name) < 2 then continue; end if;
    select count(*), (array_agg(e.id))[1] into v_n, v_emp from __APP__.employees e
     where e.company_code = p_company and e.location_id = v_loc and __APP__.apd_norm_name(e.name) = __APP__.apd_norm_name(v_name);
    if v_n > 1 then
      v_skipped := v_skipped || jsonb_build_object('name', v_name, 'site', x ->> 'site', 'reason', 'lebih dari satu karyawan bernama sama di site ini');
      continue;
    elsif v_n = 0 then
      insert into __APP__.employees (company_code, location_id, code, name, job_title, employment, status)
      values (p_company, v_loc, null, v_name, v_job, 'PKWTT', 'active')
      returning id into v_emp;
      n_created := n_created + 1;
    else
      n_matched := n_matched + 1;
    end if;

    insert into __APP__.apd_employee_sizes (employee_id, type_id, size)
    select v_emp, t.id, left(btrim(s.value), 20) from jsonb_each_text(coalesce(x -> 'sizes', '{}')) s
      join __APP__.apd_types t on t.code = s.key where length(btrim(s.value)) > 0
    on conflict (employee_id, type_id) do update set size = excluded.size, updated_by = auth.uid(), updated_at = now();
    get diagnostics v_n = row_count; n_sizes := n_sizes + v_n;

    for i in select * from jsonb_array_elements(coalesce(x -> 'issues', '[]')) loop
      insert into __APP__.apd_issue_history (employee_id, type_id, issued_on, qty, size, note)
      select v_emp, t.id, (i ->> 'date')::date, nullif(i ->> 'qty', '')::integer, nullif(left(btrim(coalesce(i ->> 'size', '')), 20), ''),
             'Populasi Manpower (Excel Monitoring APD)'
        from __APP__.apd_types t
       where t.code = i ->> 'type' and (i ->> 'date') ~ '^\d{4}-\d{2}-\d{2}$' and (i ->> 'date')::date <= __APP__.today_wib()
         and not exists (select 1 from __APP__.apd_issue_history h where h.employee_id = v_emp and h.type_id = t.id and h.issued_on = (i ->> 'date')::date);
      get diagnostics v_n = row_count; n_issues := n_issues + v_n;
    end loop;
  end loop;
  alter table __APP__.employees enable trigger employees_log;

  v_link := __APP__.apd_autolink(p_company);
  return jsonb_build_object('created', n_created, 'matched', n_matched, 'sizes', n_sizes, 'issues', n_issues, 'skipped', v_skipped) || v_link;
end $$;

-- ---------------------------------------------------------------- 5. tidak bergantung NRP
create or replace function __APP__.apd_link_recipient(p_name text, p_location uuid, p_employee uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e __APP__.employees; v_moves integer; v_reqs integer;
begin
  if not (__APP__.apd_manager() or __APP__.people_manager()) then
    raise exception 'Hanya HR, HSE, SCM/Gudang, atau admin yang bisa menautkan data APD.' using errcode = '42501';
  end if;
  select * into e from __APP__.employees where id = p_employee and status = 'active';
  if e.id is null or not __APP__.k3_in_scope(e.company_code, e.location_id) then raise exception 'Karyawan tidak ditemukan.' using errcode = 'P0001'; end if;
  perform __APP__.set_log_context('update', 'Ditautkan manual ke karyawan ' || e.name || coalesce(' (' || e.code || ')', ''));
  update __APP__.apd_stock_moves set employee_id = e.id
   where source = 'import' and kind = 'out' and employee_id is null and company_code = e.company_code
     and dest_location_id = p_location and __APP__.apd_norm_name(recipient_name) = __APP__.apd_norm_name(p_name);
  get diagnostics v_moves = row_count;
  update __APP__.apd_requests set employee_id = e.id, job_title = coalesce(job_title, e.job_title)
   where source = 'import' and employee_id is null and company_code = e.company_code
     and location_id = p_location and __APP__.apd_norm_name(recipient_name) = __APP__.apd_norm_name(p_name);
  get diagnostics v_reqs = row_count;
  perform __APP__.set_log_context('', '');
  if v_moves + v_reqs = 0 then raise exception 'Tidak ada data lama atas nama itu di site ini.' using errcode = 'P0001'; end if;
  return jsonb_build_object('linked_moves', v_moves, 'linked_requests', v_reqs);
end $$;

create or replace function __APP__.run_apd_reminders(p_today date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_today, __APP__.today_wib());
  rule __APP__.reminder_rules; o integer; r record; v_to uuid[]; v_n integer; v_count integer := 0;
begin
  select * into rule from __APP__.reminder_rules where kind = 'apd_due' and is_active;
  if rule.id is null then return '{}'::jsonb; end if;
  foreach o in array rule.offsets loop
    for r in select h.*, e.company_code, e.profile_id from __APP__.apd_holdings(null, null) h join __APP__.employees e on e.id = h.employee_id
              where h.next_due = v_today + o loop
      insert into __APP__.reminder_sent (rule_id, ref_id, offset_days, due_on)
      values (rule.id, md5(r.employee_id::text || ':' || r.type_code)::uuid, o, r.next_due) on conflict do nothing;
      get diagnostics v_n = row_count; if v_n = 0 then continue; end if;
      v_to := (case when rule.notify_assignee and r.profile_id is not null then array[r.profile_id] else '{}'::uuid[] end)
              || __APP__.users_with_function(rule.notify_functions, r.company_code, r.location_id);
      perform __APP__.notify(v_to, 'reminder.apd_due',
        format('%s %s jatuh tempo %s', r.type_name, r.employee_name, case o when 0 then 'hari ini' else format('%s hari lagi', o) end),
        'Ajukan penggantian berkala lewat Pengajuan APD.', '/apd/pengajuan/baru?karyawan=' || r.employee_id || '&alasan=periodic',
        'apd', 'employees', r.employee_id::text);
      v_count := v_count + 1;
    end loop;
  end loop;
  return jsonb_build_object('apd_due', v_count);
end $$;
