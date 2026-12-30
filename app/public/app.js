'use strict';
// GG-CONSOLIDATED-24NOV-v7.9.2 — DIREKTUR privilege + all v7.9.1 features retained.

/* GG-DATE-AUTOMASK-v7.7.11 */
(function(){
  const dateIds=new Set(['leaveFrom','leaveTo','from','to']);
  const onlyDigits=value=>String(value||'').replace(/\D/g,'').slice(0,8);
  const fmt=value=>{
    const d=onlyDigits(value);
    return d.slice(0,2)+(d.length>2?'/'+d.slice(2,4):'')+(d.length>4?'/'+d.slice(4):'');
  };
  function eligible(input){return input&&input.tagName==='INPUT'&&dateIds.has(input.id)&&input.type==='text';}
  function update(input){
    if(!eligible(input))return;
    input.maxLength=10;
    input.inputMode='numeric';
    input.autocomplete='off';
    input.placeholder='DD/MM/YYYY';
    input.setAttribute('data-gg-date-mask','7.7.11');
    const value=input.value;
    const pos=typeof input.selectionStart==='number'?input.selectionStart:value.length;
    const before=onlyDigits(value.slice(0,pos)).length;
    const next=fmt(value);
    if(value===next)return;
    input.value=next;
    let caret=0,seen=0;
    while(caret<next.length&&seen<before){if(/\d/.test(next[caret]))seen++;caret++;}
    if(before===onlyDigits(next).length)caret=next.length;
    try{input.setSelectionRange(caret,caret)}catch{}
  }
  // Delegated capture listener survives form rerenders; no dependency on page lifecycle.
  document.addEventListener('input',e=>update(e.target),true);
  document.addEventListener('focusin',e=>{
    const input=e.target;
    if(!eligible(input))return;
    update(input);
  },true);
  document.addEventListener('keydown',e=>{
    const input=e.target;
    if(!eligible(input)||e.key!=='Backspace'||input.selectionStart!==input.selectionEnd)return;
    const pos=input.selectionStart;
    if(pos>0&&input.value[pos-1]==='/'){
      e.preventDefault();
      const digits=onlyDigits(input.value);
      const digitPos=onlyDigits(input.value.slice(0,pos-1)).length;
      input.value=fmt(digits.slice(0,Math.max(0,digitPos-1))+digits.slice(digitPos));
      const caret=Math.min(input.value.length,Math.max(0,digitPos-1)+(digitPos>2?1:0));
      try{input.setSelectionRange(caret,caret)}catch{}
    }
  },true);
})();

const THEME_KEY='openattendance_group_theme_v1';
const VALID_THEMES=['system','light','dark'];
let preferredTheme='system';
try{const saved=window.localStorage.getItem(THEME_KEY);if(VALID_THEMES.includes(saved))preferredTheme=saved;}catch{}
const systemDark=window.matchMedia?window.matchMedia('(prefers-color-scheme: dark)'):null;
function applyTheme(){
 const effective=preferredTheme==='system'?(systemDark?.matches?'dark':'light'):preferredTheme;
 document.documentElement.dataset.theme=effective;
 document.documentElement.dataset.themeMode=preferredTheme;
 const themeMeta=document.querySelector('meta[name="theme-color"]');
 if(themeMeta)themeMeta.content=effective==='dark'?'#101827':'#f5f7fc';
 for(const id of ['themeSelect','loginThemeSelect']){
  const select=document.getElementById(id);if(select)select.value=preferredTheme;
 }
 document.querySelectorAll('.theme-glyph').forEach(el=>el.textContent=effective==='dark'?'☾':'☀');
}
function setTheme(value){
 if(!VALID_THEMES.includes(value))return;
 preferredTheme=value;
 try{window.localStorage.setItem(THEME_KEY,preferredTheme)}catch{}
 applyTheme();
}
applyTheme();
// Open Attendance v7.9.0: UI CSS moved into public/style.css by the installer to satisfy CSP.

