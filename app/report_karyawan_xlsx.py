#!/usr/bin/env python3
"""Generate Open Attendance employee roster/attendance XLSX from JSON on stdin.
Python standard library only. Does not access database, files or network.
Input is plain in-memory JSON; output is XLSX binary on stdout.
"""
import io
import json
import re
import sys
import zipfile
from xml.sax.saxutils import escape

XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

def clean(value):
    s = str(value if value is not None else '')
    # Strip invalid XML control chars; keep newline and tab for wrapped addresses.
    return ''.join(c for c in s if ord(c) >= 32 or c in ('\n', '\t', '\r'))[:32000]

def xml(value):
    return escape(clean(value), {'"':'&quot;', "'":'&apos;'})

def column_name(n):
    value = ''
    while n:
        n, rem = divmod(n-1, 26)
        value = chr(65+rem) + value
    return value

def row_height(row, wrap_indices):
    lines = 1
    for i in wrap_indices:
        if i < len(row):
            val = clean(row[i])
            lines = max(lines, sum(max(1, (len(line)+37)//38) for line in val.split('\n')))
    return max(27, min(360, 16 * lines + 9))

def make_workbook(data):
    headers = data['headers']
    rows = data['rows']
    if not headers or len(headers) > 70 or len(rows)>2000:
        raise ValueError('Invalid report dimensions')
    for row in rows:
        if len(row)!=len(headers):
            raise ValueError('Report row width mismatch')
    end_col = column_name(len(headers))
    last_row = len(rows)+5
    widths = []
    wrap = set()
    for i, header in enumerate(headers):
        h=str(header).lower()
        if 'alamat' in h:
            width=36;wrap.add(i)
        elif 'riwayat' in h or 'terakhir' in h and 'jabatan' in h:
            width=32;wrap.add(i)
        elif 'nama' in h or 'perusahaan' in h:
            width=26
        elif 'status' in h or 'pendidikan' in h or 'leader' in h or 'jabatan' in h:
            width=21
        elif 'kontrak' in h or 'tanggal' in h or 'lahir' in h:
            width=17
        else:
            width=17
        widths.append(min(36,width))
    numeric=set(data.get('numeric_cols',[]))
    # Styles: 0 regular, 1 header, 2 wrapped body, 3 numeric body, 4 title.
    lines=[XML_DECL,
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<sheetViews><sheetView workbookViewId="0"><pane xSplit="3" ySplit="5" topLeftCell="D6" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>',
      '<sheetFormatPr defaultRowHeight="19"/>',
      '<cols>'+''.join(f'<col min="{i+1}" max="{i+1}" width="{w}" customWidth="1"/>' for i,w in enumerate(widths))+'</cols>',
      '<sheetData>']
    def inline_cell(col, r, text, style):
        return f'<c r="{column_name(col)}{r}" s="{style}" t="inlineStr"><is><t xml:space="preserve">{xml(text)}</t></is></c>'
    lines.append('<row r="1" ht="32" customHeight="1">'+inline_cell(1,1,'Open Attendance — MASTER KARYAWAN & REKAP PRESENSI',4)+'</row>')
    lines.append('<row r="2" ht="24" customHeight="1">'+inline_cell(1,2,'Perusahaan: '+data.get('scope','Semua Perusahaan'),0)+'</row>')
    lines.append('<row r="3" ht="24" customHeight="1">'+inline_cell(1,3,'Periode rekap: '+data.get('period','')+' | 1 baris per karyawan',0)+'</row>')
    lines.append('<row r="4" ht="22" customHeight="1">'+inline_cell(1,4,'DATA HR RAHASIA — HANYA UNTUK MASTER ADMIN. Simpan dan bagikan secara terbatas.',0)+'</row>')
    lines.append('<row r="5" ht="33" customHeight="1">'+''.join(inline_cell(i+1,5,h,1) for i,h in enumerate(headers))+'</row>')
    for offset, record in enumerate(rows):
        r=offset+6
        height=row_height(record,wrap)
        cells=[]
        for i, val in enumerate(record):
            column=i+1
            if i in numeric:
                n=int(val) if val not in (None,'') else 0
                cells.append(f'<c r="{column_name(column)}{r}" s="3"><v>{n}</v></c>')
            else:
                cells.append(inline_cell(column,r,val,2 if i in wrap else 0))
        lines.append(f'<row r="{r}" ht="{height}" customHeight="1">'+''.join(cells)+'</row>')
    lines.append('</sheetData>')
    for rownum in (1,2,3,4):
        lines.append(f'<mergeCells count="1"><mergeCell ref="A{rownum}:{end_col}{rownum}"/></mergeCells>') if False else None
    lines.append(f'<autoFilter ref="A5:{end_col}{max(5,last_row)}"/>')
    lines.append('<pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.25" footer="0.25"/>')
    lines.append('</worksheet>')
    worksheet=''.join(lines).encode('utf-8')
    styles= (XML_DECL+'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      '<fonts count="3"><font><sz val="10"/><name val="Aptos"/></font>'
      '<font><b/><sz val="10"/><color rgb="FF132B3D"/><name val="Aptos"/></font>'
      '<font><b/><sz val="16"/><color rgb="FF173149"/><name val="Aptos Display"/></font></fonts>'
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFB45F"/><bgColor indexed="64"/></patternFill></fill></fills>'
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="hair"><color rgb="FFD8E5ED"/></bottom><diagonal/></border></borders>'
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"><alignment vertical="top"/></xf>'
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0"><alignment wrapText="1" vertical="center"/></xf>'
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"><alignment wrapText="1" vertical="top"/></xf>'
      '<xf numFmtId="1" fontId="0" fillId="0" borderId="1" xfId="0"><alignment horizontal="center" vertical="top"/></xf>'
      '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0"><alignment vertical="center"/></xf>'
      '</cellXfs></styleSheet>').encode('utf-8')
    rels=(XML_DECL+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
          '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
          '</Relationships>').encode('utf-8')
    with io.BytesIO() as bio:
        with zipfile.ZipFile(bio,'w',zipfile.ZIP_DEFLATED,compresslevel=7) as z:
            z.writestr('[Content_Types].xml',XML_DECL+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>')
            z.writestr('_rels/.rels',XML_DECL+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
            z.writestr('xl/workbook.xml',XML_DECL+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data Karyawan Lengkap" sheetId="1" r:id="rId1"/></sheets></workbook>')
            z.writestr('xl/_rels/workbook.xml.rels',rels)
            z.writestr('xl/styles.xml',styles)
            z.writestr('xl/worksheets/sheet1.xml',worksheet)
        return bio.getvalue()

if __name__ == '__main__':
    try:
        incoming = json.loads(sys.stdin.buffer.read().decode('utf-8'))
        sys.stdout.buffer.write(make_workbook(incoming))
    except Exception as exc:
        print('XLSX report error: '+str(exc),file=sys.stderr)
        raise SystemExit(1)
