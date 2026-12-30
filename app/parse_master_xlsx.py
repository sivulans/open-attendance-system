# Open Attendance XLSX master importer - standard library, no external dependency.
# Does NOT emit names or identification numbers into logs. Read-only XLSX parser.
import sys, json, zipfile, xml.etree.ElementTree as ET, hashlib, re
from collections import Counter
NS='{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'

def parse(data):
    z=zipfile.ZipFile(__import__('io').BytesIO(data))
    names=z.namelist()
    if len(data)>10_000_000 or len(names)>500: raise ValueError('Ukuran atau struktur XLSX melewati batas impor')
    for name in names:
        info=z.getinfo(name)
        if info.file_size > 60_000_000: raise ValueError('XLSX mengandung bagian terlalu besar')
    strings=[]
    if 'xl/sharedStrings.xml' in names:
        root=ET.fromstring(z.read('xl/sharedStrings.xml'))
        strings=[''.join((t.text or '') for t in si.iter(NS+'t')) for si in root.iter(NS+'si')]
    def rows(idx):
        filename='xl/worksheets/sheet%d.xml'%idx
        if filename not in names: return []
        res=[]
        with z.open(filename) as fp:
            for ev,e in ET.iterparse(fp,events=('end',)):
                if e.tag!=NS+'row': continue
                vals={}
                for cell in e.findall(NS+'c'):
                    ref=cell.get('r',''); col=re.match(r'[A-Z]+',ref)
                    if not col: continue
                    v=cell.find(NS+'v')
                    if v is None:
                        inline=cell.find(NS+'is')
                        value=''.join(t.text or '' for t in inline.iter(NS+'t')) if inline is not None else ''
                    elif cell.get('t')=='s':
                        ix=int(v.text or '0');value=strings[ix] if ix<len(strings) else ''
                    else:value=v.text or ''
                    vals[col.group(0)]=str(value).strip()
                if vals:res.append((int(e.get('r','0')),vals))
                e.clear()
        return res
    main=rows(1);left=rows(2)
    h=next((r for i,r in main if i==3),{})
    if h.get('B','').lower()!='id karyawan' or h.get('C','').lower()!='nama karyawan' or h.get('G','').lower()!='divisi':
        raise ValueError('Header master tidak sesuai format Master Data Karyawan 2026, baris 3')
    left_ids={r.get('B','').strip() for i,r in left if i>3 and r.get('B','').strip()}
    left_names={r.get('C','').strip().casefold() for i,r in left if i>3 and r.get('C','').strip()}
    result=[];warnings=[];seen=set()
    for ix,r in main:
        if ix<=3:continue
        name=r.get('C','').strip();sid=r.get('B','').strip();other=r.get('D','').strip()
        if not name or not sid:continue
        if not sid.isdigit() or not 15<=len(sid)<=17:
            warnings.append({'excel_row':ix,'type':'invalid_id','message':'ID karyawan tidak sesuai format umum, periksa HR'});continue
        if sid in seen:
            warnings.append({'excel_row':ix,'type':'duplicate_id','message':'ID ganda di master, dilewati'});continue
        seen.add(sid)
        if other and other!=sid: warnings.append({'excel_row':ix,'type':'mismatch_id','message':'Kolom B dan D berbeda, harus diverifikasi HR'})
        departed=sid in left_ids
        uncertain=(not departed and name.casefold() in left_names)
        if uncertain: warnings.append({'excel_row':ix,'type':'possible_departure','message':'Nama cocok dengan sheet karyawan keluar tetapi ID berbeda; perlu verifikasi'})
        digest=hashlib.sha256(sid.encode('utf-8')).hexdigest()
        result.append({
            'excel_row':ix,'display_name':name[:100],
            'employee_number':'GG-'+digest[:10].upper(), 'username':'gg'+digest[:12],
            'department':r.get('G','').strip()[:80].upper(),
            'position':r.get('F','').strip()[:80].upper(),
            'depo':r.get('J','').strip()[:80].upper(),
            'employment_type':r.get('K','').strip()[:30].upper(),
            'departed':departed,'review_required':uncertain or (other and other!=sid),
            'source_id_masked':('*'*max(0,len(sid)-4))+sid[-4:]
        })
    if not result:raise ValueError('Tidak ditemukan data master karyawan')
    return {'source_sheet':'Data Karyawan All','total':len(result),
      'departments':dict(Counter(x['department'] for x in result if x['department'])),
      'depos':dict(Counter(x['depo'] for x in result if x['depo'])),
      'excluded_departed':sum(x['departed'] for x in result),
      'review_required':sum(bool(x['review_required']) for x in result),
      'warnings':warnings,'rows':result}

if __name__=='__main__':
    try:
        raw=sys.stdin.buffer.read(10_000_001)
        print(json.dumps(parse(raw),ensure_ascii=False,separators=(',',':')))
    except Exception as exc:
        sys.stderr.write(str(exc)[:250]+'\n');sys.exit(1)