for(const id of ['themeSelect','loginThemeSelect']){
 const select=document.getElementById(id);
 if(select)select.addEventListener('change',e=>setTheme(e.target.value));
}
if(systemDark){
 const onSystemChange=()=>{if(preferredTheme==='system')applyTheme()};
 if(systemDark.addEventListener)systemDark.addEventListener('change',onSystemChange);
 else if(systemDark.addListener)systemDark.addListener(onSystemChange);
}
const el=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state={user:null,catalog:null,page:null,attendance:[],users:[],stream:null,home:null};
let toastTimer;
function toast(text,error=false){const box=el('toast');box.textContent=text;box.className='toast'+(error?' err':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>box.classList.add('hidden'),5200)}
function showErr(e){toast(e?.message||'Terjadi kesalahan',true);}
async function api(url,method='GET',data){const options={method,credentials:'same-origin',headers:{}};if(data!==undefined){options.headers['Content-Type']='application/json';options.body=JSON.stringify(data);}else if(method!=='GET'){options.headers['Content-Type']='application/json';options.body='{}';}const resp=await fetch(url,options);let out;try{out=await resp.json()}catch{throw Error('Server tidak memberikan respons JSON');}if(!resp.ok){if(resp.status===401&&state.user){stopCamera();state.user=null;el('shell').classList.add('hidden');el('login').classList.remove('hidden')}throw Object.assign(Error(out.error||'Permintaan gagal'),{code:out.code,reason:out.reason});}return out;}
function fmtTime(iso){if(!iso)return '—';return new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Makassar',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso)).replace('pukul ','')}
function fmtClock(iso){if(!iso)return '—';return new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Makassar',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso))}
function fmtDay(date){if(!date)return '—';return new Intl.DateTimeFormat('id-ID',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(new Date(date+'T00:00:00Z'));}
function displayDay(){return new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Makassar',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());}
function first(s){return String(s||'?').split(' ').filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase()}
function typeName(s){return ({sakit:'Sakit',izin:'Izin Pribadi',cuti:'Cuti',sppd:'SPPD',dlk:'Dinas Luar Kota',in:'Check In Kerja',out:'Check Out Pulang',break_out:'Check Out Istirahat',break_in:'Check In Selesai Istirahat'})[s]||s}
function chip(status){return ({pending:'<span class="chip warn">● Menunggu</span>',approved:'<span class="chip ok">✓ Disetujui</span>',rejected:'<span class="chip bad">✕ Ditolak</span>',cancelled:'<span class="chip neutral">Dibatalkan</span>'})[status]||`<span class="chip">${esc(status)}</span>`}
const icons={search:'<circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/>',dashboard:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="m9 16 2 2 4-4"/>',file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',pin:'<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="3"/>',chart:'<path d="M3 3v18h18M7 16v-4M12 16V8M17 16V5"/>',user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',plus:'<path d="M12 5v14M5 12h14"/>',check:'<path d="M20 6 9 17l-5-5"/>',camera:'<path d="M14 4H9l-2 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="14" r="3"/>',arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>',shield:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',download:'<path d="M12 3v12m-4-4 4 4 4-4M5 18v3h14v-3"/>',building:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h2m4 0h2M8 11h2m4 0h2M8 15h2m4 0h2M10 21v-4h4v4"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l-1.8 1.8a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.57V22h-2.6v-2.1a1.7 1.7 0 0 0-1.1-1.57 1.7 1.7 0 0 0-1.87.34l-1.8-1.8A1.7 1.7 0 0 0 8 15a1.7 1.7 0 0 0-1.57-1H4v-2.6h2.43A1.7 1.7 0 0 0 8 10a1.7 1.7 0 0 0-.34-1.87l1.8-1.8A1.7 1.7 0 0 0 11.3 6a1.7 1.7 0 0 0 1.17-1.6V2h2.6v2.4A1.7 1.7 0 0 0 16 6a1.7 1.7 0 0 0 1.87-.34l1.8 1.8A1.7 1.7 0 0 0 19.4 10 1.7 1.7 0 0 0 21 11.4H23V14h-2a1.7 1.7 0 0 0-1.6 1z"/>',clipboard:'<rect x="5" y="5" width="14" height="17" rx="2"/><path d="M9 5V3h6v2M9 13h6M9 17h4"/>'};
function ico(n){return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[n]||icons.dashboard}</svg>`}
const leaderNav=[['approvals','Persetujuan Tim','clipboard'],['announcements','Pengumuman','file']];
const gmNav=[['approvals','Persetujuan / Monitoring','clipboard'],['announcements','Pengumuman','file']];
const adminNav=[['overview','Dashboard','dashboard'],['attendance','Data Presensi','calendar'],['employees','Manajemen Karyawan','users'],['requests','Pengajuan & Persetujuan','clipboard'],['announcements','Pengumuman','file'],['reports','Laporan & Audit','chart'],['storage','Manajemen Data & Backup','settings']];
const empNav=[['home','Beranda','dashboard'],['statistics','Statistik Kehadiran','chart'],['my-attendance','Presensi Saya','camera'],['my-requests','Pengajuan Izin','file'],['announcements','Pengumuman','file'],['profile','Profil Saya','user']];
function pageHeading(title,sub='',actions=''){const wrapped=actions?`<div class="head-actions">${actions}</div>`:'';return `<div class="content-head"><div><h1>${title}</h1><p>${sub}</p></div>${wrapped}</div>`}
function stat(value,label,icon='dashboard',color=''){return `<div class="stat-card"><div class="stat-icon ${color}">${ico(icon)}</div><strong>${esc(value)}</strong><span>${label}</span></div>`}
function td(value){return `<td>${value}</td>`}
function table(headers,body,empty='Belum ada data'){return `<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body||`<tr><td colspan="${headers.length}" style="text-align:center;padding:30px;color:#97a4b8">${esc(empty)}</td></tr>`}</tbody></table></div>`}
function navTo(page){closeProfileMenu();stopCamera();state.page=page;el('sidebar').classList.remove('open');el('sidebarBackdrop').classList.add('hidden');document.body.classList.remove('menu-open');renderNav();renderPage().then(()=>{if(state.user?.is_employee_role||state.user?.role==='employee')checkUnreadAnnouncementV6();}).catch(showErr);window.scrollTo({top:0,behavior:'instant'});}
function renderNav(){const arr=['admin','direktur'].includes(state.user.role)?adminNav:state.user.role==='leader'?leaderNav:state.user.role==='gm'?gmNav:empNav;el('nav').innerHTML=arr.map(([key,label,icon])=>`<button type="button" class="nav-item ${state.page===key?'active':''}" data-page="${key}">${ico(icon)}<span>${label}</span></button>`).join('');const active=arr.find(x=>x[0]===state.page)||(state.page==='security'?['security','Keamanan Akun','shield']:arr[0]);el('topTitle').textContent=active[1];el('breadcrumb').textContent=active[1];el('nav').querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>navTo(b.dataset.page));}
function shellInit(user){state.user=user;el('login').classList.add('hidden');el('shell').classList.remove('hidden');/* GG sidebar placement v7.8.0 */const placementName=String(user.employee?.company_unit_name||'').trim();const sidebarCompany=['admin','direktur'].includes(user.role)?user.tenant_name:(placementName||user.tenant_name);el('tenantName').textContent=sidebarCompany;el('tenantCode').textContent=['admin','direktur'].includes(user.role)?user.tenant_code:(placementName?'PERUSAHAAN PENEMPATAN':user.tenant_code);el('tenantInitial').textContent=first(sidebarCompany).slice(0,1);el('userAvatar').textContent=first(user.display_name);el('userName').textContent=user.display_name;el('userRole').textContent=user.role_label||({admin:'Master Admin',direktur:'DIREKTUR',employee:'Karyawan',leader:'Leader',gm:'GM'})[user.role]||user.role;el('todayChip').textContent=displayDay();state.page=['admin','direktur'].includes(user.role)?'overview':['leader','gm'].includes(user.role)?'approvals':'home';renderNav();renderPage().then(()=>setTimeout(checkUnreadAnnouncementV6,200)).catch(showErr);}
async function initialize(){try{const {user}=await api('/api/me');shellInit(user);}catch{el('login').classList.remove('hidden');el('shell').classList.add('hidden');}}

el('logout').onclick=async()=>{closeSidebar();closeProfileMenu();try{await api('/api/logout','POST',{});}catch{}stopCamera();state.user=null;el('shell').classList.add('hidden');el('login').classList.remove('hidden');el('username').value='';el('password').value='';};
// Open Attendance v7.7.6 - profile menu replaces sidebar Security/Logout shortcuts.
function closeProfileMenu(){
 const menu=document.getElementById('ggProfileMenu');
 const trigger=document.getElementById('ggProfileToggle');
 if(menu)menu.hidden=true;
 if(trigger)trigger.setAttribute('aria-expanded','false');
}
function setupProfileMenu(){
 const topActions=document.querySelector('.topbar .top-actions');
 const avatar=el('userAvatar');
 const meta=topActions?.querySelector('.user-meta');
 const logout=el('logout');
 if(!topActions||!avatar||!meta||!logout||el('ggProfileToggle'))return;
 const wrapper=document.createElement('div');wrapper.className='gg-profile-wrap';
 const trigger=document.createElement('button');trigger.id='ggProfileToggle';trigger.type='button';
 trigger.className='gg-profile-trigger';trigger.setAttribute('aria-expanded','false');
 trigger.setAttribute('aria-haspopup','menu');trigger.setAttribute('aria-controls','ggProfileMenu');
 trigger.setAttribute('aria-label','Buka menu profil akun');
 const arrow=document.createElement('span');arrow.className='gg-profile-chevron';arrow.textContent='⌄';arrow.setAttribute('aria-hidden','true');
 // Preserve dynamic user name and avatar IDs, so shellInit updates still work.
 topActions.insertBefore(wrapper,avatar);
 trigger.append(avatar,meta,arrow);wrapper.append(trigger);
 const menu=document.createElement('div');menu.id='ggProfileMenu';menu.className='gg-profile-menu';menu.setAttribute('role','menu');menu.hidden=true;
 const heading=document.createElement('div');heading.className='gg-profile-menu-heading';
 heading.innerHTML='<strong>Profil & Pengaturan</strong><span>Kelola keamanan dan sesi akun Anda</span>';
 const security=document.createElement('button');security.type='button';security.className='gg-profile-menu-item';security.setAttribute('role','menuitem');
 security.innerHTML='<span class="gg-profile-menu-icon" aria-hidden="true">⚙</span><span>Pengaturan Akun<small>Ganti password</small></span>';
 security.addEventListener('click',()=>{closeProfileMenu();navTo('security');});
 logout.className='gg-profile-menu-item gg-profile-logout';logout.setAttribute('role','menuitem');
 logout.textContent='⇥  Keluar akun';
 const divider=document.createElement('div');divider.className='gg-profile-menu-divider';divider.setAttribute('aria-hidden','true');
 menu.append(heading,security,divider,logout);wrapper.append(menu);
 trigger.addEventListener('click',()=>{
   const open=menu.hidden;closeProfileMenu();menu.hidden=!open;trigger.setAttribute('aria-expanded',String(open));
 });
 document.addEventListener('pointerdown',e=>{if(!wrapper.contains(e.target))closeProfileMenu();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){closeProfileMenu();trigger.focus();}});
}
setupProfileMenu();

el('menuToggle').onclick=()=>{el('sidebar').classList.add('open');el('sidebarBackdrop').classList.remove('hidden');document.body.classList.add('menu-open')};el('sidebarBackdrop').onclick=()=>{closeSidebar()};el('sidebarClose').onclick=closeSidebar;
function closeSidebar(){el('sidebar').classList.remove('open');el('sidebarBackdrop').classList.add('hidden');document.body.classList.remove('menu-open');}
function modal(title,body,onMount){el('modalRoot').classList.remove('hidden');el('modalRoot').innerHTML=`<div class="modal-overlay"><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><h3>${esc(title)}</h3><button class="modal-x" id="closeModal" aria-label="Tutup">×</button></div><div class="modal-body">${body}</div></div></div>`;el('closeModal').onclick=closeModal;el('modalRoot').querySelector('.modal-overlay').onclick=e=>{if(e.target.classList.contains('modal-overlay'))closeModal()};if(onMount)onMount();}
function closeModal(){if(faceEnrollStream){faceEnrollStream.getTracks().forEach(t=>t.stop());faceEnrollStream=null;}el('modalRoot').classList.add('hidden');el('modalRoot').replaceChildren()}
function selectOptions(items,value,name='name',includeNull=true){return (includeNull?'<option value="">— Pilih —</option>':'')+items.map(x=>`<option value="${x.id}" ${Number(value)===x.id?'selected':''}>${esc(x[name])}</option>`).join('')}
function field(label,id,value='',type='text',opts=''){return `<label class="field"><span>${label}</span><input id="${id}" name="${id}" type="${type}" value="${esc(value)}" ${opts}></label>`}
async function renderPage(){if(!state.user)return;const p=state.page;el('page').innerHTML='<div class="panel"><p class="muted">Memuat data…</p></div>';
 if(p==='overview')return renderOverview();if(p==='attendance')return renderAdminAttendance();if(p==='employees')return renderEmployees();if(p==='faces'){state.page='employees';renderNav();await renderEmployees();return showEmbeddedFaceManager();}if(p==='requests')return renderAdminRequests();if(p==='configuration')return renderConfiguration();if(p==='reports')return renderReports();if(p==='storage')return renderStorage();
 if(p==='approvals')return renderApprovalsV6();
 if(p==='announcements')return renderAnnouncements();
 if(p==='home')return renderHome();if(p==='statistics')return renderMyStatistics();if(p==='my-attendance')return renderMyAttendance();if(p==='my-requests')return renderMyRequests();if(p==='profile')return renderProfile();if(p==='security')return renderSecurity();}

async function renderOverview(){
 const [s,storage]=await Promise.all([api('/api/admin/summary'),api('/api/admin/storage')]);
 const formatPct=n=>Number.isFinite(n)?n.toLocaleString('id-ID',{maximumFractionDigits:1})+'%':'—';
 const presencePct=s.employees>0?(100*s.checkins/s.employees):0;
 const absent=Math.max(0,Number(s.absent||0));
 const max=Math.max(1,...s.week.map(x=>x.count));
 const bars=s.week.map(d=>`<div class="chart-col"><span class="chart-num">${d.count}</span><div class="chart-track"><div class="chart-fill" style="height:${Math.max(3,Math.round(d.count/max*100))}%"></div></div><span class="chart-label">${esc(new Intl.DateTimeFormat('id-ID',{timeZone:'UTC',weekday:'short'}).format(new Date(d.date+'T00:00:00Z')))}</span></div>`).join('');
 const pending=s.leaves.map(l=>`<div class="command-approval"><span class="command-approval-icon">${ico(l.category==='cuti'?'calendar':'file')}</span><div class="command-approval-copy"><strong>${esc(l.display_name)}</strong><small>${esc(typeName(l.category))} · ${esc(fmtDay(l.start_date))}</small></div><button type="button" class="btn sm outline" data-page="requests">Tinjau →</button></div>`).join('');
 const diskPercent=Math.max(0,Math.min(100,Number(storage.disk?.used_percent||0)));
 const alerts=['perhatian','peringatan','kritis'].includes(storage.disk?.alert);
 const adminCards=[
  {label:'Total Karyawan',value:s.employees,icon:'users',tone:'cyan',extra:'Akun terdaftar'},
  {label:'Hadir Hari Ini',value:s.checkins,icon:'check',tone:'green',extra:formatPct(presencePct)+' dari total'},
  {label:'Terlambat',value:s.late,icon:'clock',tone:'amber',extra:'Perlu dipantau'},
  {label:'Izin / Cuti Aktif',value:s.leaveToday,icon:'calendar',tone:'blue',extra:'Disetujui'},
  {label:'Belum Check In',value:absent,icon:'shield',tone:'red',extra:'Perkiraan hari ini'}];
 el('page').innerHTML=`<div class="command-page">
 ${pageHeading('Pusat Kendali Operasional','Pantau kehadiran, persetujuan, dan kondisi layanan secara real-time',`<span class="command-date">${ico('calendar')} ${esc(displayDay())} · WITA</span>`)}
 <div class="command-headline"><div><span class="eyebrow">Open Attendance · OPERATIONAL INTELLIGENCE</span><h2>Semua aktivitas. <em>Satu kendali.</em></h2><p>Ringkasan hari ini berdasarkan data perusahaan Anda.</p></div><span class="command-live"><i></i> Server aktif</span></div>
 <section class="command-kpis">${adminCards.map(c=>`<div class="command-kpi ${c.tone}"><div class="command-kpi-icon">${ico(c.icon)}</div><div><strong>${esc(c.value)}</strong><span>${c.label}</span><small>${c.extra}</small></div></div>`).join('')}</section>
 <section class="command-data-row"><div class="panel command-trend"><div class="panel-header"><div><div class="panel-title">Tren Kehadiran · 7 Hari</div><div class="panel-sub">Presensi tercatat di server</div></div><span class="chip">WITA</span></div><div class="bar-chart">${bars}</div></div>
 <div class="panel command-percent"><span class="eyebrow">TINGKAT CHECK IN HARI INI</span><div class="command-donut" style="--progress:${Math.max(0,Math.min(100,presencePct))}%"><div><strong>${formatPct(presencePct)}</strong><small>dari total karyawan</small></div></div><p>Statistik sementara. Hari libur dan shift malam belum dihitung penuh.</p></div></section>
 <section class="command-data-row"><div class="panel command-approvals"><div class="panel-header"><div><div class="panel-title">Persetujuan Menunggu</div><div class="panel-sub">Tindak lanjut pengajuan tim</div></div><button type="button" class="btn sm outline" data-page="requests">Lihat Semua →</button></div>${pending||'<div class="empty">Tidak ada pengajuan tertunda.</div>'}</div>
 <div class="panel command-storage"><div class="panel-header"><div><div class="panel-title">Penyimpanan Server</div><div class="panel-sub">Pantau kapasitas agar tidak penuh</div></div>${ico('settings')}</div><div class="command-space-value"><strong>${diskPercent}%</strong><span>kapasitas terpakai</span></div><div class="command-space-track"><span style="width:${diskPercent}%"></span></div><div class="note ${alerts?'':'blue'} mt-16">${alerts?'⚠ Peringatan kapasitas server. Periksa backup dan ruang kosong.':'Monitor ruang tersedia dan uji pemulihan backup secara berkala.'}</div><button type="button" class="btn outline full mt-16" data-page="storage">Kelola Backup →</button></div></section>
 <section class="panel mt-24 command-recent"><div class="panel-header"><div><div class="panel-title">Aktivitas Presensi Terbaru</div><div class="panel-sub">Catatan langsung dari server</div></div><button type="button" class="btn sm outline" data-page="attendance">Data Lengkap →</button></div>${table(['Karyawan','Aktivitas','Waktu WITA','Lokasi'],s.activity.slice(0,6).map(a=>`<tr>${td(`<strong>${esc(a.display_name)}</strong>`)}${td(esc(typeName(a.kind)))}${td(esc(fmtTime(a.ts)))}${td(esc(a.location_name))}</tr>`).join(''))}</section>
 </div>`;
 // Keep dashboard usable even when contract-profile service is unavailable.
 try{
  const summary=await api('/api/admin/contracts/expiring');
  const n=Number(summary.counts?.upcoming||0),expired=Number(summary.counts?.expired||0);
  const box=document.createElement('section');box.className='panel mt-24';
  box.innerHTML=`<div class="panel-header"><div><div class="panel-title">Monitoring Kontrak</div><div class="panel-sub">${n} akan berakhir dalam 30 hari • ${expired} sudah kedaluwarsa</div></div><button type="button" class="btn primary sm" id="dashboardOpenContracts">Buka Monitoring</button></div>`;
  el('page').appendChild(box);
  el('dashboardOpenContracts').onclick=()=>{state.openContractsOnNextLoad=true;navTo('employees');};
 }catch(err){console.warn('Ringkasan kontrak tidak tersedia:',err.message);}
 bindPageNav();
}

function bindPageNav(){el('page').querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>navTo(b.dataset.page));}
function bindPhotoButtons(){el('page').querySelectorAll('[data-selfie]').forEach(b=>b.onclick=()=>{const id=Number(b.dataset.selfie);modal('Bukti Selfie Presensi',`<img src="/api/selfie/${id}" alt="Bukti selfie presensi"><p class="muted small mt-16">Dokumen hanya dapat diakses oleh pemilik presensi atau admin perusahaan.</p>`)});}
async function renderAdminAttendance(){const {rows}=await api('/api/attendance');state.attendance=rows;
 const extra=rows.filter(x=>x.legacy_duplicate).length;
 el('page').innerHTML=`${pageHeading('Data Presensi','Riwayat Check In dan Check Out seluruh karyawan',`<button class="btn outline" data-page="reports">${ico('download')} Export laporan</button>`)}
 <div class="panel"><div class="toolbar"><div class="search"><input id="searchAttendance" placeholder="Cari nama, lokasi, atau tanggal…"></div><span class="chip">${rows.length-extra} catatan utama</span></div>
 ${extra?`<div class="note blue mb-16">Ditemukan ${extra} catatan duplikat/anomali dari versi lama. Datanya disimpan untuk audit tetapi tidak dihitung dalam grafik dan rekap valid.</div>`:''}
 <label class="legacy-toggle"><input type="checkbox" id="showLegacy"> Tampilkan juga catatan duplikat/anomali lama (${extra})</label><div id="attendanceTable"></div></div>`;
 function draw(query=''){const q=query.toLowerCase(),show=el('showLegacy').checked;
  const filtered=rows.filter(x=>(show||!x.legacy_duplicate)&&(x.display_name+' '+x.location_name+' '+fmtTime(x.ts)).toLowerCase().includes(q));
  const body=filtered.map(r=>`<tr class="${r.legacy_duplicate?'legacy-row':''}">${td(`<span class="table-name">${esc(r.display_name)}</span><span class="cell-sub">${esc(r.employee_number||'Tanpa NIK')}</span>`)}${td(`<span class="chip ${r.kind==='in'?'ok':'neutral'}">${typeName(r.kind)}</span>${r.legacy_duplicate?'<span class="cell-sub">Duplikat lama</span>':''}`)}${td(esc(fmtTime(r.ts)))}${td(esc(r.location_name))}${td(`${Math.round(r.distance)} m / ${Math.round(r.accuracy)} m`)}${td(r.late_minutes>0?`<span class="chip warn">${r.late_minutes} menit</span>`:'—')}${td(r.legacy_duplicate?'<span class="chip warn">Arsip duplikat</span>':'<span class="chip ok">Valid</span>')}${td(`<button class="link-button" data-selfie="${r.id}">Lihat selfie</button>`)}</tr>`).join('');
  el('attendanceTable').innerHTML=table(['Karyawan','Jenis','Waktu WITA','Lokasi','Jarak / Akurasi','Terlambat','Status','Bukti'],body);bindPhotoButtons();}
 draw();el('searchAttendance').oninput=e=>draw(e.target.value);el('showLegacy').onchange=()=>draw(el('searchAttendance').value);bindPageNav();}
async function ensureCatalog(){state.catalog=await api('/api/catalog');return state.catalog;}

// V6.1 -- Pilot face enrollment supervised by company admin.
let faceEnrollStream=null;
function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
function cameraFrameFrom(video){
 if(!video || !video.videoWidth)throw Error('Kamera belum aktif. Tunggu tampilan wajah muncul.');
 const canvas=document.createElement('canvas');canvas.width=480;canvas.height=Math.max(240,Math.round(480*video.videoHeight/video.videoWidth));
 const ctx=canvas.getContext('2d');ctx.drawImage(video,0,0,canvas.width,canvas.height);
 return canvas.toDataURL('image/jpeg',0.68);
}
async function threeFaceFrames(video){
 const frames=[];
 for(let i=0;i<3;i++){
  if(video.readyState<2||!video.videoWidth||video.paused)throw Error('Video kamera belum siap. Buka ulang kamera dan izinkan akses.');
  frames.push(cameraFrameFrom(video));
  if(i<2)await sleep(220);
 }
 return frames;
}
async function renderFaces(target='page'){
 const result=await api('/api/admin/face/users');
 const container=el(target);if(!container)return;
 container.innerHTML=`${target==='page'?pageHeading('Registrasi Wajah Karyawan','Daftarkan wajah secara langsung dan kelola template biometrik per karyawan'):'<div class="embedded-face-wrap"><div class="panel-header"><div><div class="panel-title">Registrasi Wajah Karyawan</div><div class="panel-sub">Daftarkan, daftar ulang, dan kelola template wajah langsung dari Manajemen Karyawan</div></div></div>'}
 <div class="note ${result.ready?'blue':'warn'}">${result.ready?'Layanan wajah aktif.':'Layanan wajah belum aktif. Hubungi pengelola server.'}
 Sistem membandingkan kemiripan wajah. Kemampuannya mendeteksi penggunaan foto atau video pengganti wajah belum tervalidasi.</div>
 ${table(['Karyawan','NIK','Status Registrasi','Aksi'],result.rows.map(u=>`<tr>
 ${td(esc(u.display_name))}${td(esc(u.employee_number||'—'))}
 ${td(u.face_enrolled_at?`<span class="chip ok">Terdaftar • ${esc(fmtDay(u.face_enrolled_at.slice(0,10)))}</span>`:'<span class="chip warn">Belum terdaftar</span>')}
 ${td(`<button class="link-button" data-face-enroll="${u.id}" ${!result.ready?'disabled':''}>${u.face_enrolled_at?'Daftar ulang':'Daftarkan Wajah'}</button> ${u.face_enrolled_at?`<button class="link-button" style="color:var(--red)" data-face-delete="${u.id}">Hapus template</button>`:''}`)}</tr>`).join(''))}${target==='page'?'':'</div>'}`;
 container.querySelectorAll('[data-face-enroll]').forEach(btn=>btn.onclick=()=>openEnrollFace(result.rows.find(u=>u.id===Number(btn.dataset.faceEnroll)),target));
 container.querySelectorAll('[data-face-delete]').forEach(btn=>btn.onclick=()=>deleteFaceTemplate(result.rows.find(u=>u.id===Number(btn.dataset.faceDelete)),target));
}
// FACE_ENROLL_RETRY_CONSOLIDATED_23NOV: 3 backend frames per supervised registration, one deliberate user click.
function openEnrollFace(user,target='page'){
 if(!user)return;
 let closed=false, camera=null, busy=false, attempt=0;
 const isCurrent=()=>!closed && !!el('faceEnrollVideo') && el('faceEnrollVideo')?.dataset.enrollUser===String(user.id);
 const resetImages=()=>{for(let i=1;i<=3;i++){
  const image=el('facePreview'+i),pending=el('facePending'+i);
  if(image){image.removeAttribute('src');image.classList.add('hidden');image.style.display='none';}
  if(pending){pending.textContent='Belum diambil';pending.classList.remove('hidden');}
 }};
 const stop=()=>{if(camera){camera.getTracks().forEach(t=>t.stop());camera=null;}
  if(faceEnrollStream){faceEnrollStream.getTracks().forEach(t=>t.stop());faceEnrollStream=null;}};
 const markClosed=()=>{closed=true;attempt++;stop();};
 const setStatus=v=>{if(isCurrent()&&el('faceEnrollProgress'))el('faceEnrollProgress').textContent=v;};
 const activate=async()=>{
  attempt++;const run=attempt;stop();resetImages();
  const startBtn=el('restartFaceEnrollCamera'),save=el('faceEnrollSave'),retry=el('retryFaceEnroll');
  if(startBtn)startBtn.disabled=true;if(save)save.disabled=true;if(retry)retry.classList.add('hidden');
  setStatus('Mengaktifkan kamera…');
  try{
   const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640}},audio:false});
   if(!isCurrent()||run!==attempt){stream.getTracks().forEach(t=>t.stop());return;}
   camera=stream;faceEnrollStream=stream;
   const video=el('faceEnrollVideo');video.srcObject=stream;await video.play();
   if(!isCurrent()||run!==attempt)return;
   for(let i=0;i<15&&!video.videoWidth;i++)await sleep(160);
   if(!video.videoWidth)throw Error('Kamera tidak menampilkan gambar. Coba aktifkan ulang.');
   setStatus('Kamera siap. Posisikan satu wajah lurus di tengah, lalu tekan Daftarkan Wajah.');
   if(save)save.disabled=false;
  }catch(err){if(isCurrent()){setStatus('Kamera gagal: '+(err.message||'izin kamera ditolak'));
    if(retry)retry.classList.remove('hidden');}stop();}
  finally{if(startBtn&&isCurrent())startBtn.disabled=false;}
 };
 const onClose=()=>{markClosed();closeModal();};
 modal('Registrasi Wajah • '+user.display_name,`<div class="note warn mb-16">Admin wajib memeriksa identitas karyawan dan memberi pemberitahuan pemrosesan biometrik. Periksa langsung bahwa orang yang didaftarkan hadir di depan kamera.</div>
  <video id="faceEnrollVideo" data-enroll-user="${Number(user.id)}" autoplay muted playsinline class="face-video"></video>
  <p class="muted small mt-16">Hadapkan satu wajah lurus ke kamera. Tidak ada foto yang diambil sebelum Anda menekan tombol. Satu klik mengambil tiga frame yang diperlukan layanan verifikasi, tanpa gerak kepala kanan/kiri.</p>
  <div id="faceEnrollProgress" role="status" aria-live="polite" class="face-phase">Menyiapkan kamera…</div>
  <div id="faceEnrollPreviews" class="gg-face-previews">${[1,2,3].map(i=>`<div class="gg-face-preview"><small>Frame ${i}</small><img id="facePreview${i}" class="hidden" alt="Frame ${i} hasil percobaan"><div id="facePending${i}" class="muted small">Belum diambil</div></div>`).join('')}</div>
  <label class="field"><span>Password Admin untuk otorisasi</span><input type="password" id="faceAdminPassword" autocomplete="current-password" required></label>
  <label class="face-consent"><input type="checkbox" id="faceInPerson"> Saya telah memeriksa identitas karyawan dan memberi pemberitahuan pemrosesan biometrik.</label>
  <div class="form-actions gg-face-actions"><button type="button" class="btn primary" id="faceEnrollSave" disabled>Daftarkan Wajah</button><button type="button" class="btn outline hidden" id="retryFaceEnroll">Coba Lagi</button><button type="button" class="btn outline" id="restartFaceEnrollCamera">Aktifkan Ulang Kamera</button></div>
  <p class="muted small" id="faceEnrollHint">Kamera siap tidak berarti wajah sudah lolos pemeriksaan. Keputusan registrasi dilakukan server setelah tombol ditekan.</p>`,()=>{
  el('closeModal').onclick=onClose;
  const overlay=el('modalRoot')?.querySelector('.modal-overlay');if(overlay)overlay.onclick=e=>{if(e.target===overlay)onClose();};
  el('restartFaceEnrollCamera').onclick=()=>{if(!busy)activate();};
  el('retryFaceEnroll').onclick=()=>{if(!busy){resetImages();el('retryFaceEnroll').classList.add('hidden');setStatus('Silakan posisikan wajah dan tekan Daftarkan Wajah.');}};
  el('faceEnrollSave').onclick=async()=>{
   if(busy||!isCurrent())return;
   if(!el('faceInPerson').checked)return showErr(Error('Konfirmasi pemeriksaan identitas diperlukan.'));
   const password=el('faceAdminPassword').value;
   if(!password)return showErr(Error('Masukkan password Admin.'));
   const video=el('faceEnrollVideo');
   if(!camera||!video||video.readyState<2||!video.videoWidth||video.paused)return showErr(Error('Kamera belum siap. Aktifkan ulang kamera.'));
   const run=attempt;busy=true;el('faceEnrollSave').disabled=true;el('restartFaceEnrollCamera').disabled=true;el('retryFaceEnroll').classList.add('hidden');resetImages();
   try{
    const frames=[];
    for(let i=1;i<=3;i++){
     if(!isCurrent()||run!==attempt)throw Error('Sesi kamera sudah ditutup.');
     setStatus('Mengambil frame '+i+' dari 3…');
     if(video.readyState<2||!video.videoWidth||video.paused)throw Error('Kamera terputus saat registrasi.');
     const frame=cameraFrameFrom(video);frames.push(frame);
     const img=el('facePreview'+i),pending=el('facePending'+i);
     if(img){img.src=frame;img.style.display='block';img.classList.remove('hidden');}
     if(pending)pending.classList.add('hidden');
     if(i<3)await sleep(650);
    }
    setStatus('Memeriksa tiga frame di server Face Recognition…');
    await api('/api/admin/face/enroll','POST',{user_id:user.id,frames,admin_password:password,confirm_in_person:true});
    if(!isCurrent()||run!==attempt)return;
    markClosed();closeModal();toast('Registrasi wajah berhasil. Template terenkripsi sudah diperbarui.');await renderFaces(target);
   }catch(err){if(isCurrent()&&run===attempt){resetImages();setStatus('Registrasi gagal. Ketiga frame dikosongkan; posisikan wajah dan coba lagi.');
       el('retryFaceEnroll').classList.remove('hidden');showErr(err);}}
   finally{busy=false;if(isCurrent()){el('faceEnrollSave').disabled=!camera;el('restartFaceEnrollCamera').disabled=false;}}
  };
  activate();
 });
}

async function deleteFaceTemplate(user,target='page'){if(!user)return;
 const pwd=prompt('Masukkan password Admin untuk menghapus template wajah '+user.display_name+':');if(!pwd)return;
 if(!confirm('Hapus template wajah '+user.display_name+'? Karyawan tidak bisa presensi sebelum didaftarkan ulang.'))return;
 try{await api('/api/admin/face/delete','POST',{user_id:user.id,admin_password:pwd});toast('Template biometrik dihapus.');renderFaces(target);}catch(e){showErr(e);}
}
// V6.4 Auto-scan pilot: no gesture or manual capture button.
// IMPORTANT: facial similarity alone is NOT liveness/PAD and can be spoofed.
function verifyFaceForAttendance(kind){return new Promise((resolve,reject)=>{
 let finished=false, cancelled=false;
 const cancel=()=>{cancelled=true;if(finished)return;finished=true;closeModal();reject(Error('Pemindaian wajah dibatalkan.'));};
 const status=(message)=>{const node=el('autoFaceStatus');if(node)node.textContent=message;};
 modal('Pindai Wajah Otomatis • '+typeName(kind),`<div class="note warn">Sistem memeriksa kemiripan wajah. Foto atau video pengganti wajah masih bisa lolos pemeriksaan.</div>
 <div class="auto-face-frame"><video autoplay muted playsinline id="autoFaceVideo" class="face-video"></video><div class="auto-face-reticle" aria-hidden="true"></div></div>
 <div class="face-phase" id="autoFaceStatus" role="status" aria-live="polite">Mengaktifkan kamera depan…</div>
 <p class="muted small">Hadapkan satu wajah ke kamera. Pemindaian berlangsung otomatis; tidak perlu menekan tombol foto atau memutar kepala.</p>
 <button type="button" class="btn outline full" id="cancelAutoFace">Batalkan</button>`, async()=>{
   el('closeModal').onclick=cancel;
   el('cancelAutoFace').onclick=cancel;
   el('modalRoot').querySelector('.modal-overlay').onclick=e=>{if(e.target.classList.contains('modal-overlay'))cancel();};
   try{
    if(!state.stream)await activateCamera();
    if(cancelled)return;
    const video=el('autoFaceVideo');video.srcObject=state.stream;
    await video.play().catch(()=>{});
    for(let i=0;i<20 && !video.videoWidth && !cancelled;i++)await sleep(180);
    if(!video.videoWidth)throw Error('Kamera belum siap. Periksa izin kamera Safari.');
    status('Hadap lurus ke kamera · memulai verifikasi otomatis…');
    const {challenge}=await api('/api/face/challenge','POST',{kind});
    for(let attempt=1;attempt<=3&&!cancelled;attempt++){
     status('Mendeteksi dan mencocokkan wajah… '+attempt+'/3');
     const frames=await threeFaceFrames(video);
     if(cancelled)return;
     try{
      const result=await api('/api/face/verify','POST',{kind,challenge,frames});
      if(cancelled)return;
      finished=true;closeModal();resolve(result);return;
     }catch(err){
      const msg=String(err?.message||'');
      // No retry for protocol/version errors or mismatches: fail safely.
      if(/9 frame|versi lama|Face Service|wajah tidak cocok|Challenge|Tantangan|belum didaftarkan|sudah digunakan/i.test(msg)||attempt===3)throw err;
      status('Wajah belum terbaca jelas. Dekatkan wajah, jaga cahaya cukup, dan tetap menghadap kamera…');
      await sleep(500);
     }
    }
   }catch(err){if(cancelled)return;finished=true;closeModal();reject(err);}
 });
 });}
// V6.4.3: give the employee a chance to prepare; never capture the final selfie on face-match success.
function takeSelfieAfterFaceMatch(kind,faceProof){return new Promise((resolve,reject)=>{
 let finished=false;
 const cancel=()=>{if(finished)return;finished=true;closeModal();reject(Error('Pengambilan selfie dibatalkan.'));};
 modal('Wajah Cocok • Siapkan Selfie',`<div class="note blue">Verifikasi wajah berhasil. Silakan rapikan posisi dan pencahayaan. Foto bukti <strong>belum diambil</strong>.</div>
 <div class="auto-face-frame"><video id="readySelfieVideo" autoplay muted playsinline class="face-video"></video><div class="auto-face-reticle" aria-hidden="true"></div></div>
 <div class="face-phase" id="readySelfieStatus" role="status" aria-live="polite">Siapkan wajah di tengah kamera. Tekan tombol jika sudah siap.</div>
 <div class="form-actions"><button type="button" class="btn success" id="takeReadySelfie">Ambil Selfie</button><button type="button" class="btn outline" id="cancelReadySelfie">Batal</button></div>`, async()=>{
  el('closeModal').onclick=cancel;el('cancelReadySelfie').onclick=cancel;
  el('modalRoot').querySelector('.modal-overlay').onclick=e=>{if(e.target.classList.contains('modal-overlay'))cancel();};
  try{
   if(!state.stream)await activateCamera();
   const v=el('readySelfieVideo');v.srcObject=state.stream;await v.play().catch(()=>{});
   for(let i=0;i<15&&!v.videoWidth;i++)await sleep(150);
   if(!v.videoWidth)throw Error('Kamera belum siap.');
   el('takeReadySelfie').onclick=async()=>{
    const button=el('takeReadySelfie');button.disabled=true;
    try{
     const selfie=cameraFrameFrom(v); // exactly one still, only after user clicks
     el('readySelfieStatus').textContent='Foto diambil. Memvalidasi selfie dengan template wajah…';
     const proof=await api('/api/face/finalize-selfie','POST',{kind,face_proof:faceProof,selfie});
     if(finished)return;finished=true;closeModal();resolve(proof);
    }catch(err){if(finished)return;el('readySelfieStatus').textContent='Selfie gagal diverifikasi. Posisikan wajah kembali atau ulangi proses.';button.disabled=false;showErr(err);}
   };
  }catch(err){if(finished)return;finished=true;closeModal();reject(err);}
 });
});}
// v7.8.9: Use the EXISTING contract endpoint; no second HR database or API.
// Dates and contract companies come from the existing encrypted employee profiles.
async function renderContractMonitoring(panel,users,cat){
 const data=await api('/api/admin/contracts/expiring');
 if(!panel.isConnected)return;
 const items=[...(data.expired||[]),...(data.upcoming||[])];
 const companies=(cat.company_units||[]).map(c=>({id:c.id,name:c.name}));
 const fmtEnd=v=>/^\d{4}-\d{2}-\d{2}$/.test(String(v||''))?String(v).slice(8,10)+'/'+String(v).slice(5,7)+'/'+String(v).slice(0,4):'—';
 const statusLabel=x=>x.days_remaining<0?'Lewat '+Math.abs(x.days_remaining)+' hari':x.days_remaining===0?'Berakhir hari ini':'H-'+x.days_remaining;
 panel.innerHTML=`<div class="grid-3 mt-16">
   ${stat(data.counts?.upcoming||0,'Akan berakhir ≤30 hari','calendar','orange')}
   ${stat(data.counts?.critical||0,'Kritis ≤7 hari','clock','red')}
   ${stat(data.counts?.expired||0,'Sudah kedaluwarsa','shield','red')}
  </div>
  <div class="toolbar mt-16"><label class="field" style="min-width:min(100%,230px)"><span>Perusahaan Penempatan</span>
  <select id="contractCompanyFilter"><option value="all">Semua perusahaan</option><option value="parent">Induk / Belum Ditempatkan</option>${companies.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
  <span class="muted small" id="contractCount"></span><button type="button" class="btn primary sm" id="exportContractsCsv">Download Kontrak CSV</button></div>
  <div class="note blue mb-16">Dihitung dari akhir kontrak yang tersimpan pada profil HR. Hanya akun aktif dengan tanggal akhir terisi yang muncul. Jika belum ada tanggal, periksa Edit Karyawan → Administrasi HR.</div>
  <div id="contractRows"></div>`;
 const filter=el('contractCompanyFilter');
 const draw=()=>{
  const value=filter.value;
  const filtered=items.filter(x=>value==='all'||(value==='parent'?x.placement==='Induk / Belum Ditempatkan':x.placement===companies.find(c=>String(c.id)===value)?.name));
  el('contractCount').textContent=filtered.length+' kontrak dalam daftar';
  el('contractRows').innerHTML=table(['Karyawan','Perusahaan Penempatan','Perusahaan Kontrak','Akhir Kontrak','Sisa Waktu','Aksi'],filtered.map(x=>`<tr>
   ${td(`<strong>${esc(x.display_name)}</strong><span class="cell-sub">${esc(x.employee_number||'')}</span>`)}
   ${td(esc(x.placement))}${td(esc(x.contract_company||'—'))}${td(esc(fmtEnd(x.contract_end)))}
   ${td(`<span class="chip ${x.days_remaining<0?'bad':x.days_remaining<=7?'warn':'neutral'}">${esc(statusLabel(x))}</span>`)}
   ${td(`<button type="button" class="link-button" data-contract-edit="${Number(x.id)}">Edit Karyawan</button>`)}</tr>`).join(''),'Tidak ada kontrak yang habis dalam 30 hari atau sudah kedaluwarsa untuk pilihan ini.');
  el('contractRows').querySelectorAll('[data-contract-edit]').forEach(b=>b.onclick=()=>{
   const user=users.find(u=>Number(u.id)===Number(b.dataset.contractEdit));
   if(user)employeeModal(user,cat);else toast('Akun tidak ada pada daftar aktif; muat ulang halaman.',true);
  });
 };
 filter.onchange=draw;
 el('exportContractsCsv').onclick=()=>{const q=new URLSearchParams({company_unit:filter.value});window.location.href='/api/admin/contracts/expiring.csv?'+q.toString();};
 draw();
}

// ACCOUNT_ROLE_MANAGER_23NOV — roles are permissions, distinct from jabatan.
async function renderAccountRolePanel(host){
 const result=await api('/api/admin/account-roles');
 if(!host?.isConnected)return;
 const roles=result.roles||[];
 const tableRows=roles.map(r=>`<tr><td><strong>${esc(r.label)}</strong><span class="cell-sub">${esc(r.code)}</span></td>
  <td>${esc(({admin:'Akses Penuh',leader:'Leader',gm:'GM',employee:'Karyawan'})[r.access_level]||r.access_level)}</td><td>${Number(r.used_count)||0} akun</td>
  <td>${r.protected?'<span class="chip">Dilindungi</span>':`<button type="button" class="link-button" data-role-rename="${esc(r.code)}">Edit</button> <button type="button" class="link-button" data-role-remove="${esc(r.code)}">Hapus</button>`}</td></tr>`).join('');
 host.innerHTML=`<div class="note blue mb-16">Role mengatur hak akses. Jabatan seperti Driver, Sales, dan Staff Gudang tetap dikelola terpisah. Role baru hanya mendapat akses karyawan, bukan hak Admin.</div>
  <div class="gg-role-toolbar"><label class="field"><span>Nama role baru</span><input id="newAccountRoleName" maxlength="60" placeholder="Contoh: Kepala Gudang"></label><button type="button" class="btn primary" id="saveAccountRole">+ Tambah Role</button></div>
  ${table(['Nama Role','Jenis Akses','Dipakai','Aksi'],tableRows,'Belum ada role')}`;
 const save=el('saveAccountRole');save.onclick=async()=>{const label=el('newAccountRoleName').value.trim();
  if(!label)return toast('Nama role masih kosong',true);
  save.disabled=true;try{await api('/api/admin/account-roles','POST',{label});toast('Role berhasil ditambahkan');await renderAccountRolePanel(host);await ensureCatalog();}
  catch(err){showErr(err);}finally{if(save.isConnected)save.disabled=false;}};
 host.querySelectorAll('[data-role-rename]').forEach(btn=>btn.onclick=async()=>{
  const r=roles.find(x=>x.code===btn.dataset.roleRename);if(!r)return;
  const label=prompt('Nama role baru:',r.label);if(label===null)return;
  if(!label.trim())return toast('Nama role tidak boleh kosong',true);
  try{await api('/api/admin/account-roles/'+encodeURIComponent(r.code),'PATCH',{label:label.trim()});toast('Nama role diperbarui');await renderAccountRolePanel(host);await ensureCatalog();}catch(err){showErr(err);}
 });
 host.querySelectorAll('[data-role-remove]').forEach(btn=>btn.onclick=async()=>{
  const r=roles.find(x=>x.code===btn.dataset.roleRemove);if(!r)return;
  if(Number(r.used_count)>0)return toast('Role masih dipakai '+r.used_count+' akun. Pindahkan dulu akun tersebut.',true);
  if(!confirm('Hapus role '+r.label+'?'))return;
  try{await api('/api/admin/account-roles/'+encodeURIComponent(r.code),'DELETE');toast('Role berhasil dihapus');await renderAccountRolePanel(host);await ensureCatalog();}catch(err){showErr(err);}
 });
}

async function renderEmployees(){
 const [{rows},cat]=await Promise.all([api('/api/admin/users'),ensureCatalog()]);state.users=rows;
 let archived=false;let archiveRows=[];
 el('page').innerHTML=`${pageHeading('Manajemen Karyawan','Kelola identitas, jabatan, lokasi kerja, divisi, shift, dan registrasi wajah di satu halaman',`<div class="employee-action-bar"><button id="openFaceManager" type="button" class="btn primary">${ico('camera')} <span>Registrasi Wajah</span></button><button id="importMasterExcel" type="button" class="btn primary">${ico('download')} <span>Impor Master XLSX</span></button><button id="addEmployee" type="button" class="btn primary">${ico('plus')} <span>Tambah Karyawan</span></button></div>`)}
 <section class="panel" style="margin-bottom:18px"><div class="panel-header"><div><div class="panel-title">Perusahaan Induk</div><div class="panel-sub">Seluruh pengaturan karyawan berada di bawah satu naungan perusahaan</div></div><span class="chip ok">Perusahaan utama</span></div><div style="font-size:17px;font-weight:800;margin-top:8px">${esc(state.user.tenant_name||"PT Open Attendance")}</div><p class="muted small">Nama perusahaan tidak perlu dipilih per karyawan. Data divisi, jabatan, lokasi, dan shift bisa dikelola dari halaman ini.</p></section>
 <section class="panel hidden" id="faceManagementPanel" style="margin-bottom:18px"></section>

 ${state.user.can_manage_roles?`<section class="panel" style="margin-bottom:18px"><div class="panel-header"><div><div class="panel-title">Manajemen Akun & Role</div><div class="panel-sub">Kepala Gudang, Leader, GM, dan role karyawan lain • Master Admin / DIREKTUR</div></div><button class="btn outline sm" type="button" id="toggleAccountRoles">Kelola Role</button></div><div class="hidden" id="accountRolePanel"></div></section>`:''}
 <section class="panel" style="margin-bottom:18px"><div class="panel-header"><div><div class="panel-title">Monitoring Kontrak</div><div class="panel-sub">Kontrak hampir habis (H-30), kritis (H-7), dan kedaluwarsa • data HR terbatas untuk Admin</div></div><button class="btn primary sm" type="button" id="toggleContracts">Lihat Monitoring</button></div><div class="hidden" id="contractPanel"></div></section>
 <section class="panel" style="margin-bottom:18px"><div class="panel-header"><div><div class="panel-title">Pengaturan Penempatan & Jam Kerja</div><div class="panel-sub">Tambah dan edit divisi, jabatan, tempat kerja serta shift tanpa pindah menu</div></div><button class="btn outline sm" type="button" id="toggleEmployeeSettings">Buka Pengaturan</button></div><div id="employeeSettings" class="hidden"></div></section>
 <div class="panel"><div class="toolbar"><div class="search"><input id="searchEmployee" placeholder="Cari nama, NIK, username…"></div><div class="toolbar-actions"><span class="chip" id="employeeCount">${rows.filter(x=>x.role==='employee').length} karyawan</span><button type="button" class="btn outline sm" id="toggleArchive">Lihat Arsip Karyawan</button></div></div>
 <div class="note blue mb-16">Hapus karyawan akan menonaktifkan akun dan mengeluarkannya dari daftar aktif. Riwayat presensi dan izin/cuti tetap disimpan untuk laporan dan audit.</div><div id="employeeTable"></div></div>`;
 function draw(q=''){
  const current=archived?archiveRows:rows;q=q.toLowerCase();const filtered=current.filter(r=>(r.display_name+' '+r.username+' '+(r.employee_number||'')).toLowerCase().includes(q));
  el('employeeCount').textContent=archived?`${archiveRows.length} diarsipkan`:`${rows.filter(x=>x.role==='employee').length} karyawan`;
  el('employeeTable').innerHTML=table(['Karyawan','Username','Divisi & Jabatan','Shift','Lokasi','Status Karyawan','Status Akun','Aksi'],filtered.map(r=>`<tr>${td(`<button type="button" class="link-button" data-detail="${r.id}" title="Lihat detail karyawan" style="font-weight:800;text-align:left;text-decoration:underline;text-underline-offset:3px">${esc(r.display_name)}</button><span class="cell-sub">${esc(r.employee_number||'NIK belum diisi')}</span>`)}${td(esc(r.username))}${td(esc((r.department||'—')+' / '+(r.position||'—')))}${td(esc(r.shift||'—'))}${td(esc(r.location||'—'))}${td(r.employment_status?`<span class="chip ${r.employment_status==='TETAP'?'ok':r.employment_status==='KONTRAK'?'warn':'neutral'}">${esc(r.employment_status==='TETAP'?'TETAP':r.employment_status==='KONTRAK'?'KONTRAK':'OUTSOURCING')}</span>`:'<span class="muted">Belum diisi</span>')}${td(archived?'<span class="chip neutral">Diarsipkan</span>':`<span class="chip ${r.active?'ok':'bad'}">${r.active?'Aktif':'Nonaktif'}</span>`)}${td(archived?`<button class="link-button" data-restore="${r.id}">Pulihkan</button>`:`<button class="link-button" data-edit="${r.id}">Edit</button>${(cat.roles||[]).some(x=>x.code===r.role&&x.access_level==='employee')?` <button class="link-button" data-reset="${r.id}">Reset Password</button> <button class="link-button" style="color:#bd3434" data-archive="${r.id}">Hapus</button>`:r.role==='direktur'&&state.user.is_master_admin?` <button class="link-button" data-reset="${r.id}">Reset Password</button>`:''}`)}</tr>`).join(''));
  el('employeeTable').querySelectorAll('[data-detail]').forEach(b=>b.onclick=()=>showEmployeeDetail((archived?archiveRows:rows).find(r=>r.id===Number(b.dataset.detail)),cat,archived));
  el('employeeTable').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>employeeModal(rows.find(r=>r.id===Number(b.dataset.edit)),cat));
  el('employeeTable').querySelectorAll('[data-reset]').forEach(b=>b.onclick=()=>resetPasswordModal(rows.find(r=>r.id===Number(b.dataset.reset))));
  el('employeeTable').querySelectorAll('[data-archive]').forEach(b=>b.onclick=()=>archiveEmployee(rows.find(r=>r.id===Number(b.dataset.archive))));
  el('employeeTable').querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>restoreEmployee(archiveRows.find(r=>r.id===Number(b.dataset.restore))));
 }
 async function archiveEmployee(row){if(!row)return;
  modal('Hapus Karyawan',`<div class="note" style="padding:14px;background:#fff0f0;border-radius:10px;margin-bottom:16px"><strong>Konfirmasi penghapusan akun</strong><p>Login karyawan akan langsung ditutup dan karyawan tidak lagi muncul pada daftar aktif. Riwayat kehadiran/izin/cuti tetap disimpan untuk audit.</p></div><p>Untuk menghapus <strong>${esc(row.display_name)}</strong> dari daftar aktif, ketik nama persis di bawah:</p><label class="field"><span>Nama karyawan</span><input id="confirmArchiveName" autocomplete="off" placeholder="${esc(row.display_name)}"></label><div class="form-actions"><button id="cancelArchive" class="btn outline" type="button">Batal</button><button id="confirmArchive" class="btn danger" type="button">Hapus Karyawan</button></div>`,()=>{
   el('cancelArchive').onclick=closeModal;
   el('confirmArchive').onclick=async()=>{if(el('confirmArchiveName').value.trim()!==row.display_name){toast('Nama konfirmasi belum sesuai',true);return;}el('confirmArchive').disabled=true;try{await api(`/api/admin/users/${row.id}/archive`,'POST',{confirm_name:el('confirmArchiveName').value.trim()});closeModal();toast('Karyawan dihapus dari daftar aktif');await renderEmployees();}catch(e){showErr(e);el('confirmArchive').disabled=false;}};
  });
 }
 async function restoreEmployee(row){if(!row)return;
  if(!confirm(`Pulihkan akun ${row.display_name}? Akun akan aktif kembali dan dapat login dengan password sebelumnya.`))return;
  try{await api(`/api/admin/users/${row.id}/restore`,'POST',{});toast('Akun karyawan dipulihkan');await renderEmployees();}catch(e){showErr(e)}
 }
 registrationScreen.mountReview(el('faceManagementPanel'),cat);
 draw();el('searchEmployee').oninput=e=>draw(e.target.value);el('addEmployee').onclick=()=>employeeModal(null,cat);

 el('openFaceManager').onclick=async()=>{const facePanel=el('faceManagementPanel');if(!facePanel)return;if(!facePanel.classList.contains('hidden')){facePanel.classList.add('hidden');el('openFaceManager').innerHTML=ico('camera')+' Registrasi Wajah';return;}facePanel.classList.remove('hidden');el('openFaceManager').textContent='Tutup Registrasi Wajah';try{await renderFaces('faceManagementPanel');facePanel.scrollIntoView({behavior:'smooth',block:'start'});}catch(e){showErr(e);facePanel.classList.add('hidden');el('openFaceManager').innerHTML=ico('camera')+' Registrasi Wajah';}};
 el('importMasterExcel').onclick=()=>masterImportModal();
 if(el('toggleAccountRoles'))el('toggleAccountRoles').onclick=async()=>{
  const panel=el('accountRolePanel'),button=el('toggleAccountRoles');
  if(!panel.classList.contains('hidden')){panel.classList.add('hidden');button.textContent='Kelola Role';return;}
  panel.classList.remove('hidden');button.textContent='Tutup Role';
  try{await renderAccountRolePanel(panel);}catch(err){panel.textContent='Gagal memuat role: '+err.message;showErr(err);}
 };
 el('toggleContracts').onclick=async()=>{
  const panel=el('contractPanel'),button=el('toggleContracts');
  if(!panel)return;
  if(!panel.classList.contains('hidden')){panel.classList.add('hidden');button.textContent='Lihat Monitoring';return;}
  panel.classList.remove('hidden');button.textContent='Tutup Monitoring';
  panel.innerHTML='<p class="muted small">Memuat kontrak karyawan…</p>';
  try{await renderContractMonitoring(panel,rows,cat);}catch(err){panel.innerHTML='<p class="muted small">Gagal memuat informasi kontrak. Periksa endpoint dan kunci profil HR.</p>';showErr(err)}
 };
 el('toggleArchive').onclick=async()=>{if(!archived){try{archiveRows=(await api('/api/admin/users?archived=1')).rows;archived=true;}catch(e){return showErr(e)}}else archived=false;
 el('toggleArchive').textContent=archived?'Kembali ke Daftar Aktif':'Lihat Arsip Karyawan';draw(el('searchEmployee').value);};
 el('toggleEmployeeSettings').onclick=async()=>{
  const panel=el('employeeSettings');
  if(!panel.classList.contains('hidden')){panel.classList.add('hidden');el('toggleEmployeeSettings').textContent='Buka Pengaturan';return;}
  panel.classList.remove('hidden');el('toggleEmployeeSettings').textContent='Tutup Pengaturan';
  await renderEmployeeSettings();
 };
 if(state.openContractsOnNextLoad){state.openContractsOnNextLoad=false;el('toggleContracts').click();}
}


async function showEmbeddedFaceManager(){const faceBtn=el('openFaceManager');if(faceBtn){await faceBtn.onclick();}}

function masterImportModal(){
 modal('Impor Master Karyawan 2026',`<div class="note blue">Sumber: sheet <b>Data Karyawan All</b>. Karyawan keluar dilewati, data meragukan harus dikonfirmasi HR. ID asli dari Excel tidak dikirim atau disimpan: aplikasi membuat ID internal pseudonim. Akun baru dibuat <b>nonaktif</b>. Tidak membuat perusahaan lain dan tidak mengubah data lama.</div>
 <label class="field mt-16"><span>Pilih Master Data Karyawan (.xlsx)</span><input type="file" id="masterFile" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
 <button class="btn primary mt-16" type="button" id="masterPreview">Pratinjau & Validasi</button>
 <div id="masterResults" class="mt-16"></div>`,()=>{
  el('masterPreview').onclick=async()=>{
   const file=el('masterFile').files[0];if(!file)return toast('Pilih file Excel dahulu',true);
   if(file.size>8_000_000)return toast('Maksimal 8 MB',true);
   const btn=el('masterPreview');btn.disabled=true;btn.textContent='Membaca Excel…';
   try{
    const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file)});
    const r=await api('/api/admin/master-import/preview','POST',{base64});
    const count=r.summary;
    el('masterResults').innerHTML=`<div class="stats-grid">${stat(count.total,'Baris master','users')}${stat(count.ready,'Siap dibuat (nonaktif)','user-plus')}${stat(count.departed,'Karyawan keluar, dilewati','archive')}${stat(count.review,'Perlu pemeriksaan HR','alert-triangle')}</div>
    <div class="note blue">${count.already_exists} akun terdeteksi sudah ada. Lokasi kerja belum ditugaskan karena koordinat GPS depo belum tercantum di Excel. Tidak ada rekening, alamat, agama, atau data kesehatan yang diimpor.</div>
    <div style="overflow:auto;max-height:230px">${table(['Nama','Divisi','Jabatan','Depo','Status'],r.rows.slice(0,50).map(x=>`<tr>${td(esc(x.display_name))}${td(esc(x.department))}${td(esc(x.position))}${td(esc(x.depo))}${td(esc(x.action))}</tr>`))}</div>
    <div class="muted small">Menampilkan 50 baris pertama. Konfirmasi hanya untuk akun baru yang valid, tanpa membuat akun aktif.</div>
    <label class="field mt-16"><span>Ketik IMPOR OPENATTENDANCE untuk konfirmasi</span><input id="confirmMaster" placeholder="IMPOR OPENATTENDANCE" autocomplete="off"></label>
    <button id="commitMaster" type="button" class="btn primary mt-16">Impor ${count.ready} akun Nonaktif</button>`;
    el('commitMaster').onclick=async()=>{
      if(el('confirmMaster').value.trim()!=='IMPOR OPENATTENDANCE')return toast('Konfirmasi belum sesuai',true);
      const b=el('commitMaster');b.disabled=true;
      try{const ans=await api('/api/admin/master-import/commit','POST',{token:r.token,confirm_text:'IMPOR OPENATTENDANCE'});closeModal();toast(`${ans.created} akun berhasil dibuat nonaktif. Verifikasi HR dan aktifkan secara individual.`);renderEmployees();}
      catch(e){b.disabled=false;showErr(e)}
    }
   }catch(e){showErr(e)}finally{btn.disabled=false;btn.textContent='Pratinjau & Validasi'}
  }
 });
}

// v6.9: Admin-only full employee detail; retrieves sensitive profile only on explicit click.
async function showEmployeeDetail(row,cat,archived=false){
 if(!row)return;
 let profile={};
 try{const result=await api(`/api/admin/users/${row.id}/profile`);profile=result.profile||{};}
 catch(err){showErr(err);return;}
 const value=(v)=>v===null||v===undefined||String(v).trim()===''?'—':esc(v);
 const dateValue=(v)=>{if(!v)return '—';const m=String(v).match(/^(\d{4})-(\d\d)-(\d\d)$/);return m?`${m[3]}/${m[2]}/${m[1]}`:value(v)};
 const gender=(v)=>v==='L'?'Laki-laki':v==='P'?'Perempuan':value(v);
 const status=row.archived_at||archived?'Diarsipkan':row.active?'Aktif':'Nonaktif';
 const roleNames={admin:'Master Admin',direktur:'DIREKTUR',gm:'GM',leader:'Leader',employee:'Karyawan'};
 const section=(heading,fields)=>`<section style="margin-top:20px"><h4 style="margin:0 0 10px;font-size:14px;border-bottom:1px solid var(--border,#284354);padding-bottom:10px">${esc(heading)}</h4><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px">${fields.map(([label,val])=>`<div style="padding:12px;border-radius:10px;background:var(--surface-2,rgba(120,140,160,.08));min-width:0"><div class="muted small" style="margin-bottom:4px">${esc(label)}</div><strong style="overflow-wrap:anywhere;white-space:pre-wrap;font-size:13px">${val}</strong></div>`).join('')}</div></section>`;
 const privacyNote='<div class="note blue" style="margin-top:16px">Data pribadi bersifat rahasia. Hanya admin berwenang yang boleh mengakses detail ini. Jangan mengambil screenshot atau membagikan nomor identitas dan rekening tanpa kebutuhan kerja yang sah.</div>';
 const content=`<div class="flex" style="gap:13px;align-items:center;flex-wrap:wrap"><div class="avatar" style="width:55px;height:55px;border-radius:14px;font-size:20px">${esc(first(row.display_name))}</div><div><strong style="font-size:18px">${esc(row.display_name)}</strong><div class="muted small">${esc(row.employee_number||'Nomor karyawan belum diisi')} · ${esc(status)}</div></div></div>
 ${section('Identitas & Akun', [['Nama lengkap',value(row.display_name)],['Nomor induk karyawan',value(row.employee_number)],['Username',value(row.username)],['Role akun',value(roleNames[row.role]||row.role)],['Status akun',value(status)],['Perusahaan induk',value(state.user?.tenant_name||'PT Open Attendance')]])}
 ${section('Penempatan & Jadwal',[['Perusahaan penempatan',value(row.company_unit_name||state.user.tenant_name)],['Perusahaan lama (referensi HR)',value(profile.company_placement)],['Divisi',value(row.department)],['Jabatan',value(row.position)],['Leader penanggung jawab',value(cat.leaders?.find(x=>Number(x.id)===Number(row.leader_id))?.name)],['Lokasi kerja',value(row.location)],['Shift kerja',value(row.shift)],['Presensi istirahat',row.break_enabled?'Aktif':'Tidak aktif']])}
 ${section('Data Pribadi & Kepegawaian',[['Tanggal masuk',dateValue(profile.hire_date)],['Status karyawan',value(profile.employment_status==='OOS'?'OUTSOURCING':profile.employment_status)],['Perusahaan kontrak kerja',value(profile.contract_company)],['Tempat lahir',value(profile.birth_place)],['Tanggal lahir',dateValue(profile.birth_date)],['Jenis kelamin',gender(profile.gender)],['Agama',value(profile.religion)],['Pendidikan terakhir',value(profile.education)],['Nomor HP',value(profile.phone)],['Alamat KTP',value(profile.address_ktp)],['Alamat tinggal',value(profile.address_current)]])}
 <details style="margin-top:20px"><summary style="cursor:pointer;font-weight:800">Administrasi HR Tambahan (sensitif) — klik untuk membuka</summary>
 ${section('Administrasi HR',[['NPWP',value(profile.tax_id)],['Nama bank',value(profile.bank_name)],['Nomor rekening',value(profile.bank_account)],['BPJS Ketenagakerjaan',value(profile.bpjs_employment)],['BPJS Kesehatan',value(profile.bpjs_health)],['Nomor KK',value(profile.family_card_number)],['Mulai kontrak',dateValue(profile.contract_start)],['Akhir kontrak',dateValue(profile.contract_end)],['Durasi kontrak (bulan)',value(profile.contract_duration)],['Riwayat perusahaan',value(profile.previous_employers)],['Riwayat jabatan',value(profile.previous_positions)]])}</details>
 ${privacyNote}
 <div class="form-actions"><button type="button" class="btn outline" id="closeEmployeeDetail">Tutup</button>${registrationScreen.employeeDetail(row)}${archived?'':`<button type="button" class="btn primary" id="editEmployeeFromDetail">Edit Data Karyawan</button>`}</div>`;
 modal('Detail Karyawan',content,()=>{
  const dialog=el('modalRoot').querySelector('.modal');if(dialog)dialog.style.maxWidth='860px';
  registrationScreen.bindEmployeeDetail(row);
  el('closeEmployeeDetail').onclick=closeModal;
  const editButton=el('editEmployeeFromDetail');if(editButton)editButton.onclick=()=>{closeModal();employeeModal(row,cat)};
 });
}

// Usernames are a login identifier, NOT employee full name; simplify and avoid collisions.
function usernameFromName(name){
 const base=String(name||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
   .replace(/[^a-z0-9]+/g,'.').replace(/^\.+|\.+$/g,'').slice(0,36).replace(/\.+$/g,'');
 return base.length>=3?base:'karyawan';
}
function previewUniqueUsername(name){
 const base=usernameFromName(name),used=new Set((state.users||[]).map(u=>String(u.username||'').toLowerCase()));
 if(!used.has(base))return base;
 for(let i=2;i<=999;i++){const suffix='.'+i,candidate=base.slice(0,40-suffix.length)+suffix;if(!used.has(candidate))return candidate;}
 return base;
}
function strongTemporaryPassword(){
 const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
 const b=new Uint32Array(16);crypto.getRandomValues(b);
 return Array.from(b,number=>alphabet[number%alphabet.length]).join('')+'8a';
}
async function employeeModal(row,cat,presetRole='employee'){cat=await ensureCatalog();const edit=!!row;
 let loadedProfile={};
 if(edit){try{const response=await api(`/api/admin/users/${row.id}/profile`);loadedProfile=response.profile||{};}catch(err){showErr(err);return;}}
 const fld=(label,id,value='',type='text',opts='')=>`<label class="field"><span>${label}</span><input id="${id}" value="${esc(value)}" type="${type}" ${opts}></label>`;
 const sel=(label,id,values,v)=>`<label class="field"><span>${label}</span><select id="${id}">${selectOptions(values,v)}</select></label>`;
 modal(edit?'Edit Data Karyawan':presetRole==='direktur'?'Tambah Akun DIREKTUR':'Tambah Karyawan',`<form id="employeeForm"><div class="form-grid">
 ${fld('Nama lengkap *','fullName',row?.display_name||(presetRole==='direktur'?'DIREKTUR':'') ,'text','required minlength="2"')}
 ${fld('Nomor Induk Karyawan','employeeNumber',row?.employee_number||'')}
 ${edit?'':`<label class="field"><span>Username otomatis *</span><input id="userLogin" required minlength="3" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Otomatis dari nama karyawan"><small class="field-help">Otomatis dari nama. Jika kembar, sistem menambah angka. Boleh diubah manual.</small></label>`}
 ${edit?'':`<label class="field"><span>Password sementara *</span><div class="gg-password-row"><input id="userPassword" type="password" required minlength="12" maxlength="128" autocomplete="off" placeholder="Minimal 12 karakter"><button type="button" class="btn outline sm" id="generateTemporaryPassword">Buat Otomatis</button></div><small class="field-help">Password awal dibuat aman; 6 karakter terlalu mudah ditebak.</small></label>`}
 <label class="field"><span>Role akun *</span><select id="userAccountRole" ${row?.role==='admin'||(row?.role==='direktur'&&!state.user.is_master_admin)?'disabled':''}>${(cat.roles||[{code:'employee',label:'Karyawan',access_level:'employee'}]).filter(r=>r.code==='admin'?row?.role==='admin':r.code==='direktur'?(row?.role==='direktur'||(state.user.is_master_admin&&!(state.users||[]).some(u=>u.role==='direktur'))):true).map(r=>`<option value="${esc(r.code)}" ${r.code===(row?.role||presetRole)?'selected':''}>${esc(r.label)}${r.access_level==='employee'&&r.code!=='employee'?' (Akses Karyawan)':''}</option>`).join('')}</select></label>
 <label class="field"><span>Perusahaan penempatan</span><select id="companyUnitId">${selectOptions(cat.company_units||[],row?.company_unit_id)}</select></label>
 ${sel('Status karyawan','p_employment_status',[{id:'TETAP',name:'TETAP'},{id:'OOS',name:'OUTSOURCING'},{id:'KONTRAK',name:'KONTRAK'}],'')}
 <label class="field"><span>Perusahaan kontrak kerja</span><select id="p_contract_company"><option value="">— Pilih —</option>${(cat.contract_companies||[]).map(c=>`<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('')}</select></label>
 ${sel('Divisi','departmentId',cat.departments,row?.department_id)}
 <label class="field"><span>Jabatan (ketik untuk mencari)</span><input id="positionSearch" list="positionSuggestions" autocomplete="off" placeholder="Cari jabatan..." value="${esc(cat.positions.find(x=>Number(x.id)===Number(row?.position_id))?.name||'')}"><datalist id="positionSuggestions">${cat.positions.map(x=>`<option value="${esc(x.name)}"></option>`).join('')}</datalist><span class="muted small">Ketik nama jabatan atau pilih dari daftar</span></label>
 ${sel('Leader Penanggung Jawab','leaderId',cat.leaders||[],row?.leader_id)}
 ${sel('Shift','shiftId',cat.shifts,row?.shift_id)}
 ${sel('Lokasi kerja','locationId',cat.locations.filter(x=>x.active),row?.location_id)}
 <label class="field"><span>Presensi istirahat untuk karyawan ini</span><select id="breakEnabled"><option value="0" ${!row?.break_enabled?'selected':''}>Tidak aktif</option><option value="1" ${row?.break_enabled?'selected':''}>Aktif — wajib mulai dan selesai istirahat</option></select></label>
 ${edit?`<label class="field"><span>Status akun</span><select id="active"><option value="1" ${row.active?'selected':''}>Aktif</option><option value="0" ${!row.active?'selected':''}>Nonaktif</option></select></label>`:''}
 <details style="grid-column:1/-1;margin-top:8px" class="profile-details" open><summary style="cursor:pointer;font-weight:800;margin-bottom:12px">Data Pribadi & Kepegawaian (sesuai Master XLSX)</summary>
 <div class="note blue mb-16">Hanya Master Admin / HR yang berwenang mengisi data ini. Hindari kolom sensitif yang tidak dibutuhkan untuk presensi. Perubahan disimpan terenkripsi di server.</div>
 <div class="form-grid">
 ${fld('Tanggal Masuk','p_hire_date','','date')}
 ${fld('Perusahaan Lama / Referensi HR (opsional)','p_company_placement','','text','maxlength="140"')}
 ${fld('No. Telepon / HP','p_phone','','tel','maxlength="30"')}
 ${fld('Tempat Lahir','p_birth_place','','text','maxlength="100"')}
 ${fld('Tanggal Lahir','p_birth_date','','date')}
 ${sel('Jenis Kelamin','p_gender',[{id:'',name:'— Pilih —'},{id:'L',name:'Laki-laki'},{id:'P',name:'Perempuan'}],'')}
 ${sel('Agama','p_religion',[{id:'',name:'— Pilih —'},{id:'Islam',name:'Islam'},{id:'Kristen',name:'Kristen'},{id:'Katolik',name:'Katolik'},{id:'Hindu',name:'Hindu'},{id:'Buddha',name:'Buddha'},{id:'Konghucu',name:'Konghucu'},{id:'Lainnya',name:'Lainnya'}],'')}
 <label class="field"><span>Pendidikan Terakhir</span><select id="educationPreset"><option value="">— Pilih —</option>${['SD/MI','SMP/MTs','SMA/MA/SMK','D1','S1','Dikmas','Lainnya/Custom'].map(x=>`<option value="${esc(x)}">${esc(x)}</option>`).join('')}</select></label>
  <label class="field hidden" id="educationCustomWrap"><span>Pendidikan (Custom)</span><input type="text" id="p_education" maxlength="120" placeholder="Ketik pendidikan sesuai ijazah"></label>
 <label class="field"><span>Alamat KTP</span><textarea id="p_address_ktp" rows="2" maxlength="800"></textarea></label>
 <label class="field"><span>Alamat Tinggal Sekarang</span><textarea id="p_address_current" rows="2" maxlength="800"></textarea></label>
 </div></details>
 <details style="grid-column:1/-1;margin-top:8px" class="profile-details"><summary style="cursor:pointer;font-weight:800;margin-bottom:12px">Administrasi HR Tambahan (opsional, sensitif)</summary><div class="form-grid">
 ${fld('NPWP','p_tax_id','','text','maxlength="32"')}
 ${fld('Nama Bank','p_bank_name','','text','maxlength="100"')}
 ${fld('No. Rekening','p_bank_account','','text','maxlength="60"')}
 ${fld('BPJS Ketenagakerjaan','p_bpjs_employment','','text','maxlength="50"')}
 ${fld('BPJS Kesehatan','p_bpjs_health','','text','maxlength="50"')}
 ${fld('No. KK','p_family_card_number','','text','maxlength="32"')}
 ${fld('Mulai Kontrak','p_contract_start','','date')}
 ${fld('Akhir Kontrak','p_contract_end','','date')}
  <label class="field"><span>Durasi Kontrak</span><select id="contractDurationPreset"><option value="">— Belum diatur —</option><option value="3">3 bulan</option><option value="6">6 bulan</option><option value="12">12 bulan</option><option value="custom">Custom (1–120 bulan)</option></select><small class="field-help">Akhir kontrak dihitung otomatis tetapi dapat diedit manual.</small></label>
  <label class="field hidden" id="contractDurationCustomWrap"><span>Durasi Custom (bulan)</span><input id="p_contract_duration" type="number" min="1" max="120" step="1" inputmode="numeric"></label>
  <label class="field"><span>3 Tempat Kerja Terakhir</span><textarea id="p_previous_employers" rows="2" maxlength="500"></textarea></label>
 <label class="field"><span>3 Jabatan Terakhir</span><textarea id="p_previous_positions" rows="2" maxlength="500"></textarea></label>
 </div></details>
 </div><p id="employeeSaveError" class="note" role="alert" hidden style="color:#ff8c9b;margin:10px 0"></p><div class="form-actions"><button type="button" class="btn outline" id="cancelUser">Batal</button><button class="btn primary" type="submit">Simpan Karyawan</button></div></form>`,()=>{
 const employeeForm=el('employeeForm');
 const profileFields=['hire_date','employment_status','company_placement','contract_company','phone','birth_place','birth_date','gender','religion','education','address_ktp','address_current','tax_id','bank_name','bank_account','bpjs_employment','bpjs_health','family_card_number','contract_start','contract_end','contract_duration','previous_employers','previous_positions'];
 // Default username from name; only changes by name while admin has not edited username.
 if(!edit){
  const nameInput=el('fullName'),usernameInput=el('userLogin'),passwordInput=el('userPassword');
  let usernameCustom=false;
  const syncUsername=()=>{if(!usernameCustom)usernameInput.value=previewUniqueUsername(nameInput.value);};
  nameInput.addEventListener('input',syncUsername);
  usernameInput.addEventListener('input',()=>{usernameCustom=true;});
  usernameInput.setAttribute('data-autousername','true');
  const makePassword=()=>{passwordInput.value=strongTemporaryPassword();};
  el('generateTemporaryPassword').onclick=makePassword;
  makePassword();syncUsername();
  employeeForm.dataset.autoUsername='true';
  usernameInput.addEventListener('input',()=>{employeeForm.dataset.autoUsername='false';});
 }

 if(edit){for(const k of profileFields){const node=el('p_'+k);if(node)node.value=loadedProfile[k]||'';}}
  // Dropdowns reflect old data without deleting non-standard education and custom durations.
  const educationOpts=['SD/MI','SMP/MTs','SMA/MA/SMK','D1','S1','Dikmas'];
  const presetEdu=el('educationPreset'),customEduWrap=el('educationCustomWrap');
  const initialEdu=String(loadedProfile.education||'').trim();
  presetEdu.value=!initialEdu?'':educationOpts.find(x=>x.toUpperCase()===initialEdu.toUpperCase())||'Lainnya/Custom';
  el('p_education').value=initialEdu;
  const updateEducation=()=>{const custom=presetEdu.value==='Lainnya/Custom';customEduWrap.classList.toggle('hidden',!custom);el('p_education').required=custom;};
  presetEdu.addEventListener('change',()=>{if(presetEdu.value!=='Lainnya/Custom')el('p_education').value=presetEdu.value;else if(educationOpts.some(x=>x===el('p_education').value))el('p_education').value='';updateEducation();});updateEducation();
  const durationPreset=el('contractDurationPreset'),customDurationWrap=el('contractDurationCustomWrap');
  const initialDuration=String(loadedProfile.contract_duration||'');
  durationPreset.value=!initialDuration?'':['3','6','12'].includes(initialDuration)?initialDuration:'custom';
  if(initialDuration)el('p_contract_duration').value=initialDuration;
  const durationMonths=()=>durationPreset.value==='custom'?Number(el('p_contract_duration').value||0):Number(durationPreset.value||0);
  const updateDuration=()=>{const custom=durationPreset.value==='custom';customDurationWrap.classList.toggle('hidden',!custom);el('p_contract_duration').required=custom;el('p_contract_duration').value=custom?el('p_contract_duration').value:(durationPreset.value||'');};
  function computeContractEnd(){const d=el('p_contract_start').value,months=durationMonths();if(!d||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isInteger(months)||months<1||months>120)return;
   const [year,month,day]=d.split('-').map(Number),first=new Date(Date.UTC(year,month-1+months,1));
   const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
   const end=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),Math.min(day,last)));
   el('p_contract_end').value=end.toISOString().slice(0,10);
  }
  durationPreset.addEventListener('change',()=>{updateDuration();computeContractEnd();});
  el('p_contract_duration').addEventListener('change',computeContractEnd);
  el('p_contract_start').addEventListener('change',computeContractEnd);
  updateDuration();
  // Uppercase only human-readable text. Keep username, password, IDs, numeric and date fields unchanged.
  const preserveCase=new Set(['userLogin','userPassword','employeeNumber','p_phone','p_tax_id','p_bank_account','p_bpjs_employment','p_bpjs_health','p_family_card_number']);
  const shouldUpper=node=>node&&['INPUT','TEXTAREA'].includes(node.tagName)&&
   (node.tagName==='TEXTAREA'||['text','search'].includes(node.type))&&!preserveCase.has(node.id);
  const upper=node=>{if(!shouldUpper(node))return;const current=node.value,next=current.toLocaleUpperCase('id-ID');if(current===next)return;
   const from=node.selectionStart,to=node.selectionEnd;node.value=next;try{node.setSelectionRange(from,to);}catch{}};
  employeeForm.addEventListener('input',e=>{if(!e.isComposing)upper(e.target);});
  employeeForm.addEventListener('compositionend',e=>upper(e.target));
  employeeForm.addEventListener('change',e=>upper(e.target));
 employeeForm.addEventListener('invalid',e=>{e.target.setAttribute('aria-invalid','true');setTimeout(()=>{e.target.scrollIntoView({behavior:'smooth',block:'center'});e.target.focus({preventScroll:true});},0);toast('Periksa kolom '+(e.target.closest('label')?.querySelector('span')?.textContent||'yang belum valid'),true);},true);
 el('cancelUser').onclick=closeModal;employeeForm.onsubmit=async e=>{e.preventDefault();const b={display_name:el('fullName').value,employee_number:el('employeeNumber').value,department_id:el('departmentId').value||null,position_id:null,leader_id:el('leaderId').value||null,shift_id:el('shiftId').value||null,location_id:el('locationId').value||null,break_enabled:el('breakEnabled').value==='1'};
 const positionText=el('positionSearch').value.trim();const selectedPosition=cat.positions.find(x=>x.name.toLowerCase()===positionText.toLowerCase());
 if(positionText&&!selectedPosition){toast('Jabatan tidak ditemukan. Pilih dari daftar yang tersedia.',true);return;}
 b.position_id=selectedPosition?.id||null;b.company_unit_id=el('companyUnitId').value||null;
 b.role=el('userAccountRole').value;
 // Normalize all editable human-readable values once more before saving, including pasted values.
  employeeForm.querySelectorAll('input,textarea').forEach(upper);
  b.display_name=el('fullName').value;
  b.profile=Object.fromEntries(profileFields.map(k=>[k,el('p_'+k)?.value||'']));
  b.profile.education=presetEdu.value==='Lainnya/Custom'?el('p_education').value.trim():presetEdu.value;
  b.profile.contract_duration=durationPreset.value==='custom'?el('p_contract_duration').value.trim():(durationPreset.value||'');
 if(edit){b.active=el('active').value==='1';}
 else{b.username=el('userLogin').value;b.password=el('userPassword').value;b.auto_username=employeeForm.dataset.autoUsername==='true';}
 const submitButton=employeeForm.querySelector('button[type=submit]');
 submitButton.disabled=true;submitButton.textContent='Menyimpan…';
 try{const created=await api(edit?`/api/admin/users/${row.id}`:'/api/admin/users',edit?'PATCH':'POST',b);
 closeModal();toast(edit?'Data karyawan diperbarui':'Karyawan berhasil ditambahkan');await renderEmployees();
 if(!edit){const username=created.username||b.username;
  modal(b.role==='direktur'?'Kredensial DIREKTUR':'Kredensial Karyawan Baru',`<div class="note blue">Simpan kredensial sementara secara aman. Password ini hanya ditampilkan sekarang. Sarankan karyawan mengganti password melalui Pengaturan Akun.</div><div class="gg-credential-fields"><label class="field"><span>Username</span><input readonly id="createdUsername" value="${esc(username)}"></label><label class="field"><span>Password sementara</span><input readonly id="createdPassword" value="${esc(b.password)}"></label></div><div class="form-actions"><button type="button" class="btn outline" id="copyNewCredentials">Salin Kredensial</button><button type="button" class="btn primary" id="closeNewCredentials">Selesai</button></div>`,()=>{
   el('closeNewCredentials').onclick=closeModal;
   el('copyNewCredentials').onclick=async()=>{try{await navigator.clipboard.writeText('Username: '+username+'\nPassword sementara: '+b.password);toast('Kredensial disalin. Jangan kirim lewat grup publik.');}catch(e){showErr(Error('Clipboard tidak tersedia. Salin secara manual.'));}};
  });
 }
 }catch(err){showErr(err);const feedback=el('employeeSaveError');if(feedback){feedback.textContent=err.message||'Gagal menyimpan';feedback.hidden=false;feedback.scrollIntoView({block:'nearest'});}}finally{if(submitButton.isConnected){submitButton.disabled=false;submitButton.textContent='Simpan Karyawan';}}};
 });}
// Self-service password update for both admin and employee.
function renderSecurity(){
 const name=esc(state.user?.display_name||'Pengguna');
 el('page').innerHTML=`${pageHeading('Keamanan Akun','Ubah password secara aman untuk akun Anda sendiri')}
 <div class="panel security-panel"><div class="panel-header"><div><div class="panel-title">Ganti Password</div><div class="panel-sub">Akun: ${name} • ${esc(state.user?.username||'')}</div></div><span class="chip">${ico('shield')} Akun terlindungi</span></div>
 <form id="changePasswordForm" autocomplete="off">
 <label class="field"><span>Password lama *</span><input id="oldPassword" type="password" required autocomplete="current-password" placeholder="Masukkan password sekarang"></label>
 <label class="field"><span>Password baru *</span><input id="newPassword" type="password" required minlength="12" maxlength="128" autocomplete="new-password" placeholder="Minimal 12 karakter, huruf dan angka"></label>
 <label class="field"><span>Ulangi password baru *</span><input id="confirmPassword" type="password" required minlength="12" maxlength="128" autocomplete="new-password" placeholder="Ketik ulang password baru"></label>
 <div class="note blue mt-16">Gunakan password berbeda untuk setiap akun. Setelah berhasil diganti, semua perangkat akan logout dan Anda harus masuk menggunakan password baru.</div>
 <div class="form-actions"><button class="btn primary" type="submit">${ico('shield')} Simpan Password Baru</button></div></form></div>`;
 el('changePasswordForm').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,btn=form.querySelector('button[type=submit]');
 const data={current_password:el('oldPassword').value,new_password:el('newPassword').value,confirm_password:el('confirmPassword').value};
 if(data.new_password!==data.confirm_password)return toast('Konfirmasi password tidak cocok.',true);
 btn.disabled=true;try{const result=await api('/api/account/change-password','POST',data);form.reset();stopCamera();state.user=null;el('shell').classList.add('hidden');el('login').classList.remove('hidden');el('password').value='';toast(result.message||'Password berhasil diganti, silakan login kembali.');}
 catch(err){showErr(err)}finally{btn.disabled=false;}
 };
}
function resetPasswordModal(row){if(!row||!((state.catalog?.roles||[]).some(x=>x.code===row.role&&x.access_level==='employee')||(row.role==='direktur'&&state.user.is_master_admin)))return;
 modal(row.role==='direktur'?'Reset Password DIREKTUR':'Reset Password Karyawan',`<form id="resetPasswordForm" autocomplete="off"><p>Atur password baru untuk <strong>${esc(row.display_name)}</strong> (${esc(row.username)}).</p><div class="note blue">Password lama karyawan tidak diperlukan. Semua sesi login karyawan ini akan terputus setelah reset. Anda tidak akan dapat melihat password lama.</div>
 <label class="field"><span>Password baru *</span><input id="resetNewPassword" type="password" required minlength="12" maxlength="128" autocomplete="new-password" placeholder="Minimal 12 karakter, huruf dan angka"></label>
 <label class="field"><span>Konfirmasi password baru *</span><input id="resetConfirmPassword" type="password" required minlength="12" maxlength="128" autocomplete="new-password" placeholder="Ulangi password baru"></label>
 <div class="form-actions"><button class="btn outline" type="button" id="cancelResetPassword">Batal</button><button class="btn primary" type="submit">Reset Password</button></div></form>`,()=>{
 el('cancelResetPassword').onclick=closeModal;
 el('resetPasswordForm').onsubmit=async e=>{e.preventDefault();const btn=e.currentTarget.querySelector('[type=submit]');const new_password=el('resetNewPassword').value,confirm_password=el('resetConfirmPassword').value;
 if(new_password!==confirm_password)return toast('Konfirmasi password tidak cocok.',true);
 btn.disabled=true;try{await api('/api/admin/users/'+row.id+'/reset-password','POST',{new_password,confirm_password});el('resetPasswordForm').reset();closeModal();toast('Password '+row.display_name+' berhasil direset; sesi lama terputus.');}
 catch(err){showErr(err);btn.disabled=false;}
 };
 });
}
function leaveCards(rows,admin=false){if(!rows.length)return '<div class="empty">Belum ada pengajuan.</div>';
 return rows.map(r=>`<div class="request-card"><div style="min-width:0;flex:1"><strong>${admin?`${esc(r.display_name)} • `:''}${typeName(r.category)}</strong><p>${esc(r.reason)}</p><div class="request-meta"><span>📅 ${fmtDay(r.start_date)} – ${fmtDay(r.end_date)}</span><span>• Diajukan ${esc(fmtTime(r.created_at))}</span></div><div class="request-actions" style="justify-content:flex-start">${r.attachment_name?`<a href="/api/attachment/${r.id}" target="_blank" rel="noopener" class="btn outline sm">${ico('file')} Lihat bukti</a>`:''}${admin&&r.status==='pending'?`<button class="btn success sm" data-review="${r.id}" data-decision="approved">✓ Setujui</button><button class="btn danger sm" data-review="${r.id}" data-decision="rejected">✕ Tolak</button>`:!admin&&r.status==='pending'?`<button class="btn outline sm" data-cancel="${r.id}">Batalkan</button>`:''}</div>${r.review_note?`<p class="note blue mt-16">Catatan: ${esc(r.review_note)}</p>`:''}</div>${chip(r.status)}</div>`).join('');}
async function renderApprovalsV6(){const {rows}=await api('/api/approvals');const pending=rows.filter(r=>r.status==='pending');el('page').innerHTML=pageHeading('Persetujuan Pengajuan',state.user.role==='leader'?'Hanya anggota tim Anda':'Pengajuan perusahaan yang memerlukan keputusan')+'<section class="panel">'+(rows.length?rows.map(r=>`<div class="list-item"><div class="list-item-content"><strong>${esc(r.display_name)} — ${esc(typeName(r.category))}</strong><p>${esc(fmtDay(r.start_date))} – ${esc(fmtDay(r.end_date))} • ${esc(r.reason)}</p><p>${esc(r.replacement_name?'Pengganti: '+r.replacement_name:'')} ${esc(r.document_number?'• Surat: '+r.document_number:'')}</p>${chip(r.status)} ${r.attachment_name?`<a href="/api/attachment/${r.id}" target="_blank" rel="noopener">Lihat lampiran</a>`:''}</div>${r.status==='pending'?`<button class="btn sm primary" data-v6-review="${r.id}" data-decision="approved">Setujui</button><button class="btn sm outline" data-v6-review="${r.id}" data-decision="rejected">Tolak</button>`:''}</div>`).join(''):'<div class="empty">Tidak ada pengajuan.</div>')+'</section>';
 el('page').querySelectorAll('[data-v6-review]').forEach(btn=>btn.onclick=async()=>{const id=Number(btn.dataset.v6Review),decision=btn.dataset.decision,note=prompt('Catatan / alasan keputusan:')||'';if(decision==='rejected'&&note.trim().length<3)return toast('Berikan alasan penolakan.',true);try{await api('/api/approvals/'+id+'/review','POST',{decision,note});toast('Keputusan tersimpan');renderApprovalsV6();}catch(e){showErr(e)}});
}
async function renderAdminRequests(){const {rows}=await api('/api/admin/leaves');const pending=rows.filter(x=>x.status==='pending'),others=rows.filter(x=>x.status!=='pending');
 el('page').innerHTML=`${pageHeading('Persetujuan Izin & Cuti','Tinjau pengajuan sakit, izin, cuti, SPPD, dan DLK karyawan')}<div class="grid-3">${stat(pending.length,'Menunggu persetujuan','clock','orange')}${stat(rows.filter(x=>x.status==='approved').length,'Disetujui','check','green')}${stat(rows.filter(x=>x.status==='rejected').length,'Ditolak','file','red')}</div><section class="cols-main mt-24"><div class="panel"><div class="panel-header"><div><div class="panel-title">Menunggu persetujuan</div><div class="panel-sub">Periksa alasan & lampiran sebelum memberi keputusan</div></div><span class="chip warn">${pending.length}</span></div>${leaveCards(pending,true)}</div><div class="panel"><div class="panel-title">Riwayat pengajuan</div><div class="panel-sub">Keputusan terbaru</div><div class="mt-16">${leaveCards(others.slice(0,25),true)}</div></div></section>`;
 el('page').querySelectorAll('[data-review]').forEach(b=>b.onclick=()=>reviewModal(rows.find(r=>r.id===Number(b.dataset.review)),b.dataset.decision));}
function reviewModal(row,decision){const approved=decision==='approved';modal(approved?'Setujui Pengajuan':'Tolak Pengajuan',`<form id="reviewForm"><p>Pengajuan <strong>${typeName(row.category)}</strong> atas nama <strong>${esc(row.display_name)}</strong>, ${fmtDay(row.start_date)} – ${fmtDay(row.end_date)}.</p><div class="note blue">Alasan: ${esc(row.reason)}</div>${row.attachment_name?`<p><a href="/api/attachment/${row.id}" target="_blank" rel="noopener" class="btn outline sm">Buka dokumen pendukung</a></p>`:''}<label class="field"><span>Catatan ${approved?'persetujuan':'penolakan'}</span><textarea id="reviewNote" placeholder="${approved?'Opsional':'Tuliskan alasan penolakan'}" maxlength="500"></textarea></label><div class="form-actions"><button type="button" id="cancelReview" class="btn outline">Batal</button><button class="btn ${approved?'success':'danger'}">${approved?'Setujui':'Tolak'} Pengajuan</button></div></form>`,()=>{
 el('cancelReview').onclick=closeModal;el('reviewForm').onsubmit=async e=>{e.preventDefault();const note=el('reviewNote').value;if(!approved&&note.trim().length<3)return toast('Berikan alasan penolakan minimal 3 karakter',true);try{await api(`/api/admin/leaves/${row.id}/review`,'POST',{decision,note});closeModal();toast(approved?'Pengajuan disetujui':'Pengajuan ditolak');await renderAdminRequests();}catch(err){showErr(err)}};
 });}
async function renderConfiguration(){state.page='employees';renderNav();await renderEmployees();el('toggleEmployeeSettings')?.click();}
async function renderEmployeeSettings(){const cat=await api('/api/admin/config');state.catalog=cat;
 const list=(rows,draw)=>rows.length?rows.map(draw).join(''):'<div class="empty">Belum ditambahkan</div>';
 el('employeeSettings').innerHTML=`<section class="panel" style="margin:0 0 18px"><div class="panel-header"><div><div class="panel-title">Perusahaan</div><div class="panel-sub">Satu Master Admin • seluruh perusahaan penempatan dikelola di sini</div></div><span class="chip ok">Perusahaan utama</span></div>
 <div class="list-item"><div class="list-avatar">${ico('building')}</div><div class="list-item-content"><strong>${esc(cat.company?.name||state.user.tenant_name||'PT Open Attendance')}</strong><p>Induk • kode: ${esc(cat.company?.code||state.user.tenant_code||'OPENATTENDANCE')}</p></div><button type="button" class="btn outline sm" id="editCompanyName">Edit Induk</button></div>
 <div class="panel-header" style="margin-top:14px"><div><strong>Perusahaan Penempatan (${(cat.company_units||[]).length})</strong><div class="panel-sub">Ditampilkan seperti daftar perusahaan induk</div></div><button type="button" class="btn primary sm" id="addCompanyUnit">+ Perusahaan</button></div>
 <div style="max-height:190px;overflow-y:auto;overscroll-behavior:contain">${(cat.company_units||[]).length?cat.company_units.map(c=>`<div class="list-item"><div class="list-avatar">${ico('building')}</div><div class="list-item-content"><strong>${esc(c.name)}</strong><p>${c.employee_count||0} karyawan ditempatkan</p></div><div style="display:flex;gap:6px;flex-shrink:0"><button type="button" class="btn outline sm" data-cu-edit="${c.id}">Edit</button><button type="button" class="btn danger sm" data-cu-delete="${c.id}">Hapus</button></div></div>`).join(''):'<div class="empty">Belum ada perusahaan penempatan</div>'}</div></section>
 <div class="note">Atur koordinat dan radius presensi untuk setiap lokasi. Uji batas radius dari dalam dan luar area kerja.</div>
 <section class="grid-2 mt-24" id="compactEmployeeSettingsGrid" style="align-items:start"><div class="panel"><div class="panel-header"><div><div class="panel-title">Lokasi & Radius Presensi</div><div class="panel-sub">Multi-lokasi kantor, gudang, dan cabang</div></div><button class="btn sm primary" id="addLocation">+ Lokasi</button></div>${list(cat.locations,r=>`<div class="list-item"><div class="list-avatar">${ico('pin')}</div><div class="list-item-content"><strong>${esc(r.name)}</strong><p>Radius ${r.radius.toLocaleString('id-ID')} m • ${r.lat}, ${r.lon}</p></div><div style="display:flex;gap:7px;flex-shrink:0"><button type="button" class="btn outline sm" data-loc="${r.id}">Edit</button><button type="button" class="btn danger sm" data-delete-loc="${r.id}">Hapus</button></div></div>`)}</div>
 <div class="panel"><div class="panel-header"><div><div class="panel-title">Jadwal / Shift Kerja</div><div class="panel-sub">Menghitung keterlambatan Check In</div></div><button class="btn sm primary" id="addShift">+ Shift</button></div>${list(cat.shifts,r=>`<div class="list-item"><div class="list-avatar">${ico('clock')}</div><div class="list-item-content"><strong>${esc(r.name)}</strong><p>${esc(r.start_time)} – ${esc(r.end_time)} WITA • Toleransi ${r.grace_minutes} menit${r.break_end_time?' • Istirahat '+esc(r.break_start_time)+'–'+esc(r.break_end_time):' • Istirahat belum diatur'}</p></div><div style="display:flex;gap:7px;flex-shrink:0"><button type="button" class="btn outline sm" data-shift="${r.id}">Edit</button><button type="button" class="btn danger sm" data-delete-shift="${r.id}">Hapus</button></div></div>`)}</div>
 <div class="panel"><div class="panel-header"><div><div class="panel-title">Perusahaan Kontrak Kerja</div><div class="panel-sub">Referensi HR • tetap di bawah Master Admin OPENATTENDANCE</div></div><button class="btn sm primary" id="addContractCompany">+ Perusahaan Kontrak</button></div><div style="height:164px;overflow-y:auto;overscroll-behavior:contain">${list(cat.contract_companies||[],r=>`<div class="list-item"><div class="list-avatar">${ico('building')}</div><div class="list-item-content"><strong>${esc(r.name)}</strong></div><button type="button" class="btn outline sm editContractCompany" data-id="${r.id}" data-name="${esc(r.name)}">Edit</button><button type="button" class="btn danger sm deleteContractCompany" data-id="${r.id}" data-name="${esc(r.name)}">Hapus</button></div>`)}</div></div>
 <div class="panel"><div class="panel-header"><div><div class="panel-title">Divisi / Departemen (${cat.departments.length})</div><div class="panel-sub">3 baris terlihat • gulir untuk lainnya</div></div><button class="btn sm primary" data-add-simple="departments">+ Divisi</button></div><div class="gg-filter-search"><input id="filterDepartments" type="search" placeholder="Cari divisi..." aria-label="Cari divisi"></div><div id="departmentItems" class="gg-viewport" tabindex="0" role="region" aria-label="Daftar divisi yang dapat digulir">${list(cat.departments,r=>`<div class="list-item" data-filter-name="${esc(r.name.toLowerCase())}"><div class="list-avatar">${ico('building')}</div><div class="list-item-content"><strong>${esc(r.name)}</strong></div><button type="button" class="btn danger sm" data-delete-category="departments" data-category-id="${r.id}">Hapus</button></div>`)}</div></div>
 <div class="panel"><div class="panel-header"><div><div class="panel-title">Jabatan (${cat.positions.length})</div><div class="panel-sub">Cari nama • gulir untuk lainnya</div></div><button class="btn sm primary" data-add-simple="positions">+ Jabatan</button></div><div class="gg-filter-search"><input id="filterPositions" type="search" placeholder="Cari jabatan..." aria-label="Cari jabatan"></div><div id="positionItems" class="gg-viewport" tabindex="0" role="region" aria-label="Daftar jabatan yang dapat digulir">${list(cat.positions,r=>`<div class="list-item" data-filter-name="${esc(r.name.toLowerCase())}"><div class="list-avatar">${ico('user')}</div><div class="list-item-content"><strong>${esc(r.name)}</strong></div><button type="button" class="btn danger sm" data-delete-category="positions" data-category-id="${r.id}">Hapus</button></div>`)}</div></div></section>`;
 // Daftar tetap pendek, tetapi gulir vertikal biasa; tanpa pagination atau scrollbar Windows.
 const attachCatalogScroll=(inputId,containerId)=>{
  const input=el(inputId),viewport=el(containerId);
  if(!input||!viewport)return;
  // Browser/theme styles cannot shrink the search into a native input.
  const wrapper=input.closest('.gg-filter-search');
  if(wrapper){wrapper.style.setProperty('width','100%','important');wrapper.style.setProperty('max-width','380px','important');wrapper.style.setProperty('height','42px','important');wrapper.style.setProperty('margin-bottom','18px','important');}
  const fixed={width:'100%',height:'42px','min-height':'42px','max-width':'100%','box-sizing':'border-box',display:'block',padding:'0 18px 0 42px',background:'#0b2d40',color:'#f0f8ff','border-radius':'12px',border:'1px solid #29536b',appearance:'none','-webkit-appearance':'none','font-size':'13px','font-family':'inherit'};
  Object.entries(fixed).forEach(([name,value])=>input.style.setProperty(name,value,'important'));
  viewport.style.setProperty('height','153px','important');
  viewport.style.setProperty('max-height','153px','important');
  viewport.style.setProperty('min-height','153px','important');
  viewport.style.setProperty('overflow-y','auto','important');
  viewport.style.setProperty('scrollbar-width','none','important');
  const shell=document.createElement('div');shell.className='gg-viewport-shell';
  viewport.parentNode.insertBefore(shell,viewport);shell.appendChild(viewport);
  const track=document.createElement('div');track.className='gg-track';track.setAttribute('aria-hidden','true');
  const thumb=document.createElement('div');thumb.className='gg-thumb';track.appendChild(thumb);shell.appendChild(track);
  const rows=[...viewport.querySelectorAll('[data-filter-name]')];
  const paint=()=>{
   const available=viewport.scrollHeight-viewport.clientHeight;
   const scrolling=available>1;
   shell.classList.toggle('gg-scrollable',scrolling);
   if(!scrolling){thumb.style.height='0px';return;}
   const railH=track.clientHeight;
   const thumbH=Math.max(20,Math.min(railH,railH*viewport.clientHeight/viewport.scrollHeight));
   thumb.style.height=thumbH+'px';
   thumb.style.transform='translateY('+((viewport.scrollTop/available)*(railH-thumbH))+'px)';
  };
  input.addEventListener('input',()=>{
   const q=input.value.trim().toLocaleLowerCase('id-ID');
   rows.forEach(row=>{row.style.display=row.dataset.filterName.includes(q)?'':'none';});
   viewport.scrollTop=0;
   requestAnimationFrame(paint);
  });
  viewport.addEventListener('scroll',paint,{passive:true});
  if(typeof ResizeObserver==='function'){const observer=new ResizeObserver(paint);observer.observe(viewport);}
  requestAnimationFrame(paint);
 };
 // Give these settings controls the last style rule in the document cascade.
 // UI CSS is now served from external style.css; do not append blocked inline <style>.
 attachCatalogScroll('filterDepartments','departmentItems');
 attachCatalogScroll('filterPositions','positionItems');
 el('editCompanyName').onclick=()=>editCompanyNameModal(cat.company);
 el('addCompanyUnit').onclick=()=>companyUnitModal();
 el('employeeSettings').querySelectorAll('[data-cu-edit]').forEach(b=>b.onclick=()=>companyUnitModal(cat.company_units.find(c=>c.id===Number(b.dataset.cuEdit))));
 el('employeeSettings').querySelectorAll('[data-cu-delete]').forEach(b=>b.onclick=()=>deleteCompanyUnit(Number(b.dataset.cuDelete)));
 el('addContractCompany').onclick=()=>modal('Tambah Perusahaan Kontrak',`<form id="contractCompanyForm"><label class="field"><span>Nama perusahaan kontrak *</span><input id="contractCompanyName" required minlength="2" maxlength="140" placeholder="Contoh: PT Open Attendance"></label><div class="form-actions"><button type="button" class="btn outline" id="cancelContractCompany">Batal</button><button type="submit" class="btn primary">Simpan</button></div></form>`,()=>{el('cancelContractCompany').onclick=closeModal;el('contractCompanyForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin/contract-companies','POST',{name:el('contractCompanyName').value.trim()});closeModal();toast('Perusahaan kontrak ditambahkan');await refreshEmployeeSettings();}catch(err){showErr(err)}}});
 document.querySelectorAll('.editContractCompany').forEach(btn=>{btn.onclick=()=>{const id=Number(btn.dataset.id),name=btn.dataset.name||'';modal('Edit Perusahaan Kontrak',`<form id="editContractCompanyForm"><label class="field"><span>Nama perusahaan kontrak *</span><input id="editContractCompanyName" required minlength="2" maxlength="140" value="${esc(name)}" placeholder="Contoh: PT Open Attendance"></label><div class="form-actions"><button type="button" class="btn outline" id="cancelEditContractCompany">Batal</button><button type="submit" class="btn primary">Simpan Perubahan</button></div></form>`,()=>{el('cancelEditContractCompany').onclick=closeModal;el('editContractCompanyForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin/contract-companies/'+id,'PATCH',{name:el('editContractCompanyName').value.trim()});closeModal();toast('Perusahaan kontrak diperbarui');await refreshEmployeeSettings();}catch(err){showErr(err)}}});};});
 document.querySelectorAll('.deleteContractCompany').forEach(btn=>{btn.onclick=async()=>{const id=Number(btn.dataset.id),name=btn.dataset.name||'';if(!confirm('Hapus perusahaan kontrak "'+name+'"?\n\nCatatan: referensi pada arsip HR lama tetap tersimpan sebagai teks.'))return;try{await api('/api/admin/contract-companies/'+id,'DELETE');toast('Perusahaan kontrak dihapus');await refreshEmployeeSettings();}catch(err){showErr(err)}};});
 el('addLocation').onclick=()=>locationModal(null);el('addShift').onclick=()=>shiftModal(null);el('employeeSettings').querySelectorAll('[data-shift]').forEach(b=>b.onclick=()=>shiftModal(cat.shifts.find(r=>r.id===Number(b.dataset.shift))));
 el('employeeSettings').querySelectorAll('[data-loc]').forEach(b=>b.onclick=()=>locationModal(cat.locations.find(x=>x.id===Number(b.dataset.loc))));
 el('employeeSettings').querySelectorAll('[data-delete-loc]').forEach(btn=>btn.onclick=()=>deleteScheduleLocation('locations',Number(btn.dataset.deleteLoc)));
 el('employeeSettings').querySelectorAll('[data-delete-shift]').forEach(btn=>btn.onclick=()=>deleteScheduleLocation('shifts',Number(btn.dataset.deleteShift)));

 el('employeeSettings').querySelectorAll('[data-add-simple]').forEach(b=>b.onclick=()=>simpleConfigModal(b.dataset.addSimple));el('employeeSettings').querySelectorAll('[data-delete-category]').forEach(b=>b.onclick=()=>deleteCategoryModal(b.dataset.deleteCategory,Number(b.dataset.categoryId)));}

