/* Shared by the registration form and server. The keys in the "profile" bucket
   match the encrypted employee profile in Open Attendance v7.9.3. */
(function registerFields(global, build) {
  'use strict';
  const api = build();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else global.OpenAttendanceRegistrationFields = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function buildFields() {
  'use strict';
  const ID = 'Identitas dan kontak';
  const ADDRESS = 'Alamat dan data pribadi';
  const STUDY = 'Pendidikan dan riwayat kerja';
  const EMERGENCY = 'Kontak darurat';
  const ADMIN = 'Administrasi HR';
  const fields = [];
  function field(key, label, group, storage, type, maxLength, extra) {
    const definition = {key, label, group, storage, type, maxLength, required: false, ...extra};
    if (definition.options) Object.freeze(definition.options);
    if (definition.optionLabels) Object.freeze(definition.optionLabels);
    fields.push(Object.freeze(definition));
  }

  field('full_name', 'Nama lengkap sesuai identitas', ID, 'account', 'text', 100, {required: true, minLength: 2});
  field('employee_number', 'Nomor induk karyawan', ID, 'account', 'text', 40, {
    hint: 'Isi jika sudah mendapat nomor dari HR. Nomor ini berbeda dari NIK KTP.', preserveCase: true
  });
  field('nickname', 'Nama panggilan', ID, 'extra', 'text', 60);
  field('phone', 'Nomor HP', ID, 'profile', 'tel', 30, {required: true});
  field('email', 'Email aktif', ID, 'extra', 'email', 150, {preserveCase: true});
  field('landline', 'Telepon rumah', ID, 'extra', 'tel', 30);
  field('address_ktp', 'Alamat sesuai KTP', ADDRESS, 'profile', 'textarea', 800);
  field('address_current', 'Alamat tinggal sekarang', ADDRESS, 'profile', 'textarea', 800);
  field('residence_status', 'Status tempat tinggal', ADDRESS, 'extra', 'select', 40, {
    options: ['Milik sendiri', 'Milik orang tua', 'Sewa/kontrak', 'Indekos', 'Lainnya']
  });
  field('birth_place', 'Tempat lahir', ADDRESS, 'profile', 'text', 100);
  field('birth_date', 'Tanggal lahir', ADDRESS, 'profile', 'date', 10);
  field('gender', 'Jenis kelamin', ADDRESS, 'profile', 'select', 1, {
    options: ['L', 'P'], optionLabels: {L: 'Laki-laki', P: 'Perempuan'}
  });
  field('religion', 'Agama', ADDRESS, 'profile', 'select', 50, {
    options: ['Islam', 'Kristen', 'Katolik', 'Hindu', 'Buddha', 'Konghucu', 'Lainnya']
  });
  field('nationality', 'Kewarganegaraan', ADDRESS, 'extra', 'text', 80);
  field('marital_status', 'Status perkawinan', ADDRESS, 'extra', 'select', 30, {
    options: ['Belum kawin', 'Kawin', 'Cerai hidup', 'Cerai mati']
  });
  field('education', 'Pendidikan terakhir', STUDY, 'profile', 'text', 120, {
    placeholder: 'Contoh: SMA/MA/SMK, D3 atau S1'
  });
  field('school_name', 'Sekolah atau perguruan tinggi terakhir', STUDY, 'extra', 'text', 120);
  field('school_location', 'Kota sekolah atau perguruan tinggi', STUDY, 'extra', 'text', 100);
  field('study_major', 'Jurusan', STUDY, 'extra', 'text', 100);
  field('graduation_year', 'Tahun lulus', STUDY, 'extra', 'text', 4, {inputMode: 'numeric'});
  field('training', 'Kursus atau pelatihan', STUDY, 'extra', 'textarea', 1000, {
    hint: 'Satu kursus per baris. Tulis nama kursus, lembaga dan tahun bila tersedia.'
  });
  field('previous_employers', 'Perusahaan sebelumnya', STUDY, 'profile', 'textarea', 500, {
    hint: 'Satu perusahaan per baris. Mulai dari yang paling baru.'
  });
  field('previous_positions', 'Jabatan di perusahaan sebelumnya', STUDY, 'profile', 'textarea', 500);
  field('emergency_name', 'Nama kontak darurat', EMERGENCY, 'extra', 'text', 100);
  field('emergency_relationship', 'Hubungan dengan karyawan', EMERGENCY, 'extra', 'text', 60);
  field('emergency_phone', 'Nomor HP kontak darurat', EMERGENCY, 'extra', 'tel', 30);
  field('ktp_number', 'NIK pada KTP (16 digit)', ADMIN, 'extra', 'text', 16, {inputMode: 'numeric', preserveCase: true});
  field('driver_licence_type', 'Golongan SIM', ADMIN, 'extra', 'text', 40, {
    placeholder: 'Contoh: A, C'
  });
  field('driver_licence_number', 'Nomor SIM', ADMIN, 'extra', 'text', 30, {preserveCase: true});
  field('tax_status', 'Status PTKP sesuai catatan HR', ADMIN, 'extra', 'text', 20, {
    placeholder: 'Contoh: TK/0 atau K/1'
  });
  field('tax_id', 'Nomor NPWP', ADMIN, 'profile', 'text', 32, {preserveCase: true});
  field('bpjs_employment', 'Nomor BPJS Ketenagakerjaan / Jamsostek', ADMIN, 'profile', 'text', 50, {preserveCase: true});
  field('bpjs_health', 'Nomor BPJS Kesehatan', ADMIN, 'profile', 'text', 50, {preserveCase: true});
  Object.freeze(fields);
  const knownKeys = new Set(fields.map(item => item.key));

  function invalid(field, reason) {
    throw new Error(field.label + ' ' + reason + '.');
  }
  function cleanString(field, raw) {
    if (raw === undefined || raw === null || raw === '') return '';
    if (typeof raw !== 'string') invalid(field, 'harus diisi sebagai teks');
    // Do not reflect rejected values or discard invalid characters silently.
    let value = raw.trim().normalize('NFC');
    if (field.type === 'textarea') value = value.replace(/\r\n?/g, '\n');
    const controls = field.type === 'textarea'
      ? /[\u0000-\u0009\u000b-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u;
    if (controls.test(value)) invalid(field, 'berisi karakter yang tidak didukung');
    if (field.options && value && !field.options.includes(value)) invalid(field, 'harus dipilih dari daftar');
    if (!field.preserveCase && (field.type === 'text' || field.type === 'textarea')) {
      value = value.toLocaleUpperCase('id-ID');
    }
    if (value.length > field.maxLength) invalid(field, 'maksimal ' + field.maxLength + ' karakter');
    if (value && field.minLength && value.length < field.minLength) invalid(field, 'minimal ' + field.minLength + ' karakter');
    return value;
  }
  function checkValue(field, value, today) {
    if (field.type === 'date') {
      const parsed = new Date(value + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) ||
          parsed.toISOString().slice(0, 10) !== value || value > today) {
        invalid(field, 'harus berupa tanggal yang sah sampai hari ini');
      }
    }
    if (field.type === 'tel') {
      const digits = value.replace(/\D/g, '');
      if (!/^\+?[\d ()-]+$/.test(value) || digits.length < 6 || digits.length > 15) {
        invalid(field, 'harus berisi nomor telepon yang sah');
      }
    }
    if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) invalid(field, 'tidak valid');
    if (field.key === 'ktp_number' && !/^\d{16}$/.test(value)) invalid(field, 'harus terdiri dari 16 digit');
    if (field.key === 'graduation_year' && (!/^\d{4}$/.test(value) || Number(value) < 1900 || value > today.slice(0, 4))) {
      invalid(field, 'harus berupa tahun lulus yang sah');
    }
  }
  function normalize(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Format data pendaftaran tidak valid.');
    if (Object.keys(input).some(key => !knownKeys.has(key))) throw new Error('Ada kolom yang tidak diperbolehkan dalam pendaftaran.');
    const result = {};
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    for (const field of fields) {
      const value = cleanString(field, Object.hasOwn(input, field.key) ? input[field.key] : undefined);
      if (!value) {
        if (field.required) invalid(field, 'wajib diisi');
        continue;
      }
      checkValue(field, value, today);
      result[field.key] = value;
    }
    const emergency = [result.emergency_name, result.emergency_relationship, result.emergency_phone];
    if (emergency.some(Boolean) && !emergency.every(Boolean)) {
      throw new Error('Untuk kontak darurat, lengkapi nama, hubungan, dan nomor HP atau kosongkan ketiganya.');
    }
    return result;
  }
  function split(normalized) {
    const account = {full_name: normalized.full_name, employee_number: normalized.employee_number || '', profile: {}, extra: {}};
    for (const field of fields) {
      if (field.storage !== 'account' && Object.hasOwn(normalized, field.key)) {
        account[field.storage][field.key] = normalized[field.key];
      }
    }
    return account;
  }
  const consentNotice = Object.freeze({
    version: 'DPP-WAJAH-1',
    text: 'Saya menyatakan data yang saya isi benar dan menyetujui pengambilan gambar wajah untuk pemeriksaan identitas oleh Master Admin atau Direktur dan pembuatan template wajah untuk presensi.'
  });
  return Object.freeze({fields, normalize, split, consentNotice});
});
