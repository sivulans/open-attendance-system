'use strict';
// Open Attendance Presensi — Ubuntu Server, Node.js dengan SQLite bawaan.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { createBackup, backupStatus, folderSize } = require('./backup.js');
let maintenanceBusy = false;
let lastResetAt = 0;
const pendingMasterImports = new Map();

const PORT = Number(process.env.PORT || 3180);
const FACE_PORT = Number(process.env.OPENATTENDANCE_FACE_PORT || 18765);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname, DATA = path.join(ROOT, 'data'), PUBLIC = path.join(ROOT, 'public');
const TZ_OFFSET_MIN = 8 * 60; // Indonesia Tengah (WITA) — configurable in a later version
for (const file of ['pilot.db', 'employee_profile_key.bin', 'face_key.bin', 'face_service_token']) {
  if (!fs.statSync(path.join(DATA, file), { throwIfNoEntry: false })?.isFile()) {
    throw Error('Data instalasi belum lengkap: ' + file + '. Periksa direktori data dan hasil instalasi.');
  }
}
const db = new DatabaseSync(path.join(DATA, 'pilot.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');

function cols(table) { return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(x => x.name)); }
function addCol(table, name, decl) { if (!cols(table).has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${decl}`); }
function initialize() {
  db.exec(`
CREATE TABLE IF NOT EXISTS tenants(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE,code TEXT NOT NULL UNIQUE,lat REAL NOT NULL,lon REAL NOT NULL,radius INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,username TEXT NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL,display_name TEXT NOT NULL,UNIQUE(tenant_id,username));
CREATE TABLE IF NOT EXISTS attendance(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,user_id INTEGER NOT NULL,kind TEXT NOT NULL,ts TEXT NOT NULL,lat REAL NOT NULL,lon REAL NOT NULL,accuracy REAL NOT NULL,distance REAL NOT NULL,selfie_path TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS departments(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL, UNIQUE(tenant_id,name));
CREATE TABLE IF NOT EXISTS positions(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL, UNIQUE(tenant_id,name));
CREATE TABLE IF NOT EXISTS shifts(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,grace_minutes INTEGER NOT NULL DEFAULT 0, UNIQUE(tenant_id,name));
CREATE TABLE IF NOT EXISTS locations(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL,lat REAL NOT NULL,lon REAL NOT NULL,radius INTEGER NOT NULL,active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS leave_requests(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,user_id INTEGER NOT NULL,category TEXT NOT NULL,start_date TEXT NOT NULL,end_date TEXT NOT NULL,reason TEXT NOT NULL,attachment_path TEXT,attachment_name TEXT,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL,reviewed_at TEXT,reviewer_id INTEGER,review_note TEXT);
CREATE TABLE IF NOT EXISTS audit_logs(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,actor_id INTEGER NOT NULL,action TEXT NOT NULL,target_type TEXT NOT NULL,target_id INTEGER,details TEXT,ts TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS announcements(id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,priority TEXT NOT NULL DEFAULT 'normal',published INTEGER NOT NULL DEFAULT 1,starts_on TEXT NOT NULL,ends_on TEXT,created_by INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_announcements_tenant ON announcements(tenant_id,published,starts_on,ends_on);

CREATE INDEX IF NOT EXISTS idx_att_tenant_ts ON attendance(tenant_id,ts);
CREATE INDEX IF NOT EXISTS idx_leave_tenant_status ON leave_requests(tenant_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_audit_tenant_ts ON audit_logs(tenant_id,ts);
`);
  // V6.1: encrypted 1:1 biometric templates + one-time verification proofs.
  db.exec(`CREATE TABLE IF NOT EXISTS face_templates(
    tenant_id INTEGER NOT NULL,user_id INTEGER NOT NULL,enc TEXT NOT NULL,iv TEXT NOT NULL,tag TEXT NOT NULL,
    enrolled_by INTEGER NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(tenant_id,user_id));
    CREATE TABLE IF NOT EXISTS face_challenges(token_hash TEXT PRIMARY KEY,tenant_id INTEGER NOT NULL,user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS face_proofs(token_hash TEXT PRIMARY KEY,tenant_id INTEGER NOT NULL,user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,selfie_sha TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_face_proofs_user ON face_proofs(tenant_id,user_id,expires);
  `);
  // v7.8.3: account roles (NOT job titles); only one Master Admin administers them.
  db.exec(`CREATE TABLE IF NOT EXISTS account_roles(
    tenant_id INTEGER NOT NULL,code TEXT NOT NULL,label TEXT NOT NULL,
    access_level TEXT NOT NULL CHECK(access_level IN ('admin','leader','gm','employee')),
    protected INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(tenant_id,code), UNIQUE(tenant_id,label COLLATE NOCASE)
  ); CREATE TABLE IF NOT EXISTS account_role_setup(
    tenant_id INTEGER PRIMARY KEY,master_admin_id INTEGER NOT NULL,created_at TEXT NOT NULL
  );`);
  // Personal/HR profile encrypted independently from attendance and basic employee roster.
  db.exec(`CREATE TABLE IF NOT EXISTS employee_profiles (
    tenant_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    ciphertext TEXT NOT NULL, iv TEXT NOT NULL, tag TEXT NOT NULL,
    updated_at TEXT NOT NULL, PRIMARY KEY(tenant_id,user_id));`);
  // v7.4: perusahaan kontrak kerja adalah referensi HR di dalam satu Master Admin.
  db.exec(`CREATE TABLE IF NOT EXISTS contract_companies(
    id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL,
    UNIQUE(tenant_id,name)
  ); CREATE INDEX IF NOT EXISTS idx_contract_companies_tenant ON contract_companies(tenant_id);`);
  addCol('users', 'employee_number', 'TEXT');
  addCol('users', 'department_id', 'INTEGER');
  addCol('users', 'position_id', 'INTEGER');
  addCol('users', 'shift_id', 'INTEGER');
  addCol('users', 'location_id', 'INTEGER');
  addCol('users', 'active', 'INTEGER NOT NULL DEFAULT 1');
  addCol('users', 'archived_at', 'TEXT');
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_one_direktur_per_tenant ON users(tenant_id) WHERE role='direktur'");
  addCol('users', 'break_enabled', 'INTEGER NOT NULL DEFAULT 0');
  // V6 beta: hierarchy, mandatory announcement reads, covering worker, off-site duty.
  addCol('users','leader_id','INTEGER');
  addCol('users','company_unit_id','INTEGER');
  db.exec(`CREATE TABLE IF NOT EXISTS company_units(
    id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL,
    UNIQUE(tenant_id,name)
  ); CREATE INDEX IF NOT EXISTS idx_company_units_tenant ON company_units(tenant_id,active);`);
  addCol('leave_requests','replacement_user_id','INTEGER');
  addCol('leave_requests','document_number','TEXT');
  addCol('attendance','remote_dlk','INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS announcement_reads(
    tenant_id INTEGER NOT NULL, announcement_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL, read_at TEXT NOT NULL,
    PRIMARY KEY(tenant_id,announcement_id,user_id)
  );`);

  addCol('attendance', 'location_id', 'INTEGER');
  addCol('attendance', 'late_minutes', 'INTEGER NOT NULL DEFAULT 0');
  addCol('attendance', 'legacy_duplicate', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE TABLE IF NOT EXISTS attendance_days(tenant_id INTEGER NOT NULL,user_id INTEGER NOT NULL,work_date TEXT NOT NULL,checkin_id INTEGER,checkout_id INTEGER,PRIMARY KEY(tenant_id,user_id,work_date)); CREATE TABLE IF NOT EXISTS schema_migrations(key TEXT PRIMARY KEY,applied_at TEXT NOT NULL);`);
  addCol('attendance_days','break_start_id','INTEGER');
  addCol('attendance_days','break_end_id','INTEGER');
  // v7.9.3: schedule of return from break is optional, and must be explicitly configured by Admin.
  addCol('shifts','break_start_time','TEXT');
  addCol('shifts','break_end_time','TEXT');
  // Snapshot actual late minutes and deadline for each break return, never recalculate old records after shift edits.
  addCol('attendance','break_late_minutes','INTEGER NOT NULL DEFAULT 0');
  addCol('attendance','break_deadline','TEXT');
  // V5: seed a regular 08:00–17:00 WITA shift for every company; keep existing assignments.
  for (const tenant of db.prepare('SELECT id FROM tenants').all()) {
    let regular=db.prepare('SELECT id FROM shifts WHERE tenant_id=? AND name=?').get(tenant.id,'Reguler');
    if(!regular){
      const id=Number(db.prepare('INSERT INTO shifts(tenant_id,name,start_time,end_time,grace_minutes) VALUES(?,?,?,?,?)').run(tenant.id,'Reguler','08:00','17:00',0).lastInsertRowid);
      regular={id};
    }
    db.prepare("UPDATE users SET shift_id=? WHERE tenant_id=? AND shift_id IS NULL AND role='employee'").run(regular.id,tenant.id);
  }
  for (const tenant of db.prepare('SELECT * FROM tenants').all()) {
    const hasLocation = db.prepare('SELECT id FROM locations WHERE tenant_id=? LIMIT 1').get(tenant.id);
    if (!hasLocation) {
      const locationId = Number(db.prepare('INSERT INTO locations(tenant_id,name,lat,lon,radius) VALUES(?,?,?,?,?)').run(tenant.id, 'Kantor Utama', tenant.lat, tenant.lon, tenant.radius).lastInsertRowid);
      db.prepare('UPDATE users SET location_id=? WHERE tenant_id=? AND location_id IS NULL').run(locationId, tenant.id);
    }
  }
}
// Initialize account-role catalog ONCE per existing company. Deleted optional roles
// must NOT come back on every server restart.
function initializeAccountRoles(){
 const defaults=[['admin','Master Admin','admin',1],['direktur','DIREKTUR','admin',1],['employee','Karyawan','employee',1],
  ['leader','Leader','leader',0],['gm','GM','gm',0],['kepala_gudang','Kepala Gudang','employee',0]];
 for(const t of db.prepare('SELECT id FROM tenants').all()){
  // The protected Director role must also be seeded for existing installations.
  const conflict=db.prepare("SELECT code,label,access_level FROM account_roles WHERE tenant_id=? AND (code='direktur' OR label='DIREKTUR' COLLATE NOCASE)").all(t.id);
  if(conflict.some(r=>r.code!=='direktur'||r.access_level!=='admin'))throw Error('Role DIREKTUR bentrok dengan role lama. Periksa account_roles sebelum update.');
  db.prepare("INSERT OR IGNORE INTO account_roles(tenant_id,code,label,access_level,protected) VALUES(?,'direktur','DIREKTUR','admin',1)").run(t.id);
  db.prepare("UPDATE account_roles SET label='DIREKTUR',access_level='admin',protected=1 WHERE tenant_id=? AND code='direktur'").run(t.id);
  if(db.prepare('SELECT tenant_id FROM account_role_setup WHERE tenant_id=?').get(t.id))continue;
  const master=db.prepare("SELECT id FROM users WHERE tenant_id=? AND role='admin' ORDER BY CASE WHEN username='admin' THEN 0 ELSE 1 END,id LIMIT 1").get(t.id);
  if(!master)continue;
  db.exec('BEGIN IMMEDIATE');
  try{
   const insert=db.prepare('INSERT OR IGNORE INTO account_roles(tenant_id,code,label,access_level,protected) VALUES(?,?,?,?,?)');
   for(const r of defaults)insert.run(t.id,...r);
   db.prepare('INSERT INTO account_role_setup(tenant_id,master_admin_id,created_at) VALUES(?,?,?)').run(t.id,master.id,new Date().toISOString());
   db.exec('COMMIT');
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
 }
}
function accountRole(tenant,code){return db.prepare('SELECT code,label,access_level,protected FROM account_roles WHERE tenant_id=? AND code=?').get(tenant,code);}
function staffRole(tenant,code){return accountRole(tenant,code)?.access_level==='employee';}
function isFullAdmin(s){return s?.role==='admin'||s?.role==='direktur';}
function isMasterOwner(s){return !!s&&!!db.prepare('SELECT master_admin_id FROM account_role_setup WHERE tenant_id=? AND master_admin_id=?').get(s.tenant_id,s.id);}
// Both Master Admin and the one Director administer all operational modules, including roles and HR exports.
function masterAuth(req){const s=auth(req,'admin');if(s.role!=='direktur'&&!isMasterOwner(s))fail(403,'Hanya Master Admin utama atau DIREKTUR yang dapat mengelola role dan ekspor HR');return s;}
// V4: derive ONE canonical Check In and Check Out per employee per local WITA day.
// Historical extra records remain in the database for audit purposes.
function migrateAttendanceDays(){
 if(db.prepare("SELECT key FROM schema_migrations WHERE key='v4_attendance_days'").get())return;
 let extra=0;db.exec('BEGIN IMMEDIATE');
 try{
  const days=db.prepare("SELECT DISTINCT tenant_id,user_id,date(ts,'+8 hours') AS work_date FROM attendance WHERE date(ts,'+8 hours') IS NOT NULL").all();
  const get=db.prepare("SELECT id,kind,ts FROM attendance WHERE tenant_id=? AND user_id=? AND date(ts,'+8 hours')=? ORDER BY ts,id");
  const ins=db.prepare('INSERT OR IGNORE INTO attendance_days(tenant_id,user_id,work_date,checkin_id,checkout_id) VALUES(?,?,?,?,?)');
  const mark=db.prepare('UPDATE attendance SET legacy_duplicate=1 WHERE id=?');
  for(const d of days){
   const rows=get.all(d.tenant_id,d.user_id,d.work_date);
   const firstIn=rows.find(r=>r.kind==='in');
   const firstOut=firstIn?rows.find(r=>r.kind==='out'&&r.ts>=firstIn.ts):null;
   ins.run(d.tenant_id,d.user_id,d.work_date,firstIn?.id||null,firstOut?.id||null);
   for(const r of rows){if(r.id!==firstIn?.id&&r.id!==firstOut?.id){mark.run(r.id);extra++;}}
  }
  db.prepare('INSERT INTO schema_migrations(key,applied_at) VALUES(?,?)').run('v4_attendance_days',new Date().toISOString());
  db.exec('COMMIT');
  console.log(`Migrasi V4 selesai: ${days.length} hari presensi, ${extra} catatan lama ditandai sebagai duplikat/anomali; tidak ada data yang dihapus.`);
 }catch(e){db.exec('ROLLBACK');throw e;}
}
// v7.9.1: canonical username derived from display name, uniquely scoped per tenant.
function slugEmployeeName(name){
 const slug=String(name||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  .replace(/[^a-z0-9]+/g,'.').replace(/^\.+|\.+$/g,'').slice(0,36).replace(/\.+$/g,'');
 return slug.length>=3?slug:'karyawan';
}
function uniqueEmployeeUsername(tenant,display){
 const base=slugEmployeeName(display);
 const exists=db.prepare('SELECT id FROM users WHERE tenant_id=? AND username=? COLLATE NOCASE');
 if(!exists.get(tenant,base))return base;
 for(let n=2;n<10000;n++){
  const tail='.'+n, candidate=base.slice(0,40-tail.length)+tail;
  if(!exists.get(tenant,candidate))return candidate;
 }
 fail(409,'Terlalu banyak username serupa. Atur username secara manual.');
}
function hashPass(p, salt=crypto.randomBytes(16).toString('hex')) { return `${salt}:${crypto.scryptSync(p,salt,64).toString('hex')}`; }
function verifyPass(p, stored) { try { const [salt,hex]=stored.split(':'); const a=crypto.scryptSync(p,salt,64),b=Buffer.from(hex,'hex'); return a.length===b.length&&crypto.timingSafeEqual(a,b); } catch { return false; } }
initialize();
migrateAttendanceDays();
if (!db.prepare('SELECT 1 FROM tenants LIMIT 1').get()) {
  throw Error('Database sumber belum memuat konfigurasi perusahaan.');
}

initializeAccountRoles();


// Face verification: fail closed if the local face service is offline or models absent.
// The random encryption key is stored in data/face_key.bin and MUST accompany database backup.
const FACE_KEY_PATH=path.join(DATA,'face_key.bin');
const FACE_SERVICE_TOKEN_PATH=path.join(DATA,'face_service_token');
if(!fs.existsSync(FACE_KEY_PATH)){
 if(db.prepare('SELECT COUNT(*) n FROM face_templates').get().n>0 ||
    (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reg_applications'").get() &&
     db.prepare("SELECT 1 FROM reg_applications WHERE packet IS NOT NULL LIMIT 1").get()))throw Error('KUNCI FACE HILANG: tidak boleh membuat key baru saat template masih ada. Pulihkan key dari backup.');
 fs.writeFileSync(FACE_KEY_PATH,crypto.randomBytes(32),{flag:'wx',mode:0o600});
}
if(!fs.existsSync(FACE_SERVICE_TOKEN_PATH))fs.writeFileSync(FACE_SERVICE_TOKEN_PATH,crypto.randomBytes(32).toString('hex'),{flag:'wx',mode:0o600});
const faceKey=fs.readFileSync(FACE_KEY_PATH);
if(faceKey.length!==32)throw Error('face_key.bin tidak valid, harus 32 byte.');
const faceServiceToken=fs.readFileSync(FACE_SERVICE_TOKEN_PATH,'utf8').trim();
function encryptFace(vector){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',faceKey,iv),bytes=Buffer.from(JSON.stringify(vector));
 const out=Buffer.concat([cipher.update(bytes),cipher.final()]);return {enc:out.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64')};}
function decryptFace(row){const dec=crypto.createDecipheriv('aes-256-gcm',faceKey,Buffer.from(row.iv,'base64'));dec.setAuthTag(Buffer.from(row.tag,'base64'));
 return JSON.parse(Buffer.concat([dec.update(Buffer.from(row.enc,'base64')),dec.final()]).toString('utf8'));}
function faceScore(a,b){if(!Array.isArray(a)||!Array.isArray(b)||a.length!==128||b.length!==128)return -1;
 let dot=0,na=0,nb=0;for(let i=0;i<a.length;i++){if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))return -1;dot+=a[i]*b[i];na+=a[i]**2;nb+=b[i]**2;}
 return dot/Math.sqrt(Math.max(1e-10,na*nb));}
async function faceCall(endpoint,data){let resp,out;try{resp=await fetch('http://127.0.0.1:'+FACE_PORT+endpoint,{method:data?'POST':'GET',headers:{'X-Face-Key':faceServiceToken,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(40000)});out=await resp.json();}catch(e){fail(503,'Face Service belum aktif. Periksa layanan pengenalan wajah dan kedua modelnya.');}
 if(!resp.ok)fail(resp.status===422?422:503,out?.error||'Face service gagal.');return out;}
function faceFrames(frames,n){if(!Array.isArray(frames)||frames.length!==n)fail(400,`Harus mengirim ${n} frame wajah.`);
 for(const im of frames){if(typeof im!=='string'||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(im)||im.length>610000||im.length<2500)fail(400,'Frame wajah harus JPG yang valid.');}
 return frames;}
function hashToken(v){return crypto.createHash('sha256').update(v).digest('hex');}
async function faceReady(){
 try{
  const health=await faceCall('/health');
  return health?.ready===true && health?.expected_frames===3 && health?.challenge==='passive-frontal-pilot-no-pad';
 }catch{return false;}
}
async function assertAutoFaceService(){
 const health=await faceCall('/health');
 if(health?.ready!==true || health?.expected_frames!==3 || health?.challenge!=='passive-frontal-pilot-no-pad'){
  fail(503,'Face Service versi lama terdeteksi (masih meminta 9 frame). Perbarui layanan pengenalan wajah dengan versi paket saat ini.');
 }
 return health;
}
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};
const HEADERS={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',...HEADERS});res.end(JSON.stringify(data));}
function fail(status,message){const e=new Error(message);e.status=status;throw e;}
function parseBody(req, limit = 5_500_000) { return new Promise((resolve,reject)=>{let n=0;const chunks=[];let ended=false;
  req.on('data',c=>{ n+=c.length; if(n>limit){ if(!ended){ended=true;reject(Object.assign(new Error('Data terlalu besar (maks. 5 MB)'),{status:413}));req.resume();} } else if(!ended)chunks.push(c); });
  req.on('end',()=>{if(ended)return;try{const b=Buffer.concat(chunks).toString('utf8');resolve(JSON.parse(b||'{}'));}catch{reject(Object.assign(new Error('Format JSON tidak valid'),{status:400}));}});
  req.on('error',reject);
 }); }
function text(v,max=180){return String(v??'').trim().slice(0,max);}
function positiveInt(v){return Number.isInteger(Number(v))&&Number(v)>0?Number(v):null;}
function todayLocal(date=new Date()){return new Date(date.getTime()+TZ_OFFSET_MIN*60000).toISOString().slice(0,10);}
function clockLocal(date=new Date()){return new Date(date.getTime()+TZ_OFFSET_MIN*60000).toISOString().slice(11,16);}
function fmtWitaClock(iso){return clockLocal(new Date(iso));}
function cookieToken(req){const p=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('pilot_session='));return p?p.substring('pilot_session='.length):'';}
function session(req){const token=cookieToken(req);if(!/^[0-9a-f]{64}$/.test(token))return null;const h=crypto.createHash('sha256').update(token).digest('hex');return db.prepare(`SELECT u.id,u.tenant_id,u.role,u.display_name,u.username,u.employee_number,u.department_id,u.position_id,u.shift_id,u.location_id,u.active,u.break_enabled,u.leader_id,
 t.name AS tenant_name,t.code AS tenant_code
 FROM sessions s JOIN users u ON s.user_id=u.id JOIN tenants t ON t.id=u.tenant_id
 WHERE s.token_hash=? AND s.expires>? AND u.active=1 AND u.archived_at IS NULL`).get(h,Date.now())||null;}
function auth(req,role){const s=session(req);if(!s)fail(401,'Silakan login kembali');if(role&&!(role==='employee'?staffRole(s.tenant_id,s.role):role==='admin'?isFullAdmin(s):s.role===role))fail(403,'Anda tidak memiliki hak akses');return s;}
function audit(s,action,target_type,target_id=null,details=''){db.prepare('INSERT INTO audit_logs(tenant_id,actor_id,action,target_type,target_id,details,ts) VALUES(?,?,?,?,?,?,?)').run(s.tenant_id,s.id,action,target_type,target_id,details,new Date().toISOString());}
function dist(a,b,c,d){const R=6371000,rad=x=>x*Math.PI/180,dl=rad(c-a),dn=rad(d-b),q=Math.sin(dl/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(dn/2)**2;return 2*R*Math.atan2(Math.sqrt(q),Math.sqrt(1-q));}
function dateOK(v){return /^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;}
function timeOK(v){return /^([01]\d|2[0-3]):[0-5]\d$/.test(v);}
function clockMinutes(v){return Number(v.slice(0,2))*60+Number(v.slice(3,5));}
function breakTimesFromInput(b){
 const start=String(b.break_start_time||'').trim(),end=String(b.break_end_time||'').trim();
 if(!start&&!end)return {start:null,end:null};
 if(!timeOK(start)||!timeOK(end)||clockMinutes(start)>=clockMinutes(end))fail(400,'Isi jam mulai dan batas kembali istirahat yang valid (hari yang sama).');
 return {start,end};
}
function validatedId(tenant,table,id){if(!id)return null;const r=db.prepare(`SELECT id FROM ${table} WHERE id=? AND tenant_id=?`).get(id,tenant);if(!r)fail(400,'Pilihan tidak valid untuk perusahaan ini');return id;}
function getFilePayload(base64, allowed=['image/jpeg','image/png','image/webp','application/pdf'], limit=2_500_000){
 const m=/^data:([a-z0-9/+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(base64||''));
 if(!m||!allowed.includes(m[1]))fail(400,'Format file tidak didukung (JPG, PNG, WEBP, PDF)');
 if(m[2].length>Math.ceil(limit*4/3)+100)fail(413,'Lampiran terlalu besar');
 const buf=Buffer.from(m[2],'base64');if(buf.length<50||buf.length>limit)fail(400,'Ukuran file tidak valid');
 const type=m[1];
 const valid=type==='image/jpeg'?buf[0]===0xff&&buf[1]===0xd8&&buf[2]===0xff:
 type==='image/png'?buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):
 type==='image/webp'?buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WEBP':
 buf.toString('ascii',0,5)==='%PDF-';
 if(!valid)fail(400,'Isi file tidak cocok dengan formatnya');
 const ext=type==='image/jpeg'?'jpg':type==='image/png'?'png':type==='image/webp'?'webp':'pdf';return {buf,type,ext};
}
function saveFile(tenant,kind,payload){const folder=path.join(DATA,kind,String(tenant));fs.mkdirSync(folder,{recursive:true});const name=crypto.randomUUID()+'.'+payload.ext;const dest=path.join(folder,name);fs.writeFileSync(dest,payload.buf,{flag:'wx'});return path.relative(DATA,dest).replace(/\\/g,'/');}
function serveStored(res,rel,downloadName){const full=path.resolve(DATA,rel||'');const prefix=path.resolve(DATA)+path.sep;
 if(!rel||!full.startsWith(prefix)||!fs.existsSync(full))fail(404,'File tidak ditemukan');
 const ext=path.extname(full).toLowerCase(),mt=({'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.pdf':'application/pdf'})[ext];if(!mt)fail(415,'Format file tidak diizinkan');
 const safe=text(downloadName||path.basename(full),100).replace(/["\\\r\n]/g,'_');
 res.writeHead(200,{'Content-Type':mt,'Content-Disposition':`inline; filename="${safe.replace(/[^a-zA-Z0-9._-]/g,'_')}"`,...HEADERS});fs.createReadStream(full).pipe(res);
}
function jsonRows(q,...params){return db.prepare(q).all(...params);}
function activeAnnouncements(tenant){const d=todayLocal();return db.prepare(`SELECT id,title,body,priority,created_at,updated_at FROM announcements WHERE tenant_id=? AND published=1 AND starts_on<=? AND (ends_on IS NULL OR ends_on>=?) ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END,created_at DESC`).all(tenant,d,d);}
function unreadAnnouncements(s){if(!staffRole(s.tenant_id,s.role))return [];const all=activeAnnouncements(s.tenant_id);const seen=new Set(db.prepare('SELECT announcement_id FROM announcement_reads WHERE tenant_id=? AND user_id=?').all(s.tenant_id,s.id).map(r=>r.announcement_id));return all.filter(x=>!seen.has(x.id));}
function approver(req){const s=auth(req);if(!['admin','direktur','leader','gm'].includes(s.role))fail(403,'Hanya Master Admin, DIREKTUR, Leader atau GM yang dapat menyetujui pengajuan');return s;}
function teamCondition(s){return s.role==='leader'?' AND u.leader_id=?':'';}

// v6.8: personal employee data — HR/admin only, encrypted with a dedicated key.
const PROFILE_FIELDS = {
  hire_date:32, employment_status:40, phone:30, birth_place:100, birth_date:32,
  gender:25, religion:50, education:120, address_ktp:800, address_current:800,
  company_placement:140, contract_company:140, previous_employers:500, previous_positions:500,
  tax_id:32, bank_name:100, bank_account:60, bpjs_employment:50,
  bpjs_health:50, family_card_number:32, contract_start:32, contract_end:32, contract_duration:16
};
const PROFILE_KEY_FILE=path.join(DATA,'employee_profile_key.bin');
let profileKey=null;
function getProfileKey(){
  if(profileKey)return profileKey;
  if(fs.existsSync(PROFILE_KEY_FILE)){
    const buf=fs.readFileSync(PROFILE_KEY_FILE);
    if(buf.length!==32)throw new Error('Kunci profil karyawan tidak valid.');
    profileKey=buf;return buf;
  }
  // Never create a replacement key if existing HR profiles depend on a lost key.
  // Doing so would make historic encrypted profiles unreadable.
  if(db.prepare('SELECT 1 FROM employee_profiles LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM reg_applications WHERE packet IS NOT NULL LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM reg_employee_dossiers LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM reg_rejection_logins LIMIT 1').get())
    throw new Error('KUNCI PROFIL HR HILANG: pulihkan data/employee_profile_key.bin dari backup; jangan membuat kunci baru.');
  const buf=crypto.randomBytes(32);
  fs.writeFileSync(PROFILE_KEY_FILE,buf,{flag:'wx',mode:0o600});
  profileKey=buf;return buf;
}
function checkedProfile(input){
  if(!input || typeof input!=='object'||Array.isArray(input))fail(400,'Format data pribadi tidak valid');
  const result={};
  for(const [k,max] of Object.entries(PROFILE_FIELDS)){
    const v=input[k]; if(v===undefined||v===null){result[k]='';continue;}
    if(typeof v!=='string'||v.length>max)fail(400,'Nilai field '+k+' tidak valid atau terlalu panjang');
    result[k]=v.trim();
  }
  if(result.employment_status==='OUTSOURCING'||result.employment_status==='OS')result.employment_status='OOS';
  if(result.employment_status&&!['TETAP','OOS','KONTRAK'].includes(result.employment_status))fail(400,'Status karyawan harus TETAP, OUTSOURCING, atau KONTRAK');
  if(result.contract_duration && (!/^\d{1,3}$/.test(result.contract_duration) || Number(result.contract_duration)<1 || Number(result.contract_duration)>120))fail(400,'Lama kontrak harus 1–120 bulan');
  for(const key of ['hire_date','birth_date','contract_start','contract_end']){
    const v=result[key];
    if(v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))fail(400,'Gunakan tanggal YYYY-MM-DD untuk '+key);
    if(v&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)fail(400,'Tanggal tidak sah untuk '+key);
  }
  if(result.contract_start&&result.contract_end&&result.contract_end<result.contract_start)fail(400,'Tanggal akhir kontrak tidak boleh sebelum tanggal mulai');
  return result;
}
function saveEmployeeProfile(tenant,user,details){
  const profile=checkedProfile(details);const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',getProfileKey(),iv);
  cipher.setAAD(Buffer.from(`${tenant}:${user}`));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(profile),'utf8'),cipher.final()]);
  db.prepare(`INSERT INTO employee_profiles(tenant_id,user_id,ciphertext,iv,tag,updated_at)
   VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,user_id) DO UPDATE SET
   ciphertext=excluded.ciphertext,iv=excluded.iv,tag=excluded.tag,updated_at=excluded.updated_at`)
   .run(tenant,user,encrypted.toString('base64'),iv.toString('base64'),cipher.getAuthTag().toString('base64'),new Date().toISOString());
}
function readEmployeeProfile(tenant,user){
  const row=db.prepare('SELECT ciphertext,iv,tag FROM employee_profiles WHERE tenant_id=? AND user_id=?').get(tenant,user);
  if(!row)return Object.fromEntries(Object.keys(PROFILE_FIELDS).map(k=>[k,'']));
  const decipher=crypto.createDecipheriv('aes-256-gcm',getProfileKey(),Buffer.from(row.iv,'base64'));
  decipher.setAAD(Buffer.from(`${tenant}:${user}`));decipher.setAuthTag(Buffer.from(row.tag,'base64'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(row.ciphertext,'base64')),decipher.final()]).toString('utf8'));
}

const publicUser=`SELECT u.id,u.username,u.display_name,u.employee_number,u.role,u.active,u.archived_at,
 d.name department,p.name position,sh.name shift,sh.start_time,sh.end_time,l.name location,
 u.department_id,u.position_id,u.shift_id,u.location_id,u.break_enabled,u.leader_id,u.company_unit_id, COALESCE(cu.name,'') company_unit_name, COALESCE(ld.display_name,'') leader_name
 FROM users u LEFT JOIN departments d ON d.id=u.department_id AND d.tenant_id=u.tenant_id
 LEFT JOIN positions p ON p.id=u.position_id AND p.tenant_id=u.tenant_id
 LEFT JOIN shifts sh ON sh.id=u.shift_id AND sh.tenant_id=u.tenant_id
 LEFT JOIN locations l ON l.id=u.location_id AND l.tenant_id=u.tenant_id
 LEFT JOIN users ld ON ld.id=u.leader_id AND ld.tenant_id=u.tenant_id
 LEFT JOIN company_units cu ON cu.id=u.company_unit_id AND cu.tenant_id=u.tenant_id`;
const leaveSelect=`SELECT lr.id,lr.user_id,lr.category,lr.start_date,lr.end_date,lr.reason,lr.attachment_name,lr.status,lr.created_at,lr.reviewed_at,lr.review_note,lr.replacement_user_id,lr.document_number,
 u.display_name, u.employee_number, COALESCE(rv.display_name,'') reviewer_name,COALESCE(rep.display_name,'') replacement_name
 FROM leave_requests lr JOIN users u ON lr.user_id=u.id AND lr.tenant_id=u.tenant_id
 LEFT JOIN users rv ON lr.reviewer_id=rv.id AND rv.tenant_id=lr.tenant_id
 LEFT JOIN users rep ON lr.replacement_user_id=rep.id AND rep.tenant_id=lr.tenant_id`;
const attSelect=`SELECT a.id,a.kind,a.ts,a.distance,a.accuracy,a.late_minutes,a.break_late_minutes,a.break_deadline,a.legacy_duplicate,a.location_id,u.display_name,u.employee_number,
 COALESCE(l.name,'Kantor Utama') location_name, a.user_id
 FROM attendance a JOIN users u ON a.user_id=u.id AND a.tenant_id=u.tenant_id
 LEFT JOIN locations l ON l.id=a.location_id AND l.tenant_id=a.tenant_id`;
// v7.8.8: preserve employee identifiers (including leading zeroes and >15 digits) when CSV is opened directly in Excel.
// Only simple, strictly validated identifiers use an Excel text-literal formula; arbitrary input never becomes a formula.
function csvCell(v,excelText=false){
 let s=String(v??'');
 if(excelText&&/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,79}$/.test(s)){
  const literal='="'+s+'"';
  return '"'+literal.replace(/"/g,'""')+'"';
 }
 if(/^[\s]*[=+@\-]/.test(s))s='\t'+s;
 return '"'+s.replace(/"/g,'""')+'"';
}
function csvReply(res,filename,rows,{textColumns=[]}={}){
 const textIds=new Set(textColumns);
 const content='\uFEFFsep=;\r\n'+rows.map((row,i)=>row.map((v,col)=>csvCell(v,i>0&&textIds.has(col))).join(';')).join('\r\n');
 res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${filename}"`,...HEADERS});res.end(content);
}
// Konversi timestamp ISO (UTC) dari database ke WITA (UTC+08:00) untuk ekspor CSV.
// Gunakan UTC getters setelah menambah offset agar tidak bergantung zona waktu Windows.
function reportWitaParts(value){
 if(!value)return ['',''];
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return ['',''];
 const wita=new Date(date.getTime()+8*60*60*1000);
 const p=n=>String(n).padStart(2,'0');
 return [
  `${p(wita.getUTCDate())}/${p(wita.getUTCMonth()+1)}/${wita.getUTCFullYear()}`,
  `${p(wita.getUTCHours())}:${p(wita.getUTCMinutes())}:${p(wita.getUTCSeconds())}`
 ];
}

// Reports only: historical impossible late_minutes remain in SQLite for audit.
// Recompute an estimated figure using the user's CURRENT shift and label it for HR review.
// Never silently overwrite historical shift/attendance evidence.
function reportLateMinutes(checkin,employee){
 if(!checkin)return {minutes:'',note:'',original:''};
 const original=Number(checkin.late_minutes);
 if(Number.isSafeInteger(original)&&original>=0&&original<1440)
  return {minutes:original,note:'',original:''};
 const raw=String(checkin.late_minutes??'');
 const shift=String(employee.shift_start||'');
 const time=reportWitaParts(checkin.ts)[1];
 const okClock=/^([01]\d|2[0-3]):[0-5]\d$/.test(shift);
 let estimate='';
 if(okClock&&/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)){
  const [hour,minute]=time.split(':').map(Number);
  const [startH,startM]=shift.split(':').map(Number);
  const grace=Math.max(0,Number(employee.shift_grace)||0);
  estimate=Math.max(0,hour*60+minute-startH*60-startM-grace);
 }
 return {minutes:estimate,original:raw,
  note:'PERLU VERIFIKASI HR: nilai keterlambatan tersimpan '+raw+
   ' menit tidak masuk akal; '+(estimate===''?'jadwal shift tidak tersedia':'perkiraan '+estimate+' menit dihitung dari shift saat ini ('+shift+')')+
   '. Database tidak diubah.'};
}

const loginAttempts=new Map();
// Separate rate limits for current-password verification, per authenticated account.
const passwordAttempts=new Map();
function passwordPolicy(value){
 if(typeof value!=='string'||value.length<12||value.length>128||!/[A-Za-z]/.test(value)||!/[0-9]/.test(value))
  fail(400,'Password baru harus 12–128 karakter, dengan huruf dan angka.');
 return value;
}
function preventPasswordGuess(userId,oldPass,storedHash){
 const key=String(userId),now=Date.now(),entry=passwordAttempts.get(key)||{count:0,blockedUntil:0};
 if(entry.blockedUntil>now)fail(429,'Terlalu banyak percobaan. Coba lagi setelah 15 menit.');
 if(!verifyPass(oldPass,storedHash)){
  const count=entry.count+1;
  passwordAttempts.set(key,{count:count>=5?0:count,blockedUntil:count>=5?now+15*60*1000:0});
  fail(403,'Password lama tidak sesuai.');
 }
 passwordAttempts.delete(key);
}

function csrf(req){if(['POST','PATCH','PUT','DELETE'].includes(req.method)){const origin=req.headers.origin;if(origin){let o;try{o=new URL(origin);}catch{fail(403,'Origin tidak valid');}const hosts=[req.headers.host,req.headers['x-forwarded-host']].filter(Boolean);if(!hosts.includes(o.host))fail(403,'Akses lintas situs ditolak');}
 const ct=(req.headers['content-type']||'');if(req.url.startsWith('/api/')&&!ct.toLowerCase().includes('application/json'))fail(415,'Gunakan application/json');}}

const registrationRoutes = require('./registration-server.cjs')({
  db, fail, send, parseBody, masterAuth, audit, slugEmployeeName, passwordPolicy, hashPass, verifyPass,
  checkedProfile, saveEmployeeProfile, readEmployeeProfile, getProfileKey, encryptFace,
  faceFrames, assertAutoFaceService, faceCall,
  canCommit: started => !maintenanceBusy && lastResetAt < started
});

const server=http.createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');const p=url.pathname;
 if(maintenanceBusy && req.method!=='GET')fail(423,'Pemeliharaan data sedang berjalan, coba lagi sesaat.');
 if(p.startsWith('/api/'))csrf(req);
 if(await registrationRoutes.handle(req,res,p))return;
 // Master Excel import preview is never committed automatically.
 if(req.method==='POST'&&p==='/api/admin/master-import/preview'){
  const s=auth(req,'admin');
  const b=await parseBody(req,12_000_000);
  if(typeof b.base64!=='string'||b.base64.length>11_000_000)fail(413,'File XLSX terlalu besar. Maksimum 8 MB.');
  let buf;try{buf=Buffer.from(b.base64,'base64');}catch{fail(400,'File XLSX tidak valid');}
  if(buf.length>8_000_000||buf.subarray(0,2).toString()!=='PK')fail(400,'Hanya workbook XLSX maksimal 8 MB.');
  let obj;try{
    const result=execFileSync(process.env.OPENATTENDANCE_PYTHON_BIN||(process.platform==='win32'?'py':'python3'),[...(process.platform==='win32'&&!process.env.OPENATTENDANCE_PYTHON_BIN?['-3.11']:[]),path.join(ROOT,'parse_master_xlsx.py')],{input:buf,maxBuffer:4_000_000,timeout:45000,windowsHide:true});
    obj=JSON.parse(result.toString('utf8'));
  }catch(e){fail(400,'Excel gagal dibaca: '+String(e.stderr?.toString('utf8')||e.message).slice(0,200));}
  const existing = new Set(db.prepare('SELECT username FROM users WHERE tenant_id=?').all(s.tenant_id).map(x=>x.username));
  const rows=obj.rows.map(r=>({...r,action:r.departed?'skip_exit':r.review_required?'review':existing.has(r.username)?'skip_existing':'new'}));
  const summary={total:rows.length,ready:rows.filter(x=>x.action==='new').length,already_exists:rows.filter(x=>x.action==='skip_existing').length,departed:rows.filter(x=>x.action==='skip_exit').length,review:rows.filter(x=>x.action==='review').length};
  for (const [k,v] of pendingMasterImports)if(v.expires<Date.now())pendingMasterImports.delete(k);
  if(pendingMasterImports.size>5)pendingMasterImports.clear();
  const token=crypto.randomBytes(20).toString('hex');pendingMasterImports.set(token,{tenant_id:s.tenant_id,admin_id:s.id,expires:Date.now()+10*60*1000,rows});
  return send(res,200,{token,summary,warnings:obj.warnings.slice(0,60),departments:obj.departments,depos:obj.depos,rows:rows.map(({display_name,employee_number,department,position,depo,action,excel_row})=>({display_name,employee_number,department,position,depo,action,excel_row}))});
 }
 if(req.method==='POST'&&p==='/api/admin/master-import/commit'){
  const s=auth(req,'admin'),b=await parseBody(req);
  const job=pendingMasterImports.get(String(b.token||''));
  if(!job||job.tenant_id!==s.tenant_id||job.admin_id!==s.id||job.expires<Date.now())fail(400,'Pratinjau kedaluwarsa. Upload ulang Excel.');
  if(b.confirm_text!=='IMPOR OPENATTENDANCE')fail(400,'Ketik IMPOR OPENATTENDANCE untuk konfirmasi.');
  const candidates=job.rows.filter(r=>r.action==='new');
  if(candidates.length>500)fail(400,'Maksimal 500 karyawan per impor.');
  // Important: only import active-looking records; no deletion, tenant migration, or automatic activation.
  let created=0,skipped=0;const createdIds=[];
  db.exec('BEGIN IMMEDIATE');try{
    const insDep=db.prepare('INSERT OR IGNORE INTO departments(tenant_id,name) VALUES(?,?)');
    const insPos=db.prepare('INSERT OR IGNORE INTO positions(tenant_id,name) VALUES(?,?)');
    const depId=db.prepare('SELECT id FROM departments WHERE tenant_id=? AND name=?');
    const posId=db.prepare('SELECT id FROM positions WHERE tenant_id=? AND name=?');
    const findUser=db.prepare('SELECT id FROM users WHERE tenant_id=? AND username=?');
    const insUser=db.prepare('INSERT INTO users(tenant_id,username,password_hash,role,display_name,employee_number,department_id,position_id,shift_id,location_id,active) VALUES(?,?,?,?,?,?,?,?,?,?,0)');
    const regular=db.prepare("SELECT id FROM shifts WHERE tenant_id=? AND name='Reguler'").get(s.tenant_id);
    for(const r of candidates){
      if(findUser.get(s.tenant_id,r.username)){skipped++;continue;}
      if(r.department)insDep.run(s.tenant_id,r.department);
      if(r.position)insPos.run(s.tenant_id,r.position);
      const dep=r.department?depId.get(s.tenant_id,r.department)?.id:null;
      const pos=r.position?posId.get(s.tenant_id,r.position)?.id:null;
      const pw=crypto.randomBytes(32).toString('hex');
      const result=insUser.run(s.tenant_id,r.username,hashPass(pw),'employee',r.display_name,r.employee_number,dep,pos,regular?.id||null,null);
      created++;createdIds.push(Number(result.lastInsertRowid));
    }
    // Depo list is not created as GPS location: Excel contains no verified GPS coordinates.
    db.exec('COMMIT');
  }catch(err){db.exec('ROLLBACK');throw err;}
  pendingMasterImports.delete(String(b.token));
  audit(s,'master.import','users',null,JSON.stringify({created,skipped,source:'master-excel',accounts_active:false}));
  return send(res,200,{ok:true,created,skipped,active:false,message:'Akun hasil impor dinonaktifkan. HR harus verifikasi identitas, set lokasi GPS, aktivasi, dan reset password sebelum digunakan.'});
 }
 if(req.method==='POST'&&p==='/api/login'){
  const b=await parseBody(req);const code=text(b.company,24).toUpperCase(),username=text(b.username,48),password=String(b.password||'');
  // v6.1 fix: do not share the login-failure counter across every user behind Cloudflare Tunnel.
  const key=crypto.createHash('sha256').update(code+'|'+username.toLowerCase()+'|'+String(req.socket.remoteAddress||'unknown')).digest('hex');
  const prev=loginAttempts.get(key)||{n:0,until:0};if(prev.until>Date.now())fail(429,'Terlalu banyak percobaan login untuk akun ini. Coba lagi nanti.');
  const u=db.prepare('SELECT u.* FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE t.code=? AND u.username=?').get(code,username);
  if (!u) {
    const registrationStatus=registrationRoutes.loginStatus(code,username,password);
    if (registrationStatus) {
      loginAttempts.delete(key);
      return send(res,403,registrationStatus);
    }
  }
  if(!u||!u.active||u.archived_at||!verifyPass(password,u.password_hash)){
   const n=prev.n+1;loginAttempts.set(key,{n,until:n>=8?Date.now()+3*60*1000:0});fail(401,'Kode perusahaan, username, atau password salah');
  }
  loginAttempts.delete(key);const token=crypto.randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires) VALUES(?,?,?)').run(crypto.createHash('sha256').update(token).digest('hex'),u.id,Date.now()+8*3600000);
  // Secure when the connection from the browser reaches the public HTTPS tunnel.
  const https=req.headers['x-forwarded-proto']==='https'||req.socket.encrypted;
  res.setHeader('Set-Cookie',`pilot_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${https?'; Secure':''}`);
  return send(res,200,{ok:true});
 }
 if(req.method==='POST'&&p==='/api/logout'){const t=cookieToken(req);if(t)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(crypto.createHash('sha256').update(t).digest('hex'));res.setHeader('Set-Cookie','pilot_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(res,200,{ok:true});}
 if(req.method==='GET'&&p==='/api/face/status'){
  const s=auth(req);const online=await faceReady();
  const enrolled=staffRole(s.tenant_id,s.role)?!!db.prepare('SELECT user_id FROM face_templates WHERE tenant_id=? AND user_id=?').get(s.tenant_id,s.id):null;
  return send(res,200,{enabled:online,required:true,enrolled,status:online?'ready':'service_offline',
    message:online?'Verifikasi wajah otomatis 1:1 aktif. Belum ada PAD/liveness anti-spoofing tervalidasi.':'Jalankan Face Service serta pasang model YuNet dan SFace.'});
 }
 if(req.method==='GET'&&p==='/api/admin/face/users'){
  const s=auth(req,'admin');
  const rows=db.prepare(`SELECT u.id,u.display_name,u.employee_number,u.username,ft.updated_at AS face_enrolled_at
    FROM users u LEFT JOIN face_templates ft ON ft.tenant_id=u.tenant_id AND ft.user_id=u.id
    WHERE u.tenant_id=? AND u.role IN (SELECT code FROM account_roles WHERE tenant_id=u.tenant_id AND access_level='employee') AND u.active=1 AND u.archived_at IS NULL ORDER BY u.display_name`).all(s.tenant_id);
  return send(res,200,{rows,ready:await faceReady()});
 }
 if(req.method==='POST'&&p==='/api/admin/face/enroll'){
  const s=auth(req,'admin'),b=await parseBody(req),id=positiveInt(b.user_id);
  const user=db.prepare("SELECT u.id FROM users u JOIN account_roles ar ON ar.tenant_id=u.tenant_id AND ar.code=u.role AND ar.access_level='employee' WHERE u.tenant_id=? AND u.id=? AND u.active=1 AND u.archived_at IS NULL").get(s.tenant_id,id);
  if(!user)fail(404,'Karyawan tidak ditemukan');
  if(b.confirm_in_person!==true)fail(400,'Admin wajib memverifikasi identitas karyawan secara langsung dan memberi pemberitahuan pemrosesan biometrik.');
  const admin=db.prepare('SELECT password_hash FROM users WHERE id=? AND tenant_id=?').get(s.id,s.tenant_id);
  preventPasswordGuess(s.id,String(b.admin_password||''),admin.password_hash);
  await assertAutoFaceService();
  const response=await faceCall('/process',{mode:'enroll',frames:faceFrames(b.frames,3)});
  if(response.embedding?.length!==128)fail(502,'Model wajah menghasilkan descriptor tidak valid.');
  const encrypted=encryptFace(response.embedding);
  db.prepare(`INSERT INTO face_templates(tenant_id,user_id,enc,iv,tag,enrolled_by,updated_at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(tenant_id,user_id) DO UPDATE SET enc=excluded.enc,iv=excluded.iv,tag=excluded.tag,enrolled_by=excluded.enrolled_by,updated_at=excluded.updated_at`)
    .run(s.tenant_id,id,encrypted.enc,encrypted.iv,encrypted.tag,s.id,new Date().toISOString());
  db.prepare('DELETE FROM face_proofs WHERE tenant_id=? AND user_id=?').run(s.tenant_id,id);
  db.prepare('DELETE FROM face_challenges WHERE tenant_id=? AND user_id=?').run(s.tenant_id,id);
  audit(s,'face.enroll','user',id,'Template terenkripsi diperbarui, enrollment disupervisi admin');
  return send(res,200,{ok:true});
 }
 if(req.method==='POST'&&p==='/api/admin/face/delete'){
  const s=auth(req,'admin'),b=await parseBody(req),id=positiveInt(b.user_id);
  const admin=db.prepare('SELECT password_hash FROM users WHERE id=? AND tenant_id=?').get(s.id,s.tenant_id);
  preventPasswordGuess(s.id,String(b.admin_password||''),admin.password_hash);
  const changed=db.prepare('DELETE FROM face_templates WHERE tenant_id=? AND user_id=?').run(s.tenant_id,id).changes;
  db.prepare('DELETE FROM face_proofs WHERE tenant_id=? AND user_id=?').run(s.tenant_id,id);
  db.prepare('DELETE FROM face_challenges WHERE tenant_id=? AND user_id=?').run(s.tenant_id,id);
  audit(s,'face.delete','user',id,'Template biometrik dihapus');return send(res,200,{ok:true,deleted:!!changed});
 }
 if(req.method==='POST'&&p==='/api/face/challenge'){
  const s=auth(req,'employee'),b=await parseBody(req),kind=text(b.kind,24);
  if(!['in','out','break_out','break_in'].includes(kind))fail(400,'Jenis presensi tidak valid.');
  if(!db.prepare('SELECT user_id FROM face_templates WHERE tenant_id=? AND user_id=?').get(s.tenant_id,s.id))fail(428,'Wajah belum didaftarkan. Minta Admin mendaftarkan wajah Anda.');
  await assertAutoFaceService();
  db.prepare('DELETE FROM face_challenges WHERE expires<?').run(Date.now());
  const token=crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO face_challenges(token_hash,tenant_id,user_id,kind,expires) VALUES(?,?,?,?,?)').run(hashToken(token),s.tenant_id,s.id,kind,Date.now()+120000);
  return send(res,200,{challenge:token,expires_seconds:120,steps:['Hadap lurus ke kamera, pemindaian otomatis']});
 }
 if(req.method==='POST'&&p==='/api/face/verify'){
  const s=auth(req,'employee'),b=await parseBody(req),kind=text(b.kind,24),token=String(b.challenge||'');
  if(!/^[0-9a-f]{64}$/.test(token))fail(400,'Challenge tidak valid');
  const challenge=db.prepare('SELECT * FROM face_challenges WHERE token_hash=? AND tenant_id=? AND user_id=? AND kind=? AND used=0 AND expires>?').get(hashToken(token),s.tenant_id,s.id,kind,Date.now());
  if(!challenge)fail(409,'Tantangan wajah kadaluarsa atau sudah digunakan. Ulangi proses.');
  const tmpl=db.prepare('SELECT enc,iv,tag FROM face_templates WHERE tenant_id=? AND user_id=?').get(s.tenant_id,s.id);
  if(!tmpl)fail(428,'Template wajah tidak tersedia.');
  const frames=faceFrames(b.frames,3);
  // Real face detection and feature extraction happen in the local Python service, not the browser.
  await assertAutoFaceService();
  const output=await faceCall('/process',{mode:'verify',frames});
  if(output.embedding?.length!==128||output.passive_face_match!==true)fail(403,'Pemeriksaan wajah gagal.');
  const score=faceScore(decryptFace(tmpl),output.embedding);
  if(score<0.45){audit(s,'face.mismatch','user',s.id,'Wajah tidak cocok, keputusan ditolak');fail(403,'Wajah tidak cocok dengan yang didaftarkan. Hubungi Admin untuk pemeriksaan.');}
  const proof=crypto.randomBytes(32).toString('hex'), selfieSha=crypto.createHash('sha256').update(frames[2]).digest('hex');
  db.exec('BEGIN IMMEDIATE');try{
   const changed=db.prepare('UPDATE face_challenges SET used=1 WHERE token_hash=? AND tenant_id=? AND user_id=? AND used=0 AND expires>?').run(hashToken(token),s.tenant_id,s.id,Date.now()).changes;
   if(!changed)fail(409,'Challenge sudah digunakan.');
   db.prepare('INSERT INTO face_proofs(token_hash,tenant_id,user_id,kind,selfie_sha,expires) VALUES(?,?,?,?,?,?)').run(hashToken(proof),s.tenant_id,s.id,kind,selfieSha,Date.now()+120000);
   db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
  return send(res,200,{ok:true,face_proof:proof,score:Math.round(score*1000)/1000,selfie:frames[2],expires_seconds:60});
 }


 // V6.4.3: Manual selfie AFTER successful face verification.
 // Fresh selfie is independently re-matched to the enrolled template; old token alone is insufficient.
 if(req.method==='POST'&&p==='/api/face/finalize-selfie'){
  const s=auth(req,'employee'),b=await parseBody(req),kind=text(b.kind,24),token=String(b.face_proof||''),selfie=String(b.selfie||'');
  if(!['in','out','break_out','break_in'].includes(kind)||!/^[0-9a-f]{64}$/.test(token))fail(400,'Permintaan verifikasi selfie tidak valid.');
  const proof=db.prepare('SELECT * FROM face_proofs WHERE token_hash=? AND tenant_id=? AND user_id=? AND kind=? AND used=0 AND expires>?')
   .get(hashToken(token),s.tenant_id,s.id,kind,Date.now());
  if(!proof)fail(409,'Verifikasi wajah kedaluwarsa. Silakan ulangi pemindaian.');
  const tmpl=db.prepare('SELECT enc,iv,tag FROM face_templates WHERE tenant_id=? AND user_id=?').get(s.tenant_id,s.id);
  if(!tmpl)fail(428,'Wajah belum terdaftar.');
  getFilePayload(selfie,['image/jpeg'],750000);
  await assertAutoFaceService();
  const output=await faceCall('/process',{mode:'single-verify',frames:[selfie]});
  if(output.embedding?.length!==128||output.passive_face_match!==true)fail(403,'Selfie tidak dapat diverifikasi.');
  const score=faceScore(decryptFace(tmpl),output.embedding);
  if(score<0.45){audit(s,'face.selfie_mismatch','user',s.id,'Selfie tidak cocok dengan template wajah');fail(403,'Selfie tidak cocok dengan wajah terdaftar. Ulangi atau hubungi admin.');}
  const selfieSha=crypto.createHash('sha256').update(selfie).digest('hex');
  const changed=db.prepare('UPDATE face_proofs SET selfie_sha=? WHERE token_hash=? AND tenant_id=? AND user_id=? AND kind=? AND used=0 AND expires>?')
   .run(selfieSha,hashToken(token),s.tenant_id,s.id,kind,Date.now()).changes;
  if(changed!==1)fail(409,'Verifikasi sudah kedaluwarsa atau digunakan.');
  return send(res,200,{ok:true,face_proof:token,selfie,score:Math.round(score*1000)/1000});
 }

 if(req.method==='GET'&&p==='/api/me'){
  const s=auth(req);const u=db.prepare(publicUser+' WHERE u.tenant_id=? AND u.id=?').get(s.tenant_id,s.id);
  return send(res,200,{user:{...s,employee:u,is_master_admin:isMasterOwner(s),can_manage_roles:isFullAdmin(s),can_export_hr:isFullAdmin(s),role_label:accountRole(s.tenant_id,s.role)?.label||s.role,is_employee_role:staffRole(s.tenant_id,s.role)},today:todayLocal(),timezone:'Asia/Makassar'});
 }
 if(req.method==='POST'&&p==='/api/account/change-password'){
  const s=auth(req),b=await parseBody(req);
  const current=String(b.current_password??''),next=passwordPolicy(b.new_password),confirm=String(b.confirm_password??'');
  if(next!==confirm)fail(400,'Konfirmasi password baru tidak cocok.');
  const u=db.prepare('SELECT password_hash FROM users WHERE tenant_id=? AND id=? AND active=1 AND archived_at IS NULL').get(s.tenant_id,s.id);
  if(!u)fail(401,'Silakan login kembali.');
  preventPasswordGuess(s.id,current,u.password_hash);
  if(verifyPass(next,u.password_hash))fail(400,'Password baru harus berbeda dari password lama.');
  db.exec('BEGIN IMMEDIATE');
  try{
   db.prepare('UPDATE users SET password_hash=? WHERE tenant_id=? AND id=?').run(hashPass(next),s.tenant_id,s.id);
   db.prepare('DELETE FROM sessions WHERE user_id=?').run(s.id);
   audit(s,'account.password_changed','user',s.id,'Pengguna mengganti password sendiri; semua sesi dicabut');
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  res.setHeader('Set-Cookie','pilot_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  return send(res,200,{ok:true,message:'Password berhasil diganti. Silakan login kembali.'});
 }
 if(req.method==='GET'&&p==='/api/catalog'){
  const s=auth(req);return send(res,200,{departments:jsonRows('SELECT id,name FROM departments WHERE tenant_id=? ORDER BY name',s.tenant_id),positions:jsonRows('SELECT id,name FROM positions WHERE tenant_id=? ORDER BY name',s.tenant_id),shifts:jsonRows('SELECT id,name,start_time,end_time,grace_minutes,break_start_time,break_end_time FROM shifts WHERE tenant_id=? ORDER BY name',s.tenant_id),locations:jsonRows('SELECT id,name,lat,lon,radius,active FROM locations WHERE tenant_id=? ORDER BY id',s.tenant_id),leaders:jsonRows("SELECT id,display_name AS name FROM users WHERE tenant_id=? AND role='leader' AND active=1 AND archived_at IS NULL ORDER BY display_name",s.tenant_id),company_units:jsonRows('SELECT id,name FROM company_units WHERE tenant_id=? AND active=1 ORDER BY name',s.tenant_id),contract_companies:jsonRows('SELECT id,name FROM contract_companies WHERE tenant_id=? ORDER BY name',s.tenant_id),roles:jsonRows("SELECT code,label,access_level,protected FROM account_roles WHERE tenant_id=? ORDER BY CASE code WHEN 'employee' THEN 0 WHEN 'leader' THEN 1 WHEN 'gm' THEN 2 WHEN 'kepala_gudang' THEN 3 ELSE 4 END,label",s.tenant_id)});
 }
 if(req.method==='GET'&&p==='/api/home'){
  const s=auth(req),today=todayLocal();
  const daily=db.prepare('SELECT checkin_id,checkout_id,break_start_id,break_end_id FROM attendance_days WHERE tenant_id=? AND user_id=? AND work_date=?').get(s.tenant_id,s.id,today);
  const rows=jsonRows(attSelect+' WHERE a.tenant_id=? AND a.user_id=? AND a.id IN (?,?,?,?)',s.tenant_id,s.id,daily?.checkin_id||-1,daily?.checkout_id||-1,daily?.break_start_id||-1,daily?.break_end_id||-1);
  const total=db.prepare("SELECT COUNT(*) n FROM leave_requests WHERE tenant_id=? AND user_id=? AND status='pending'").get(s.tenant_id,s.id).n;
  const shift=s.shift_id?db.prepare('SELECT name,start_time,end_time,grace_minutes,break_start_time,break_end_time FROM shifts WHERE tenant_id=? AND id=?').get(s.tenant_id,s.shift_id):null;
  const checkin=rows.find(x=>x.kind==='in')||null,checkout=rows.find(x=>x.kind==='out')||null,break_start=rows.find(x=>x.kind==='break_out')||null,break_end=rows.find(x=>x.kind==='break_in')||null;
  const localNow=clockLocal(),earlyMinutes=shift&&checkout?Math.max(0,Number(shift.end_time.slice(0,2))*60+Number(shift.end_time.slice(3,5))-(Number(fmtWitaClock(checkout.ts).slice(0,2))*60+Number(fmtWitaClock(checkout.ts).slice(3,5)))):0;
  const unread_count=unreadAnnouncements(s).length;
  // While no return was recorded, show overdue minutes as a warning, not as a saved transaction.
  const breakOverdue=!!s.break_enabled&&!!break_start&&!break_end&&shift?.break_end_time&&clockMinutes(localNow)>clockMinutes(shift.break_end_time)
   ?clockMinutes(localNow)-clockMinutes(shift.break_end_time):0;
  return send(res,200,{unread_count,today,checkin,checkout,break_start,break_end,break_enabled:!!s.break_enabled,break_minutes:break_start&&break_end?Math.max(0,Math.round((new Date(break_end.ts)-new Date(break_start.ts))/60000)):null,break_late_minutes:break_end?.break_late_minutes||0,break_overdue_minutes:breakOverdue,break_schedule_configured:!!(shift?.break_start_time&&shift?.break_end_time),pending:total,shift,late_minutes:checkin?.late_minutes||0,early_minutes:earlyMinutes,local_time:localNow});
 }
 if(req.method==='GET'&&p==='/api/employee/analytics'){
  const s=auth(req,'employee');
  const now=todayLocal(),current=now.slice(0,7);
  const first=new Date(current+'-01T00:00:00Z');first.setUTCMonth(first.getUTCMonth()-5);
  const from=first.toISOString().slice(0,10);
  const monthKeys=Array.from({length:6},(_,i)=>{const d=new Date(from+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+i);return d.toISOString().slice(0,7);});
  const days=jsonRows('SELECT work_date,checkin_id,checkout_id FROM attendance_days WHERE tenant_id=? AND user_id=? AND work_date>=? AND work_date<=? ORDER BY work_date',s.tenant_id,s.id,from,now);
  const attended=new Map(days.filter(d=>d.checkin_id).map(d=>[d.work_date,d]));
  const lateRows=jsonRows("SELECT d.work_date,a.late_minutes FROM attendance_days d JOIN attendance a ON a.id=d.checkin_id AND a.tenant_id=d.tenant_id WHERE d.tenant_id=? AND d.user_id=? AND d.work_date>=? AND d.work_date<=?",s.tenant_id,s.id,from,now);
  const late=new Set(lateRows.filter(d=>d.late_minutes>0).map(d=>d.work_date));
  const leaves=jsonRows("SELECT id,category,start_date,end_date,status,created_at FROM leave_requests WHERE tenant_id=? AND user_id=? AND status IN ('approved','pending') AND end_date>=? AND start_date<=? ORDER BY id",s.tenant_id,s.id,from,now);
  const leaveMap=new Map(),priority={sakit:5,izin:4,cuti:3,dlk:2,sppd:1};
  const dateAdd=(str)=>{const d=new Date(str+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);};
  for(const l of leaves){if(l.status!=='approved')continue;let d=l.start_date<from?from:l.start_date;
    for(;d<=l.end_date&&d<=now;d=dateAdd(d)){const old=leaveMap.get(d);if(!old||priority[l.category]>priority[old])leaveMap.set(d,l.category);}
  }
  // Presence has priority if an approved leave overlaps an actual Check In.
  const statusOf=d=>attended.has(d)?'hadir':leaveMap.get(d)||'tanpa_data';
  const months=monthKeys.map(month=>{const totals={month,hadir:0,sakit:0,izin:0,cuti:0,dlk:0,sppd:0,terlambat:0};let d=month+'-01';while(d.slice(0,7)===month&&d<=now){const status=statusOf(d);if(status!=='tanpa_data')totals[status]++;if(late.has(d))totals.terlambat++;d=dateAdd(d);}return totals;});
  const calendar=[];let d=current+'-01';while(d.slice(0,7)===current){const future=d>now;calendar.push({date:d,status:future?'future':statusOf(d),late:late.has(d),checkin:attended.get(d)?.checkin_id||null,checkout:attended.get(d)?.checkout_id||null});d=dateAdd(d);}
  const recent=leaves.filter(x=>x.status==='pending').length;
  return send(res,200,{today:now,month:current,months,calendar,pending:recent,notes:'Hari tanpa data belum tentu alfa; jadwal libur, weekend dan shift malam belum dihitung.'});
 }
 if(req.method==='GET'&&p==='/api/attendance'){
  const s=auth(req);const rows=isFullAdmin(s)?jsonRows(attSelect+' WHERE a.tenant_id=? ORDER BY a.id DESC LIMIT 200',s.tenant_id):jsonRows(attSelect+' WHERE a.tenant_id=? AND a.user_id=? ORDER BY a.id DESC LIMIT 100',s.tenant_id,s.id);
  return send(res,200,{rows});
 }
 if(req.method==='POST'&&p==='/api/attendance'){
  const s=auth(req,'employee');const b=await parseBody(req);
  if(!['in','out','break_out','break_in'].includes(b.kind))fail(400,'Jenis presensi tidak dikenal');
  if(unreadAnnouncements(s).length)fail(428,'Baca dan konfirmasi seluruh pengumuman sebelum melakukan presensi.');
  if(b.kind==='break_out'&&!s.break_enabled)fail(403,'Presensi istirahat belum diaktifkan oleh Admin untuk akun Anda.');
  const lat=Number(b.lat),lon=Number(b.lon),accuracy=Number(b.accuracy);
  if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isFinite(accuracy)||accuracy<=0)fail(400,'Data GPS tidak valid');
  if(accuracy>150)fail(400,'Akurasi GPS lebih dari 150 meter. Coba di area terbuka.');
  const loc=s.location_id?db.prepare('SELECT * FROM locations WHERE id=? AND tenant_id=? AND active=1').get(s.location_id,s.tenant_id):db.prepare('SELECT * FROM locations WHERE tenant_id=? AND active=1 ORDER BY id LIMIT 1').get(s.tenant_id);
  if(!loc)fail(400,'Lokasi kerja belum ditentukan oleh admin');
  const distance=dist(lat,lon,loc.lat,loc.lon);
  const d=todayLocal();
  const approvedDLK=db.prepare("SELECT id FROM leave_requests WHERE tenant_id=? AND user_id=? AND category='dlk' AND status='approved' AND start_date<=? AND end_date>=? ORDER BY id DESC LIMIT 1").get(s.tenant_id,s.id,d,d);
  const remoteDLK=Boolean(approvedDLK)&&distance>loc.radius;
  if(distance>loc.radius&&!approvedDLK)fail(403,`Di luar radius ${loc.name} (${Math.round(distance)} m, maksimal ${loc.radius} m). Hanya DLK disetujui yang mendapat pengecualian.`);
  const date=todayLocal();
  const oldDay=db.prepare('SELECT checkin_id,checkout_id,break_start_id,break_end_id FROM attendance_days WHERE tenant_id=? AND user_id=? AND work_date=?').get(s.tenant_id,s.id,date);
  if(b.kind==='in'&&oldDay?.checkin_id)fail(409,'Anda sudah Check In hari ini. Hanya satu kali per hari.');
  if(b.kind==='out'&&(!oldDay?.checkin_id||oldDay.checkout_id))fail(409,oldDay?.checkout_id?'Anda sudah Check Out hari ini.':'Silakan Check In terlebih dahulu.');
  if(b.kind==='break_out'&&(!oldDay?.checkin_id||oldDay.checkout_id||oldDay.break_start_id))fail(409,'Istirahat hanya boleh dimulai sekali setelah Check In dan sebelum pulang.');
  if(b.kind==='break_in'&&(!oldDay?.break_start_id||oldDay.break_end_id||oldDay.checkout_id))fail(409,'Mulai istirahat dahulu, dan akhiri istirahat hanya sekali.');
  if(b.kind==='out'&&oldDay?.break_start_id&&!oldDay?.break_end_id)fail(409,'Selesaikan istirahat (Check In Istirahat) sebelum Check Out pulang.');
  // Face verification is mandatory in pilot v6.1 for all four attendance kinds.
  const faceToken=String(b.face_proof||'');
  if(!/^[0-9a-f]{64}$/.test(faceToken))fail(428,'Face Verification wajib sebelum presensi.');
  const faceProof=db.prepare('SELECT * FROM face_proofs WHERE token_hash=? AND tenant_id=? AND user_id=? AND kind=? AND used=0 AND expires>?')
    .get(hashToken(faceToken),s.tenant_id,s.id,b.kind,Date.now());
  if(!faceProof||faceProof.selfie_sha!==crypto.createHash('sha256').update(String(b.selfie||'')).digest('hex'))
    fail(428,'Bukti verifikasi wajah tidak valid atau kedaluwarsa. Ulangi pemeriksaan wajah.');
  const pic=getFilePayload(String(b.selfie||''),['image/jpeg','image/png','image/webp'],750000);
  let late=0,breakLate=0,breakDeadline=null;
  if(b.kind==='break_in'&&s.shift_id){
   const sh=db.prepare('SELECT break_end_time FROM shifts WHERE tenant_id=? AND id=?').get(s.tenant_id,s.shift_id);
   if(sh?.break_end_time){breakDeadline=sh.break_end_time;breakLate=Math.max(0,clockMinutes(clockLocal())-clockMinutes(sh.break_end_time));}
  }
  if(b.kind==='in'&&s.shift_id){const sh=db.prepare('SELECT start_time,grace_minutes FROM shifts WHERE id=? AND tenant_id=?').get(s.shift_id,s.tenant_id);
   if(sh){const [h,m]=clockLocal().split(':').map(Number),[hs,ms]=sh.start_time.split(':').map(Number);late=Math.max(0,h*60+m-(hs*60+ms+sh.grace_minutes));}}
  // Both the daily guard and the attendance insert occur in ONE transaction.
  // Repeated requests/taps cannot create an additional valid row for this day.
  let stored=null,id;
  db.exec('BEGIN IMMEDIATE');
  try{
   db.prepare('INSERT OR IGNORE INTO attendance_days(tenant_id,user_id,work_date) VALUES(?,?,?)').run(s.tenant_id,s.id,date);
   const day=db.prepare('SELECT checkin_id,checkout_id,break_start_id,break_end_id FROM attendance_days WHERE tenant_id=? AND user_id=? AND work_date=?').get(s.tenant_id,s.id,date);
   if(b.kind==='in'&&day.checkin_id)fail(409,'Anda sudah Check In hari ini. Hanya satu kali per hari.');
   if(b.kind==='out'&&(!day.checkin_id||day.checkout_id))fail(409,day.checkout_id?'Anda sudah Check Out hari ini.':'Silakan Check In terlebih dahulu.');
   if(b.kind==='break_out'&&(!day.checkin_id||day.checkout_id||day.break_start_id))fail(409,'Istirahat sudah dicatat atau belum boleh dimulai.');
   if(b.kind==='break_in'&&(!day.break_start_id||day.break_end_id||day.checkout_id))fail(409,'Istirahat belum dimulai atau sudah selesai.');
   if(b.kind==='out'&&day.break_start_id&&!day.break_end_id)fail(409,'Selesaikan istirahat sebelum Check Out pulang.');
   const proofUpdate=db.prepare('UPDATE face_proofs SET used=1 WHERE token_hash=? AND tenant_id=? AND user_id=? AND kind=? AND selfie_sha=? AND used=0 AND expires>?')
     .run(hashToken(faceToken),s.tenant_id,s.id,b.kind,faceProof.selfie_sha,Date.now()).changes;
   if(proofUpdate!==1)fail(409,'Bukti verifikasi wajah telah digunakan.');
   stored=saveFile(s.tenant_id,'photos',pic);
   id=Number(db.prepare('INSERT INTO attendance(tenant_id,user_id,kind,ts,lat,lon,accuracy,distance,selfie_path,location_id,late_minutes,remote_dlk,break_late_minutes,break_deadline) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(s.tenant_id,s.id,b.kind,new Date().toISOString(),lat,lon,accuracy,distance,stored,loc.id,late,remoteDLK?1:0,breakLate,breakDeadline).lastInsertRowid);
   const column=({in:'checkin_id',out:'checkout_id',break_out:'break_start_id',break_in:'break_end_id'})[b.kind];
   const updated=db.prepare(`UPDATE attendance_days SET ${column}=? WHERE tenant_id=? AND user_id=? AND work_date=? AND ${column} IS NULL`).run(id,s.tenant_id,s.id,date);
   if(updated.changes!==1)fail(409,'Presensi hari ini sudah dicatat.');
   audit(s,({in:'attendance.checkin',out:'attendance.checkout',break_out:'attendance.break_start',break_in:'attendance.break_end'})[b.kind],'attendance',id,`Jarak ${Math.round(distance)}m; GPS ${Math.round(accuracy)}m; terlambat kembali istirahat ${breakLate} menit; batas ${breakDeadline||'belum diatur'}`);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');if(stored)try{fs.unlinkSync(path.join(DATA,stored));}catch{}throw e;}

  return send(res,201,{ok:true,id,distance:Math.round(distance),accuracy:Math.round(accuracy),late_minutes:late,break_late_minutes:breakLate,break_deadline:breakDeadline,location:remoteDLK?'DLK di luar kantor':loc.name,remote_dlk:remoteDLK});
 }
 if(req.method==='GET'&&p.startsWith('/api/selfie/')){
  const s=auth(req),id=positiveInt(p.split('/').pop());if(!id)fail(400,'ID tidak valid');const r=db.prepare('SELECT selfie_path,user_id FROM attendance WHERE id=? AND tenant_id=?').get(id,s.tenant_id);
  if(!r||(!['admin','direktur','gm'].includes(s.role)&&r.user_id!==s.id))fail(404,'Foto tidak ditemukan');return serveStored(res,r.selfie_path,'selfie-'+id+path.extname(r.selfie_path));
 }
 if(req.method==='GET'&&p==='/api/employees/active'){
  const s=auth(req);return send(res,200,{rows:db.prepare("SELECT id,display_name,employee_number FROM users WHERE tenant_id=? AND role IN (SELECT code FROM account_roles WHERE tenant_id=? AND access_level='employee') AND active=1 AND archived_at IS NULL AND id<>? ORDER BY display_name LIMIT 1000").all(s.tenant_id,s.tenant_id,s.id)});
 }
 if(req.method==='GET'&&p==='/api/leaves'){
  const s=auth(req);const rows=jsonRows(leaveSelect+' WHERE lr.tenant_id=? AND lr.user_id=? ORDER BY lr.id DESC LIMIT 200',s.tenant_id,s.id);return send(res,200,{rows});
 }
 if(req.method==='POST'&&p==='/api/leaves'){
  const s=auth(req,'employee'),b=await parseBody(req);const category=text(b.category,20),start=text(b.start_date,20),end=text(b.end_date,20),reason=text(b.reason,600);
  if(!['sakit','izin','cuti','sppd','dlk'].includes(category))fail(400,'Jenis pengajuan tidak valid');if(!dateOK(start)||!dateOK(end)||end<start)fail(400,'Rentang tanggal tidak valid');
  const days=Math.round((Date.parse(end)-Date.parse(start))/86400000);if(days>90)fail(400,'Rentang pengajuan maksimal 91 hari');
  if(reason.length<8)fail(400,'Alasan minimal 8 karakter');
  if(!b.attachment)fail(400,'Lampiran wajib untuk seluruh jenis pengajuan.');
  let replacement=null;
  if(category==='cuti'){
    replacement=positiveInt(b.replacement_user_id);
    if(!replacement||replacement===s.id)fail(400,'Pilih karyawan pengganti yang berbeda dari pengaju.');
    const rep=db.prepare("SELECT id FROM users WHERE tenant_id=? AND id=? AND role IN (SELECT code FROM account_roles WHERE tenant_id=? AND access_level='employee') AND active=1 AND archived_at IS NULL").get(s.tenant_id,replacement,s.tenant_id);
    if(!rep)fail(400,'Karyawan pengganti tidak ditemukan atau tidak aktif.');
    const overlap=db.prepare("SELECT id FROM leave_requests WHERE tenant_id=? AND user_id=? AND category='cuti' AND status='approved' AND start_date<=? AND end_date>=? LIMIT 1").get(s.tenant_id,replacement,end,start);
    if(overlap)fail(409,'Karyawan pengganti sedang cuti dalam periode tersebut.');
  }
  const documentNumber=text(b.document_number,100);
  let file=null,fileName=null;
  const payload=getFilePayload(String(b.attachment));file=saveFile(s.tenant_id,'attachments',payload);fileName=text(b.attachment_name||('bukti.'+payload.ext),100).replace(/[\/]/g,'_');
  let id;try{id=Number(db.prepare("INSERT INTO leave_requests(tenant_id,user_id,category,start_date,end_date,reason,attachment_path,attachment_name,status,created_at,replacement_user_id,document_number) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(s.tenant_id,s.id,category,start,end,reason,file,fileName,'pending',new Date().toISOString(),replacement,documentNumber).lastInsertRowid);}catch(e){if(file)try{fs.unlinkSync(path.join(DATA,file));}catch{}throw e;}
  audit(s,'leave.create','leave',id,category+' '+start+' sampai '+end);return send(res,201,{ok:true,id});
 }
 const cancel=/^\/api\/leaves\/(\d+)\/cancel$/.exec(p);
 if(req.method==='POST'&&cancel){const s=auth(req,'employee'),id=Number(cancel[1]);const r=db.prepare("UPDATE leave_requests SET status='cancelled' WHERE id=? AND tenant_id=? AND user_id=? AND status='pending'").run(id,s.tenant_id,s.id);
  if(!r.changes)fail(409,'Pengajuan tidak ditemukan atau tidak dapat dibatalkan');audit(s,'leave.cancel','leave',id);return send(res,200,{ok:true});}
 if(req.method==='GET'&&p.startsWith('/api/attachment/')){
  const s=auth(req),id=positiveInt(p.split('/').pop());if(!id)fail(400,'ID tidak valid');const r=db.prepare('SELECT attachment_path,attachment_name,user_id FROM leave_requests WHERE id=? AND tenant_id=?').get(id,s.tenant_id);
  if(!r||!r.attachment_path)fail(404,'Lampiran tidak ditemukan');
  if(s.role==='leader'){const m=db.prepare('SELECT id FROM users WHERE id=? AND tenant_id=? AND leader_id=?').get(r.user_id,s.tenant_id,s.id);if(!m)fail(404,'Lampiran tidak ditemukan');}
  else if(!['admin','direktur','gm'].includes(s.role)&&r.user_id!==s.id)fail(404,'Lampiran tidak ditemukan');return serveStored(res,r.attachment_path,r.attachment_name);
 }
 if(req.method==='GET'&&p==='/api/admin/storage'){
  const s=auth(req,'admin');
  const count=(table)=>db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE tenant_id=?`).get(s.tenant_id).n;
  const size=(kind)=>folderSize(path.join(DATA,kind,String(s.tenant_id)));
  let freeBytes=null,totalBytes=null;
  try{const x=fs.statfsSync(DATA);freeBytes=x.bavail*x.bsize;totalBytes=x.blocks*x.bsize;}catch{}
  return send(res,200,{
    tenant_code:s.tenant_code,counts:{employees:db.prepare("SELECT COUNT(*) n FROM users WHERE tenant_id=? AND role NOT IN ('admin','direktur','leader','gm')").get(s.tenant_id).n,attendance:count('attendance'),leave_requests:count('leave_requests'),audit_logs:count('audit_logs')},
    used:{database_total_bytes:fs.statSync(path.join(DATA,'pilot.db')).size,photos_bytes:size('photos'),attachments_bytes:size('attachments')},
    disk:{free_bytes:freeBytes,total_bytes:totalBytes,used_percent:totalBytes&&freeBytes!==null?Number(((1-freeBytes/totalBytes)*100).toFixed(1)):null,alert:totalBytes&&freeBytes!==null?(freeBytes/totalBytes<=.05?'kritis':freeBytes/totalBytes<=.15?'peringatan':freeBytes/totalBytes<=.25?'perhatian':'normal'):'tidak_diketahui'},backup:backupStatus(),
    note:'Ukuran database adalah total seluruh perusahaan; foto/dokumen dihitung hanya perusahaan yang login. Reset tidak menghapus backup yang telah dibuat.'
  });
 }
 if(req.method==='POST'&&p==='/api/admin/maintenance/reset'){
  const s=auth(req,'admin');
  if(maintenanceBusy)fail(423,'Sedang ada pemeliharaan. Coba lagi setelah selesai.');
  if(Date.now()-lastResetAt<60000)fail(429,'Tunggu setidaknya 60 detik antarreset.');
  const b=await parseBody(req),scope=String(b.scope||'');
  if(!['attendance','leaves','transactions','full'].includes(scope))fail(400,'Jenis reset tidak valid');
  const confirmation=`RESET ${s.tenant_code} ${scope.toUpperCase()}`;
  if(String(b.confirm_text||'')!==confirmation||b.understand!==true)fail(400,'Konfirmasi reset tidak cocok.');
  if(typeof b.password!=='string'||!b.password)fail(400,'Masukkan password admin saat ini.');
  const current=db.prepare('SELECT password_hash FROM users WHERE id=? AND tenant_id=?').get(s.id,s.tenant_id);
  preventPasswordGuess(s.id,b.password,current.password_hash);
  maintenanceBusy=true;let snapshot;
  try{
    try{snapshot=await createBackup();}
    catch(e){console.error('RESET DIBATALKAN: backup gagal:',e.message);fail(503,'Reset dibatalkan karena backup gagal. Periksa BACKUP_CONFIG.json, ruang kosong drive backup, dan log layanan server.');}
    const deleteAttendance=scope==='attendance'||scope==='transactions'||scope==='full';
    const deleteLeaves=scope==='leaves'||scope==='transactions'||scope==='full';
    const photoPaths=deleteAttendance?db.prepare('SELECT selfie_path p FROM attendance WHERE tenant_id=?').all(s.tenant_id).map(x=>x.p):[];
    const attachmentPaths=deleteLeaves?db.prepare('SELECT attachment_path p FROM leave_requests WHERE tenant_id=? AND attachment_path IS NOT NULL').all(s.tenant_id).map(x=>x.p):[];
    let attendCount=0,leaveCount=0,employeeCount=0;
    db.exec('BEGIN IMMEDIATE');
    try{
      if(deleteAttendance){
        db.prepare('DELETE FROM attendance_days WHERE tenant_id=?').run(s.tenant_id);
        attendCount=db.prepare('DELETE FROM attendance WHERE tenant_id=?').run(s.tenant_id).changes;
      }
      if(deleteLeaves){leaveCount=db.prepare('DELETE FROM leave_requests WHERE tenant_id=?').run(s.tenant_id).changes;}
      if(scope==='full'){
        db.prepare('DELETE FROM reg_applications WHERE tenant_id=?').run(s.tenant_id);
        db.prepare('DELETE FROM reg_employee_dossiers WHERE tenant_id=?').run(s.tenant_id);
        // Privacy: wipe biometric templates and outstanding challenges for this tenant.
        for(const table of ['face_templates','face_challenges','face_proofs'])db.prepare(`DELETE FROM ${table} WHERE tenant_id=?`).run(s.tenant_id);
        db.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id=? AND role NOT IN (\'admin\',\'direktur\'))').run(s.tenant_id);
        db.prepare("DELETE FROM employee_profiles WHERE tenant_id=? AND user_id IN (SELECT id FROM users WHERE tenant_id=? AND role NOT IN ('admin','direktur'))").run(s.tenant_id,s.tenant_id);
        employeeCount=db.prepare("DELETE FROM users WHERE tenant_id=? AND role NOT IN ('admin','direktur')").run(s.tenant_id).changes;
        db.prepare('DELETE FROM announcement_reads WHERE tenant_id=?').run(s.tenant_id);
        db.prepare('DELETE FROM announcements WHERE tenant_id=?').run(s.tenant_id);
        for(const table of ['departments','positions','shifts','locations'])db.prepare(`DELETE FROM ${table} WHERE tenant_id=?`).run(s.tenant_id);
        const tenant=db.prepare('SELECT lat,lon,radius FROM tenants WHERE id=?').get(s.tenant_id);
        const shiftId=Number(db.prepare('INSERT INTO shifts(tenant_id,name,start_time,end_time,grace_minutes) VALUES(?,?,?,?,?)').run(s.tenant_id,'Reguler','08:00','17:00',0).lastInsertRowid);
        const locationId=Number(db.prepare('INSERT INTO locations(tenant_id,name,lat,lon,radius) VALUES(?,?,?,?,?)').run(s.tenant_id,'Kantor Utama',tenant.lat,tenant.lon,tenant.radius).lastInsertRowid);
        db.prepare('UPDATE users SET department_id=NULL,position_id=NULL,shift_id=?,location_id=? WHERE tenant_id=? AND role IN (\'admin\',\'direktur\')').run(shiftId,locationId,s.tenant_id);
        db.prepare('DELETE FROM audit_logs WHERE tenant_id=?').run(s.tenant_id);
      }
      audit(s,'maintenance.reset','tenant',s.tenant_id,`scope=${scope}; presensi=${attendCount}; pengajuan=${leaveCount}; karyawan=${employeeCount}; backup=${snapshot.folder}`);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    // Hapus hanya file yang tercatat di tenant ini, setelah transaksi database sukses.
    let filesRemoved=0,filesFailed=0;
    for(const rel of [...photoPaths,...attachmentPaths]){
      if(!rel)continue;
      const clean=String(rel).replace(/\\/g,'/');
      if(!clean.startsWith(`photos/${s.tenant_id}/`)&&!clean.startsWith(`attachments/${s.tenant_id}/`)){filesFailed++;continue;}
      const full=path.resolve(DATA,clean),expected=path.resolve(DATA)+path.sep;
      if(!full.startsWith(expected)){filesFailed++;continue;}
      try{fs.unlinkSync(full);filesRemoved++;}catch(e){if(e.code!=='ENOENT')filesFailed++;}
    }
    // Reclaim SQLite space after deleting; errors here do not roll back a committed reset.
    try{db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;');}catch(e){console.error('VACUUM tertunda:',e.message);}
    lastResetAt=Date.now();
    return send(res,200,{ok:true,scope,deleted:{attendance:attendCount,leave_requests:leaveCount,employees:employeeCount,files_removed:filesRemoved,files_failed:filesFailed},backup_name:snapshot.folder,message:'Reset selesai. Backup lengkap disimpan pada media terpisah. Riwayat yang dihapus tidak tersedia pada dashboard aktif.'});
  }finally{maintenanceBusy=false;}
 }
 // V5.7: Pengumuman per perusahaan (tenant), hanya admin dapat mengelola.
 if(req.method==='GET'&&p==='/api/announcements/unread'){
  const s=auth(req);return send(res,200,{rows:unreadAnnouncements(s)});
 }
 const ack=/^\/api\/announcements\/(\d+)\/ack$/.exec(p);
 if(req.method==='POST'&&ack){const s=auth(req,'employee'),id=Number(ack[1]);const announcement=activeAnnouncements(s.tenant_id).find(r=>r.id===id);if(!announcement)fail(404,'Pengumuman tidak aktif');const b=await parseBody(req);if(b.confirm_read!==true)fail(400,'Konfirmasi membaca diperlukan');db.prepare('INSERT OR REPLACE INTO announcement_reads(tenant_id,announcement_id,user_id,read_at) VALUES(?,?,?,?)').run(s.tenant_id,id,s.id,new Date().toISOString());audit(s,'announcement.ack','announcement',id,'Karyawan mengonfirmasi telah membaca');return send(res,200,{ok:true});}
 if(req.method==='GET'&&p==='/api/announcements'){
  const s=auth(req);const isAdmin=isFullAdmin(s);const today=todayLocal();
  const rows=isAdmin?
   jsonRows(`SELECT a.id,a.title,a.body,a.priority,a.published,a.starts_on,a.ends_on,a.created_at,a.updated_at,u.display_name author
    FROM announcements a LEFT JOIN users u ON u.id=a.created_by AND u.tenant_id=a.tenant_id
    WHERE a.tenant_id=? ORDER BY a.created_at DESC,a.id DESC LIMIT 200`,s.tenant_id):
   jsonRows(`SELECT a.id,a.title,a.body,a.priority,a.starts_on,a.ends_on,a.created_at,u.display_name author
    FROM announcements a LEFT JOIN users u ON u.id=a.created_by AND u.tenant_id=a.tenant_id
    WHERE a.tenant_id=? AND a.published=1 AND a.starts_on<=? AND (a.ends_on IS NULL OR a.ends_on>=?)
    ORDER BY CASE a.priority WHEN 'urgent' THEN 0 WHEN 'important' THEN 1 ELSE 2 END,a.created_at DESC,a.id DESC LIMIT 50`,s.tenant_id,today,today);
  return send(res,200,{rows});
 }
 if(req.method==='POST'&&p==='/api/admin/announcements'){
  const s=auth(req,'admin');const b=await parseBody(req);
  const title=text(b.title,120),body=text(b.body,3000),priority=String(b.priority||'normal'),published=b.published===false?0:1;
  const starts=String(b.starts_on||todayLocal()),ends=b.ends_on?String(b.ends_on):null;
  if(title.length<3||body.length<5||!['normal','important','urgent'].includes(priority)||!dateOK(starts)||(ends&&(!dateOK(ends)||ends<starts)))fail(400,'Judul, isi, prioritas atau tanggal pengumuman tidak valid');
  const now=new Date().toISOString();
  const r=db.prepare('INSERT INTO announcements(tenant_id,title,body,priority,published,starts_on,ends_on,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(s.tenant_id,title,body,priority,published,starts,ends,s.id,now,now);
  audit(s,'announcement.create','announcement',Number(r.lastInsertRowid),title);
  return send(res,201,{ok:true,id:Number(r.lastInsertRowid)});
 }
 const annMatch=/^\/api\/admin\/announcements\/(\d+)$/.exec(p);
 if(annMatch&&req.method==='PATCH'){
  const s=auth(req,'admin'),id=Number(annMatch[1]),b=await parseBody(req);
  const prior=db.prepare('SELECT * FROM announcements WHERE id=? AND tenant_id=?').get(id,s.tenant_id);
  if(!prior)fail(404,'Pengumuman tidak ditemukan');
  const title=text(b.title,120),body=text(b.body,3000),priority=String(b.priority||'normal'),published=b.published===false?0:1;
  const starts=String(b.starts_on||todayLocal()),ends=b.ends_on?String(b.ends_on):null;
  if(title.length<3||body.length<5||!['normal','important','urgent'].includes(priority)||!dateOK(starts)||(ends&&(!dateOK(ends)||ends<starts)))fail(400,'Judul, isi, prioritas atau tanggal pengumuman tidak valid');
  db.prepare('UPDATE announcements SET title=?,body=?,priority=?,published=?,starts_on=?,ends_on=?,updated_at=? WHERE id=? AND tenant_id=?').run(title,body,priority,published,starts,ends,new Date().toISOString(),id,s.tenant_id);
  db.prepare('DELETE FROM announcement_reads WHERE tenant_id=? AND announcement_id=?').run(s.tenant_id,id);
  audit(s,'announcement.update','announcement',id,title);return send(res,200,{ok:true});
 }
 if(annMatch&&req.method==='DELETE'){
  const s=auth(req,'admin'),id=Number(annMatch[1]);const old=db.prepare('SELECT title FROM announcements WHERE id=? AND tenant_id=?').get(id,s.tenant_id);
  if(!old)fail(404,'Pengumuman tidak ditemukan');
  db.prepare('DELETE FROM announcement_reads WHERE tenant_id=? AND announcement_id=?').run(s.tenant_id,id);
  db.prepare('DELETE FROM announcements WHERE id=? AND tenant_id=?').run(id,s.tenant_id);audit(s,'announcement.delete','announcement',id,old.title);return send(res,200,{ok:true});
 }
 if(req.method==='GET'&&p==='/api/admin/summary'){
  const s=auth(req,'admin'),today=todayLocal();const employees=db.prepare("SELECT COUNT(*) n FROM users WHERE tenant_id=? AND role NOT IN ('admin','direktur','leader','gm') AND active=1").get(s.tenant_id).n;
  const checkins=db.prepare("SELECT COUNT(DISTINCT user_id) n FROM attendance WHERE tenant_id=? AND kind='in' AND date(ts,'+8 hours')=?").get(s.tenant_id,today).n;
  const late=db.prepare("SELECT COUNT(DISTINCT user_id) n FROM attendance WHERE tenant_id=? AND kind='in' AND late_minutes>0 AND date(ts,'+8 hours')=?").get(s.tenant_id,today).n;
  const pending=db.prepare("SELECT COUNT(*) n FROM leave_requests WHERE tenant_id=? AND status='pending'").get(s.tenant_id).n;
  const leaveToday=db.prepare("SELECT COUNT(DISTINCT user_id) n FROM leave_requests WHERE tenant_id=? AND status='approved' AND start_date<=? AND end_date>=?").get(s.tenant_id,today,today).n;
  const total=db.prepare('SELECT COUNT(*) n FROM attendance WHERE tenant_id=? AND legacy_duplicate=0').get(s.tenant_id).n;
  const activity=jsonRows(attSelect+' WHERE a.tenant_id=? AND a.legacy_duplicate=0 ORDER BY a.id DESC LIMIT 7',s.tenant_id);
  const leaves=jsonRows(leaveSelect+" WHERE lr.tenant_id=? AND lr.status='pending' ORDER BY lr.id DESC LIMIT 5",s.tenant_id);
  const week=[];for(let i=6;i>=0;i--){const d=new Date(Date.now()-i*86400000),day=todayLocal(d),n=db.prepare("SELECT COUNT(DISTINCT user_id) n FROM attendance WHERE tenant_id=? AND kind='in' AND date(ts,'+8 hours')=?").get(s.tenant_id,day).n;week.push({date:day,count:n});}
  return send(res,200,{employees,checkins,late,pending,leaveToday,total,absent:Math.max(0,employees-checkins-leaveToday),today,activity,leaves,week});
 }
 const profileUrl=/^\/api\/admin\/users\/(\d+)\/profile$/.exec(p);
 if(req.method==='GET'&&profileUrl){
  const ses=auth(req,'admin'),id=Number(profileUrl[1]);
  const u=db.prepare('SELECT id FROM users WHERE id=? AND tenant_id=?').get(id,ses.tenant_id);
  if(!u)fail(404,'Karyawan tidak ditemukan');
  return send(res,200,{profile:readEmployeeProfile(ses.tenant_id,id)});
 }
 // v7.8.0 — Contract expiry report (HR/admin only; no sensitive profile fields leaked).
 if(req.method==='GET'&&p==='/api/admin/contracts/expiring'){
  const ses=auth(req,'admin');
  const today=todayLocal(),midnight=Date.parse(today+'T00:00:00Z');
  const employees=db.prepare(`SELECT u.id,u.display_name,u.employee_number,
   COALESCE(cu.name,'Induk / Belum Ditempatkan') placement
   FROM users u LEFT JOIN company_units cu ON cu.id=u.company_unit_id AND cu.tenant_id=u.tenant_id
   WHERE u.tenant_id=? AND u.role NOT IN ('admin','direktur','leader','gm') AND u.active=1 AND u.archived_at IS NULL
   ORDER BY u.display_name`).all(ses.tenant_id);
  const upcoming=[],expired=[];
  for(const employee of employees){
   const profile=readEmployeeProfile(ses.tenant_id,employee.id);
   const end=profile.contract_end;
   if(!end||!dateOK(end))continue;
   const days=Math.round((Date.parse(end+'T00:00:00Z')-midnight)/86400000);
   if(days>30)continue;
   const item={id:employee.id,display_name:employee.display_name,employee_number:employee.employee_number||'',
    placement:employee.placement,employment_status:profile.employment_status||'',
    contract_company:profile.contract_company||'',contract_start:profile.contract_start||'',
    contract_end:end,contract_duration:profile.contract_duration||'',days_remaining:days};
   if(days<0)expired.push(item);else upcoming.push(item);
  }
  upcoming.sort((a,b)=>a.days_remaining-b.days_remaining||a.display_name.localeCompare(b.display_name));
  expired.sort((a,b)=>b.days_remaining-a.days_remaining||a.display_name.localeCompare(b.display_name));
  return send(res,200,{today,threshold_days:30,upcoming,expired,counts:{upcoming:upcoming.length,critical:upcoming.filter(x=>x.days_remaining<=7).length,expired:expired.length}});
 }
  // CONSOLIDATED-23NOV: HR-only CSV report, filtered by the same placement scope as attendance.
  if(req.method==='GET'&&p==='/api/admin/contracts/expiring.csv'){
   const ses=auth(req,'admin'),scope=companyScope(ses),today=todayLocal(),midnight=Date.parse(today+'T00:00:00Z');
   const where=scope.where?' AND '+scope.where:'';
   const employees=db.prepare(`SELECT u.id,u.display_name,u.employee_number,
    COALESCE(cu.name,'Induk / Belum Ditempatkan') placement
    FROM users u LEFT JOIN company_units cu ON cu.id=u.company_unit_id AND cu.tenant_id=u.tenant_id
    WHERE u.tenant_id=? AND u.role NOT IN ('admin','direktur','leader','gm') AND u.active=1 AND u.archived_at IS NULL ${where}
    ORDER BY u.display_name`).all(ses.tenant_id,...scope.args);
   const result=[['Perusahaan Penempatan','No Karyawan','Nama','Status Karyawan','Perusahaan Kontrak Kerja','Mulai Kontrak','Akhir Kontrak','Durasi Kontrak (Bulan)','Sisa Hari','Status Kontrak']];
   for(const u of employees){
    const profile=readEmployeeProfile(ses.tenant_id,u.id),end=profile.contract_end;
    if(!end||!dateOK(end))continue;
    const days=Math.round((Date.parse(end+'T00:00:00Z')-midnight)/86400000);
    if(days>30)continue;
    result.push([u.placement,u.employee_number||'',u.display_name,profile.employment_status||'',profile.contract_company||'',
     profile.contract_start||'',end,profile.contract_duration||'',days,
     days<0?'KEDALUWARSA':days<=7?'KRITIS H-'+days:'MENDEKATI H-'+days]);
   }
   audit(ses,'contract.export','report',null,'Cakupan '+scope.name+'; '+(result.length-1)+' karyawan');
   return csvReply(res,'OPEN_ATTENDANCE_Kontrak_'+(scope.raw==='all'?'SEMUA':scope.raw==='parent'?'INDUK':'UNIT_'+scope.raw)+'_WITA.csv',result,{textColumns:[1]});
  }

 // v7.8.3: Master Admin-only role catalogue, not job title / jabatan.
 if(req.method==='GET'&&p==='/api/admin/account-roles'){
  const s=masterAuth(req);
  const rows=db.prepare(`SELECT ar.code,ar.label,ar.access_level,ar.protected,COUNT(u.id) used_count
    FROM account_roles ar LEFT JOIN users u ON u.tenant_id=ar.tenant_id AND u.role=ar.code
    WHERE ar.tenant_id=? GROUP BY ar.code ORDER BY CASE ar.code WHEN 'admin' THEN 0 WHEN 'direktur' THEN 1 WHEN 'employee' THEN 2 WHEN 'leader' THEN 3 WHEN 'gm' THEN 4 WHEN 'kepala_gudang' THEN 5 ELSE 6 END,ar.label`).all(s.tenant_id);
  return send(res,200,{roles:rows,master:true});
 }
 if(req.method==='POST'&&p==='/api/admin/account-roles'){
  const s=masterAuth(req),b=await parseBody(req),label=text(b.label,60);
  if((label.length<3&&label.toUpperCase()!=='GM')||label.length>60||/[\x00-\x1f\x7f<>]/.test(label))fail(400,'Nama role harus 3–60 karakter (GM diperbolehkan)');
  const slug=label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,23);
  if(!slug)fail(400,'Nama role harus mengandung huruf atau angka');
  if(['direktur','admin','master_admin'].includes(slug))fail(403,'Role DIREKTUR dan Master Admin hanya dikelola sebagai role khusus.');
  // Deleted built-in roles can be restored using their original permissions.
  const builtins={leader:['leader','leader'],gm:['gm','gm'],kepala_gudang:['kepala_gudang','employee']};
  const preset=builtins[slug];
  const code=preset?preset[0]:'custom_'+slug;
  const access=preset?preset[1]:'employee';
  if(db.prepare('SELECT code FROM account_roles WHERE tenant_id=? AND (code=? OR label=? COLLATE NOCASE)').get(s.tenant_id,code,label))fail(409,'Role sudah ada');
  db.prepare('INSERT INTO account_roles(tenant_id,code,label,access_level,protected) VALUES(?,?,?,?,0)').run(s.tenant_id,code,label,access);
  audit(s,'account_role.create','account_role',null,code+' / '+label);
  return send(res,201,{ok:true,code});
 }
 const roleApi=/^\/api\/admin\/account-roles\/([a-z0-9_]{1,32})$/.exec(p);
 if(roleApi&&req.method==='PATCH'){
  const s=masterAuth(req),code=roleApi[1],b=await parseBody(req),label=text(b.label,60);
  const role=accountRole(s.tenant_id,code);if(!role)fail(404,'Role tidak ditemukan');
  if(role.protected)fail(403,'Role inti tidak bisa diganti namanya');
  if((label.length<3&&label.toUpperCase()!=='GM')||/[\x00-\x1f\x7f<>]/.test(label))fail(400,'Nama role tidak valid');
  if(db.prepare('SELECT code FROM account_roles WHERE tenant_id=? AND code<>? AND label=? COLLATE NOCASE').get(s.tenant_id,code,label))fail(409,'Nama role sudah dipakai');
  db.prepare('UPDATE account_roles SET label=? WHERE tenant_id=? AND code=?').run(label,s.tenant_id,code);
  audit(s,'account_role.rename','account_role',null,code+' / '+label);
  return send(res,200,{ok:true});
 }
 if(roleApi&&req.method==='DELETE'){
  const s=masterAuth(req),code=roleApi[1],role=accountRole(s.tenant_id,code);
  if(!role)fail(404,'Role tidak ditemukan');
  if(role.protected)fail(403,'Role Master Admin, DIREKTUR dan Karyawan tidak dapat dihapus');
  const assigned=db.prepare('SELECT COUNT(*) n FROM users WHERE tenant_id=? AND role=?').get(s.tenant_id,code).n;
  if(assigned)fail(409,`Role masih dipakai ${assigned} akun (termasuk arsip). Pindahkan role akun dahulu.`);
  db.prepare('DELETE FROM account_roles WHERE tenant_id=? AND code=? AND protected=0').run(s.tenant_id,code);
  audit(s,'account_role.delete','account_role',null,code+' / '+role.label);
  return send(res,200,{ok:true});
 }
 if(req.method==='GET'&&p==='/api/admin/users'){
  const s=auth(req,'admin');const archived=url.searchParams.get('archived')==='1';
  const archiveClause=archived?'u.archived_at IS NOT NULL':'u.archived_at IS NULL';
  const rows=jsonRows(`SELECT staff.*, EXISTS (
    SELECT 1 FROM reg_employee_dossiers d WHERE d.user_id=staff.id AND d.tenant_id=?
  ) AS registered_via_dpp FROM (${publicUser} WHERE u.tenant_id=? AND ${archiveClause}) staff
    ORDER BY staff.role, staff.display_name LIMIT 1000`,s.tenant_id,s.tenant_id);
  // Only expose the employment category to the company admin; full HR data remains encrypted and separate.
  for(const row of rows){
   row.registered_via_dpp=Boolean(row.registered_via_dpp);
   const detail=readEmployeeProfile(s.tenant_id,row.id);
   row.employment_status=['TETAP','OOS','KONTRAK'].includes(detail.employment_status)?(detail.employment_status==='OOS'?'OUTSOURCING':detail.employment_status):'';
  }
  return send(res,200,{rows});
 }
 if(req.method==='POST'&&p==='/api/admin/users'){
  const s=auth(req,'admin'),b=await parseBody(req);const display=text(b.display_name,100),username=b.auto_username===true?uniqueEmployeeUsername(s.tenant_id,display):text(b.username,40).toLowerCase(),pass=String(b.password||''),number=text(b.employee_number,40),role=text(b.role,32);
  if(!/^[a-zA-Z0-9._-]{3,40}$/.test(username)||display.length<2||pass.length<12||pass.length>128||!accountRole(s.tenant_id,role))fail(400,'Username 3–40 karakter; nama minimal 2; password minimal 12; pilih role yang valid');
  if(role==='admin')fail(403,'Aplikasi menggunakan satu Master Admin. Role admin tambahan tidak dapat dibuat.');
  if(role==='direktur'){
    if(!isMasterOwner(s))fail(403,'Hanya Master Admin utama yang boleh menunjuk satu DIREKTUR.');
    if(db.prepare("SELECT id FROM users WHERE tenant_id=? AND role='direktur' LIMIT 1").get(s.tenant_id))fail(409,'Akun DIREKTUR sudah tersedia. Maksimal satu akun.');
  }
  if(db.prepare('SELECT id FROM users WHERE tenant_id=? AND username=? COLLATE NOCASE').get(s.tenant_id,username))fail(409,'Username sudah dipakai');
  const foreign={department_id:'departments',position_id:'positions',shift_id:'shifts',location_id:'locations'};
  const vals={};for(const [k,t] of Object.entries(foreign))vals[k]=validatedId(s.tenant_id,t,positiveInt(b[k]));
  const companyUnitId=validatedId(s.tenant_id,'company_units',positiveInt(b.company_unit_id));
  const leaderId=staffRole(s.tenant_id,role)?positiveInt(b.leader_id):null;
  if(leaderId&&!db.prepare("SELECT id FROM users WHERE id=? AND tenant_id=? AND role='leader' AND active=1 AND archived_at IS NULL").get(leaderId,s.tenant_id))fail(400,'Leader bukan anggota perusahaan ini');
  if(staffRole(s.tenant_id,role)&&!vals.shift_id)vals.shift_id=db.prepare('SELECT id FROM shifts WHERE tenant_id=? AND name=?').get(s.tenant_id,'Reguler')?.id||null;
  if(b.profile)checkedProfile(b.profile);
  if(b.profile?.contract_company && !db.prepare('SELECT id FROM contract_companies WHERE tenant_id=? AND name=? COLLATE NOCASE').get(s.tenant_id,b.profile.contract_company))fail(400,'Perusahaan kontrak tidak ada di pengaturan. Tambahkan terlebih dahulu.');
  let id;
  db.exec('BEGIN IMMEDIATE');
  try{
   id=Number(db.prepare('INSERT INTO users(tenant_id,username,password_hash,role,display_name,employee_number,department_id,position_id,shift_id,location_id,break_enabled,leader_id,company_unit_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(s.tenant_id,username,hashPass(pass),role,display,number,vals.department_id,vals.position_id,vals.shift_id,vals.location_id,staffRole(s.tenant_id,role)&&b.break_enabled===true?1:0,leaderId,companyUnitId).lastInsertRowid);
   if(b.profile)saveEmployeeProfile(s.tenant_id,id,b.profile);
   audit(s,'user.create','user',id,username+' / '+role);
   db.exec('COMMIT');
  }catch(err){if(db.isTransaction)db.exec('ROLLBACK');throw err;}
  return send(res,201,{ok:true,id,username});
 }
 const resetUserPassword=/^\/api\/admin\/users\/(\d+)\/reset-password$/.exec(p);
 if(req.method==='POST'&&resetUserPassword){
  const s=auth(req,'admin'),id=Number(resetUserPassword[1]),b=await parseBody(req);
  const next=passwordPolicy(b.new_password),confirm=String(b.confirm_password??'');
  if(next!==confirm)fail(400,'Konfirmasi password baru tidak cocok.');
  const user=db.prepare('SELECT id,role,display_name,active,archived_at FROM users WHERE id=? AND tenant_id=?').get(id,s.tenant_id);
  if(!user)fail(404,'Karyawan tidak ditemukan pada perusahaan ini.');
  const canReset=staffRole(s.tenant_id,user.role)||(user.role==='direktur'&&isMasterOwner(s));
  if(!canReset||!user.active||user.archived_at)fail(403,'Tidak diizinkan mereset password akun tersebut.');
  db.exec('BEGIN IMMEDIATE');
  try{
   db.prepare('UPDATE users SET password_hash=? WHERE id=? AND tenant_id=?').run(hashPass(next),id,s.tenant_id);
   db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
   audit(s,'user.password_reset','user',id,'Admin mereset password karyawan '+user.display_name+'; semua sesi dicabut');
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return send(res,200,{ok:true,message:'Password karyawan berhasil direset. Semua sesi lama dicabut.'});
 }
 const archiveUser=/^\/api\/admin\/users\/(\d+)\/archive$/.exec(p);
 if(req.method==='POST'&&archiveUser){
  const s=auth(req,'admin'),id=Number(archiveUser[1]),b=await parseBody(req);
  const u=db.prepare('SELECT id,role,display_name,archived_at FROM users WHERE id=? AND tenant_id=?').get(id,s.tenant_id);
  if(!u)fail(404,'Akun tidak ditemukan di perusahaan ini');
  if(!staffRole(s.tenant_id,u.role))fail(403,'Hanya akun dengan akses karyawan yang boleh diarsipkan');
  if(u.archived_at)fail(409,'Karyawan sudah diarsipkan');
  if(text(b.confirm_name,100)!==u.display_name)fail(400,'Ketik nama karyawan secara tepat untuk konfirmasi');
  db.exec('BEGIN IMMEDIATE');
  try{
   db.prepare('UPDATE users SET active=0,archived_at=? WHERE id=? AND tenant_id=? AND archived_at IS NULL').run(new Date().toISOString(),id,s.tenant_id);
   db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
   for(const table of ['face_templates','face_challenges','face_proofs'])db.prepare(`DELETE FROM ${table} WHERE tenant_id=? AND user_id=?`).run(s.tenant_id,id);
   audit(s,'user.archive','user',id,'Akun karyawan diarsipkan: '+u.display_name);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return send(res,200,{ok:true,message:'Karyawan dihapus dari daftar aktif. Riwayat tetap tersimpan untuk audit.'});
 }
 const restoreUser=/^\/api\/admin\/users\/(\d+)\/restore$/.exec(p);
 if(req.method==='POST'&&restoreUser){
  const s=auth(req,'admin'),id=Number(restoreUser[1]);
  const u=db.prepare('SELECT id,role,display_name,archived_at FROM users WHERE id=? AND tenant_id=?').get(id,s.tenant_id);
  if(!u||!u.archived_at)fail(404,'Karyawan tidak ditemukan dalam arsip');
  if(!staffRole(s.tenant_id,u.role))fail(403,'Hanya akun dengan akses karyawan yang dapat dipulihkan');
  db.prepare('UPDATE users SET active=1,archived_at=NULL WHERE id=? AND tenant_id=?').run(id,s.tenant_id);
  audit(s,'user.restore','user',id,'Karyawan dipulihkan: '+u.display_name);
  return send(res,200,{ok:true});
 }
 const editUser=/^\/api\/admin\/users\/(\d+)$/.exec(p);
 if(req.method==='PATCH'&&editUser){
  const s=auth(req,'admin'),id=Number(editUser[1]),b=await parseBody(req),u=db.prepare('SELECT id,role,archived_at FROM users WHERE id=? AND tenant_id=?').get(id,s.tenant_id);
  if(!u||u.archived_at)fail(404,'Akun tidak ditemukan pada daftar aktif');
  if(u.role==='admin'&&s.id!==id)fail(403,'Master Admin utama tidak boleh diubah oleh akun lain.');
  if(u.role==='direktur'&&s.id!==id&&!isMasterOwner(s))fail(403,'Hanya Master Admin yang boleh mengubah akun DIREKTUR.');
  const display=text(b.display_name,100),number=text(b.employee_number,40),active=b.active?1:0;
  if(display.length<2)fail(400,'Nama minimal 2 karakter');if(id===s.id&&!active)fail(400,'Tidak boleh menonaktifkan akun sendiri');
  const foreign={department_id:'departments',position_id:'positions',shift_id:'shifts',location_id:'locations'},vals={};for(const [k,t] of Object.entries(foreign))vals[k]=validatedId(s.tenant_id,t,positiveInt(b[k]));
  if(typeof b.break_enabled!=='boolean')fail(400,'Pengaturan istirahat harus berupa pilihan Ya/Tidak');
  if(Object.prototype.hasOwnProperty.call(b,'new_password'))fail(400,'Gunakan menu Reset Password khusus, bukan Edit Karyawan.');
  let nextRole=u.role;
  if(Object.prototype.hasOwnProperty.call(b,'role')){
    if(!accountRole(s.tenant_id,b.role))fail(400,'Role tidak valid');
    if(u.role==='admin'&&b.role!=='admin')fail(403,'Master Admin tidak dapat diubah melalui Edit Karyawan');
    if(u.role!=='admin'&&b.role==='admin')fail(403,'Tidak boleh membuat Master Admin kedua');
    if(b.role==='direktur'&&u.role!=='direktur'){
      if(!isMasterOwner(s))fail(403,'Hanya Master Admin boleh menunjuk DIREKTUR.');
      if(db.prepare("SELECT id FROM users WHERE tenant_id=? AND role='direktur' AND id<>? LIMIT 1").get(s.tenant_id,id))fail(409,'Akun DIREKTUR sudah ada. Maksimal satu akun.');
    }
    if(u.role==='direktur'&&b.role!=='direktur'&&!isMasterOwner(s))fail(403,'Hanya Master Admin boleh mengganti role DIREKTUR.');
    nextRole=b.role;
    if(u.role==='leader'&&nextRole!=='leader'&&db.prepare('SELECT id FROM users WHERE tenant_id=? AND leader_id=? AND archived_at IS NULL LIMIT 1').get(s.tenant_id,id))fail(409,'Pindahkan anggota tim ke Leader lain terlebih dahulu');
  }
  const companyUnitId=validatedId(s.tenant_id,'company_units',positiveInt(b.company_unit_id));
  const leaderId=staffRole(s.tenant_id,nextRole)?positiveInt(b.leader_id):null;
  if(leaderId&&!db.prepare("SELECT id FROM users WHERE id=? AND tenant_id=? AND role='leader' AND active=1 AND archived_at IS NULL").get(leaderId,s.tenant_id))fail(400,'Leader tidak ditemukan pada perusahaan ini');
  if(b.profile)checkedProfile(b.profile);
  if(b.profile?.contract_company && !db.prepare('SELECT id FROM contract_companies WHERE tenant_id=? AND name=? COLLATE NOCASE').get(s.tenant_id,b.profile.contract_company))fail(400,'Perusahaan kontrak tidak ada di pengaturan. Tambahkan terlebih dahulu.');
  db.exec('BEGIN IMMEDIATE');
  try{
   db.prepare('UPDATE users SET display_name=?,employee_number=?,active=?,department_id=?,position_id=?,shift_id=?,location_id=?,break_enabled=?,leader_id=?,role=?,company_unit_id=? WHERE id=? AND tenant_id=?').run(display,number,active,vals.department_id,vals.position_id,vals.shift_id,vals.location_id,staffRole(s.tenant_id,nextRole)&&b.break_enabled?1:0,leaderId,nextRole,companyUnitId,id,s.tenant_id);
   if(b.profile)saveEmployeeProfile(s.tenant_id,id,b.profile);
   audit(s,'user.update','user',id,display+' / active='+active);
   db.exec('COMMIT');
  }catch(err){if(db.isTransaction)db.exec('ROLLBACK');throw err;}
  return send(res,200,{ok:true});
 }
 if(req.method==='GET'&&p==='/api/approvals'){
  const s=approver(req);const rows=s.role==='leader'?db.prepare(leaveSelect+" WHERE lr.tenant_id=? AND u.leader_id=? ORDER BY CASE lr.status WHEN 'pending' THEN 0 ELSE 1 END, lr.id DESC LIMIT 500").all(s.tenant_id,s.id):db.prepare(leaveSelect+" WHERE lr.tenant_id=? ORDER BY CASE lr.status WHEN 'pending' THEN 0 ELSE 1 END, lr.id DESC LIMIT 500").all(s.tenant_id);
  return send(res,200,{rows});
 }
 const reviewV6=/^\/api\/approvals\/(\d+)\/review$/.exec(p);
 if(req.method==='POST'&&reviewV6){
  const s=approver(req),id=Number(reviewV6[1]),b=await parseBody(req),decision=text(b.decision,20),note=text(b.note,500);
  if(!['approved','rejected'].includes(decision))fail(400,'Keputusan tidak dikenal');
  const target=db.prepare("SELECT lr.id,lr.user_id,u.leader_id FROM leave_requests lr JOIN users u ON u.id=lr.user_id AND u.tenant_id=lr.tenant_id WHERE lr.id=? AND lr.tenant_id=? AND lr.status='pending'").get(id,s.tenant_id);
  if(!target)fail(409,'Pengajuan tidak ditemukan atau sudah diproses');
  if(s.role==='leader'&&target.leader_id!==s.id)fail(403,'Pengajuan bukan dari anggota tim Anda');
  const r=db.prepare("UPDATE leave_requests SET status=?,review_note=?,reviewer_id=?,reviewed_at=? WHERE id=? AND tenant_id=? AND status='pending'").run(decision,note,s.id,new Date().toISOString(),id,s.tenant_id);
  if(!r.changes)fail(409,'Pengajuan sudah diproses');audit(s,'leave.'+decision,'leave',id,note);return send(res,200,{ok:true});
 }
 if(req.method==='GET'&&p==='/api/admin/leaves'){
  const s=auth(req,'admin');return send(res,200,{rows:jsonRows(leaveSelect+' WHERE lr.tenant_id=? ORDER BY CASE lr.status WHEN \'pending\' THEN 0 ELSE 1 END, lr.id DESC LIMIT 500',s.tenant_id)});
 }
 const review=/^\/api\/admin\/leaves\/(\d+)\/review$/.exec(p);
 if(req.method==='POST'&&review){
  const s=auth(req,'admin'),id=Number(review[1]),b=await parseBody(req),decision=text(b.decision,20),note=text(b.note,500);
  if(!['approved','rejected'].includes(decision))fail(400,'Keputusan tidak dikenal');
  const r=db.prepare("UPDATE leave_requests SET status=?,review_note=?,reviewer_id=?,reviewed_at=? WHERE id=? AND tenant_id=? AND status='pending'").run(decision,note,s.id,new Date().toISOString(),id,s.tenant_id);
  if(!r.changes)fail(409,'Pengajuan tidak ditemukan atau sudah diproses');audit(s,'leave.'+decision,'leave',id,note);return send(res,200,{ok:true});
 }
 // V7: placement companies under one master tenant/database; NOT separate tenant accounts.
 if(req.method==='GET'&&p==='/api/admin/company-units'){
  const s=auth(req,'admin');return send(res,200,{rows:jsonRows('SELECT cu.id,cu.name,cu.active,COUNT(u.id) employee_count FROM company_units cu LEFT JOIN users u ON u.company_unit_id=cu.id AND u.tenant_id=cu.tenant_id AND u.archived_at IS NULL WHERE cu.tenant_id=? GROUP BY cu.id ORDER BY cu.name',s.tenant_id)});
 }
 if(req.method==='POST'&&p==='/api/admin/company-units'){
  const s=auth(req,'admin'),b=await parseBody(req),name=text(b.name,100);
  if(name.length<2||/[\x00-\x1f\x7f]/.test(name))fail(400,'Nama perusahaan 2–100 karakter');
  if(db.prepare('SELECT id FROM company_units WHERE tenant_id=? AND name=? COLLATE NOCASE').get(s.tenant_id,name))fail(409,'Nama perusahaan sudah ada');
  const r=db.prepare('INSERT INTO company_units(tenant_id,name,created_at) VALUES(?,?,?)').run(s.tenant_id,name,new Date().toISOString());
  audit(s,'company_unit.create','company_unit',Number(r.lastInsertRowid),name);return send(res,201,{ok:true,id:Number(r.lastInsertRowid)});
 }
 const companyUnitRoute=/^\/api\/admin\/company-units\/(\d+)$/.exec(p);
 if(companyUnitRoute&&req.method==='PATCH'){
  const s=auth(req,'admin'),id=Number(companyUnitRoute[1]),b=await parseBody(req),name=text(b.name,100);
  if(name.length<2)fail(400,'Nama perusahaan minimal 2 karakter');
  if(db.prepare('SELECT id FROM company_units WHERE tenant_id=? AND name=? COLLATE NOCASE AND id<>?').get(s.tenant_id,name,id))fail(409,'Nama perusahaan sudah ada');
  if(!db.prepare('UPDATE company_units SET name=? WHERE tenant_id=? AND id=?').run(name,s.tenant_id,id).changes)fail(404,'Perusahaan tidak ditemukan');
  audit(s,'company_unit.rename','company_unit',id,name);return send(res,200,{ok:true});
 }
 if(companyUnitRoute&&req.method==='DELETE'){
  const s=auth(req,'admin'),id=Number(companyUnitRoute[1]);
  const item=db.prepare('SELECT name FROM company_units WHERE tenant_id=? AND id=?').get(s.tenant_id,id);
  if(!item)fail(404,'Perusahaan tidak ditemukan');
  if(db.prepare('SELECT id FROM users WHERE tenant_id=? AND company_unit_id=? LIMIT 1').get(s.tenant_id,id))fail(409,'Perusahaan masih digunakan karyawan. Pindahkan penempatan karyawan sebelum menghapus.');
  db.prepare('DELETE FROM company_units WHERE tenant_id=? AND id=?').run(s.tenant_id,id);
  audit(s,'company_unit.delete','company_unit',id,item.name);return send(res,200,{ok:true});
 }
 // v7.4: HR contract-company references (not tenants, not login accounts).
 if(req.method==='POST'&&p==='/api/admin/contract-companies'){
  const a=auth(req,'admin'),b=await parseBody(req),name=text(b.name,140);
  if(name.length<2||/[\x00-\x1f\x7f]/.test(name))fail(400,'Nama perusahaan kontrak 2–140 karakter');
  if(db.prepare('SELECT id FROM contract_companies WHERE tenant_id=? AND name=? COLLATE NOCASE').get(a.tenant_id,name))fail(409,'Nama perusahaan kontrak sudah tersedia');
  const r=db.prepare('INSERT INTO contract_companies(tenant_id,name) VALUES(?,?)').run(a.tenant_id,name);
  audit(a,'contract_company.create','contract_company',Number(r.lastInsertRowid),name);
  return send(res,201,{ok:true,id:Number(r.lastInsertRowid)});
 }
 const contractRoute=/^\/api\/admin\/contract-companies\/(\d+)$/.exec(p);
 if(contractRoute&&req.method==='PATCH'){
  const a=auth(req,'admin'),id=Number(contractRoute[1]),b=await parseBody(req),name=text(b.name,140);
  const item=db.prepare('SELECT name FROM contract_companies WHERE tenant_id=? AND id=?').get(a.tenant_id,id);
  if(!item)fail(404,'Perusahaan kontrak tidak ditemukan');
  if(name.length<2||/[\x00-\x1f\x7f]/.test(name))fail(400,'Nama perusahaan kontrak 2–140 karakter');
  const dup=db.prepare('SELECT id FROM contract_companies WHERE tenant_id=? AND id<>? AND name=? COLLATE NOCASE').get(a.tenant_id,id,name);
  if(dup)fail(409,'Nama perusahaan kontrak sudah tersedia');
  db.prepare('UPDATE contract_companies SET name=? WHERE tenant_id=? AND id=?').run(name,a.tenant_id,id);
  audit(a,'contract_company.update','contract_company',id,`${item.name} -> ${name}`);
  return send(res,200,{ok:true});
 }
 if(contractRoute&&req.method==='DELETE'){
  const a=auth(req,'admin'),id=Number(contractRoute[1]);
  const item=db.prepare('SELECT name FROM contract_companies WHERE tenant_id=? AND id=?').get(a.tenant_id,id);
  if(!item)fail(404,'Perusahaan kontrak tidak ditemukan');
  db.prepare('DELETE FROM contract_companies WHERE tenant_id=? AND id=?').run(a.tenant_id,id);
  audit(a,'contract_company.delete','contract_company',id,item.name);
  return send(res,200,{ok:true,warning:'Referensi lama pada arsip HR tetap terbaca sebagai teks lama sampai diedit manual.'});
 }
 // v6.7: edit ONLY the current company's display name. Do not create or merge tenants.
 if(req.method==='PATCH'&&p==='/api/admin/company'){
  const s=auth(req,'admin'),b=await parseBody(req);
  const name=text(b.name,100);
  if(name.length<3||name.length>100||/[\x00-\x1F\x7F]/.test(name))fail(400,'Nama perusahaan harus 3–100 karakter tanpa karakter kontrol.');
  const exists=db.prepare('SELECT id FROM tenants WHERE name=? COLLATE NOCASE AND id<>?').get(name,s.tenant_id);
  if(exists)fail(409,'Nama perusahaan sudah digunakan pada data lain. Hubungi administrator untuk migrasi aman.');
  const previous=db.prepare('SELECT name FROM tenants WHERE id=?').get(s.tenant_id);
  if(!previous)fail(404,'Perusahaan tidak ditemukan.');
  const result=db.prepare('UPDATE tenants SET name=? WHERE id=?').run(name,s.tenant_id);
  if(result.changes!==1)fail(409,'Gagal memperbarui perusahaan.');
  audit(s,'company.rename','tenant',s.tenant_id,`Nama perusahaan: ${previous.name} -> ${name}`);
  return send(res,200,{ok:true,company:{id:s.tenant_id,name}});
 }
 if(req.method==='GET'&&p==='/api/admin/config'){
  const s=auth(req,'admin');return send(res,200,{company:db.prepare('SELECT id,name,code FROM tenants WHERE id=?').get(s.tenant_id),departments:jsonRows('SELECT * FROM departments WHERE tenant_id=? ORDER BY name',s.tenant_id),positions:jsonRows('SELECT * FROM positions WHERE tenant_id=? ORDER BY name',s.tenant_id),shifts:jsonRows('SELECT * FROM shifts WHERE tenant_id=? ORDER BY name',s.tenant_id),locations:jsonRows('SELECT * FROM locations WHERE tenant_id=? ORDER BY id',s.tenant_id),company_units:jsonRows('SELECT cu.id,cu.name,COUNT(u.id) employee_count FROM company_units cu LEFT JOIN users u ON u.tenant_id=cu.tenant_id AND u.company_unit_id=cu.id WHERE cu.tenant_id=? GROUP BY cu.id ORDER BY cu.name',s.tenant_id),contract_companies:jsonRows('SELECT id,name FROM contract_companies WHERE tenant_id=? ORDER BY name',s.tenant_id),employment_statuses:['TETAP','OOS','KONTRAK']});
 }
 const config=/^\/api\/admin\/(departments|positions|shifts|locations)$/.exec(p);
 if(req.method==='POST'&&config){
  const s=auth(req,'admin'),b=await parseBody(req),type=config[1],name=text(b.name,80);
  if(name.length<2)fail(400,'Nama minimal 2 karakter');let id;
  if(type==='departments'||type==='positions'){
    if(db.prepare(`SELECT id FROM ${type} WHERE tenant_id=? AND name=?`).get(s.tenant_id,name))fail(409,'Nama sudah digunakan');
    id=Number(db.prepare(`INSERT INTO ${type}(tenant_id,name) VALUES(?,?)`).run(s.tenant_id,name).lastInsertRowid);
  } else if(type==='shifts'){
    const start=text(b.start_time,5),end=text(b.end_time,5),grace=Number(b.grace_minutes||0),br=breakTimesFromInput(b);
    if(!timeOK(start)||!timeOK(end)||!Number.isInteger(grace)||grace<0||grace>120)fail(400,'Format shift atau toleransi tidak valid');
    if(br.start&&(clockMinutes(br.start)<clockMinutes(start)||clockMinutes(br.end)>clockMinutes(end)))fail(400,'Jadwal istirahat harus berada dalam jam kerja.');
    id=Number(db.prepare('INSERT INTO shifts(tenant_id,name,start_time,end_time,grace_minutes,break_start_time,break_end_time) VALUES(?,?,?,?,?,?,?)').run(s.tenant_id,name,start,end,grace,br.start,br.end).lastInsertRowid);
  } else {
    const lat=Number(b.lat),lon=Number(b.lon),radius=Number(b.radius);
    if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isInteger(radius)||radius<10||radius>1000000)fail(400,'Koordinat atau radius tidak valid');
    id=Number(db.prepare('INSERT INTO locations(tenant_id,name,lat,lon,radius) VALUES(?,?,?,?,?)').run(s.tenant_id,name,lat,lon,radius).lastInsertRowid);
  }
  audit(s,'config.create',type,id,name);return send(res,201,{ok:true,id});
 }
 // V5.8: Hapus divisi/jabatan hanya dalam tenant saat ini.
 // Karyawan yang masih memakai pilihan tersebut tetap ada; referensinya dilepas.
 const deleteCategory=/^\/api\/admin\/(departments|positions)\/(\d+)$/.exec(p);
 if(req.method==='DELETE'&&deleteCategory){
  const s=auth(req,'admin'),type=deleteCategory[1],id=Number(deleteCategory[2]);
  if(!Number.isSafeInteger(id)||id<=0)fail(400,'ID tidak valid');
  const column=type==='departments'?'department_id':'position_id';
  db.exec('BEGIN IMMEDIATE');
  try{
   const row=db.prepare(`SELECT id,name FROM ${type} WHERE id=? AND tenant_id=?`).get(id,s.tenant_id);
   if(!row){db.exec('ROLLBACK');fail(404,'Divisi atau jabatan tidak ditemukan');}
   const count=db.prepare(`SELECT COUNT(*) AS n FROM users WHERE tenant_id=? AND ${column}=?`).get(s.tenant_id,id).n;
   db.prepare(`UPDATE users SET ${column}=NULL WHERE tenant_id=? AND ${column}=?`).run(s.tenant_id,id);
   const result=db.prepare(`DELETE FROM ${type} WHERE tenant_id=? AND id=?`).run(s.tenant_id,id);
   if(result.changes!==1)throw new Error('Gagal menghapus pilihan');
   audit(s,'config.delete',type,id,`${row.name}; ${count} akun dilepas dari ${column}`);
   db.exec('COMMIT');
   return send(res,200,{ok:true,affected_users:count});
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}
 }
 // v7.4.6: Hapus lokasi/shift bila tidak dipakai, dengan perlindungan relasi dan audit.
 const deleteScheduleLocation=/^\/api\/admin\/(locations|shifts)\/(\d+)$/.exec(p);
 if(req.method==='DELETE'&&deleteScheduleLocation){
  const a=auth(req,'admin'),type=deleteScheduleLocation[1],id=Number(deleteScheduleLocation[2]);
  if(!Number.isSafeInteger(id)||id<=0)fail(400,'ID tidak valid');
  const item=db.prepare(`SELECT id,name FROM ${type} WHERE id=? AND tenant_id=?`).get(id,a.tenant_id);
  if(!item)fail(404,type==='locations'?'Lokasi tidak ditemukan':'Shift tidak ditemukan');
  const total=db.prepare(`SELECT COUNT(*) n FROM ${type} WHERE tenant_id=?`).get(a.tenant_id).n;
  if(total<=1)fail(409,type==='locations'?'Lokasi terakhir tidak boleh dihapus. Buat lokasi pengganti terlebih dahulu.':'Shift terakhir tidak boleh dihapus. Buat shift pengganti terlebih dahulu.');
  const col=type==='locations'?'location_id':'shift_id';
  const people=db.prepare(`SELECT COUNT(*) n FROM users WHERE tenant_id=? AND ${col}=?`).get(a.tenant_id,id).n;
  if(people)fail(409,`${type==='locations'?'Lokasi':'Shift'} masih dipakai ${people} akun. Edit karyawan dan pindahkan penugasannya sebelum menghapus.`);
  if(type==='locations'){
   const history=db.prepare('SELECT COUNT(*) n FROM attendance WHERE tenant_id=? AND location_id=?').get(a.tenant_id,id).n;
   if(history)fail(409,`Lokasi masih direferensikan ${history} catatan presensi. Demi histori, nonaktifkan lokasi daripada menghapusnya.`);
  }
  const deleted=db.prepare(`DELETE FROM ${type} WHERE tenant_id=? AND id=?`).run(a.tenant_id,id);
  if(deleted.changes!==1)fail(409,'Gagal menghapus pengaturan');
  audit(a,'config.delete',type,id,item.name);
  return send(res,200,{ok:true});
 }
 const editShift=/^\/api\/admin\/shifts\/(\d+)$/.exec(p);
 if(req.method==='PATCH'&&editShift){
  const s=auth(req,'admin'),id=Number(editShift[1]),b=await parseBody(req);
  const name=text(b.name,80),start=text(b.start_time,5),end=text(b.end_time,5),grace=Number(b.grace_minutes),br=breakTimesFromInput(b);
  if(name.length<2||!timeOK(start)||!timeOK(end)||start===end||!Number.isInteger(grace)||grace<0||grace>120)fail(400,'Nama, jam shift atau toleransi tidak valid');
  if(br.start&&(clockMinutes(br.start)<clockMinutes(start)||clockMinutes(br.end)>clockMinutes(end)))fail(400,'Jadwal istirahat harus berada dalam jam kerja.');
  const result=db.prepare('UPDATE shifts SET name=?,start_time=?,end_time=?,grace_minutes=?,break_start_time=?,break_end_time=? WHERE id=? AND tenant_id=?').run(name,start,end,grace,br.start,br.end,id,s.tenant_id);
  if(!result.changes)fail(404,'Shift tidak ditemukan');
  audit(s,'shift.update','shifts',id,`${name}: ${start}-${end} WITA / toleransi ${grace} menit`);
  return send(res,200,{ok:true});
 }
 const editLocation=/^\/api\/admin\/locations\/(\d+)$/.exec(p);
 if(req.method==='PATCH'&&editLocation){
  const s=auth(req,'admin'),id=Number(editLocation[1]),b=await parseBody(req),name=text(b.name,80),lat=Number(b.lat),lon=Number(b.lon),radius=Number(b.radius),active=b.active?1:0;
  if(name.length<2||!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isInteger(radius)||radius<10||radius>1000000)fail(400,'Pengaturan lokasi tidak valid');
  const r=db.prepare('UPDATE locations SET name=?,lat=?,lon=?,radius=?,active=? WHERE id=? AND tenant_id=?').run(name,lat,lon,radius,active,id,s.tenant_id);if(!r.changes)fail(404,'Lokasi tidak ditemukan');
  audit(s,'location.update','location',id,name+' radius '+radius);return send(res,200,{ok:true});
 }
 // Backwards compatibility for v2 location settings screen / historic routes.
 if(req.method==='GET'&&p==='/api/admin/settings'){
  const s=auth(req,'admin'),r=db.prepare('SELECT lat,lon,radius FROM locations WHERE tenant_id=? ORDER BY id LIMIT 1').get(s.tenant_id);return send(res,200,r||{});
 }
 if(req.method==='POST'&&p==='/api/admin/settings'){
  const s=auth(req,'admin'),b=await parseBody(req),lat=Number(b.lat),lon=Number(b.lon),radius=Number(b.radius);
  if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isInteger(radius)||radius<10||radius>1000000)fail(400,'Lokasi tidak valid');
  const old=db.prepare('SELECT id FROM locations WHERE tenant_id=? ORDER BY id LIMIT 1').get(s.tenant_id);if(!old)fail(404,'Lokasi tidak ditemukan');
  db.prepare('UPDATE locations SET lat=?,lon=?,radius=? WHERE id=? AND tenant_id=?').run(lat,lon,radius,old.id,s.tenant_id);audit(s,'location.update','location',old.id,'legacy settings');return send(res,200,{ok:true});
 }
 // v7.7.0: perusahaan penempatan is a subdivision within this authenticated tenant.
 // 'parent' means not assigned to a company_unit, not a separate tenant.
 function companyScope(authUser){
  const raw=url.searchParams.get('company_unit')||'all';
  if(raw==='all')return {raw,where:'',args:[],name:'Semua Perusahaan'};
  if(raw==='parent')return {raw,where:'u.company_unit_id IS NULL',args:[],name:'Induk / Belum Ditempatkan'};
  if(!/^[1-9]\d*$/.test(raw))fail(400,'Pilihan perusahaan tidak valid');
  const id=Number(raw);
  if(!Number.isSafeInteger(id))fail(400,'Pilihan perusahaan tidak valid');
  const company=db.prepare('SELECT id,name FROM company_units WHERE tenant_id=? AND id=?').get(authUser.tenant_id,id);
  if(!company)fail(404,'Perusahaan penempatan tidak ditemukan pada Open Attendance');
  return {raw,where:'u.company_unit_id=?',args:[id],name:company.name};
 }
 // v7.9.1: Master Admin-only comprehensive XLSX; one row per employee (not one row per event).
 // Re-authenticate before exporting HR/biographical data. Never expose password or biometrics.
 if(req.method==='POST'&&p==='/api/admin/export/employees.xlsx'){
  const s=masterAuth(req),b=await parseBody(req);
  const stored=db.prepare('SELECT password_hash FROM users WHERE tenant_id=? AND id=?').get(s.tenant_id,s.id);
  preventPasswordGuess(s.id,String(b.admin_password||''),stored.password_hash);
  const scope=companyScope(s),current=todayLocal();
  const from=url.searchParams.get('from')||current.slice(0,7)+'-01';
  const to=url.searchParams.get('to')||current;
  if(!dateOK(from)||!dateOK(to)||from>to||(Date.parse(to)-Date.parse(from))>92*86400000)
   fail(400,'Rentang laporan lengkap harus valid dan maksimal 93 hari');
  const where=scope.where?' AND '+scope.where:'';
  const includeArchived=b.include_archived===true;
  const people=db.prepare(`SELECT u.id,u.username,u.display_name,u.employee_number,u.role,u.active,u.archived_at,u.break_enabled,
   COALESCE(cu.name,'Open Attendance (INDUK / BELUM DITEMPATKAN)') company_name,
   COALESCE(d.name,'') department,COALESCE(p.name,'') position,
   COALESCE(ld.display_name,'') leader,COALESCE(loc.name,'') location,
   COALESCE(sh.name,'') shift,COALESCE(sh.start_time,'') shift_start,
   COALESCE(sh.end_time,'') shift_end
   FROM users u
   LEFT JOIN company_units cu ON cu.id=u.company_unit_id AND cu.tenant_id=u.tenant_id
   LEFT JOIN departments d ON d.id=u.department_id AND d.tenant_id=u.tenant_id
   LEFT JOIN positions p ON p.id=u.position_id AND p.tenant_id=u.tenant_id
   LEFT JOIN users ld ON ld.id=u.leader_id AND ld.tenant_id=u.tenant_id
   LEFT JOIN locations loc ON loc.id=u.location_id AND loc.tenant_id=u.tenant_id
   LEFT JOIN shifts sh ON sh.id=u.shift_id AND sh.tenant_id=u.tenant_id
   WHERE u.tenant_id=? AND u.role NOT IN ('admin','direktur') ${includeArchived?'':'AND u.archived_at IS NULL'} ${where}
   ORDER BY u.display_name,u.id LIMIT 1500`).all(s.tenant_id,...scope.args);
  const byId=new Map(people.map(u=>[u.id,{person:u,days:new Set(),checkouts:0,breaks:0,break_late_days:0,break_late_minutes:0,late_days:0,late_minutes:0,leaves:new Map(),pending:0}]));
  for(const a of db.prepare(`SELECT d.user_id,d.work_date,d.checkin_id,d.checkout_id,d.break_start_id,d.break_end_id,
    COALESCE(a.late_minutes,0) late_minutes,COALESCE(b.break_late_minutes,0) break_late_minutes FROM attendance_days d
    LEFT JOIN attendance a ON a.id=d.checkin_id AND a.tenant_id=d.tenant_id
    LEFT JOIN attendance b ON b.id=d.break_end_id AND b.tenant_id=d.tenant_id
    WHERE d.tenant_id=? AND d.work_date BETWEEN ? AND ?`).all(s.tenant_id,from,to)){
   const agg=byId.get(a.user_id);if(!agg)continue;
   if(a.checkin_id){agg.days.add(a.work_date);
    const lm=Number(a.late_minutes);if(Number.isFinite(lm)&&lm>0&&lm<1440){agg.late_days++;agg.late_minutes+=lm;}}
   if(a.checkout_id)agg.checkouts++;
   if(a.break_start_id&&a.break_end_id)agg.breaks++;
   if(a.break_end_id&&a.break_late_minutes>0){agg.break_late_days++;agg.break_late_minutes+=Number(a.break_late_minutes);}
  }
  const dateAdd=d=>{const next=new Date(d+'T00:00:00Z');next.setUTCDate(next.getUTCDate()+1);return next.toISOString().slice(0,10);};
  const priority={sakit:5,izin:4,cuti:3,sppd:2,dlk:1};
  for(const leave of db.prepare(`SELECT user_id,category,start_date,end_date,status FROM leave_requests
    WHERE tenant_id=? AND start_date<=? AND end_date>=? AND status IN ('approved','pending')`).all(s.tenant_id,to,from)){
   const agg=byId.get(leave.user_id);if(!agg)continue;
   if(leave.status==='pending'){agg.pending++;continue;}
   let date=leave.start_date<from?from:leave.start_date;
   for(;date<=leave.end_date&&date<=to;date=dateAdd(date)){
    if(agg.days.has(date))continue;
    const before=agg.leaves.get(date);
    if(!before||priority[leave.category]>priority[before])agg.leaves.set(date,leave.category);
   }
  }
  const sensitive=b.include_sensitive===true;
  const heads=['Perusahaan Penempatan','NIK / ID Karyawan','Nama Lengkap','Username','Role Akun','Status Akun',
   'Status Karyawan','Divisi','Jabatan','Leader','Lokasi Kerja','Shift Kerja','Jam Masuk','Jam Pulang',
   'Tanggal Masuk','Tempat Lahir','Tanggal Lahir','Jenis Kelamin','Agama','Pendidikan Terakhir',
   'No Telepon','Alamat KTP','Alamat Tinggal','Perusahaan Kontrak Kerja','Mulai Kontrak','Akhir Kontrak',
   'Durasi Kontrak (Bulan)','Hadir (hari)','Terlambat (hari)','Terlambat (menit)',
   'Pulang Tercatat (hari)','Istirahat Lengkap (hari)','Terlambat Kembali Istirahat (hari)','Terlambat Kembali Istirahat (menit)','Sakit (hari)','Izin (hari)',
   'Cuti (hari)','SPPD (hari)','DLK (hari)','Pengajuan Menunggu (jumlah)',
   'Perusahaan Lama / Referensi HR','Riwayat Tempat Kerja','Riwayat Jabatan'];
  if(sensitive)heads.push('NPWP','Nama Bank','No Rekening','BPJS Ketenagakerjaan','BPJS Kesehatan','Nomor KK');
  const numCols=[];for(let i=0;i<heads.length;i++)if(i>=27&&i<=39)numCols.push(i);
  const dateId=v=>/^\d{4}-\d{2}-\d{2}$/.test(String(v||''))?v.slice(8,10)+'/'+v.slice(5,7)+'/'+v.slice(0,4):v||'';
  const records=[];
  for(const agg of byId.values()){
   const u=agg.person, profile=readEmployeeProfile(s.tenant_id,u.id),counts={sakit:0,izin:0,cuti:0,sppd:0,dlk:0};
   for(const category of agg.leaves.values())if(Object.hasOwn(counts,category))counts[category]++;
   const row=[u.company_name,u.employee_number||'',u.display_name,u.username,
    accountRole(s.tenant_id,u.role)?.label||u.role,u.archived_at?'DIARSIPKAN':u.active?'AKTIF':'NONAKTIF',
    profile.employment_status==='OOS'?'OUTSOURCING':profile.employment_status||'',
    u.department,u.position,u.leader,u.location,u.shift,u.shift_start,u.shift_end,
    dateId(profile.hire_date),profile.birth_place||'',dateId(profile.birth_date),profile.gender==='L'?'LAKI-LAKI':profile.gender==='P'?'PEREMPUAN':profile.gender||'',
    profile.religion||'',profile.education||'',profile.phone||'',profile.address_ktp||'',profile.address_current||'',
    profile.contract_company||'',dateId(profile.contract_start),dateId(profile.contract_end),profile.contract_duration||'',
    agg.days.size,agg.late_days,agg.late_minutes,agg.checkouts,agg.breaks,agg.break_late_days,agg.break_late_minutes,
    counts.sakit,counts.izin,counts.cuti,counts.sppd,counts.dlk,agg.pending,
    profile.company_placement||'',profile.previous_employers||'',profile.previous_positions||''];
   if(sensitive)row.push(profile.tax_id||'',profile.bank_name||'',profile.bank_account||'',profile.bpjs_employment||'',profile.bpjs_health||'',profile.family_card_number||'');
   records.push(row);
  }
  let output;
  try{
   const py=process.env.OPENATTENDANCE_PYTHON_BIN||(process.platform==='win32'?'py':'python3');
   const args=[...(process.platform==='win32'&&!process.env.OPENATTENDANCE_PYTHON_BIN?['-3.11']:[]),path.join(ROOT,'report_karyawan_xlsx.py')];
   output=execFileSync(py,args,{input:Buffer.from(JSON.stringify({headers:heads,rows:records,
    numeric_cols:numCols,scope:scope.name,period:from+' s.d. '+to}), 'utf8'),timeout:30000,maxBuffer:32_000_000,windowsHide:true});
  }catch(e){console.error('XLSX generator failed:',e.stderr?.toString('utf8')||e.message);fail(503,'Gagal membuat Excel. Periksa Python 3.11 dan report_karyawan_xlsx.py pada server.');}
  audit(s,'export.hr_full','users',null,`Perusahaan=${scope.name}; periode=${from}..${to}; jumlah=${records.length}; sensitif=${sensitive}; arsip=${includeArchived}`);
  const suffix=scope.raw==='all'?'SEMUA':scope.raw==='parent'?'INDUK':'UNIT_'+scope.raw;
  res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
   'Content-Disposition':`attachment; filename="OPEN_ATTENDANCE_Data_Karyawan_Lengkap_${suffix}_${from}_${to}.xlsx"`,...HEADERS});
  return res.end(output);
 }
 if(req.method==='GET'&&(p==='/api/admin/export.csv'||p==='/api/admin/export/leaves.csv')){
  const s=auth(req,'admin'),scope=companyScope(s),current=todayLocal();
  const from=url.searchParams.get('from')||current.slice(0,7)+'-01';const to=url.searchParams.get('to')||current;
  if(!dateOK(from)||!dateOK(to)||from>to||(Date.parse(to)-Date.parse(from))>92*86400000)fail(400,'Rentang laporan maksimal 93 hari dan tanggal harus valid');
  const where=scope.where?' AND '+scope.where:'';
  const people=db.prepare("SELECT u.id,u.display_name,u.employee_number,COALESCE(d.name,'') department,COALESCE(p.name,'') position,COALESCE(ld.display_name,'') leader,COALESCE(cu.name,'Open Attendance (Induk / Belum Ditempatkan)') company_name,COALESCE(sh.start_time,'') shift_start,COALESCE(sh.grace_minutes,0) shift_grace FROM users u LEFT JOIN departments d ON d.id=u.department_id AND d.tenant_id=u.tenant_id LEFT JOIN positions p ON p.id=u.position_id AND p.tenant_id=u.tenant_id LEFT JOIN users ld ON ld.id=u.leader_id AND ld.tenant_id=u.tenant_id LEFT JOIN company_units cu ON cu.id=u.company_unit_id AND cu.tenant_id=u.tenant_id LEFT JOIN shifts sh ON sh.id=u.shift_id AND sh.tenant_id=u.tenant_id WHERE u.tenant_id=?"+where+" ORDER BY u.display_name").all(s.tenant_id,...scope.args);
  const ids=new Set(people.map(u=>u.id));
  const attendance=db.prepare("SELECT a.user_id,date(a.ts,'+8 hours') d,a.kind,a.ts,a.late_minutes,a.distance,a.remote_dlk,a.break_late_minutes,a.break_deadline FROM attendance a WHERE a.tenant_id=? AND a.legacy_duplicate=0 AND date(a.ts,'+8 hours') BETWEEN ? AND ? ORDER BY a.ts").all(s.tenant_id,from,to).filter(a=>ids.has(a.user_id));
  const leaves=db.prepare(leaveSelect+" WHERE lr.tenant_id=? AND lr.start_date<=? AND lr.end_date>=? AND lr.status IN ('approved','pending') ORDER BY CASE lr.status WHEN 'approved' THEN 0 ELSE 1 END,lr.id DESC").all(s.tenant_id,to,from).filter(l=>ids.has(l.user_id));
  const eventMap=new Map();for(const a of attendance){const key=a.user_id+'|'+a.d;let row=eventMap.get(key);if(!row){row={};eventMap.set(key,row)}if(!row[a.kind])row[a.kind]=a;}
  const leavesByUser=new Map();for(const l of leaves){if(!leavesByUser.has(l.user_id))leavesByUser.set(l.user_id,[]);leavesByUser.get(l.user_id).push(l);}
  const rows=[['Perusahaan Penempatan','NIK','Nama','Divisi','Jabatan','Leader','Tanggal WITA','Check In','Mulai Istirahat','Selesai Istirahat','Batas Kembali Istirahat','Terlambat Kembali (menit)','Check Out','Terlambat (menit)','Status Hari','Status Pengajuan','Keterangan','Pengganti Cuti','No Surat','Disetujui Oleh','DLK di Luar Radius','Validasi Keterlambatan','Keterlambatan Tersimpan (Asli)']];
  const addDay=(d)=>{let t=new Date(d+'T00:00:00Z');t.setUTCDate(t.getUTCDate()+1);return t.toISOString().slice(0,10)};
  for(const u of people){const leaveList=leavesByUser.get(u.id)||[];for(let d=from;d<=to;d=addDay(d)){
    const ev=eventMap.get(u.id+'|'+d)||{};const leave=leaveList.find(l=>l.start_date<=d&&l.end_date>=d)||null;
    if(!Object.keys(ev).length&&!leave)continue;
    const lateInfo=reportLateMinutes(ev.in,u);
    const present=!!ev.in;const category=leave?.category||'';
    const status=present?(lateInfo.note?'Perlu Verifikasi':lateInfo.minutes>0?'Terlambat':'Hadir'):(leave?.status==='approved'?category.toUpperCase():leave?'Menunggu Pengajuan':'Tanpa Data');
    const clk=(ev)=>ev?.ts?reportWitaParts(ev.ts)[1]:'';
    rows.push([u.company_name,u.employee_number,u.display_name,u.department,u.position,u.leader,d,clk(ev.in),clk(ev.break_out),clk(ev.break_in),ev.break_in?.break_deadline||'',ev.break_in?.break_late_minutes||0,clk(ev.out),lateInfo.minutes,status,leave?.status||'',leave?.reason||'',leave?.replacement_name||'',leave?.document_number||'',leave?.reviewer_name||'',Object.values(ev).some(a=>a.remote_dlk)?'YA':'',lateInfo.note,lateInfo.original]);
  }}
  const suffix=scope.raw==='all'?'SEMUA':scope.raw==='parent'?'INDUK':'UNIT_'+scope.raw;
  return csvReply(res,'OPEN_ATTENDANCE_Laporan_'+suffix+'_WITA.csv',rows,{textColumns:[1]});
 }
 if(req.method==='GET'&&(p==='/api/admin/audit'||p==='/api/admin/audit.csv')){
  const s=auth(req,'admin'),scope=companyScope(s),exportCsv=p==='/api/admin/audit.csv',limit=exportCsv?5000:200;
  const respondAudit=(rows)=>{
    if(!exportCsv)return send(res,200,{rows,scope:scope.name,limited:true});
    const data=[['Cakupan Perusahaan','Tanggal WITA','Jam WITA','Pelaku','Aktivitas','Objek','Keterangan']];
    for(const item of rows){const [date,time]=reportWitaParts(item.ts);data.push([scope.name,date,time,item.actor_name,item.action,item.target_type+' #'+(item.target_id||''),item.details||'']);}
    return csvReply(res,'OPEN_ATTENDANCE_Audit_'+(scope.raw==='all'?'SEMUA':scope.raw==='parent'?'INDUK':'UNIT_'+scope.raw)+'_WITA.csv',data);
  };
  if(scope.raw==='all'){
   const rows=db.prepare('SELECT al.*,u.display_name actor_name FROM audit_logs al JOIN users u ON u.id=al.actor_id AND u.tenant_id=al.tenant_id WHERE al.tenant_id=? ORDER BY al.id DESC LIMIT ?').all(s.tenant_id,limit);
   return respondAudit(rows);
  }
  // Scope a log to employees affected by the action, NOT merely the admin actor.
  // General tenant/config/announcement events are intentionally excluded in company-filtered audit.
  const member=scope.raw==='parent'?'IS NULL':'=?';
  const bind=scope.raw==='parent'?[]:scope.args;
  const condition=`(
    (al.target_type IN ('user','users') AND EXISTS(SELECT 1 FROM users eu WHERE eu.id=al.target_id AND eu.tenant_id=al.tenant_id AND eu.company_unit_id ${member}))
    OR (al.target_type='attendance' AND EXISTS(SELECT 1 FROM attendance ea JOIN users eu ON eu.id=ea.user_id AND eu.tenant_id=ea.tenant_id WHERE ea.id=al.target_id AND ea.tenant_id=al.tenant_id AND eu.company_unit_id ${member}))
    OR (al.target_type='leave' AND EXISTS(SELECT 1 FROM leave_requests lr JOIN users eu ON eu.id=lr.user_id AND eu.tenant_id=lr.tenant_id WHERE lr.id=al.target_id AND lr.tenant_id=al.tenant_id AND eu.company_unit_id ${member}))
    OR (al.actor_id IN (SELECT eu.id FROM users eu WHERE eu.tenant_id=al.tenant_id AND eu.role NOT IN ('admin','direktur','leader','gm') AND eu.company_unit_id ${member}))
   )`;
  const args=[s.tenant_id,...bind,...bind,...bind,...bind];
  const rows=db.prepare(`SELECT al.*,u.display_name actor_name FROM audit_logs al JOIN users u ON u.id=al.actor_id AND u.tenant_id=al.tenant_id WHERE al.tenant_id=? AND ${condition} ORDER BY al.id DESC LIMIT ?`).all(...args,limit);
  return respondAudit(rows);
 }
 if(req.method==='GET'&&(p==='/'||p==='/index.html'||p==='/app.js'||p==='/style.css'||p==='/registration-ui.css'||p==='/openattendance-mobile-sticky-v7_7_3.css'||p==='/openattendance-mobile-shortcut-v7_7_3.js')){
  const name=p==='/'?'index.html':p.slice(1),file=path.join(PUBLIC,name);
  if(!fs.existsSync(file))fail(404,'File tidak tersedia');res.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'text/plain',...HEADERS});return fs.createReadStream(file).pipe(res);
 }
 fail(404,'Endpoint tidak ditemukan');
} catch(e){if(!res.headersSent){const status=e.status||500;if(status===500)console.error('SERVER ERROR',e);send(res,status,{error:status===500?'Terjadi kesalahan pada server':e.message});}}});
server.listen(PORT,HOST,()=>console.log(`Open Attendance Community v0.1.0 aktif: http://127.0.0.1:${PORT} (port ${PORT})`));