function companyUnitModal(item){
 modal(item?'Edit Perusahaan Penempatan':'Tambah Perusahaan',`<form id="unitForm"><div class="note blue">Perusahaan penempatan tetap satu database dan satu Master Admin Open Attendance. Ini bukan tenant/login baru.</div><label class="field mt-16"><span>Nama perusahaan *</span><input id="unitName" required maxlength="100" minlength="2" value="${esc(item?.name||'')}"></label><div class="form-actions"><button type="button" class="btn outline" id="unitCancel">Batal</button><button class="btn primary">Simpan</button></div></form>`,()=>{
 el('unitCancel').onclick=closeModal;el('unitForm').onsubmit=async e=>{e.preventDefault();try{await api(item?'/api/admin/company-units/'+item.id:'/api/admin/company-units',item?'PATCH':'POST',{name:el('unitName').value.trim()});closeModal();toast('Perusahaan disimpan');await refreshEmployeeSettings();}catch(err){showErr(err)}};
 });
}
async function deleteCompanyUnit(id){if(!confirm('Hapus perusahaan penempatan ini? Hanya bisa jika tidak digunakan oleh akun karyawan.'))return;try{await api('/api/admin/company-units/'+id,'DELETE');toast('Perusahaan dihapus');await refreshEmployeeSettings()}catch(err){showErr(err)}}

