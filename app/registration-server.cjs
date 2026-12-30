'use strict';

const crypto = require('node:crypto');
const form = require('./public/registration-fields.js');

module.exports = function createRegistrationRoutes({
  db, fail, send, parseBody, masterAuth, audit, slugEmployeeName, passwordPolicy, hashPass, verifyPass,
  checkedProfile, saveEmployeeProfile, readEmployeeProfile, getProfileKey, encryptFace, faceFrames, assertAutoFaceService, faceCall, canCommit
}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reg_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      reference TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
      display_name TEXT, employee_number TEXT, username TEXT COLLATE NOCASE, identity_hash TEXT, ktp_hash TEXT,
      password_hash TEXT, packet TEXT, created_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by INTEGER
    );
    CREATE INDEX IF NOT EXISTS reg_queue ON reg_applications(tenant_id,status,created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS reg_pending_login ON reg_applications(tenant_id,username) WHERE status='pending';
    CREATE UNIQUE INDEX IF NOT EXISTS reg_pending_number ON reg_applications(tenant_id,employee_number COLLATE NOCASE)
      WHERE status='pending' AND employee_number IS NOT NULL AND employee_number<>'';
    CREATE UNIQUE INDEX IF NOT EXISTS reg_pending_identity ON reg_applications(tenant_id,identity_hash) WHERE status='pending';
    CREATE UNIQUE INDEX IF NOT EXISTS reg_pending_ktp ON reg_applications(tenant_id,ktp_hash) WHERE status='pending' AND ktp_hash IS NOT NULL;
    CREATE TABLE IF NOT EXISTS reg_consent_receipts (
      application_id INTEGER PRIMARY KEY REFERENCES reg_applications(id) ON DELETE CASCADE,
      version TEXT NOT NULL, text TEXT NOT NULL, accepted_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reg_rejection_logins (
      application_id INTEGER PRIMARY KEY REFERENCES reg_applications(id) ON DELETE CASCADE,
      tenant_id INTEGER NOT NULL REFERENCES tenants(id), username TEXT COLLATE NOCASE NOT NULL,
      packet TEXT NOT NULL, UNIQUE(tenant_id,username)
    );
    CREATE TRIGGER IF NOT EXISTS reg_rejection_on_application AFTER INSERT ON reg_applications
      WHEN NEW.status='pending' BEGIN
      DELETE FROM reg_rejection_logins WHERE tenant_id=NEW.tenant_id AND username=NEW.username;
    END;
    CREATE TRIGGER IF NOT EXISTS reg_rejection_on_account AFTER INSERT ON users BEGIN
      DELETE FROM reg_rejection_logins WHERE tenant_id=NEW.tenant_id AND username=NEW.username;
    END;
    CREATE TRIGGER IF NOT EXISTS reg_rejection_on_account_rename AFTER UPDATE OF tenant_id,username ON users BEGIN
      DELETE FROM reg_rejection_logins WHERE tenant_id=NEW.tenant_id AND username=NEW.username;
    END;
    CREATE TABLE IF NOT EXISTS reg_employee_dossiers (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, tenant_id INTEGER NOT NULL REFERENCES tenants(id),
      identity_hash TEXT NOT NULL, ktp_hash TEXT, packet TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS reg_active_identity ON reg_employee_dossiers(tenant_id,identity_hash);
    CREATE UNIQUE INDEX IF NOT EXISTS reg_active_ktp ON reg_employee_dossiers(tenant_id,ktp_hash) WHERE ktp_hash IS NOT NULL;
  `);

  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  function validateObject(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).some(k => !keys.includes(k))) fail(400, 'Parameter permintaan tidak dikenal atau tidak diizinkan.');
  }
  function shortString(value, max, message) {
    if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) fail(400, message);
    return value.trim();
  }
  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw err;
    }
  }

  // Separate purposes and tenants even though the encrypted HR data uses the same backed-up profile key.
  function seal(value, aad) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getProfileKey(), iv);
    cipher.setAAD(Buffer.from(aad));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), ciphertext].map(v => v.toString('base64')).join('.');
  }
  function open(packet, aad) {
    const [iv, tag, ciphertext] = packet.split('.').map(v => Buffer.from(v, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', getProfileKey(), iv);
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8'));
  }
  function fingerprint(tenant, purpose, text) {
    return crypto.createHmac('sha256', getProfileKey()).update(JSON.stringify(['registration',tenant,purpose,text])).digest('hex');
  }
  function runForm(fields) {
    try {
      const values = form.normalize(fields);
      const groups = form.split(values);
      groups.profile = checkedProfile(groups.profile);
      return {values, ...groups};
    } catch (e) {
      fail(400, e.status === 400 || !(e instanceof TypeError || e instanceof RangeError) ? e.message : 'Data formulir tidak valid.');
    }
  }

  // Bound memory and the expensive local camera service. Use the real socket peer, never client-provided forwarding headers.
  const ingress = new Map();
  let running = 0;
  function claimCapacity(req) {
    const now = Date.now(), peer = req.socket.remoteAddress || 'local';
    for (const [key, bucket] of ingress) if (bucket.until <= now) ingress.delete(key);
    const bucket = ingress.get(peer);
    if (running >= 4 || (bucket && bucket.count >= 90) || (!bucket && ingress.size >= 2048)) {
      fail(429, 'Pendaftaran sedang ramai. Tunggu sebentar lalu kirim ulang.');
    }
    if (bucket) bucket.count++;
    else ingress.set(peer,{until:now+60_000,count:1});
    running++;
  }
  const pendingCount = db.prepare("SELECT COUNT(*) AS n FROM reg_applications WHERE tenant_id=? AND status='pending'");
  function checkIdentity(tenant, number, identity, ktp, excludeId=0) {
    const existingNumber = number && db.prepare('SELECT 1 FROM users WHERE tenant_id=? AND employee_number=? COLLATE NOCASE').get(tenant,number);
    const openApplication = db.prepare(`SELECT 1 FROM reg_applications WHERE status='pending' AND tenant_id=? AND id<>?
      AND (identity_hash=? OR ktp_hash=? OR (employee_number=? COLLATE NOCASE AND ?<>''))`)
      .get(tenant,excludeId,identity,ktp,number,number);
    const enrolled = db.prepare('SELECT 1 FROM reg_employee_dossiers WHERE tenant_id=? AND (identity_hash=? OR ktp_hash=?)').get(tenant,identity,ktp);
    if (existingNumber || openApplication || enrolled) fail(409, 'Data identitas atau nomor karyawan sudah digunakan. Hubungi HR untuk memeriksa akun atau pengajuan sebelumnya.');
  }
  function availableLogin(tenant, name) {
    const stem = slugEmployeeName(name);
    const used = db.prepare(`SELECT 1 FROM users WHERE tenant_id=? AND username=? COLLATE NOCASE UNION ALL
      SELECT 1 FROM reg_applications WHERE tenant_id=? AND username=? COLLATE NOCASE AND status='pending' LIMIT 1`);
    for (let i=1; i<=10000; i++) {
      const suffix = i===1 ? '' : '.'+i;
      const username = stem.slice(0,40-suffix.length)+suffix;
      if (!used.get(tenant,username,tenant,username)) return username;
    }
    fail(409,'Nama pengguna belum dapat dibuat. Hubungi HR.');
  }
  async function submit(req,res) {
    claimCapacity(req);
    const started=Date.now();
    try {
      const body = await parseBody(req,2_050_000);
      validateObject(body,['tenant_code','fields','frames','password','consent','notice_version']);
      if (body.consent !== true) fail(400, 'Setujui pemberitahuan pemrosesan data dan wajah sebelum mengirim.');
      if (body.notice_version!==form.consentNotice.version) fail(409,'Pemberitahuan pendaftaran telah diperbarui. Muat ulang halaman dan baca kembali sebelum mengirim.');
      const acceptedAt=new Date().toISOString();
      const code = shortString(body.tenant_code,24,'Isi kode perusahaan.').toUpperCase();
      const tenant = db.prepare('SELECT id FROM tenants WHERE code=?').get(code)?.id;
      if (!tenant) fail(400,'Kode perusahaan tidak dikenali.');
      const {values,full_name,employee_number,profile,extra} = runForm(body.fields);
      const number = employee_number || '';
      const identity = fingerprint(tenant,'contact',[full_name.toUpperCase(),profile.phone.replace(/\D/g,'')]);
      const ktp = extra.ktp_number ? fingerprint(tenant,'ktp',extra.ktp_number) : null;
      const pass = passwordPolicy(body.password);
      const frames=faceFrames(body.frames,3);
      if (new Set(frames).size !== 3) fail(422,'Ambil ulang tiga frame berbeda melalui kamera.');
      checkIdentity(tenant,number,identity,ktp);
      if (pendingCount.get(tenant).n >= 1500) fail(429,'Antrean penuh. Hubungi pengelola perusahaan.');
      await assertAutoFaceService();
      // v6.4.3 verify computes the same averaged template as enroll and additionally checks frontal pose.
      const output = await faceCall('/process',{mode:'verify',frames});
      if (output?.passive_face_match!==true || !Array.isArray(output.embedding) || output.embedding.length!==128 ||
          !output.embedding.every(Number.isFinite) || !output.embedding.some(x=>x!==0)) fail(422,'Pemindaian wajah gagal. Ambil ulang wajah dari depan.');
      const reference = 'GG-'+crypto.randomBytes(10).toString('hex').toUpperCase();
      const now=new Date().toISOString();
      const packet = seal({fields:values,face:encryptFace(output.embedding),preview:frames[1]},'reg-pending:'+tenant+':'+reference);
      const passwordHash = hashPass(pass);
      const username = transaction(()=>{
        if (!canCommit(started)) fail(423,'Pemeliharaan data sedang berlangsung. Kirim ulang setelah selesai.');
        checkIdentity(tenant,number,identity,ktp);
        if (pendingCount.get(tenant).n >= 1500) fail(429,'Antrean penuh.');
        const login = availableLogin(tenant,full_name);
        const application=db.prepare(`INSERT INTO reg_applications(tenant_id,reference,status,display_name,employee_number,username,
           identity_hash,ktp_hash,password_hash,packet,created_at) VALUES(?,?,'pending',?,?,?,?,?,?,?,?)`)
          .run(tenant,reference,full_name,number,login,identity,ktp,passwordHash,packet,now);
        db.prepare('INSERT INTO reg_consent_receipts(application_id,version,text,accepted_at) VALUES(?,?,?,?)')
          .run(application.lastInsertRowid,form.consentNotice.version,form.consentNotice.text,acceptedAt);
        return login;
      });
      return send(res,201,{ok:true,status:'pending',username,reference});
    } finally {
      running--;
    }
  }

  // The random reference on the original receipt lets an applicant read the decision
  // even when an earlier server already discarded the rejected login credentials.
  db.exec(`CREATE INDEX IF NOT EXISTS reg_review_note ON audit_logs(tenant_id,target_id,id)
           WHERE action='registration.reject' AND target_type='registration'`);
  const statusByReference = db.prepare(`SELECT r.id,r.tenant_id,r.status FROM reg_applications r
    JOIN tenants t ON t.id=r.tenant_id WHERE r.reference=? AND t.code=?`);
  const reviewNote = db.prepare(`SELECT details FROM audit_logs WHERE tenant_id=? AND target_id=?
    AND action='registration.reject' AND target_type='registration' ORDER BY id DESC LIMIT 1`);
  const lookupFailures = new Map();
  async function receiptStatus(req,res) {
    const now = Date.now(), peer = req.socket.remoteAddress || 'local';
    for (const [key,value] of lookupFailures) if (value.until <= now) lookupFailures.delete(key);
    const blocked = () => fail(429,'Terlalu banyak percobaan. Tunggu satu menit lalu coba lagi.');
    if ((lookupFailures.get(peer)?.count || 0) >= 60) blocked();
    const body = await parseBody(req,1600);
    validateObject(body,['tenant_code','reference']);
    const code = typeof body.tenant_code === 'string' ? body.tenant_code.trim().toUpperCase() : '';
    const reference = typeof body.reference === 'string' ? body.reference.trim().toUpperCase() : '';
    const row = code.length > 0 && code.length <= 24 && /^GG-[A-F0-9]{20}$/.test(reference)
      ? statusByReference.get(reference,code) : null;
    if (!row) {
      const bucket = lookupFailures.get(peer);
      if (bucket) bucket.count++;
      else {
        if (lookupFailures.size >= 2048) blocked();
        lookupFailures.set(peer,{count:1,until:Date.now()+60_000});
      }
      fail(404,'Kode perusahaan atau nomor referensi tidak ditemukan.');
    }
    if (row.status !== 'rejected') return send(res,200,{status:row.status});
    const prefix = 'Pengajuan '+reference+' — ';
    const note = reviewNote.get(row.tenant_id,row.id)?.details;
    const reason = typeof note === 'string' && note.startsWith(prefix) ? note.slice(prefix.length) : '';
    return send(res,200,{status:row.status,reason});
  }
  function pendingRow(tenant,id) {
    const row = db.prepare('SELECT * FROM reg_applications WHERE id=? AND tenant_id=?').get(id,tenant);
    if (!row) fail(404,'Pengajuan tidak ditemukan pada perusahaan ini.');
    if (row.status!=='pending') fail(409,'Pengajuan sudah diproses. Muat ulang antrean.');
    return row;
  }
  function rowSummary(row) {
    return {id:row.id,reference:row.reference,status:row.status,display_name:row.display_name,employee_number:row.employee_number,
            username:row.username,created_at:row.created_at};
  }
  function openPending(row) {return open(row.packet,'reg-pending:'+row.tenant_id+':'+row.reference);}
  function consentOf(tenant, applicationId) {
    return db.prepare(`SELECT c.version,c.text,c.accepted_at FROM reg_consent_receipts c
      JOIN reg_applications r ON r.id=c.application_id WHERE r.tenant_id=? AND r.id=?`)
      .get(tenant,applicationId) || null;
  }
  function assignmentId(tenant, table, value, active=false, required=false) {
    if (value===null || value===undefined || value==='') {
      if (required) fail(400,'Pilih shift dan lokasi aktif.');
      return null;
    }
    if (!Number.isSafeInteger(Number(value)) || Number(value)<=0) fail(400,'Pilihan penempatan tidak valid.');
    const result = db.prepare('SELECT id FROM '+table+' WHERE tenant_id=? AND id=?'+(active?' AND active=1':'')).get(tenant,Number(value));
    if (!result) fail(400,'Pilihan penempatan tidak aktif atau di luar perusahaan.');
    return result.id;
  }
  function closeApplication(row, reviewer, status) {
    const update=db.prepare(`UPDATE reg_applications SET status=?,reviewed_at=?,reviewed_by=?,display_name=NULL,username=NULL,
      employee_number=NULL,identity_hash=NULL,ktp_hash=NULL,password_hash=NULL,packet=NULL WHERE id=? AND tenant_id=? AND status='pending'`)
      .run(status,new Date().toISOString(),reviewer.id,row.id,reviewer.tenant_id);
    if (update.changes!==1) fail(409,'Pengajuan telah diproses.');
  }
  function approve(session,id,body) {
    validateObject(body,['identity_verified','company_unit_id','location_id','shift_id','position_id','department_id','leader_id','break_enabled','employee_number']);
    if (body.identity_verified!==true) fail(400,'Cocokkan wajah serta identitas dengan data kepegawaian sebelum menyetujui.');
    if (!has(body,'company_unit_id')) fail(400,'Pilih perusahaan induk atau perusahaan penempatan.');
    if (has(body,'break_enabled') && typeof body.break_enabled!=='boolean') fail(400,'Pilihan presensi istirahat tidak valid.');
    return transaction(()=>{
      const tenant=session.tenant_id, row=pendingRow(tenant,id);
      const data=openPending(row), {profile,extra}=runForm(data.fields);
      const number=shortString(body.employee_number || row.employee_number,40,'Isi nomor induk karyawan yang sudah diverifikasi.').toUpperCase();
      checkIdentity(tenant,number,row.identity_hash,row.ktp_hash,id);
      if (db.prepare('SELECT 1 FROM users WHERE tenant_id=? AND username=? COLLATE NOCASE').get(tenant,row.username)) {
        fail(409,'Username pengajuan sudah digunakan akun lain. Tolak pengajuan dan minta karyawan mendaftar ulang untuk memperoleh username baru.');
      }
      const unit=assignmentId(tenant,'company_units',body.company_unit_id,true);
      const location=assignmentId(tenant,'locations',body.location_id,true,true);
      const shift=assignmentId(tenant,'shifts',body.shift_id,false,true);
      const department=assignmentId(tenant,'departments',body.department_id);
      const position=assignmentId(tenant,'positions',body.position_id);
      const leader=assignmentId(tenant,'users',body.leader_id,true);
      if(leader && !db.prepare("SELECT 1 FROM users WHERE id=? AND tenant_id=? AND role='leader' AND archived_at IS NULL").get(leader,tenant)) fail(400,'Leader tidak valid.');
      const now = new Date().toISOString();
      const created=db.prepare(`INSERT INTO users(tenant_id,username,password_hash,role,display_name,employee_number,department_id,
        position_id,shift_id,location_id,break_enabled,leader_id,company_unit_id,active) VALUES(?,?,?,'employee',?,?,?,?,?,?,?,?,?,1)`)
        .run(tenant,row.username,row.password_hash,row.display_name,number,department,position,shift,location,body.break_enabled===true?1:0,leader,unit);
      const user=Number(created.lastInsertRowid);
      saveEmployeeProfile(tenant,user,profile);
      const packet=seal({application_id:row.id,extra},'reg-employee:'+tenant+':'+user);
      db.prepare('INSERT INTO reg_employee_dossiers(user_id,tenant_id,identity_hash,ktp_hash,packet) VALUES(?,?,?,?,?)')
        .run(user,tenant,row.identity_hash,row.ktp_hash,packet);
      db.prepare('INSERT INTO face_templates(tenant_id,user_id,enc,iv,tag,enrolled_by,updated_at) VALUES(?,?,?,?,?,?,?)')
        .run(tenant,user,data.face.enc,data.face.iv,data.face.tag,session.id,now);
      closeApplication(row,session,'approved');
      audit(session,'registration.approve','user',user,'Pengajuan '+row.reference+'; wajah dan identitas dikonfirmasi.');
      return {ok:true,status:'approved',id,user_id:user,username:row.username};
    });
  }
  function reject(session,id,body) {
    validateObject(body,['reason']);
    if (body.reason!==undefined && (typeof body.reason!=='string'||body.reason.length>300)) fail(400,'Catatan penolakan maksimal 300 karakter.');
    transaction(()=>{
      const row=pendingRow(session.tenant_id,id);
      const reason=body.reason?.trim() || '';
      const packet=seal({password_hash:row.password_hash,reason},'reg-rejection:'+row.tenant_id+':'+id);
      closeApplication(row,session,'rejected');
      // An admin could already have created an account with this username while the application was pending.
      db.prepare(`INSERT INTO reg_rejection_logins(application_id,tenant_id,username,packet)
        SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM users WHERE tenant_id=? AND username=? COLLATE NOCASE)`)
        .run(id,row.tenant_id,row.username,packet,row.tenant_id,row.username);
      audit(session,'registration.reject','registration',id,'Pengajuan '+row.reference+(reason?' — '+reason:''));
    });
    return {ok:true,status:'rejected',id};
  }
  function loginStatus(code, username, password) {
    if (!password || password.length>128) return null;
    const pending=db.prepare(`SELECT r.password_hash FROM reg_applications r JOIN tenants t ON t.id=r.tenant_id
      WHERE t.code=? AND r.username=? AND r.status='pending'`).get(code,username);
    if (pending) return verifyPass(password,pending.password_hash)
      ? {code:'REGISTRATION_PENDING',error:'Pendaftaran masih menunggu persetujuan Master Admin atau Direktur.'}
      : null;
    const row=db.prepare(`SELECT r.application_id,r.tenant_id,r.packet FROM reg_rejection_logins r
      JOIN tenants t ON t.id=r.tenant_id WHERE t.code=? AND r.username=?`).get(code,username);
    if (!row) return null;
    const saved=open(row.packet,'reg-rejection:'+row.tenant_id+':'+row.application_id);
    if (!verifyPass(password,saved.password_hash)) return null;
    const heading='Pendaftaran ditolak.';
    return {code:'REGISTRATION_REJECTED',reason:saved.reason,
      error:saved.reason ? heading+' Alasan pengelola: '+saved.reason : heading+' Silakan hubungi pengelola untuk informasi lebih lanjut.'};
  }

  async function handle(req,res,p) {
    if (p==='/api/registrations' && req.method==='POST') {await submit(req,res);return true;}
    if (p==='/api/registrations/status' && req.method==='POST') {await receiptStatus(req,res);return true;}
    const detail=/^\/api\/admin\/registrations\/(\d+)(?:\/(approve|reject))?$/.exec(p);
    const dossier=/^\/api\/admin\/users\/(\d+)\/registration$/.exec(p);
    if (p!=='/api/admin/registrations' && !detail && !dossier) return false;
    const actor=masterAuth(req), tenant=actor.tenant_id;
    if (dossier && req.method==='GET') {
      const user=Number(dossier[1]);
      const record=db.prepare(`SELECT d.packet,u.employee_number,u.display_name FROM reg_employee_dossiers d
        JOIN users u ON u.id=d.user_id AND u.tenant_id=d.tenant_id WHERE d.tenant_id=? AND d.user_id=?`).get(tenant,user);
      if (!record) fail(404,'Data registrasi mandiri tidak tersedia.');
      const saved=open(record.packet,'reg-employee:'+tenant+':'+user);
      const extra=saved.extra || saved;
      const consent=saved.application_id ? consentOf(tenant,saved.application_id) : null;
      audit(actor,'registration.dossier.view','user',user,'Buka data DPP.');
      send(res,200,{consent,fields:{...readEmployeeProfile(tenant,user),...extra,full_name:record.display_name,employee_number:record.employee_number}});
    } else if (p==='/api/admin/registrations' && req.method==='GET') {
      const rows=db.prepare("SELECT id,reference,status,display_name,employee_number,username,created_at FROM reg_applications WHERE tenant_id=? AND status='pending' ORDER BY created_at,id").all(tenant);
      send(res,200,{rows});
    } else if (detail && !detail[2] && req.method==='GET') {
      const row=pendingRow(tenant,Number(detail[1])), data=openPending(row);
      audit(actor,'registration.view','registration',row.id,'Tinjau data pendaftaran dan foto.');
      send(res,200,{...rowSummary(row),fields:data.fields,face_preview:data.preview,consent:consentOf(tenant,row.id)});
    } else if (detail && detail[2] && req.method==='POST') {
      const stamp=Date.now();
      const body=await parseBody(req,12_000);
      if (!canCommit(stamp)) fail(423,'Pemeliharaan data sedang berlangsung. Ulangi setelah selesai.');
      const fresh=masterAuth(req);
      if (fresh.id!==actor.id || fresh.tenant_id!==tenant) fail(403,'Sesi berubah. Masuk kembali.');
      send(res,200,detail[2]==='approve'?approve(fresh,Number(detail[1]),body):reject(fresh,Number(detail[1]),body));
    } else {
      fail(405,'Metode tidak tersedia.');
    }
    return true;
  }
  return {handle,loginStatus};
};
