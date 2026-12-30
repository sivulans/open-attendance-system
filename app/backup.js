// Open Attendance — backup SQLite, lampiran, foto dan kunci pemulihan.
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite');
const ROOT=__dirname, DATA=path.join(ROOT,'data');
const cfgPath=process.env.OPENATTENDANCE_BACKUP_CONFIG||path.join(ROOT,'BACKUP_CONFIG.json');
function readCfg(){
 if(!fs.existsSync(cfgPath)) throw Error('Konfigurasi backup belum tersedia. Atur media backup melalui pengelola server.');
 const cfg=JSON.parse(fs.readFileSync(cfgPath,'utf8'));
 const target=String(cfg.backup_dir||'').trim();
 if(!path.isAbsolute(target)||!target||!fs.existsSync(target)||!fs.statSync(target).isDirectory())throw Error('Folder backup harus berupa folder absolut yang sudah tersedia.');
 const real=fs.realpathSync(target), app=fs.realpathSync(ROOT), data=fs.realpathSync(DATA);
 const within=(a,b)=>a===b||a.startsWith(b+path.sep);
 if(within(real,app)||within(app,real)||within(real,data)||within(data,real))throw Error('Pilih folder backup di luar aplikasi dan data.');
 if(fs.statSync(real).dev===fs.statSync(data).dev)throw Error('Folder backup harus di perangkat penyimpanan yang berbeda dari data aplikasi.');
 const retention=Number(cfg.retention_count||7);
 if(!Number.isInteger(retention)||retention<2||retention>30)throw Error('Retensi harus antara 2–30 versi.');
 return {target:real,root:path.join(real,'OPEN_ATTENDANCE_Backups_Ubuntu'),retention};
}
function folderSize(dir){if(!fs.existsSync(dir))return 0;let n=0;for(const d of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,d.name);if(d.isSymbolicLink())throw Error('Symlink di data tidak didukung untuk backup');if(d.isDirectory())n+=folderSize(p);else if(d.isFile())n+=fs.statSync(p).size;}return n;}
function backupStatus(){try{const cfg=readCfg(),last=path.join(cfg.root,'last_success.json');let previous=null;
 if(fs.existsSync(last))previous=JSON.parse(fs.readFileSync(last,'utf8'));
 return {configured:true,retention:cfg.retention,last:previous,stale:!previous||!Number.isFinite(Date.parse(previous.created_at))||(Date.now()-Date.parse(previous.created_at)>36*3600000),backup_storage_free_bytes:fs.statfsSync(cfg.target).bavail*fs.statfsSync(cfg.target).bsize};
 }catch(e){return {configured:false,error:e.message};}}
function prune(cfg){const dirs=fs.readdirSync(cfg.root,{withFileTypes:true}).filter(x=>x.isDirectory()&&/^backup_\d{8}T\d{6}Z_[a-f0-9]{6}$/.test(x.name)).map(x=>x.name).sort().reverse();for(const name of dirs.slice(cfg.retention)){fs.rmSync(path.join(cfg.root,name),{recursive:true,force:true});}}
async function createBackup(){const cfg=readCfg();fs.mkdirSync(cfg.root,{recursive:true});
 const lock=path.join(cfg.root,'backup.lock');let handle;
 try{handle=fs.openSync(lock,'wx');fs.writeSync(handle,JSON.stringify({pid:process.pid,at:new Date().toISOString()}));}catch(e){if(e.code==='EEXIST')throw Error('Backup lain sedang berjalan. Cek backup.lock sebelum mencoba lagi.');throw e;}
 let stage=null;
 try{
  const required=folderSize(DATA);const stat=fs.statfsSync(cfg.target),free=stat.bavail*stat.bsize;
  if(free<Math.max(50*1024*1024,Math.ceil(required*1.12)))throw Error('Ruang kosong media backup tidak mencukupi. Sediakan kapasitas lebih besar.');
  const moment=new Date(),name='backup_'+moment.toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z').replace('T','T')+'_'+crypto.randomBytes(3).toString('hex');
  stage=path.join(cfg.root,'.incomplete_'+name);const final=path.join(cfg.root,name);fs.mkdirSync(stage,{recursive:true});
  const source=new DatabaseSync(path.join(DATA,'pilot.db'),{readOnly:true});
  try{await backup(source,path.join(stage,'pilot.db'));}finally{source.close();}
  const proof=new DatabaseSync(path.join(stage,'pilot.db'),{readOnly:true});
  let integrity;try{integrity=proof.prepare('PRAGMA integrity_check').get()?.integrity_check;}
  finally{proof.close();}
  if(integrity!=='ok')throw Error('Database hasil backup gagal pemeriksaan integritas: '+integrity);
  let mediaCount=0;for(const group of ['photos','attachments']){const sourceDir=path.join(DATA,group);if(fs.existsSync(sourceDir)){
    const dst=path.join(stage,group);fs.cpSync(sourceDir,dst,{recursive:true,force:false,errorOnExist:true});
  }}
  for(const secret of ['face_key.bin','face_service_token','employee_profile_key.bin']){
   const src=path.join(DATA,secret);if(fs.existsSync(src))fs.copyFileSync(src,path.join(stage,secret));
  }
  const n=folderSize(stage);const manifest={created_at:moment.toISOString(),folder:name,size_bytes:n,db_integrity:'ok',contains:['pilot.db','photos','attachments','face_key.bin','face_service_token','employee_profile_key.bin'],notice:'Backup memuat data pribadi dan kunci. Batasi akses ke media backup. Pulihkan saat layanan berhenti.'};
  fs.writeFileSync(path.join(stage,'manifest.json'),JSON.stringify(manifest,null,2));
  fs.renameSync(stage,final);stage=null;
  fs.writeFileSync(path.join(cfg.root,'last_success.json'),JSON.stringify(manifest,null,2));
  prune(cfg);return manifest;
 }finally{if(stage&&fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});if(handle!==undefined)fs.closeSync(handle);try{fs.unlinkSync(lock);}catch{}}
}
if(require.main===module){createBackup().then(x=>{console.log('BACKUP BERHASIL',x.folder, x.size_bytes,'bytes');}).catch(e=>{console.error('BACKUP GAGAL:',e.message);process.exitCode=1;});}
module.exports={createBackup,backupStatus,folderSize};