function editCompanyNameModal(company){
 const current=company?.name||state.user.tenant_name||'PT Open Attendance';
 modal('Edit Nama Perusahaan',`<form id="companyNameForm"><div class="note blue">Pengaturan ini hanya mengubah nama yang tampil untuk perusahaan saat ini. Tidak menambah perusahaan atau mengubah ID, kode login, akun, presensi, dan template wajah.</div><label class="field mt-16"><span>Nama Perusahaan *</span><input id="companyNameInput" type="text" value="${esc(current)}" minlength="3" maxlength="100" required autocomplete="organization"></label><div class="form-actions"><button class="btn outline" id="cancelCompanyName" type="button">Batal</button><button class="btn primary" type="submit" id="saveCompanyName">Simpan Nama</button></div></form>`,()=>{
  el('cancelCompanyName').onclick=closeModal;
  el('companyNameForm').onsubmit=async e=>{e.preventDefault();const name=el('companyNameInput').value.trim();const button=el('saveCompanyName');button.disabled=true;
   try{const saved=await api('/api/admin/company','PATCH',{name});state.user.tenant_name=saved.company.name;
    if(el('tenantName'))el('tenantName').textContent=saved.company.name;
    if(el('tenantInitial'))el('tenantInitial').textContent=first(saved.company.name).slice(0,1);
    closeModal();toast('Nama perusahaan berhasil diperbarui');await refreshEmployeeSettings();
   }catch(err){button.disabled=false;showErr(err)};
  };
 });
}
async function refreshEmployeeSettings(){await renderEmployeeSettings();const updated=await ensureCatalog();state.catalog=updated;}
function locationModal(loc){const edit=!!loc;modal(edit?'Edit Lokasi Presensi':'Tambah Lokasi Presensi',`<form id="locationForm"><div class="form-grid">${field('Nama lokasi *','locationName',loc?.name||'','text','required minlength="2"')}${field('Radius (meter) *','radius',loc?.radius||100,'number','min="10" max="1000000" required')}${field('Latitude *','latitude',loc?.lat??'','number','step="any" required')}${field('Longitude *','longitude',loc?.lon??'','number','step="any" required')}${edit?`<label class="field"><span>Status</span><select id="locActive"><option value="1" ${loc.active?'selected':''}>Aktif</option><option value="0" ${!loc.active?'selected':''}>Nonaktif</option></select></label>`:''}</div><div class="note blue mt-16">Gunakan koordinat yang benar. Setiap karyawan dapat ditugaskan ke lokasi tertentu melalui Data Karyawan.</div><div class="form-actions"><button type="button" id="cancelLocation" class="btn outline">Batal</button><button class="btn primary">Simpan</button></div></form>`,()=>{
 el('cancelLocation').onclick=closeModal;el('locationForm').onsubmit=async e=>{e.preventDefault();const data={name:el('locationName').value,radius:Number(el('radius').value),lat:Number(el('latitude').value),lon:Number(el('longitude').value),active:edit?el('locActive').value==='1':true};try{await api(edit?`/api/admin/locations/${loc.id}`:'/api/admin/locations',edit?'PATCH':'POST',data);closeModal();toast('Lokasi berhasil disimpan');await refreshEmployeeSettings()}catch(err){showErr(err)}};
 });}
