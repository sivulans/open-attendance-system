'use strict';
/* Open Attendance v7.7.3 — mobile dashboard shortcut; no server/API changes. */
(function(){
 const menu=document.getElementById('menuToggle');
 if(!menu||document.getElementById('ggDashboardShortcut'))return;
 const shortcut=document.createElement('button');
 shortcut.type='button';
 shortcut.id='ggDashboardShortcut';
 shortcut.className='gg-dashboard-shortcut mobile-only';
 shortcut.setAttribute('aria-label','Kembali ke Dashboard');
 shortcut.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg><span>Dashboard</span>';
 menu.insertAdjacentElement('afterend',shortcut);
 shortcut.addEventListener('click',function(){
  const target=document.querySelector('#nav [data-page="overview"]')||document.querySelector('#nav [data-page="home"]');
  if(target)target.click();
 });
})();