function shiftModal(existing=null){const edit=!!existing;
 modal(edit?'Edit Jam Kerja':'Tambah Shift Kerja',`<form id="shiftForm"><div class="form-grid">${field('Nama shift','shiftName',existing?.name||'Reguler','text','required minlength="2"')}${field('Toleransi terlambat masuk pagi (menit)','grace',existing?.grace_minutes??0,'number','required min="0" max="120"')}${field('Jam masuk','startTime',existing?.start_time||'08:00','time','required')}${field('Jam pulang','endTime',existing?.end_time||'17:00','time','required')}${field('Jam mulai istirahat (opsional)','breakStartTime',existing?.break_start_time||'','time')}${field('Batas Check In kembali istirahat','breakEndTime',existing?.break_end_time||'','time')}</div><div class="note blue mt-16">WITA. Jadwal istirahat hanya untuk karyawan dengan Presensi Istirahat aktif. Check Out Istirahat boleh terlambat tanpa penalti. Check In Selesai Istirahat yang melewati batas waktu dicatat terlambat per menit, terpisah dari keterlambatan masuk pagi. Kosongkan kedua jam jika belum ingin menerapkan batas. Atur mulai & batas kembali bersamaan.</div><div class="form-actions"><button type="button" class="btn outline" id="cancelShift">Batal</button><button class="btn primary">Simpan Jam Kerja</button></div></form>`,()=>{el('cancelShift').onclick=closeModal;el('shiftForm').onsubmit=async e=>{e.preventDefault();const data={name:el('shiftName').value,grace_minutes:Number(el('grace').value),start_time:el('startTime').value,end_time:el('endTime').value,break_start_time:el('breakStartTime').value,break_end_time:el('breakEndTime').value};try{await api(edit?'/api/admin/shifts/'+existing.id:'/api/admin/shifts',edit?'PATCH':'POST',data);closeModal();toast('Jam kerja dan batas istirahat disimpan');await refreshEmployeeSettings()}catch(err){showErr(err)}}});}

function deleteScheduleLocation(type,id){
 const row=(type==='locations'?state.catalog?.locations:state.catalog?.shifts)?.find(x=>x.id===id);
 if(!row)return toast('Data tidak ditemukan. Muat ulang halaman.',true);
 const label=type==='locations'?'Lokasi Presensi':'Shift Kerja';
 modal('Hapus '+label,`<form id="deleteLocationShiftForm"><div class="note">Hapus <strong>${esc(row.name)}</strong>? Penghapusan hanya diizinkan jika tidak dipakai karyawan, tidak menjadi satu-satunya pilihan, dan untuk lokasi tidak terhubung ke histori presensi. Jika masih dipakai, ubah penempatan karyawan atau nonaktifkan lokasi.</div><label class="field"><span>Ketik <strong>HAPUS</strong> untuk konfirmasi</span><input id="confirmLocationShiftDelete" required autocomplete="off" placeholder="HAPUS"></label><div class="form-actions"><button class="btn outline" type="button" id="cancelLocationShiftDelete">Batal</button><button class="btn danger" type="submit" id="submitLocationShiftDelete">Hapus ${label}</button></div></form>`,()=>{
  el('cancelLocationShiftDelete').onclick=closeModal;
  el('deleteLocationShiftForm').onsubmit=async e=>{e.preventDefault();if(el('confirmLocationShiftDelete').value.trim()!=='HAPUS')return toast('Ketik HAPUS untuk melanjutkan',true);const button=el('submitLocationShiftDelete');button.disabled=true;try{await api(`/api/admin/${type}/${id}`,'DELETE');closeModal();toast(label+' dihapus');await refreshEmployeeSettings();}catch(err){button.disabled=false;showErr(err)}};
 });
}
function deleteCategoryModal(type,id){
 const rows=type==='departments'?state.catalog?.departments:state.catalog?.positions;
 const row=rows?.find(x=>x.id===id);if(!row)return toast('Data tidak ditemukan. Muat ulang halaman.',true);
 const label=type==='departments'?'divisi':'jabatan';
 modal('Hapus '+(type==='departments'?'Divisi':'Jabatan'),`<form id="deleteCategoryForm"><div class="note">Anda akan menghapus <strong>${esc(row.name)}</strong> dari daftar ${label}. Akun karyawan dan histori presensi tetap ada, tetapi karyawan yang menggunakan ${label} ini akan kehilangan penugasan ${label}-nya.</div><label class="field"><span>Ketik <strong>HAPUS</strong> untuk mengonfirmasi</span><input id="deleteCategoryConfirm" autocomplete="off" required placeholder="HAPUS"></label><div class="form-actions"><button class="btn outline" type="button" id="cancelCategoryDelete">Batal</button><button class="btn danger" type="submit" id="confirmCategoryDelete">Hapus ${label}</button></div></form>`,()=>{
 el('cancelCategoryDelete').onclick=closeModal;
 el('deleteCategoryForm').onsubmit=async e=>{e.preventDefault();if(el('deleteCategoryConfirm').value.trim()!=='HAPUS')return toast('Ketik HAPUS untuk melanjutkan',true);const btn=el('confirmCategoryDelete');btn.disabled=true;try{const result=await api(`/api/admin/${type}/${id}`,'DELETE');closeModal();toast(`${type==='departments'?'Divisi':'Jabatan'} dihapus. ${result.affected_users||0} akun dilepas dari penugasan.`);await refreshEmployeeSettings();}catch(err){btn.disabled=false;showErr(err)}};
 });
}
function simpleConfigModal(type){const label=type==='departments'?'Divisi / Departemen':'Jabatan';modal('Tambah '+label,`<form id="simpleConfigForm"><label class="field"><span>Nama ${label}</span><input id="simpleName" required minlength="2" maxlength="80" placeholder="Contoh: ${type==='departments'?'Sales / Gudang':'Driver / Staff Gudang'}"></label><div class="form-actions"><button type="button" class="btn outline" id="cancelSimple">Batal</button><button class="btn primary">Tambah</button></div></form>`,()=>{el('cancelSimple').onclick=closeModal;el('simpleConfigForm').onsubmit=async e=>{e.preventDefault();try{await api('/api/admin/'+type,'POST',{name:el('simpleName').value});closeModal();toast(label+' berhasil ditambahkan');await refreshEmployeeSettings()}catch(err){showErr(err)}}});}
async function renderReports(){
 const [companies,auditResult]=await Promise.all([api('/api/admin/company-units'),api('/api/admin/audit')]);
 const companiesList=companies.rows||[];
 const options='<option value="all">Semua perusahaan (gabungan)</option><option value="parent">Open Attendance — Induk / Belum Ditempatkan</option>'+companiesList.map(c=>`<option value="${Number(c.id)}">${esc(c.name)}</option>`).join('');
 el('page').innerHTML=`${pageHeading('Laporan Gabungan & Audit','Filter laporan menurut perusahaan penempatan atau tampilkan semuanya')}
 <section class="panel report-export-panel"><div class="panel-title">Laporan Presensi Perusahaan</div><p class="muted report-intro">Pilih perusahaan penempatan untuk mengekspor presensi, istirahat, izin, cuti, SPPD dan DLK dalam satu CSV. Satu karyawan per tanggal per baris.</p>
 <label class="field mt-16"><span>Perusahaan penempatan</span><select id="reportCompanyUnit">${options}</select></label>
 <div class="form-grid mt-16 report-date-grid"><label class="field report-date-field"><span>Tanggal mulai</span><input id="from" class="gg-date-text" type="text" inputmode="numeric" autocomplete="off" maxlength="10" placeholder="DD/MM/YYYY" aria-label="Tanggal mulai format hari bulan tahun"><small class="field-help">Contoh: 18/11/2026</small></label><label class="field report-date-field"><span>Tanggal selesai</span><input id="to" class="gg-date-text" type="text" inputmode="numeric" autocomplete="off" maxlength="10" placeholder="DD/MM/YYYY" aria-label="Tanggal selesai format hari bulan tahun"><small class="field-help">Kosongkan kedua tanggal untuk bulan berjalan</small></label></div>
 <div class="note blue mt-16 report-help">Filter menggunakan perusahaan penempatan karyawan yang berlaku saat ini. Akun tanpa penempatan berada di pilihan Induk / Belum Ditempatkan. Bulan berjalan dipakai jika tanggal dikosongkan; maksimum 93 hari.</div>
 <div class="gg-report-actions mt-16"><button class="btn primary report-download" id="exportAttendance">${ico('download')} Download Presensi Saja (CSV)</button><button class="btn outline report-download" id="exportHrComplete">${ico('download')} Download Data Karyawan Lengkap (XLSX)</button></div>
 <p class="muted small mt-16">Laporan XLSX: satu baris per karyawan berisi profil dan rekap presensi pada rentang tanggal terpilih. Alamat panjang turun dalam sel yang sama. Khusus Master Admin / DIREKTUR dan membutuhkan password ulang.</p></section>
 <section class="panel mt-24 report-audit-panel"><div class="panel-header"><div><div class="panel-title">Audit Log <span id="auditScopeTitle">— Semua perusahaan</span></div><div class="panel-sub">Maksimal 200 aktivitas terbaru pada cakupan yang dipilih</div></div></div>
 <div class="note blue mb-16">Filter Audit per perusahaan hanya menampilkan aktivitas yang bisa dikaitkan dengan karyawan perusahaan tersebut. Aktivitas pengaturan sistem umum hanya terlihat pada pilihan Semua perusahaan.</div><button type="button" class="btn outline mb-16" id="exportAuditCompany">${ico('download')} Download Audit Log CSV</button><div id="auditTable"></div></section>`;
 const select=el('reportCompanyUnit');
 const drawAudit=result=>{
  el('auditScopeTitle').textContent='— '+(result.scope||'Semua Perusahaan');
  el('auditTable').innerHTML=table(['Waktu WITA','Pelaku','Aktivitas','Objek','Keterangan'],(result.rows||[]).map(r=>`<tr>${td(esc(fmtTime(r.ts)))}${td(`<span class="table-name">${esc(r.actor_name)}</span>`)}${td(esc(r.action))}${td(esc(r.target_type+' #'+(r.target_id||'—')))}${td(esc(r.details||'—'))}</tr>`).join(''),'Tidak ada log audit untuk perusahaan ini');
 };
 drawAudit(auditResult);
 select.onchange=async()=>{try{const company_unit=select.value;const result=await api('/api/admin/audit?company_unit='+encodeURIComponent(company_unit));drawAudit(result);}catch(e){showErr(e)}};
 const parseReportDate=(value,label)=>{
  const raw=String(value||'').trim();if(!raw)return '';
  const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  if(!m)throw Error(label+' wajib berformat DD/MM/YYYY, contoh 18/11/2026.');
  const day=Number(m[1]),month=Number(m[2]),year=Number(m[3]);
  if(year<2000||year>2100)throw Error(label+' memiliki tahun di luar rentang yang diizinkan.');
  const date=new Date(Date.UTC(year,month-1,day));
  if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)throw Error(label+' bukan tanggal yang valid.');
  return `${m[3]}-${m[2]}-${m[1]}`;
 };
 el('exportAttendance').onclick=()=>{
  try{
   const from=parseReportDate(el('from').value,'Tanggal mulai');
   const to=parseReportDate(el('to').value,'Tanggal selesai');
   if(Boolean(from)!==Boolean(to))throw Error('Isi kedua tanggal atau kosongkan keduanya untuk bulan berjalan.');
   if(from&&to&&from>to)throw Error('Tanggal mulai harus sebelum tanggal selesai.');
   if(from&&to&&((Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000)>92)throw Error('Rentang laporan maksimal 93 hari.');
   const q=new URLSearchParams({company_unit:select.value});if(from)q.set('from',from);if(to)q.set('to',to);
   window.location.href='/api/admin/export.csv?'+q.toString();
  }catch(e){showErr(e);}
 };
 el('exportAuditCompany').onclick=()=>{window.location.href='/api/admin/audit.csv?'+new URLSearchParams({company_unit:select.value}).toString();};
 el('exportHrComplete').onclick=()=>{
  try{
   const from=parseReportDate(el('from').value,'Tanggal mulai'),to=parseReportDate(el('to').value,'Tanggal selesai');
   if(Boolean(from)!==Boolean(to))throw Error('Isi kedua tanggal atau kosongkan keduanya.');
   if(from&&to&&(from>to||(Date.parse(to)-Date.parse(from))/86400000>92))throw Error('Rentang maksimal 93 hari.');
   const params=new URLSearchParams({company_unit:select.value});if(from){params.set('from',from);params.set('to',to);}
   modal('Unduh Data Karyawan Lengkap',`<div class="note warn">File ini berisi identitas, alamat, tanggal lahir dan informasi kepegawaian. Hanya Master Admin / DIREKTUR boleh mengunduh. Jaga penyimpanan dan jangan kirim melalui saluran publik.</div>
    <label class="field mt-16"><span>Password akun Anda *</span><input id="hrExportPassword" type="password" required autocomplete="current-password" placeholder="Konfirmasi password saat ini"></label>
    <label class="gg-hr-sensitive"><input type="checkbox" id="hrExportSensitive"><span>Sertakan nomor NPWP, rekening, BPJS, dan KK (sangat sensitif)</span></label>
    <label class="gg-hr-sensitive"><input type="checkbox" id="hrExportArchived"><span>Sertakan karyawan arsip (sudah keluar)</span></label>
    <div class="form-actions mt-16"><button type="button" class="btn outline" id="hrExportCancel">Batal</button><button type="button" class="btn primary" id="hrExportConfirm">Download XLSX</button></div>`,()=>{
    el('hrExportCancel').onclick=closeModal;
    el('hrExportConfirm').onclick=async()=>{
     const password=el('hrExportPassword').value,button=el('hrExportConfirm');
     if(!password)return toast('Masukkan password akun Anda',true);
     button.disabled=true;button.textContent='Membuat Excel…';
     try{
      const response=await fetch('/api/admin/export/employees.xlsx?'+params.toString(),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({admin_password:password,include_sensitive:el('hrExportSensitive').checked,include_archived:el('hrExportArchived').checked})});
      if(!response.ok){const result=await response.json().catch(()=>({}));throw Error(result.error||'Gagal mengunduh data HR');}
      const blob=await response.blob(),url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download='OPEN_ATTENDANCE_Data_Karyawan_Lengkap.xlsx';document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);closeModal();toast('File XLSX berhasil dibuat. Simpan di lokasi aman.');
     }catch(e){showErr(e);button.disabled=false;button.textContent='Download XLSX';}
    };
   });
  }catch(e){showErr(e);}
 };

}

// KARYAWAN
// Employee reporting uses the server's canonical per-day attendance ledger.
const presenceColors={hadir:'#2f6ff3',sakit:'#ed7d65',izin:'#f0b34a',cuti:'#8d76e9'};
const presenceLabels={hadir:'Hadir',sakit:'Sakit',izin:'Izin',cuti:'Cuti',tanpa_data:'Belum ada data',future:'Belum berlalu'};
function monthLabel(month){return new Intl.DateTimeFormat('id-ID',{timeZone:'UTC',month:'short',year:'numeric'}).format(new Date(month+'-01T00:00:00Z'));}
function statsBlock(s,full=false){
 const current=s.months[s.months.length-1],keys=['hadir','sakit','izin','cuti'];const maximum=Math.max(1,...s.months.map(m=>keys.reduce((n,k)=>n+m[k],0)));
 const bars=s.months.map(m=>{const total=keys.reduce((n,k)=>n+m[k],0);return `<div class="emp-chart-col" title="${esc(monthLabel(m.month))}: ${total} hari berstatus"><span class="emp-chart-num">${total}</span><div class="emp-chart-track">${keys.map(k=>`<div class="emp-chart-segment" style="height:${Math.round(m[k]/maximum*100)}%;background:${presenceColors[k]}" title="${presenceLabels[k]}: ${m[k]} hari"></div>`).join('')}</div><span class="emp-chart-label">${esc(monthLabel(m.month).split(' ')[0])}</span></div>`;}).join('');
 const summaries=[['Hadir',current.hadir,'ok'],['Sakit',current.sakit,'bad'],['Izin',current.izin,'warn'],['Cuti',current.cuti,'neutral']];
 const firstDow=(new Date(s.month+'-01T00:00:00Z').getUTCDay()+6)%7;
 const grid=Array.from({length:firstDow},()=>'<span class="emp-calendar-pad"></span>').join('')+s.calendar.map(d=>{const label=presenceLabels[d.status]||d.status;const n=Number(d.date.slice(8));return `<div class="emp-day ${d.status}${d.late?' late':''}" title="${esc(d.date+' · '+label+(d.late?' · terlambat':''))}"><span>${n}</span>${d.late?'<b>•</b>':''}</div>`}).join('');
 return `<div class="emp-stats-summary">${summaries.map(([n,v,c])=>`<div class="emp-mini-stat"><span class="emp-mini-dot ${c}"></span><strong>${v}</strong><span>${n}</span></div>`).join('')}</div>
 <section class="${full?'grid-2':'cols-main'} mt-24"><div class="panel"><div class="panel-header"><div><div class="panel-title">Grafik Kehadiran & Cuti</div><div class="panel-sub">6 bulan terakhir · per hari, WITA</div></div><span class="chip">Data aktual</span></div>
 <div class="emp-chart">${bars}</div><div class="emp-legend">${keys.map(k=>`<span><i style="background:${presenceColors[k]}"></i>${presenceLabels[k]}</span>`).join('')}</div><div class="note blue mt-16">${esc(s.notes)}</div></div>
 <div class="panel"><div class="panel-header"><div><div class="panel-title">Kalender Status Bulan Ini</div><div class="panel-sub">${esc(monthLabel(s.month))} · status per tanggal</div></div></div><div class="emp-calendar"><div class="emp-weekdays">${['Sen','Sel','Rab','Kam','Jum','Sab','Min'].map(x=>`<span>${x}</span>`).join('')}</div><div class="emp-days">${grid}</div></div><div class="emp-legend compact"><span><i style="background:${presenceColors.hadir}"></i>Hadir</span><span><i style="background:${presenceColors.sakit}"></i>Sakit</span><span><i style="background:${presenceColors.izin}"></i>Izin</span><span><i style="background:${presenceColors.cuti}"></i>Cuti</span></div><p class="muted small">Titik kecil menandakan keterlambatan. Tanggal kosong bukan otomatis alfa.</p></div></section>`;
}
function announcementPriority(p){return p==='urgent'?'<span class="chip bad">Mendesak</span>':p==='important'?'<span class="chip warn">Penting</span>':'<span class="chip neutral">Informasi</span>'}
function announcementCard(a,admin=false){const status=admin?`<span class="chip ${a.published?'ok':'neutral'}">${a.published?'Diterbitkan':'Draft'}</span>`:'';
 return `<article class="announcement-card"><div class="announcement-top">${announcementPriority(a.priority)}${status}</div><h3>${esc(a.title)}</h3><p class="announcement-content">${esc(a.body)}</p><div class="announcement-bottom"><span>${esc(a.author||'Admin')} · ${esc(fmtTime(a.created_at))}</span><span>Mulai ${esc(fmtDay(a.starts_on))}${a.ends_on?' · sampai '+esc(fmtDay(a.ends_on)):''}</span></div>${admin?`<div class="announcement-actions"><button class="btn sm outline" data-edit-ann="${a.id}">Edit</button><button class="btn sm outline" data-delete-ann="${a.id}">Hapus</button></div>`:''}</article>`;
}
async function renderAnnouncements(){const admin=['admin','direktur'].includes(state.user.role);const {rows}=await api('/api/announcements');
 el('page').innerHTML=`${pageHeading('Pengumuman',admin?'Buat dan kelola pengumuman untuk seluruh karyawan perusahaan':'Informasi terbaru dari Admin perusahaan',admin?'<button id="addAnnouncement" class="btn primary">+ Buat Pengumuman</button>':'')}
 <div class="announcement-grid">${rows.map(a=>announcementCard(a,admin)).join('')||'<div class="panel empty">Belum ada pengumuman yang dapat ditampilkan.</div>'}</div>`;
 if(admin){el('addAnnouncement').onclick=()=>announcementModal();el('page').querySelectorAll('[data-edit-ann]').forEach(btn=>btn.onclick=()=>announcementModal(rows.find(a=>a.id===Number(btn.dataset.editAnn))));el('page').querySelectorAll('[data-delete-ann]').forEach(btn=>btn.onclick=async()=>{const a=rows.find(a=>a.id===Number(btn.dataset.deleteAnn));if(!a||!confirm('Hapus pengumuman "'+a.title+'"?'))return;try{await api('/api/admin/announcements/'+a.id,'DELETE');toast('Pengumuman dihapus');await renderAnnouncements()}catch(e){showErr(e)}});}
}
function announcementModal(existing=null){const edit=Boolean(existing),today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Makassar',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 modal(edit?'Edit Pengumuman':'Buat Pengumuman',`<form id="annForm"><label class="field"><span>Judul</span><input id="annTitle" maxlength="120" minlength="3" required value="${esc(existing?.title||'')}" placeholder="Contoh: Briefing Senin Pagi"></label><label class="field"><span>Isi pengumuman</span><textarea id="annBody" rows="6" maxlength="3000" minlength="5" required placeholder="Tulis informasi untuk karyawan…">${esc(existing?.body||'')}</textarea></label><div class="form-grid"><label class="field"><span>Prioritas</span><select id="annPriority"><option value="normal">Informasi</option><option value="important">Penting</option><option value="urgent">Mendesak</option></select></label><label class="field"><span>Tanggal mulai (WITA)</span><input type="date" id="annStart" value="${esc(existing?.starts_on||today)}" required></label><label class="field"><span>Tanggal berakhir (opsional)</span><input type="date" id="annEnd" value="${esc(existing?.ends_on||'')}"></label><label class="field"><span>Status</span><select id="annPublished"><option value="1">Terbitkan</option><option value="0">Simpan Draft</option></select></label></div><div class="note blue mt-16">Pengumuman hanya tampil bagi karyawan perusahaan ini ketika status Terbitkan dan tanggalnya berlaku.</div><div class="form-actions"><button type="button" class="btn outline" id="cancelAnn">Batal</button><button type="submit" class="btn primary" id="saveAnn">${edit?'Simpan Perubahan':'Buat Pengumuman'}</button></div></form>`,()=>{
 el('annPriority').value=existing?.priority||'normal';el('annPublished').value=existing?.published===0?'0':'1';el('cancelAnn').onclick=closeModal;
 el('annForm').onsubmit=async e=>{e.preventDefault();const btn=el('saveAnn');btn.disabled=true;
 try{const body={title:el('annTitle').value,body:el('annBody').value,priority:el('annPriority').value,starts_on:el('annStart').value,ends_on:el('annEnd').value||null,published:el('annPublished').value==='1'};
 await api(edit?'/api/admin/announcements/'+existing.id:'/api/admin/announcements',edit?'PATCH':'POST',body);closeModal();toast(edit?'Pengumuman diperbarui':'Pengumuman berhasil diterbitkan');await renderAnnouncements();}catch(err){showErr(err);btn.disabled=false;}
 };
 });
}
async function renderMyStatistics(){const s=await api('/api/employee/analytics');el('page').innerHTML=`${pageHeading('Statistik Kehadiran Saya','Grafik pribadi berdasarkan presensi dan pengajuan yang disetujui')}${statsBlock(s,true)}
 <section class="panel mt-24"><div class="panel-header"><div><div class="panel-title">Rekap 6 Bulan</div><div class="panel-sub">Duplikat lama tidak dihitung dua kali</div></div></div>${table(['Bulan','Hadir','Terlambat','Sakit','Izin','Cuti','SPPD','DLK'],s.months.slice().reverse().map(m=>`<tr>${td(esc(monthLabel(m.month)))}${td(m.hadir)}${td(m.terlambat)}${td(m.sakit)}${td(m.izin)}${td(m.cuti)}${td(m.sppd||0)}${td(m.dlk||0)}</tr>`).join(''))}<p class="muted small mt-16">Pengajuan baru berstatus menunggu tidak masuk hitungan sakit/izin/cuti sampai disetujui admin. Jadwal hari libur dan shift malam belum dimodelkan.</p></section>`;}
async function renderHome(){const [home,{rows:leaves},stats]=await Promise.all([api('/api/home'),api('/api/leaves'),api('/api/employee/analytics')]);state.home=home;
 el('page').innerHTML=`${pageHeading('Beranda Karyawan','Ringkasan kehadiran dan pengajuan pribadi')}<div class="employee-hero"><div><div class="eyebrow light">SELAMAT DATANG 👋</div><h2>Halo, ${esc(state.user.display_name)}!</h2><p>${esc(displayDay())} • ${esc(state.user.employee?.company_unit_name||state.user.tenant_name)}</p></div><div class="employee-hero-graphic">✓</div></div><section class="command-employee-scan"><div class="command-scan-header"><span>${ico('shield')} VERIFIKASI IDENTITAS & LOKASI</span><span class="chip ${home.checkin?'ok':'warn'}">${home.checkin?'Sudah Check In':'Siap Presensi'}</span></div><button type="button" class="command-face-button" id="commandFaceButton" aria-label="Buka presensi dengan verifikasi wajah"><span class="command-face-corners"><span class="command-face-figure">${ico('user')}</span></span><strong>${home.checkin&&!home.checkout?'Lanjutkan Presensi':'Presensi Sekarang'}</strong><small>Verifikasi wajah · GPS · Jadwal kerja</small></button><div class="command-scan-foot"><span>${ico('clock')} ${esc(home.shift?.start_time||'08:00')} – ${esc(home.shift?.end_time||'17:00')} WITA</span><span>${ico('pin')} Lokasi diverifikasi server</span></div></section><div class="presence-stats"><div class="presence-card ${home.checkin?'ok':''}"><span>Check In Hari Ini</span><strong>${fmtClock(home.checkin?.ts)}</strong><span>${home.checkin?'Sudah tercatat':'Belum presensi'}</span></div><div class="presence-card ${home.checkout?'ok':''}"><span>Check Out Hari Ini</span><strong>${fmtClock(home.checkout?.ts)}</strong><span>${home.checkout?'Sudah tercatat':'Belum pulang'}</span></div></div>
 ${home.break_enabled?`<div class="panel mt-16"><div class="panel-title">Presensi Istirahat Hari Ini</div><div class="presence-stats mt-16"><div class="presence-card ${home.break_start?'ok':''}"><span>Mulai Istirahat</span><strong>${fmtClock(home.break_start?.ts)}</strong></div><div class="presence-card ${home.break_end?'ok':''}"><span>Selesai Istirahat</span><strong>${fmtClock(home.break_end?.ts)}</strong></div></div><p class="muted small mt-16">${home.shift?.break_end_time?'Jam istirahat '+esc(home.shift.break_start_time)+'–'+esc(home.shift.break_end_time)+' WITA • batas kembali '+esc(home.shift.break_end_time):'Jadwal istirahat belum diatur Admin'} • ${home.break_end?(home.break_late_minutes>0?'Terlambat kembali '+home.break_late_minutes+' menit':'Kembali tepat waktu'):home.break_overdue_minutes>0?'Terlewat '+home.break_overdue_minutes+' menit (belum Check In kembali)':home.break_start?'Sedang istirahat':'Belum mulai istirahat'}</p></div>`:''}<div class="panel work-schedule"><div class="between"><div><div class="panel-title">Jadwal Kerja Hari Ini</div><div class="panel-sub">Zona waktu WITA • diatur Admin</div></div><span class="chip ${home.late_minutes>0?'bad':'ok'}">${home.checkin?(home.late_minutes>0?'Terlambat '+home.late_minutes+' menit':'Tepat waktu'):'Belum Check In'}</span></div><div class="schedule-times"><span>${ico('clock')} Masuk <strong>${esc(home.shift?.start_time||'Belum diatur')}</strong></span><span>${ico('clock')} Pulang <strong>${esc(home.shift?.end_time||'Belum diatur')}</strong></span></div>${home.early_minutes>0?`<div class="note mt-16">Check Out ${home.early_minutes} menit sebelum jam pulang.</div>`:''}</div>
 <section class="panel"><div class="panel-header"><div><div class="panel-title">Aksi Cepat</div><div class="panel-sub">Pilih aktivitas yang ingin Anda lakukan</div></div></div><div class="quick-actions"><button class="quick-card" data-page="my-attendance"><div class="quick-icon">${ico('camera')}</div><div><strong>Presensi</strong><span>GPS & selfie</span></div></button><button class="quick-card" data-page="my-requests"><div class="quick-icon">${ico('calendar')}</div><div><strong>Ajukan Izin</strong><span>Sakit, izin, cuti</span></div></button><button class="quick-card" data-page="statistics"><div class="quick-icon">${ico('chart')}</div><div><strong>Statistik Saya</strong><span>Grafik 6 bulan</span></div></button></div></section>
 <section class="panel mt-24"><div class="panel-header"><div><div class="panel-title">Statistik Saya Bulan Ini</div><div class="panel-sub">Hadir, sakit, izin, dan cuti yang disetujui</div></div><button class="btn sm outline" data-page="statistics">Lihat Detail →</button></div>${statsBlock(stats,false)}</section>
 <section class="grid-2 mt-24"><div class="panel"><div class="panel-header"><div><div class="panel-title">Status Hari Ini</div><div class="panel-sub">Diperbarui dari server</div></div></div><div class="stack"><div class="between"><span class="muted">Check In</span>${home.checkin?chip('approved'):chip('pending')}</div><div class="between"><span class="muted">Check Out</span>${home.checkout?chip('approved'):chip('pending')}</div><div class="between"><span class="muted">Pengajuan menunggu</span><span class="chip warn">${home.pending}</span></div></div></div><div class="panel"><div class="panel-header"><div><div class="panel-title">Pengajuan Terakhir</div><div class="panel-sub">Izin dan cuti Anda</div></div></div>${leaves.length?leaves.slice(0,3).map(r=>`<div class="list-item"><div class="list-avatar">${ico('file')}</div><div class="list-item-content"><strong>${typeName(r.category)}</strong><p>${fmtDay(r.start_date)} – ${fmtDay(r.end_date)}</p></div>${chip(r.status)}</div>`).join(''):'<div class="empty">Belum ada pengajuan.</div>'}<button class="btn outline full mt-16" data-page="my-requests">Lihat pengajuan →</button></div></section>`;
 try{const result=await api('/api/announcements');const preview=result.rows.slice(0,2);if(preview.length){el('page').insertAdjacentHTML('afterbegin',`<section class="panel mb-16"><div class="panel-header"><div><div class="panel-title">📣 Pengumuman Terbaru</div><div class="panel-sub">Informasi dari admin perusahaan</div></div><button class="btn sm outline" data-page="announcements">Lihat Semua →</button></div><div class="announcement-grid">${preview.map(a=>announcementCard(a)).join('')}</div></section>`);}}catch(e){console.warn('Pengumuman belum dimuat',e);} bindPageNav();const commandButton=el('commandFaceButton');if(commandButton)commandButton.onclick=()=>navTo('my-attendance');}
async function renderMyAttendance(){const [{rows},home,faceStatus]=await Promise.all([api('/api/attendance'),api('/api/home'),api('/api/face/status')]);state.home=home;
 el('page').innerHTML=`${pageHeading('Verifikasi Wajah & Presensi','Hadapkan wajah ke kamera untuk verifikasi otomatis')}<div class="note warn mb-16">Sistem membandingkan kemiripan wajah dan masih bisa menerima foto atau video pengganti wajah. Jika hasilnya meragukan, minta HR memeriksa catatan kehadiran.</div><div class="grid-2"><div class="panel"><div class="panel-header"><div><div class="panel-title">Pratinjau Kamera Presensi</div><div class="panel-sub">Pastikan wajah terlihat jelas</div></div><span class="chip">${ico('shield')} GPS diverifikasi server</span></div><div class="camera-box"><div class="camera-placeholder" id="cameraPlaceholder"><span class="cam-icon">◎</span>Kamera belum diaktifkan<br><span class="small">Kamera menyala saat presensi dimulai</span></div><video id="camVideo" autoplay playsinline muted class="hidden"></video><div class="camera-frame"></div><div class="camera-label">Kamera depan</div></div><canvas id="camCanvas" class="hidden"></canvas><div class="camera-actions"><button class="btn outline" id="startCamera">${ico('camera')} Aktifkan Kamera</button><button class="btn success" id="checkin" ${home.checkin?'disabled':''}>${ico('check')} Check In</button><button class="btn primary" id="checkout" ${!home.checkin||home.checkout||(home.break_start&&!home.break_end)?'disabled':''}>${ico('arrow')} Check Out Pulang</button>${home.break_enabled||home.break_start&&!home.break_end?`<button class="btn outline" id="breakOut" ${!home.break_enabled||!home.checkin||home.break_start||home.checkout?'disabled':''}>${ico('clock')} Check Out Istirahat</button><button class="btn outline" id="breakIn" ${!home.break_start||home.break_end||home.checkout?'disabled':''}>${ico('check')} Check In Selesai Istirahat</button>`:''}</div><div class="step-hint"><span class="step-number">1</span> Izinkan kamera <span class="step-number">2</span> Aktifkan GPS <span class="step-number">3</span> Pindai wajah otomatis</div></div>
 <div class="panel"><div class="panel-title">Status Presensi Hari Ini</div><div class="panel-sub">${esc(displayDay())}</div><div class="presence-stats mt-16"><div class="presence-card ${home.checkin?'ok':''}"><span>Jam Masuk</span><strong>${fmtClock(home.checkin?.ts)}</strong></div><div class="presence-card ${home.checkout?'ok':''}"><span>Jam Pulang</span><strong>${fmtClock(home.checkout?.ts)}</strong></div></div>${home.break_enabled?`<div class="note blue mt-16">☕ Istirahat: ${home.break_start?'Mulai '+fmtClock(home.break_start.ts):'Belum dimulai'} • ${home.break_end?'Selesai '+fmtClock(home.break_end.ts):'Belum selesai'}${home.break_minutes!==null?' • Durasi '+home.break_minutes+' menit':''} • ${home.shift?.break_end_time?'Batas kembali '+esc(home.shift.break_end_time)+' WITA':'Batas kembali belum diatur'}${home.break_end?(home.break_late_minutes>0?' • Terlambat kembali '+home.break_late_minutes+' menit':' • Tepat waktu'):home.break_overdue_minutes>0?' • Terlewat '+home.break_overdue_minutes+' menit':''}</div>`:''}<div class="note blue">⏰ Jadwal: <strong>${esc(home.shift?.start_time||'—')}–${esc(home.shift?.end_time||'—')} WITA</strong>. ${home.checkin?home.late_minutes>0?'Terlambat '+home.late_minutes+' menit.':'Check In tepat waktu.':'Terlambat dihitung sejak jam masuk shift.'} ${home.early_minutes>0?'Pulang lebih awal '+home.early_minutes+' menit.':''}</div><div class="note blue">📍 Presensi menggunakan GPS dengan validasi lokasi di server. Pastikan lokasi iPhone/Android dan izin kamera aktif. Akses HP perlu HTTPS.</div><div class="note ${faceStatus.enabled&&faceStatus.enrolled?'blue':'warn'} mt-16">🔐 Face Verification: ${faceStatus.enabled?(faceStatus.enrolled?'Wajah terdaftar. Cukup hadap kamera untuk pemindaian otomatis.':'Wajah belum terdaftar. Hubungi pengelola untuk mendaftarkan wajah.'):'Layanan wajah sedang tidak tersedia. Hubungi pengelola server.'}</div></div></div>
 <section class="panel mt-24"><div class="panel-header"><div><div class="panel-title">Riwayat Presensi Saya</div><div class="panel-sub">100 transaksi terakhir</div></div></div>${table(['Jenis','Waktu WITA','Lokasi','Jarak','Akurasi','Bukti'],rows.map(r=>`<tr>${td(`<span class="chip ${r.kind==='in'?'ok':'neutral'}">${typeName(r.kind)}</span>${r.legacy_duplicate?'<span class="cell-sub">Duplikat lama</span>':''}`)}${td(esc(fmtTime(r.ts)))}${td(esc(r.location_name))}${td(`${Math.round(r.distance)} m`)}${td(`${Math.round(r.accuracy)} m`)}${td(`<button class="link-button" data-selfie="${r.id}">Lihat selfie</button>`)}</tr>`).join(''))}</section>`;
 el('startCamera').onclick=()=>activateCamera().then(()=>toast('Kamera berhasil diaktifkan')).catch(showErr);
 el('checkin').onclick=()=>mark('in');el('checkout').onclick=()=>mark('out');if(el('breakOut'))el('breakOut').onclick=()=>mark('break_out');if(el('breakIn'))el('breakIn').onclick=()=>mark('break_in');bindPhotoButtons();}
async function activateCamera(){if(!navigator.mediaDevices?.getUserMedia)throw Error('Kamera membutuhkan HTTPS. Buka aplikasi melalui domain HTTPS yang sudah dikonfigurasi.');
 if(state.stream)return state.stream;state.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640}},audio:false});const video=el('camVideo');if(video){video.srcObject=state.stream;video.classList.remove('hidden');el('cameraPlaceholder')?.classList.add('hidden');await video.play().catch(()=>{});}return state.stream;}
function stopCamera(){if(state.stream)state.stream.getTracks().forEach(t=>t.stop());state.stream=null;}
async function gps(){if(!navigator.geolocation)throw Error('GPS tidak tersedia pada browser ini');return new Promise((ok,no)=>navigator.geolocation.getCurrentPosition(ok,e=>no(Error('GPS gagal: '+e.message)),{enableHighAccuracy:true,timeout:30000,maximumAge:0}));}
async function capture(){const video=el('camVideo'),canvas=el('camCanvas');if(!video||!canvas)throw Error('Kamera tidak tersedia di halaman');if(!video.videoWidth)await new Promise(r=>setTimeout(r,650));if(!video.videoWidth)throw Error('Kamera belum menampilkan gambar. Coba Aktifkan Kamera lagi.');
 const w=600,h=Math.round((video.videoHeight||480)*w/(video.videoWidth||640));canvas.width=w;canvas.height=h;const c=canvas.getContext('2d');c.translate(w,0);c.scale(-1,1);c.drawImage(video,0,0,w,h);return canvas.toDataURL('image/jpeg',.72);}
async function mark(kind){const a=el(({in:'checkin',out:'checkout',break_out:'breakOut',break_in:'breakIn'})[kind]);a.disabled=true;try{toast('Meminta GPS dan verifikasi wajah…');await activateCamera();const loc=await gps();const verified=await verifyFaceForAttendance(kind);const proof=await takeSelfieAfterFaceMatch(kind,verified.face_proof);const result=await api('/api/attendance','POST',{kind,lat:loc.coords.latitude,lon:loc.coords.longitude,accuracy:loc.coords.accuracy,selfie:proof.selfie,face_proof:proof.face_proof});toast(`${typeName(kind)} berhasil! Wajah cocok. Jarak ${result.distance} m, GPS ${result.accuracy} m.`);stopCamera();await renderMyAttendance();}catch(e){a.disabled=false;showErr(e);}}
async function readProof(input){const file=input.files?.[0];if(!file)return {attachment:null,attachment_name:null};const allowed=['image/jpeg','image/png','image/webp','application/pdf'];if(!allowed.includes(file.type))throw Error('Bukti harus JPG, PNG, WEBP, atau PDF');if(file.size>2_500_000)throw Error('Ukuran bukti maksimal 2,5 MB');const result=await new Promise((resolve,reject)=>{const r=new FileReader;r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('File gagal dibaca'));r.readAsDataURL(file)});return {attachment:result,attachment_name:file.name};}
async function renderMyRequests(){const {rows}=await api('/api/leaves');const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Makassar',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 el('page').innerHTML=`${pageHeading('Pengajuan Izin / Sakit / Cuti','Kirim permohonan dan lampiran langsung kepada admin perusahaan')}<section class="cols-main"><div class="panel"><div class="panel-header"><div><div class="panel-title">Buat Pengajuan Baru</div><div class="panel-sub">Isi formulir berikut dengan lengkap</div></div></div><form id="leaveForm" class="gg-leave-form"><div class="form-grid"><label class="field span2"><span>Jenis Pengajuan *</span><select id="leaveCategory" required><option value="sakit">Sakit</option><option value="izin">Izin Pribadi</option><option value="cuti">Cuti</option><option value="sppd">SPPD</option><option value="dlk">DLK (Dinas Luar Kota)</option></select></label><label class="field gg-leave-date-field"><span>Tanggal mulai *</span><div class="gg-leave-date-box"><input id="leaveFrom" type="text" inputmode="numeric" autocomplete="off" placeholder="DD/MM/YYYY" maxlength="10" value="${today.slice(8,10)}/${today.slice(5,7)}/${today.slice(0,4)}" required aria-label="Tanggal mulai"><span class="gg-leave-calendar" aria-hidden="true">${ico('calendar')}</span></div></label><label class="field gg-leave-date-field"><span>Tanggal selesai *</span><div class="gg-leave-date-box"><input id="leaveTo" type="text" inputmode="numeric" autocomplete="off" placeholder="DD/MM/YYYY" maxlength="10" value="${today.slice(8,10)}/${today.slice(5,7)}/${today.slice(0,4)}" required aria-label="Tanggal selesai"><span class="gg-leave-calendar" aria-hidden="true">${ico('calendar')}</span></div></label><label class="field span2 hidden" id="replacementWrap"><span>Karyawan Pengganti Cuti *</span><select id="replacementUser"><option value="">— Pilih karyawan pengganti —</option></select></label><label class="field span2 hidden" id="documentNumberWrap"><span>Nomor surat tugas (SPPD / DLK)</span><input id="documentNumber" maxlength="100" placeholder="Nomor surat tugas (jika tersedia)"></label><label class="field span2"><span>Alasan / Keterangan *</span><textarea id="leaveReason" required minlength="8" maxlength="600" placeholder="Jelaskan alasan pengajuan minimal 8 karakter"></textarea></label><div class="field span2 gg-leave-upload-field"><span class="gg-leave-upload-title">Lampiran wajib * (foto atau PDF)</span><label for="leaveAttachment" class="gg-leave-upload-control"><input id="leaveAttachment" required type="file" accept="image/jpeg,image/png,image/webp,application/pdf"><span class="gg-leave-upload-button">${ico('file')} Pilih Foto / PDF</span><span id="leaveFileName" class="gg-leave-file-name">Belum ada file dipilih</span></label><small class="field-help">JPG, PNG, WEBP atau PDF • maksimum 2,5 MB</small></div></div><button type="submit" class="btn primary full large mt-16">${ico('arrow')} Kirim Pengajuan</button></form><div class="note blue mt-16">Pengajuan berstatus <strong>Menunggu</strong> sampai admin menyetujui atau menolak.</div></div><div class="panel"><div class="panel-header"><div><div class="panel-title">Riwayat Pengajuan</div><div class="panel-sub">${rows.length} pengajuan</div></div></div>${leaveCards(rows)}</div></section>`;
 const replacements=(await api('/api/employees/active')).rows;el('replacementUser').innerHTML='<option value="">— Pilih karyawan pengganti —</option>'+replacements.map(r=>`<option value="${r.id}">${esc(r.display_name)} (${esc(r.employee_number||'Tanpa NIK')})</option>`).join('');
 const switchReplacement=()=>{const category=el('leaveCategory').value;const isLeave=category==='cuti';const isTravel=category==='sppd'||category==='dlk';el('replacementWrap').classList.toggle('hidden',!isLeave);el('replacementUser').required=isLeave;el('documentNumberWrap').classList.toggle('hidden',!isTravel);};el('leaveCategory').onchange=switchReplacement;switchReplacement();
 // Open Attendance v7.7.8 - auto-format tanggal pengajuan untuk keyboard angka iPhone
 const formatTanggalPengajuan=(raw)=>{
  const digits=String(raw).replace(/\D/g,'').slice(0,8);
  return digits.slice(0,2)+(digits.length>2?'/'+digits.slice(2,4):'')+(digits.length>4?'/'+digits.slice(4,8):'');
 };
 for(const dateId of ['leaveFrom','leaveTo']){
  const input=el(dateId);
  if(!input)continue;
  input.setAttribute('inputmode','numeric');
  input.setAttribute('placeholder','DD/MM/YYYY');
  input.setAttribute('aria-description','Ketik delapan angka tanpa garis miring, contoh 23112026.');
  input.addEventListener('focus',()=>{input.select();});
  input.addEventListener('keydown',e=>{
   if(e.key!=='Backspace'||input.selectionStart!==input.selectionEnd)return;
   const cursor=input.selectionStart;
   if(cursor>0&&input.value[cursor-1]==='/'){
    e.preventDefault();
    const digits=input.value.replace(/\D/g,'').slice(0,8);
    const before=input.value.slice(0,cursor-1).replace(/\D/g,'').length;
    const next=digits.slice(0,Math.max(0,before-1))+digits.slice(before);
    input.value=formatTanggalPengajuan(next);
    const targetDigits=Math.max(0,before-1);
    let count=0,pos=0;
    while(pos<input.value.length&&count<targetDigits){if(/\d/.test(input.value[pos]))count++;pos++;}
    input.setSelectionRange(pos,pos);
   }
  });
  input.addEventListener('input',()=>{
   const original=input.value;
   const caret=input.selectionStart??original.length;
   const before=original.slice(0,caret).replace(/\D/g,'').length;
   const formatted=formatTanggalPengajuan(original);
   input.value=formatted;
   let i=0,seen=0;
   while(i<formatted.length&&seen<before){if(/\d/.test(formatted[i]))seen++;i++;}
   if(before===formatted.replace(/\D/g,'').length)i=formatted.length;
   input.setSelectionRange(i,i);
  });
  input.addEventListener('paste',()=>{
   requestAnimationFrame(()=>{input.dispatchEvent(new Event('input',{bubbles:true}));});
  });
 }
 el('leaveAttachment').addEventListener('change',()=>{const file=el('leaveAttachment').files?.[0];el('leaveFileName').textContent=file?file.name:'Belum ada file dipilih';});
 const parseLeaveDate=(value,label)=>{const match=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value).trim());if(!match)throw Error(label+' harus menggunakan format DD/MM/YYYY.');const day=Number(match[1]),month=Number(match[2]),year=Number(match[3]);const date=new Date(Date.UTC(year,month-1,day));if(year<2000||year>2100||date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)throw Error(label+' tidak valid.');return match[3]+'-'+match[2]+'-'+match[1];};
 el('leaveForm').onsubmit=async e=>{e.preventDefault();const btn=e.target.querySelector('[type=submit]');btn.disabled=true;try{const start=parseLeaveDate(el('leaveFrom').value,'Tanggal mulai'),end=parseLeaveDate(el('leaveTo').value,'Tanggal selesai');if(end<start)throw Error('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');const proof=await readProof(el('leaveAttachment'));await api('/api/leaves','POST',{category:el('leaveCategory').value,start_date:start,end_date:end,reason:el('leaveReason').value,replacement_user_id:el('replacementUser').value||null,document_number:el('documentNumber').value,...proof});toast('Pengajuan berhasil dikirim untuk persetujuan.');await renderMyRequests();}catch(err){showErr(err)}finally{btn.disabled=false}};
 el('page').querySelectorAll('[data-cancel]').forEach(b=>b.onclick=async()=>{if(!confirm('Batalkan pengajuan yang masih menunggu?'))return;try{await api('/api/leaves/'+b.dataset.cancel+'/cancel','POST',{});toast('Pengajuan dibatalkan');await renderMyRequests()}catch(err){showErr(err)}});
}
function renderProfile(){const u=state.user.employee;const rows=[['Nama lengkap',u.display_name],['Username',u.username],['Kode Perusahaan',state.user.tenant_code],['NIK',u.employee_number||'Belum diisi'],['Jabatan',u.position||'Belum diatur'],['Divisi',u.department||'Belum diatur'],['Shift',u.shift?`${u.shift} (${u.start_time} – ${u.end_time})`:'Belum diatur'],['Lokasi kerja',u.location||'Belum diatur'],['Role',['admin','direktur'].includes(state.user.role)?state.user.role_label||'Administrator':'Karyawan']];el('page').innerHTML=`${pageHeading('Profil Karyawan','Informasi akun dan penempatan kerja')}<div class="panel" style="max-width:760px"><div class="flex" style="gap:16px;margin-bottom:20px"><div class="avatar" style="width:65px;height:65px;border-radius:18px;font-size:23px">${esc(first(u.display_name))}</div><div><div class="panel-title">${esc(u.display_name)}</div><div class="panel-sub">${esc(state.user.employee?.company_unit_name||state.user.tenant_name)}</div><span class="chip ok mt-16">Akun aktif</span></div></div>${rows.map(([k,v])=>`<div class="profile-row"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}<p class="muted small mt-24">Untuk memperbarui data pribadi atau shift, hubungi Admin perusahaan.</p><button class="btn primary mt-16" type="button" id="goSecurity">${ico('shield')} Ganti Password Saya</button></div>`;el('goSecurity').onclick=()=>navTo('security');}
let mandatoryPopupBusy=false;
async function checkUnreadAnnouncementV6(){
 if(mandatoryPopupBusy||!state.user||!(state.user.is_employee_role||state.user.role==='employee'))return;
 try{const {rows}=await api('/api/announcements/unread');if(!rows.length)return;mandatoryPopupBusy=true;const a=rows[0];
  modal('📢 Pengumuman Wajib Dibaca',`<div class="announcement-popup"><div class="note warn">Selesaikan konfirmasi sebelum presensi.</div><h3>${esc(a.title)}</h3><p>${esc(a.body)}</p><label class="announcement-ack"><input type="checkbox" id="confirmAnnouncementV6"><span class="announcement-ack-text">Saya sudah membaca pengumuman ini.</span></label><button type="button" class="btn primary full" disabled id="ackAnnouncementV6">Saya Mengerti dan Lanjutkan</button></div>`,()=>{
  const root=el('modalRoot');root.querySelector('#closeModal').style.display='none';root.querySelector('.modal-overlay').onclick=null;
  el('confirmAnnouncementV6').onchange=e=>el('ackAnnouncementV6').disabled=!e.target.checked;
  el('ackAnnouncementV6').onclick=async()=>{el('ackAnnouncementV6').disabled=true;try{await api('/api/announcements/'+a.id+'/ack','POST',{confirm_read:true});mandatoryPopupBusy=false;closeModal();checkUnreadAnnouncementV6();}catch(err){showErr(err);el('ackAnnouncementV6').disabled=false}};
  });
 }catch(e){mandatoryPopupBusy=false;showErr(e)}
}
initialize();


// Tenant-scoped storage tools.
function humanSize(value){if(value===null||value===undefined||!Number.isFinite(Number(value)))return 'Tidak diketahui';let n=Number(value),i=0;while(n>=1024&&i<4){n/=1024;i++}return n.toFixed(i?1:0)+' '+['B','KB','MB','GB','TB'][i];}
async function renderStorage(){
 const st=await api('/api/admin/storage');
 const diskWarning=st.disk?.alert&&['perhatian','peringatan','kritis'].includes(st.disk.alert)?`<div class="note warn">⚠ Kapasitas penyimpanan ${esc(st.disk.alert.toUpperCase())} — ${st.disk.used_percent}% terpakai. Periksa backup dan ruang kosong server sekarang.</div>`:'';
 const status=st.backup.configured?`<span class="chip ok">✓ Media backup tersedia</span>`:`<span class="chip bad">⚠ Backup belum siap</span>`;
 const last=st.backup.last?esc(fmtTime(st.backup.last.created_at)):'Belum pernah berhasil';const stale=st.backup.configured&&st.backup.stale?'<span class="chip bad">⚠ Backup belum diperbarui 36 jam</span>':'';
 const cards=`<div class="stats-grid">${stat(st.counts.employees,'Akun Karyawan','users')}${stat(st.counts.attendance,'Transaksi Presensi','calendar')}${stat(st.counts.leave_requests,'Pengajuan Izin/Cuti','file')}${stat(humanSize(st.used.photos_bytes+st.used.attachments_bytes),'Foto & Lampiran','download')}</div>`;
 el('page').innerHTML=`${pageHeading('Manajemen Data & Backup','Penyimpanan, cadangan, dan penghapusan data perusahaan')}${cards}${diskWarning}
 <section class="grid-2 mt-24">
 <div class="panel"><div class="panel-title">Kapasitas Penyimpanan</div><p class="muted">Ukuran database seluruh tenant: <b>${humanSize(st.used.database_total_bytes)}</b></p><p class="muted">Foto perusahaan ini: <b>${humanSize(st.used.photos_bytes)}</b></p><p class="muted">Lampiran perusahaan ini: <b>${humanSize(st.used.attachments_bytes)}</b></p><p class="muted">Ruang kosong drive data: <b>${humanSize(st.disk.free_bytes)}</b></p><div class="note blue mt-16">Backup tidak otomatis mengurangi data aplikasi. Salinan backup harus berada di drive eksternal/terpisah, dengan retensi terjadwal.</div></div>
 <div class="panel"><div class="panel-title">Status Backup Server</div><p>${status}</p><p class="muted">Backup terakhir: <b>${last}</b> ${stale}</p>${st.backup.configured?`<p class="muted">Retensi maksimal: <b>${st.backup.retention} backup</b></p><p class="muted">Sisa ruang media backup: <b>${humanSize(st.backup.backup_storage_free_bytes)}</b></p>`:`<div class="note warn">${esc(st.backup.error||'Konfigurasi backup tidak tersedia')}</div>`}<div class="note blue">Pengelola server mengatur tujuan dan jadwal backup. Tanggal backup terakhir di atas berasal dari cadangan yang berhasil dibuat.</div></div></section>
 <section class="panel mt-24"><div class="panel-title">Hapus Data Perusahaan</div><p class="muted">Data yang dipilih akan dihapus dari perusahaan <b>${esc(st.tenant_code)}</b>. Masukkan password admin untuk memulai backup sebelum penghapusan.</p>
 <div class="note warn mt-16">⚠ Tindakan berisiko tinggi. Data hilang dari dashboard aktif setelah reset. Backup berisi data seluruh perusahaan di server, disimpan secara lokal di media terpisah dan hanya boleh dikelola pemilik server. Pastikan penghapusan sesuai kebijakan retensi perusahaan.</div>
 <form id="resetForm" class="storage-reset-form mt-16"><label class="field"><span>Jenis reset *</span><select id="resetScope"><option value="attendance">Hapus semua presensi perusahaan ini</option><option value="leaves">Hapus semua izin / sakit / cuti perusahaan ini</option><option value="transactions">Hapus presensi + izin/cuti perusahaan ini</option><option value="full">Hapus seluruh data operasional perusahaan, termasuk karyawan, pengumuman, lokasi dan shift</option></select></label>
 <label class="field"><span>Konfirmasi — ketik tepat seperti contoh *</span><small id="resetExpected" class="reset-expected"></small><input id="resetConfirm" required autocomplete="off" placeholder="Ketik konfirmasi"></label>
 <label class="field"><span>Password admin sekarang *</span><input id="resetPassword" type="password" required autocomplete="current-password"></label>
 <label class="reset-consent"><input id="resetUnderstand" type="checkbox" required><span>Saya paham data di aplikasi aktif akan dihapus setelah backup lengkap berhasil dan saya telah memeriksa media backup.</span></label>
 <button class="btn danger" id="resetSubmit" type="submit" ${st.backup.configured?'':'disabled'}>${ico('shield')} Backup & Jalankan Reset</button></form></section>`;
 const expected=()=>`RESET ${st.tenant_code} ${el('resetScope').value.toUpperCase()}`;
 const sync=()=>el('resetExpected').textContent=expected();sync();el('resetScope').onchange=sync;
 el('resetForm').onsubmit=async e=>{e.preventDefault();const scope=el('resetScope').value, phrase=expected();if(el('resetConfirm').value!==phrase){toast('Konfirmasi reset tidak cocok.');return;}
 if(!confirm(`RESET ${scope.toUpperCase()} pada perusahaan ${st.tenant_code}?\n\nBackup dibuat dulu. Data operasional lalu dihapus dari aplikasi aktif.\n\nYakin?`))return;
 const btn=el('resetSubmit');btn.disabled=true;btn.textContent='Sedang backup dan reset…';
 try{const result=await api('/api/admin/maintenance/reset','POST',{scope,confirm_text:phrase,password:el('resetPassword').value,understand:el('resetUnderstand').checked});toast('Reset selesai. Backup: '+result.backup_name);await renderStorage();}
 catch(err){showErr(err);btn.disabled=false;btn.textContent='Backup & Jalankan Reset';}
 };
}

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

/* Pendaftaran karyawan Open Attendance */
const registrationScreen = (() => {
  const schema = window.OpenAttendanceRegistrationFields;
  const publicApi = '/api/registrations';
  const reviewApi = '/api/admin/registrations';
  const primaryFields = new Set(['full_name', 'employee_number', 'phone']);
  const canReview = () => Boolean(state.user?.is_master_admin || state.user?.role === 'direktur');
  const groups = fields => Array.from(new Set(fields.map(field => field.group)));
  const get = (root, key) => root.querySelector('[name="' + key + '"]');

  function fieldHtml(field) {
    const id = 'registration_' + field.key;
    const common = 'id="' + esc(id) + '" name="' + esc(field.key) + '"' +
      (field.required ? ' required' : '') +
      (field.minLength ? ' minlength="' + Number(field.minLength) + '"' : '') +
      (field.maxLength ? ' maxlength="' + Number(field.maxLength) + '"' : '') +
      (field.inputMode ? ' inputmode="' + esc(field.inputMode) + '"' : '') +
      (field.placeholder ? ' placeholder="' + esc(field.placeholder) + '"' : '');
    let control;
    if (field.type === 'select') {
      const options = field.options.map(value => '<option value="' + esc(value) + '">' +
        esc(field.optionLabels?.[value] || value) + '</option>').join('');
      control = '<select ' + common + '><option value="">Pilih…</option>' + options + '</select>';
    } else if (field.type === 'textarea') {
      control = '<textarea rows="2" ' + common + '></textarea>';
    } else {
      control = '<input type="' + esc(field.type || 'text') + '" ' + common + '>';
    }
    return '<label class="field rg-field" for="' + esc(id) + '"><span>' + esc(field.label) +
      (field.required ? ' *' : '') + '</span>' + control +
      (field.hint ? '<small>' + esc(field.hint) + '</small>' : '') + '</label>';
  }

  function fieldGroups(fields) {
    return groups(fields).map((group, i) => {
      const members = fields.filter(field => field.group === group);
      return '<details class="rg-details"' + (i === 0 || members.some(field => field.required) ? ' open' : '') +
        '><summary>' + esc(group) + '</summary><div class="rg-grid">' +
        members.map(fieldHtml).join('') + '</div></details>';
    }).join('');
  }

  function detailsHtml(values) {
    const filled = schema.fields.filter(field => String(values?.[field.key] ?? '').trim());
    if (!filled.length) return '<p>Belum ada data formulir.</p>';
    return groups(filled).map(group => '<section class="rg-info-section"><h4>' + esc(group) +
      '</h4><dl class="rg-definitions">' + filled.filter(field => field.group === group).map(field => {
        const value = values[field.key];
        return '<div><dt>' + esc(field.label) + '</dt><dd>' + esc(field.optionLabels?.[value] || value) + '</dd></div>';
      }).join('') + '</dl></section>').join('');
  }

  function consentHtml(consent) {
    if (!consent?.accepted_at) return '';
    return '<details class="rg-details"><summary>Pernyataan yang disetujui</summary><p>' +
      esc(consent.text) + '</p><p class="rg-lead">Versi ' + esc(consent.version) + ' · ' +
      esc(fmtTime(consent.accepted_at)) + ' WITA</p></details>';
  }

  function newDialog(title) {
    const dialog = document.createElement('dialog');
    dialog.className = 'rg-dialog';
    const headingId = 'registration-title-' + Math.random().toString(36).slice(2);
    dialog.setAttribute('aria-labelledby', headingId);
    dialog.innerHTML = '<header class="rg-header"><div><span class="rg-brand">Open Attendance</span><h2 id="' +
      headingId + '">' + esc(title) + '</h2></div><button type="button" class="btn outline sm" data-close>Tutup</button></header><div class="rg-body"></div>';
    document.body.append(dialog);
    const close = () => { if (dialog.dataset.saving !== 'true') dialog.close(); };
    dialog.querySelector('[data-close]').onclick = close;
    dialog.addEventListener('cancel', event => { if (dialog.dataset.saving === 'true') event.preventDefault(); });
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.showModal();
    return {dialog, body:dialog.querySelector('.rg-body')};
  }

  function message(node, text, error = false) {
    node.hidden = !text;
    node.classList.toggle('rg-error', error);
    node.textContent = text;
  }

  function selectMarkup(name, label, rows, required = false) {
    const field = '<select name="' + name + '"' + (required ? ' required' : '') +
      '>' + (name === 'company_unit_id' ? '' : '<option value="">Pilih…</option>') + (rows || []).map(item => '<option value="' +
        esc(item.id) + '">' + esc(item.name || item.display_name || item.code) + '</option>').join('') + '</select>';
    return '<label class="field rg-field"><span>' + label + (required ? ' *' : '') + '</span>' + field + '</label>';
  }

  function openRegistration(companyCode) {
    const {dialog, body} = newDialog('Pendaftaran karyawan');
    const account = schema.fields.filter(field => primaryFields.has(field.key));
    const personal = schema.fields.filter(field => !primaryFields.has(field.key));
    body.innerHTML = '<form novalidate class="rg-form"><ol class="rg-steps" aria-label="Tahap pendaftaran">' +
      ['Akun', 'Data pribadi', 'Wajah'].map((name, index) => '<li><span>' + (index+1) + '</span>' + name + '</li>').join('') +
      '</ol><p class="rg-message" hidden role="alert" data-error></p>' +
      '<section data-step="0"><h3>Identitas dan akun</h3><p class="rg-lead">Masukkan kode perusahaan dari HR. Nama pengguna diberikan setelah pendaftaran dikirim.</p>' +
      '<div class="rg-grid"><label class="field rg-field"><span>Kode perusahaan *</span><input name="tenant_code" autocomplete="organization" autocapitalize="characters" maxlength="24" required></label>' +
      account.map(fieldHtml).join('') + '<label class="field rg-field"><span>Password *</span><input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required><small>Minimal 12 karakter, termasuk huruf dan angka.</small></label>' +
      '<label class="field rg-field"><span>Ulangi password *</span><input name="confirm_password" type="password" autocomplete="new-password" required></label></div></section>' +
      '<section data-step="1" hidden><h3>Data pribadi karyawan</h3><p class="rg-lead">Isi kolom bertanda *. Buka bagian lain untuk melengkapi data yang berlaku untuk Anda.</p>' + fieldGroups(personal) + '</section>' +
      '<section data-step="2" hidden><h3>Registrasi wajah</h3><p class="rg-lead">Posisikan satu wajah menghadap lurus ke kamera dengan pencahayaan cukup. Tombol ambil akan merekam tiga gambar secara berurutan.</p>' +
      '<video class="rg-video" autoplay muted playsinline aria-label="Pratinjau kamera" hidden></video>' +
      '<p class="rg-camera-status" role="status" aria-live="polite">Kamera belum aktif.</p><div class="rg-camera-actions">' +
      '<button class="btn outline" type="button" data-camera>Aktifkan kamera</button><button class="btn outline" type="button" data-capture disabled>Ambil 3 gambar</button></div>' +
      '<label class="rg-check"><input type="checkbox" name="consent" required><span>' + esc(schema.consentNotice.text) + '</span></label>' +
      '<p class="rg-lead">Akun dapat dipakai setelah pendaftaran disetujui.</p></section>' +
      '<div class="rg-actions"><button class="btn outline" type="button" data-back hidden>Kembali</button><button class="btn primary" type="submit" data-next>Lanjut</button></div></form>';
    const form = body.querySelector('form');
    const panels = Array.from(body.querySelectorAll('[data-step]'));
    const next = body.querySelector('[data-next]'), back = body.querySelector('[data-back]');
    const cameraButton = body.querySelector('[data-camera]'), capture = body.querySelector('[data-capture]');
    const video = body.querySelector('video'), cameraStatus = body.querySelector('.rg-camera-status');
    const errors = body.querySelector('[data-error]');
    let step = 0, stream = null, frames = [], cameraEpoch = 0, saving = false, capturing = false;
    get(form,'tenant_code').value = companyCode || el('company')?.value || '';

    function stopCameraStream() {
      cameraEpoch++;
      if (stream) stream.getTracks().forEach(track => track.stop());
      stream = null;
      video.srcObject = null;
      video.hidden = true;
      capture.disabled = true;
      cameraButton.disabled = saving;
      capturing = false;
    }

    function resetCapture() {
      frames = [];
      stopCameraStream();
      cameraStatus.textContent = 'Kamera belum aktif.';
      cameraButton.textContent = 'Aktifkan kamera';
    }

    function changeStep(destination) {
      step = destination;
      message(errors, '');
      panels.forEach((panel, i) => { panel.hidden = i !== step; });
      Array.from(body.querySelectorAll('.rg-steps li')).forEach((item, i) => {
        if (i === step) item.setAttribute('aria-current','step'); else item.removeAttribute('aria-current');
      });
      back.hidden = step === 0;
      next.textContent = step === 2 ? 'Kirim pendaftaran' : 'Lanjut';
      if (step !== 2) resetCapture();
      const heading = panels[step].querySelector('h3');
      heading.tabIndex = -1;
      heading.focus();
      body.scrollTop = 0;
    }

    function validatePanel() {
      const pwd = get(form,'password');
      pwd.setCustomValidity(/\d/.test(pwd.value) && /[a-z]/i.test(pwd.value) ? '' : 'Sertakan huruf dan angka pada password.');
      get(form,'confirm_password').setCustomValidity(get(form,'password').value === get(form,'confirm_password').value ? '' : 'Kedua password harus sama.');
      for (const control of panels[step].querySelectorAll('input,textarea,select')) {
        if (control.checkValidity()) continue;
        const details = control.closest('details'); if (details) details.open = true;
        control.reportValidity();
        return false;
      }
      return true;
    }

    cameraButton.onclick = async () => {
      if (saving || capturing) return;
      resetCapture();
      const epoch = cameraEpoch;
      cameraButton.disabled = true;
      cameraStatus.textContent = 'Membuka kamera…';
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Error('Buka aplikasi melalui HTTPS atau localhost untuk menggunakan kamera.');
        const candidate = await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640},height:{ideal:480}}, audio:false});
        if (!dialog.open || epoch !== cameraEpoch) { candidate.getTracks().forEach(track => track.stop()); return; }
        stream = candidate;
        video.srcObject = stream;
        video.hidden = false;
        await video.play();
        if (!dialog.open || epoch !== cameraEpoch) return;
        cameraStatus.textContent = 'Kamera siap. Hadapkan wajah ke kamera lalu tekan Ambil 3 gambar.';
        capture.disabled = false;
      } catch (e) {
        if (epoch !== cameraEpoch) return;
        stopCameraStream();
        cameraStatus.textContent = e.name === 'NotAllowedError' ? 'Izin kamera ditolak. Izinkan kamera di browser, lalu coba lagi.' : (e.message || 'Kamera tidak dapat dibuka.');
      } finally {
        if (dialog.open && !saving) cameraButton.disabled = false;
      }
    };

    capture.onclick = async () => {
      if (!stream || capturing || saving) return;
      capturing = true; capture.disabled = true; cameraButton.disabled = true;
      const epoch = cameraEpoch;
      const samples = [];
      try {
        for (let i = 0; i < 3; i++) {
          if (epoch !== cameraEpoch || !dialog.open) return;
          if (video.readyState < 2 || !video.videoWidth || video.paused) throw Error('Kamera belum siap. Aktifkan ulang kamera.');
          cameraStatus.textContent = 'Mengambil gambar ' + (i + 1) + ' dari 3…';
          samples.push(cameraFrameFrom(video));
          if (i < 2) await sleep(650);
        }
        frames = samples;
        stopCameraStream();
        cameraStatus.textContent = 'Tiga gambar siap dikirim untuk diperiksa.';
        cameraButton.textContent = 'Ambil ulang wajah';
        message(errors, '');
      } catch (e) {
        if (epoch !== cameraEpoch) return;
        resetCapture();
        message(errors, e.message, true);
      } finally {
        if (dialog.open && !saving) {capturing = false; cameraButton.disabled = false;}
      }
    };

    const onPageHide = () => { resetCapture(); };
    window.addEventListener('pagehide',onPageHide);
    dialog.addEventListener('close', () => {
      window.removeEventListener('pagehide',onPageHide);
      resetCapture(); form.reset();
    }, {once:true});
    back.onclick = () => { if (!saving) changeStep(step - 1); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || !validatePanel()) return;
      let fields;
      if (step === 0) {
        try { schema.normalize(Object.fromEntries(account.map(field => [field.key, get(form,field.key).value]))); }
        catch(e) { message(errors,e.message,true); return; }
      } else {
        try { fields = schema.normalize(Object.fromEntries(schema.fields.map(field => [field.key, get(form, field.key).value]))); }
        catch (e) { message(errors, e.message, true); return; }
      }
      if (step < 2) { changeStep(step + 1); return; }
      if (capturing || frames.length !== 3) { message(errors, 'Ambil tiga gambar wajah sebelum mengirim.', true); return; }
      saving = true; dialog.dataset.saving = 'true';
      next.disabled = true; back.disabled = true; cameraButton.disabled = true;
      next.textContent = 'Mengirim…'; dialog.querySelector('[data-close]').disabled = true;
      message(errors,'');
      try {
        const result = await api(publicApi,'POST',{
          tenant_code:get(form,'tenant_code').value.trim(), password:get(form,'password').value,
          fields, frames, consent:get(form,'consent').checked, notice_version:schema.consentNotice.version
        });
        const loginName = el('username');
        if (loginName) {
          loginName.value = result.username;
          loginName.dispatchEvent(new Event('input',{bubbles:true}));
        }
        if (el('company')) el('company').value = get(form,'tenant_code').value.trim();
        stopCameraStream(); frames = []; form.reset();
        body.innerHTML = '<div class="rg-receipt"><span class="chip warn">Menunggu persetujuan</span><h3>Pendaftaran diterima</h3>' +
          '<p>Simpan nama pengguna dan nomor referensi ini. Untuk melihat keputusan dan catatan pengelola, pilih Cek status pendaftaran di halaman login. Simpan nomor referensi untuk Anda sendiri.</p>' +
          '<dl class="rg-definitions"><div><dt>Nama pengguna</dt><dd>' + esc(result.username) + '</dd></div><div><dt>Nomor referensi pendaftaran</dt><dd>' +
          esc(result.reference) + '</dd></div></dl><button class="btn primary" type="button">Kembali ke login</button></div>';
        body.querySelector('button').onclick = () => dialog.close();
        body.querySelector('button').focus();
      } catch (e) {
        message(errors, e.message || 'Gagal mengirim. Periksa koneksi Anda.', true);
        errors.tabIndex = -1; errors.focus();
      } finally {
        saving = false; dialog.dataset.saving = 'false';
        dialog.querySelector('[data-close]').disabled = false;
        next.disabled = false; back.disabled = false; cameraButton.disabled = false;
        next.textContent = 'Kirim pendaftaran';
      }
    };
    changeStep(0);
  }

  function showRegistrationStatus(panel, status, reason) {
    const titles = {pending:'Pendaftaran sedang diperiksa', rejected:'Pendaftaran ditolak', approved:'Pendaftaran disetujui'};
    const title = document.createElement('strong');
    title.textContent = titles[status];
    const info = document.createElement('p');
    panel.replaceChildren(title);
    if (status === 'rejected') {
      const note = document.createElement('p');
      note.className = 'rg-review-note';
      note.textContent = reason ? 'Alasan dari pengelola: ' + reason : 'Alasan penolakan tidak tersedia. Hubungi HR untuk mengetahui data yang perlu diperbaiki.';
      panel.append(note);
      info.textContent = 'Pilih Daftar sebagai karyawan untuk mengirim pengajuan baru dengan data yang sudah dilengkapi.';
    } else if (status === 'pending') {
      info.textContent = 'Akun bisa dipakai setelah Master Admin atau Direktur menyetujui pendaftaran Anda.';
    } else {
      info.textContent = 'Silakan masuk dengan nama pengguna dan password yang Anda buat saat mendaftar.';
    }
    panel.append(info);
    panel.className = 'rg-registration-result rg-' + status;
    panel.hidden = false;
    panel.focus();
  }

  function openStatusLookup() {
    const {dialog, body} = newDialog('Cek status pendaftaran');
    body.innerHTML = '<form class="rg-form"><div class="rg-grid">' +
      '<label class="field rg-field"><span>Kode perusahaan</span><input name="tenant_code" autocomplete="organization" autocapitalize="characters" maxlength="24" required></label>' +
      '<label class="field rg-field"><span>Nomor referensi pendaftaran</span><input name="reference" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" required><small>Gunakan nomor berawalan GG- dari bukti pendaftaran Anda.</small></label></div>' +
      '<div class="rg-actions"><button type="submit" class="btn primary">Cek status</button></div>' +
      '<p data-status-error hidden role="alert" tabindex="-1"></p>' +
      '<section data-status-result hidden role="status" tabindex="-1"></section>' +
      '<button class="btn outline rg-start" type="button" data-register-again hidden>Daftar sebagai karyawan</button></form>';
    const form = body.querySelector('form');
    const company = get(form,'tenant_code'), reference = get(form,'reference');
    const lookupButton = form.querySelector('[type=submit]'), register = form.querySelector('[data-register-again]');
    const result = form.querySelector('[data-status-result]'), error = form.querySelector('[data-status-error]');
    company.value = el('company')?.value || '';
    let revision = 0;
    const clear = () => {
      revision++;
      register.hidden = true; result.hidden = true; result.replaceChildren();
      message(error,'');
    };
    form.addEventListener('input', clear);
    form.onsubmit = async event => {
      event.preventDefault();
      if (!form.reportValidity() || lookupButton.disabled) return;
      clear();
      const request = revision;
      lookupButton.disabled = true;
      try {
        const data = await api(publicApi + '/status','POST',{tenant_code:company.value.trim(),reference:reference.value.trim().toUpperCase()});
        if (!dialog.open || request !== revision) return;
        if (!['pending','rejected','approved'].includes(data.status)) throw Error('Status pendaftaran belum dapat ditampilkan.');
        register.hidden = data.status !== 'rejected';
        showRegistrationStatus(result,data.status,data.reason);
      } catch(e) {
        if (!dialog.open || request !== revision) return;
        message(error,e.message || 'Pemeriksaan status gagal. Silakan coba lagi.',true); error.focus();
      } finally { lookupButton.disabled = false; }
    };
    register.onclick = () => {
      const code = company.value.trim();
      dialog.close();
      openRegistration(code);
    };
    (company.value ? reference : company).focus();
  }

  function bindLogin() {
    const form = el('loginForm');
    if (!form || el('openRegistration')) return;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn outline rg-start';
    button.id = 'openRegistration'; button.textContent = 'Daftar sebagai karyawan';
    button.onclick = () => openRegistration();
    const lookup = document.createElement('button');
    lookup.type = 'button'; lookup.className = 'link-button rg-status-link';
    lookup.id = 'checkRegistrationStatus'; lookup.textContent = 'Cek status pendaftaran';
    lookup.onclick = openStatusLookup;
    const hint = form.querySelector('.login-hint');
    if (hint) { hint.before(button); hint.before(lookup); } else form.append(button,lookup);
    const submit = form.querySelector('[type=submit]');
    const panel = document.createElement('section');
    panel.setAttribute('role','status'); panel.tabIndex = -1; panel.hidden = true;
    if (submit) submit.before(panel); else form.append(panel);
    let revision = 0;
    const clear = () => { revision++; panel.hidden = true; panel.replaceChildren(); };
    form.addEventListener('input',clear);
    form.addEventListener('reset',clear);
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      clear();
      const request = revision;
      submit.disabled = true;
      try {
        await api('/api/login','POST',{company:el('company').value,username:el('username').value,password:el('password').value});
        el('password').value = '';
        const {user} = await api('/api/me');
        shellInit(user); toast('Selamat datang, '+user.display_name+'!');
      } catch(e) {
        if (request !== revision) return;
        if (e.code === 'REGISTRATION_REJECTED') showRegistrationStatus(panel,'rejected',e.reason);
        else if (e.code === 'REGISTRATION_PENDING') showRegistrationStatus(panel,'pending');
        else showErr(e);
      } finally { submit.disabled = false; }
    };
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/registration-ui.css?v=7.10.1';
    document.head.append(css);
  }

  function mountReview(anchor, catalog) {
    if (!canReview() || !anchor) return;
    const card = document.createElement('section');
    card.className = 'panel rg-queue';
    card.innerHTML = '<div class="panel-header"><div><div class="panel-title">Pendaftaran karyawan</div>' +
      '<div class="panel-sub">Periksa identitas dan wajah sebelum mengaktifkan akun.</div></div>' +
      '<button type="button" class="btn outline sm" aria-expanded="false">Lihat pengajuan</button></div>' +
      '<div class="rg-list" hidden></div>';
    anchor.before(card);
    const toggle = card.querySelector('button'), list = card.querySelector('.rg-list');
    let generation = 0;
    async function load() {
      const current = ++generation;
      list.textContent = 'Memuat pengajuan…';
      try {
        const {rows} = await api(reviewApi);
        if (!card.isConnected || current !== generation) return;
        list.replaceChildren();
        const refresh = document.createElement('button');
        refresh.className = 'link-button'; refresh.type = 'button'; refresh.textContent = 'Muat ulang';
        refresh.onclick = load; list.append(refresh);
        const title = document.createElement('p'); title.className = 'rg-queue-count';
        title.textContent = rows.length ? rows.length + ' pengajuan menunggu persetujuan' : 'Belum ada pengajuan menunggu persetujuan.';
        list.append(title);
        for (const item of rows) {
          const row = document.createElement('article'); row.className = 'rg-item';
          const text = document.createElement('div'), strong = document.createElement('strong'), small = document.createElement('small');
          strong.textContent = item.display_name;
          small.textContent = [item.employee_number, item.username, item.created_at && fmtTime(item.created_at)].filter(Boolean).join(' · ');
          text.append(strong, small);
          const review = document.createElement('button');
          review.type = 'button'; review.className = 'btn outline sm'; review.textContent = 'Periksa';
          review.setAttribute('aria-label','Periksa ' + item.display_name);
          review.onclick = () => openReview(item.id, catalog, renderEmployees);
          row.append(text, review); list.append(row);
        }
      } catch (e) { if (current === generation) list.textContent = e.message; }
    }
    toggle.onclick = () => {
      list.hidden = !list.hidden;
      toggle.setAttribute('aria-expanded',String(!list.hidden));
      toggle.textContent = list.hidden ? 'Lihat pengajuan' : 'Tutup daftar';
      if (list.hidden) generation++; else load();
    };
  }

  async function openReview(id, catalog, changed) {
    if (!canReview()) return;
    const {dialog, body} = newDialog('Periksa pendaftaran');
    body.textContent = 'Memuat data pendaftar…';
    let item;
    try { item = await api(reviewApi + '/' + encodeURIComponent(id)); }
    catch(e) { if (dialog.open) body.textContent = e.message; return; }
    if (!dialog.open) return;
    const form = document.createElement('form'); form.className = 'rg-form';
    const parent = {id:'', name:state.user.tenant_name || 'Perusahaan induk'};
    const assignmentFields = [
      selectMarkup('company_unit_id','Perusahaan penempatan',[parent,...(catalog.company_units || [])].filter(x => x.active == null || Number(x.active)),false),
      selectMarkup('shift_id','Shift',catalog.shifts,true),
      selectMarkup('location_id','Lokasi kerja',(catalog.locations || []).filter(x => x.active == null || Number(x.active)),true),
      selectMarkup('department_id','Divisi',catalog.departments),
      selectMarkup('position_id','Jabatan',catalog.positions),
      selectMarkup('leader_id','Leader penanggung jawab',catalog.leaders)
    ];
    form.innerHTML = '<section class="rg-review-heading"><div><h3>' + esc(item.display_name) + '</h3><p>' + esc(item.username) +
      '</p><span class="chip warn">Menunggu persetujuan</span></div></section>' +
      '<details class="rg-details" open><summary>Data yang diajukan</summary>' + detailsHtml(item.fields) + '</details>' + consentHtml(item.consent) +
      '<details class="rg-details" open><summary>Pemeriksaan wajah</summary><div class="rg-biometric">' +
      '<div data-photo></div><p>Cocokkan wajah dengan identitas karyawan yang sudah diverifikasi HR.</p></div></details>' +
      '<h3>Aktivasi sebagai karyawan</h3><div class="rg-grid"><label class="field rg-field"><span>Nomor induk karyawan terverifikasi *</span><input name="employee_number" maxlength="40" required value="' +
      esc(item.employee_number || '') + '"></label>' + assignmentFields.join('') + '</div>' +
      '<label class="rg-check"><input type="checkbox" name="break_enabled"><span>Aktifkan presensi istirahat untuk karyawan ini</span></label>' +
      '<label class="rg-check"><input type="checkbox" name="identity_verified" required><span>Saya sudah mencocokkan identitas dan wajah pendaftar dengan data karyawan.</span></label>' +
      '<p class="rg-message" hidden data-feedback role="alert"></p>' +
      '<div class="rg-actions"><button type="button" class="btn outline" data-start-reject>Tolak…</button><button class="btn primary" type="submit">Setujui &amp; aktifkan</button></div>' +
      '<section class="rg-reject" hidden><h3>Tolak pendaftaran ini?</h3><label class="field rg-field"><span>Alasan penolakan (opsional)</span><textarea name="reason" maxlength="250" rows="2"></textarea><small>Pendaftar dapat membaca alasan ini. Sebutkan data yang perlu dilengkapi jika pendaftar boleh mengajukan kembali.</small></label>' +
      '<div class="rg-actions"><button type="button" class="btn outline" data-cancel-reject>Batal</button><button type="button" class="btn danger" data-reject>Ya, tolak pendaftaran</button></div></section>';
    const photoHost = form.querySelector('[data-photo]');
    const validPreview = typeof item.face_preview === 'string' && /^data:image\/jpeg;base64,[a-z\d+/]+=*$/i.test(item.face_preview);
    const approval = form.querySelector('[type=submit]');
    let photoReady = false;
    approval.disabled = true;
    if (validPreview) {
      const img = new Image();
      img.className = 'rg-face-image';
      img.alt = 'Foto wajah yang diajukan untuk verifikasi identitas';
      img.onload = () => {
        if (!dialog.open) return;
        photoReady = img.naturalWidth > 0;
        approval.disabled = !photoReady;
      };
      img.onerror = () => {
        photoReady = false; approval.disabled = true;
        photoHost.textContent = 'Gambar gagal ditampilkan. Tutup lalu buka lagi pengajuan untuk memeriksa wajah.';
      };
      photoHost.append(img); img.src = item.face_preview;
    } else photoHost.textContent = 'Pratinjau wajah tidak tersedia. Periksa kembali pengajuan ini.';
    body.replaceChildren(form);
    const feedback = form.querySelector('[data-feedback]');
    const rejectPanel = form.querySelector('.rg-reject');
    const actionRow = form.querySelector('.rg-actions');
    form.querySelector('[data-start-reject]').onclick = () => {
      rejectPanel.hidden = false; actionRow.hidden = true;
      get(form,'reason').focus();
    };
    form.querySelector('[data-cancel-reject]').onclick = () => {
      rejectPanel.hidden = true; actionRow.hidden = false; form.querySelector('[data-start-reject]').focus();
    };
    async function save(action, payload) {
      if (dialog.dataset.saving === 'true') return;
      dialog.dataset.saving = 'true';
      const controls = Array.from(dialog.querySelectorAll('button'));
      const disabled = controls.map(button => button.disabled);
      controls.forEach(button => {button.disabled = true;});
      message(feedback,'');
      try {
        await api(reviewApi + '/' + encodeURIComponent(id) + '/' + action,'POST',payload);
      } catch(e) {
        if (!canReview()) { dialog.close(); return; }
        message(feedback,e.message,true);
        feedback.tabIndex = -1; feedback.focus();
        return;
      } finally {
        dialog.dataset.saving = 'false';
        controls.forEach((button,index) => { button.disabled = disabled[index]; });
      }
      dialog.close();
      toast(action === 'approve' ? 'Pendaftaran disetujui. Akun karyawan sudah aktif.' : 'Pendaftaran ditolak.');
      if (state.page === 'employees') { try { await changed(); } catch(e) { showErr(e); } }
    }
    form.onsubmit = event => {
      event.preventDefault();
      if (!photoReady || !rejectPanel.hidden || !form.reportValidity()) return;
      const body = {employee_number:get(form,'employee_number').value.trim(),identity_verified:true,
        break_enabled:get(form,'break_enabled').checked};
      for (const key of ['company_unit_id','shift_id','location_id','department_id','position_id','leader_id']) {
        const value = get(form,key).value;
        body[key] = value ? Number(value) : null;
      }
      save('approve',body);
    };
    form.querySelector('[data-reject]').onclick = () => save('reject',{reason:get(form,'reason').value.trim()});
  }

  function employeeDetail(row) {
    if (!canReview() || !row.registered_via_dpp) return '';
    return '<button type="button" class="btn outline" id="rgViewDpp">Lihat formulir pendaftaran</button>';
  }

  function bindEmployeeDetail(row) {
    const button = el('rgViewDpp');
    if (!button || !canReview()) return;
    button.onclick = async () => {
      const {dialog,body} = newDialog('Formulir pendaftaran karyawan');
      body.textContent = 'Memuat formulir…';
      try {
        const record = await api('/api/admin/users/' + encodeURIComponent(row.id) + '/registration');
        if (dialog.open) body.innerHTML = '<h3>' + esc(row.display_name) + '</h3>' + detailsHtml(record.fields) + consentHtml(record.consent);
      } catch(e) { if (dialog.open) body.textContent = e.message; }
    };
  }
  return {bindLogin,mountReview,employeeDetail,bindEmployeeDetail};
})();
registrationScreen.bindLogin();
