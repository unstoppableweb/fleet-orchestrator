"""Render scan data as report.json, report.md and report.html. Categories come from the config file."""
import json
import os
from pathlib import Path

import safeio

HERE = Path(__file__).absolute().parent


def load_config(path=None):
    """Load config.example.json, then replace its keys with the keys of the user's file.

    The user's file is PATH, else $DISK_USAGE_CONFIG, else config.json next to this script.
    """
    with open(HERE / 'config.example.json', encoding='utf-8') as f:
        config = json.load(f)
    explicit = path or os.environ.get('DISK_USAGE_CONFIG')
    if explicit and not os.path.exists(explicit):
        raise SystemExit(f'disk-usage: config file not found: {explicit}')
    path = explicit or HERE / 'config.json'
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            user = json.load(f)
        for key, value in user.items():
            if isinstance(value, dict) and isinstance(config.get(key), dict):
                config[key].update(value)
            else:
                config[key] = value
    for rule in config['categories']:
        if not isinstance(rule.get('name'), str) or not (rule.get('parts') or rule.get('paths')):
            raise ValueError('Each category needs a name and a "parts" or "paths" list.')
    return config


CONFIG = load_config()


def category(path):
    """Return the name of the first matching category rule. Rules use paths only."""
    parts = Path(path).parts
    for rule in CONFIG['categories']:
        if any(name in parts for name in rule.get('parts', [])):
            return rule['name']
        for prefix in rule.get('paths', []):
            prefix = os.path.expanduser(prefix)
            if prefix.endswith('*'):
                if path.startswith(prefix[:-1]):
                    return rule['name']
            elif path == prefix or path.startswith(prefix.rstrip('/') + '/'):
                return rule['name']
    return CONFIG.get('other_category', 'other')


def hotspots(rows, top):
    """Keep directories without one child that owns more than 80% of bytes."""
    size = {r['path']: r['allocated_bytes'] for r in rows}
    biggest_child = {}
    for row in rows:
        parent = os.path.dirname(row['path'])
        if parent in size:
            biggest_child[parent] = max(biggest_child.get(parent, 0), row['allocated_bytes'])
    return sorted((r for r in rows if biggest_child.get(r['path'], 0) <= .8 * r['allocated_bytes']),
                  key=lambda r: r['allocated_bytes'], reverse=True)[:top]


def human(n):
    for unit in ('B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'):
        if abs(n) < 1024 or unit == 'PiB':
            return f'{n:,.1f} {unit}'
        n /= 1024


def code(value):
    # JSON quoting preserves newlines and undecodable filename bytes in Markdown.
    return '`' + json.dumps(value, ensure_ascii=True).replace('`', '\\u0060').replace('|', '\\u007c') + '`'


def markdown(data):
    t = data['totals']
    lines = ['# Disk usage report', '', f"Scan ID: {data['scan_id']}",
             f"Schema version: {data['schema_version']}", f"Start: {data['started_at']}",
             f"Finish: {data['finished_at']}", f"Duration: {data['duration_seconds']} seconds", '',
             f"Status: {'PARTIAL. Totals are lower bounds.' if t['partial'] else 'Complete within the selected scope.'}",
             f"Observed entries: {t['entries']}",
             f"Allocated bytes: {t['allocated_bytes']} ({human(t['allocated_bytes'])})",
             f"Apparent bytes: {t['apparent_bytes']} ({human(t['apparent_bytes'])})", '',
             '## Roots', '', '| Root | Status | Allocated bytes | Apparent bytes |', '| --- | --- | ---: | ---: |']
    for r in data['roots']:
        lines.append(f"| {code(r['path'])} | {r['status']} | {r['allocated_bytes']} | {r['apparent_bytes']} |")
    lines += ['', '## Volume capacity', '', 'Each row describes a root volume. Do not add these rows.', '',
              '| Root | Capacity bytes | Used bytes | Free bytes | Available bytes |', '| --- | ---: | ---: | ---: | ---: |']
    for v in data['volumes']:
        lines.append(f"| {code(v['root'])} | {v['capacity_bytes']} | {v['used_bytes']} | {v['free_bytes']} | {v['available_bytes']} |")
    for title, rows in [('Categories', sorted(data['categories'], key=lambda r: r['allocated_bytes'], reverse=True)),
                        ('Largest directories (inclusive)', sorted((r for r in data['entries'] if r['kind'] == 'directory'), key=lambda r: r['allocated_bytes'], reverse=True)[:10]),
                        ('Largest files', sorted((r for r in data['entries'] if r['kind'] == 'file'), key=lambda r: r['allocated_bytes'], reverse=True)[:10])]:
        lines += ['', '## ' + title, '', '| Path or category | Allocated bytes | Apparent bytes |', '| --- | ---: | ---: |']
        for r in rows:
            lines.append(f"| {code(r.get('path', r.get('name')))} | {r['allocated_bytes']} | {r['apparent_bytes']} |")
    lines += ['', '## Errors and limits', '', f"Errors: {len(data['errors'])}. Full error data is in report.json.",
              f"Stop reason: {data['stop_reason'] or 'none'}.", f"Skipped boundaries: {code(data['skipped'])}.",
              f"Options: {code(data['options'])}."]
    for e in data['errors'][:10]:
        lines.append(f"- {code(e['path'])}: {e['operation']}, errno {e['errno']}.")
    lines += ['', '## Accounting', ''] + ['- ' + v for v in data['accounting'].values()]
    lines += ['', '## Limitations', ''] + ['- ' + v for v in data['limitations']]
    lines += ['', '## Provenance', '', f"Command: {code(data['provenance']['command'])}", '',
              'Utility hashes and the Python version are in report.json.',
              'This report and report.html use the same report.json scan data.', '']
    return '\n'.join(lines)


TEMPLATE = r'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>Disk Atlas · Local usage report</title>
<style>
:root{color-scheme:dark;--bg:#0b1220;--panel:#131f32;--line:#2b3b53;--muted:#a9b9d0;--ink:#edf4ff;--cyan:#58dbd0;--gold:#ffce76}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,sans-serif}main{max-width:1440px;margin:auto;padding:40px 32px}header{display:flex;justify-content:space-between;align-items:start;gap:24px}h1{font-size:42px;line-height:1.1;letter-spacing:-1.7px;margin:12px 0}h2{font-size:21px;margin:0 0 16px}h3{font-size:15px}p{margin:8px 0}.eyebrow{color:var(--cyan);font-size:12px;letter-spacing:2px;font-weight:700}.muted,small{color:var(--muted)}a{color:var(--cyan)}nav{display:flex;gap:16px;flex-wrap:wrap;margin-top:18px}section,.panel{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:24px;margin-top:24px}.badge{border:1px solid var(--cyan);border-radius:30px;padding:8px 14px;color:var(--cyan);white-space:nowrap}.warning{color:var(--gold);border-color:#826638;background:#302a20}.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:24px}.stat{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:22px}.stat strong{display:block;font-size:27px;margin:9px 0}.stat small{display:block;overflow-wrap:anywhere}.columns{display:grid;grid-template-columns:1.2fr 1fr;gap:24px}.columns section{min-width:0}.path{font-family:ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}.meter{background:#253852;height:13px;border-radius:10px;overflow:hidden;margin:12px 0}.meter span{display:block;height:100%;background:var(--cyan);border-radius:10px}.volume{border-bottom:1px solid var(--line);padding:0 0 16px;margin-bottom:16px}.volume:last-child{border:0;margin:0}.barlabel{display:flex;justify-content:space-between;gap:16px}.category{margin:18px 0}.category .meter{height:8px;margin:8px 0}.controls{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:18px}label{font-size:12px;color:var(--muted);display:flex;flex-direction:column;gap:5px}input,select{font:inherit;max-width:100%;background:var(--bg);color:var(--ink);border:1px solid #536782;padding:9px 12px;border-radius:8px}input{width:300px}.tablewrap{overflow:auto}table{border-collapse:collapse;width:100%;font-size:13px}th{text-align:left;color:var(--muted);white-space:nowrap}td,th{border-bottom:1px solid var(--line);padding:12px 10px;vertical-align:top}td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}button{background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0;text-decoration:underline;text-underline-offset:4px}tr:hover{background:#1b2d45}.tag{font-size:10px;text-transform:uppercase;letter-spacing:1px;color:var(--cyan)}details{margin-top:16px}summary{cursor:pointer;color:var(--cyan)}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}li{margin:6px 0}footer{font-size:12px;color:var(--muted);margin:24px 0}.empty{color:var(--muted);padding:20px 0}.exact{color:var(--muted);font-size:10px;display:block}.root{padding:12px 0;border-bottom:1px solid var(--line)}:focus-visible{outline:3px solid var(--gold);outline-offset:3px}
@media(max-width:850px){main{padding:24px 16px}.columns{display:block}.stats{grid-template-columns:repeat(2,1fr)}header{display:block}.badge{display:inline-block;margin-top:16px}h1{font-size:34px}section{padding:18px}.controls label{width:100%}input,select{width:100%}table{min-width:760px}td:first-child,th:first-child{min-width:280px}}@media print{body{background:white;color:black}section,.stat{background:white;border-color:#aaa}nav,.controls{display:none}}
</style></head><body><main>
<header><div><div class="eyebrow">FILESYSTEM / LOCAL OBSERVATION</div><h1>Disk Atlas</h1><p class="muted">One scan. Human and agent reports. Exact bytes.</p><p id="stamp" class="muted"></p><nav><a href="#breakdown">Breakdown</a><a href="#explore">Explore paths</a><a href="#scope">Scope &amp; evidence</a></nav></div><div id="status" class="badge"></div></header>
<div class="stats" id="stats"></div>
<div class="columns" id="breakdown"><section><h2>Volume capacity</h2><p class="muted">Volume usage includes data outside this scan. Repeated roots can share a volume.</p><div id="volumes"></div></section><section><h2>Usage by category</h2><p class="muted">Exclusive path rules. Each observed inode contributes once.</p><div id="categories"></div></section></div>
<section id="explore"><h2>Largest directories &amp; files</h2><p class="muted" id="display-limit"></p><div class="controls"><label>Filter paths<input id="search" type="search" placeholder="Type a path or category"></label><label>Entry type<select id="kind"><option value="all">All entries</option><option value="directory">Directories</option><option value="file">Files</option></select></label><label>Root<select id="root"><option value="all">All roots</option></select></label><label>Sort by<select id="sort"><option value="allocated_bytes">Allocated bytes</option><option value="apparent_bytes">Apparent bytes</option><option value="path">Path</option></select></label></div><p id="matches" class="muted" aria-live="polite"></p><p class="muted">On a small screen, scroll the table horizontally.</p><div class="tablewrap"><table><thead><tr><th><button data-sort="path">Path ↕</button></th><th>Type / scope</th><th class="num"><button data-sort="allocated_bytes">Allocated ↕</button></th><th class="num"><button data-sort="apparent_bytes">Apparent ↕</button></th></tr></thead><tbody id="rows"></tbody></table></div></section>
<section><h2>Directory hotspots</h2><p class="muted">These directories have no child directory above 80% of their allocated bytes. Do not add these inclusive totals.</p><div id="hotspots"></div></section>
<section id="scope"><h2>Scope &amp; evidence</h2><div id="roots"></div><h3>Errors and skipped boundaries</h3><p id="errors-summary"></p><div id="errors"></div><details><summary>Scan options and provenance</summary><pre id="provenance"></pre></details><h3>Byte accounting</h3><ul id="accounting"></ul><h3>Limits of this observation</h3><ul id="limitations"></ul></section>
<footer id="footer"></footer></main>
<script id="scan-data" type="application/json">__DATA__</script>
<script>
'use strict';
const D=JSON.parse(document.getElementById('scan-data').textContent), $=id=>document.getElementById(id);
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function bytes(n){if(!n)return '0 B';let u=['B','KiB','MiB','GiB','TiB','PiB'],i=Math.min(Math.floor(Math.log(n)/Math.log(1024)),5);return (n/1024**i).toLocaleString(undefined,{maximumFractionDigits:1})+' '+u[i]}
function meter(percent){let e=el('div',undefined,'meter'),s=el('span');s.style.width=Math.max(0,Math.min(100,percent))+'%';e.append(s);return e}
function amount(n){let e=el('td',bytes(n),'num');e.append(el('span',n.toLocaleString()+' bytes','exact'));return e}
$('stamp').textContent=D.started_at+' → '+D.finished_at+' · '+D.duration_seconds+' seconds';
$('status').textContent=D.totals.partial?'PARTIAL · LOWER BOUNDS':'COMPLETE · SELECTED SCOPE';if(D.totals.partial)$('status').classList.add('warning');
for(let [label,value,note] of [['Allocated in scan',bytes(D.totals.allocated_bytes),D.totals.allocated_bytes.toLocaleString()+' bytes'],['Apparent in scan',bytes(D.totals.apparent_bytes),D.totals.apparent_bytes.toLocaleString()+' bytes'],['Observed entries',D.totals.entries.toLocaleString(),'One process · no file contents'],['Roots / errors',D.roots.length+' / '+D.errors.length,D.stop_reason?'Stopped: '+D.stop_reason:'Finished within selected limits']]){let s=el('div',undefined,'stat');s.append(el('span',label,'muted'),el('strong',value),el('small',note));$('stats').append(s)}
for(let v of D.volumes){let e=el('div',undefined,'volume');e.append(el('p',v.root,'path'),meter(v.capacity_bytes?100*v.used_bytes/v.capacity_bytes:0),el('p',bytes(v.used_bytes)+' used / '+bytes(v.capacity_bytes)+' capacity'),el('p',bytes(v.free_bytes)+' free · '+bytes(v.available_bytes)+' available','muted'));let details=el('details');details.append(el('summary','Exact volume bytes'),el('pre',JSON.stringify(v,null,2)));e.append(details);$('volumes').append(e)}
if(!D.volumes.length)$('volumes').append(el('p','No volume metadata is available.','empty'));
for(let c of [...D.categories].sort((a,b)=>b.allocated_bytes-a.allocated_bytes)){let e=el('div',undefined,'category'),label=el('div',undefined,'barlabel');label.append(el('span',c.name),el('strong',bytes(c.allocated_bytes)));e.append(label,meter(D.totals.allocated_bytes?100*c.allocated_bytes/D.totals.allocated_bytes:0));$('categories').append(e)}
for(let r of D.roots){let o=el('option',r.path);o.value=r.path;$('root').append(o);let e=el('div',undefined,'root');e.append(el('p',r.path,'path'),el('p',r.status.toUpperCase()+' · '+bytes(r.allocated_bytes)+' allocated · '+bytes(r.apparent_bytes)+' apparent','muted'));$('roots').append(e)}
const dirs=D.entries.filter(r=>r.kind==='directory'&&r.depth<=D.options.report_depth),files=D.entries.filter(r=>r.kind==='file');
// Choose candidates independently by both byte measures. Sparse files stay visible.
const candidates=new Map();for(let list of [dirs,files])for(let key of ['allocated_bytes','apparent_bytes'])for(let r of [...list].sort((a,b)=>b[key]-a[key]).slice(0,D.options.top))candidates.set(r.path,r);
const shown=[...candidates.values()];let direction=-1;
$('display-limit').textContent='Up to '+D.options.top+' directories and files per byte measure. Directory display depth: '+D.options.report_depth+'. Full observed metadata is in report.json. Directory totals include descendants.';
function render(){let query=$('search').value.toLowerCase(),kind=$('kind').value,root=$('root').value,key=$('sort').value;let rows=shown.filter(r=>(kind==='all'||r.kind===kind)&&(root==='all'||r.path===root||r.path.startsWith(root.replace(/\/$/,'')+'/'))&&(r.path+' '+r.category).toLowerCase().includes(query));rows.sort((a,b)=>direction*(key==='path'?a.path.localeCompare(b.path):a[key]-b[key]));$('rows').replaceChildren();$('matches').textContent=rows.length+' matching entries / '+shown.length+' display candidates';for(let r of rows){let tr=el('tr'),p=el('td');p.append(el('div',r.path,'path'),el('small',r.category));tr.append(p,el('td',r.kind+(r.partial?' · PARTIAL':'')+(r.duplicate_inode?' · counted elsewhere':''),'tag'),amount(r.allocated_bytes),amount(r.apparent_bytes));$('rows').append(tr)}if(!rows.length){let tr=el('tr'),td=el('td','No matching entries.','empty');td.colSpan=4;tr.append(td);$('rows').append(tr)}}
for(let id of ['search','kind','root','sort'])$(id).addEventListener('input',()=>{direction=$('sort').value==='path'?1:-1;render()});
for(let b of document.querySelectorAll('[data-sort]'))b.addEventListener('click',()=>{direction=$('sort').value===b.dataset.sort?-direction:(b.dataset.sort==='path'?1:-1);$('sort').value=b.dataset.sort;render()});render();
for(let r of D.hotspots){let e=el('div',undefined,'root');e.append(el('p',r.path,'path'),el('span',bytes(r.allocated_bytes)+(r.partial?' · PARTIAL':''),'muted'));$('hotspots').append(e)}
if(!D.hotspots.length)$('hotspots').append(el('p','No directory hotspots in the observed scope.','empty'));
$('errors-summary').textContent=D.errors.length+' errors · skipped boundaries: '+JSON.stringify(D.skipped)+' · stop reason: '+(D.stop_reason||'none');
for(let e of D.errors.slice(0,100))$('errors').append(el('p',e.path+' · '+e.operation+' · errno '+e.errno,'path'));
if(D.errors.length>100)$('errors').append(el('p','The first 100 errors appear here. Full errors are in report.json.'));
$('provenance').textContent=JSON.stringify({schema_version:D.schema_version,scan_id:D.scan_id,options:D.options,provenance:D.provenance},null,2);
for(let v of Object.values(D.accounting))$('accounting').append(el('li',v));for(let v of D.limitations)$('limitations').append(el('li',v));
$('footer').textContent='Scan '+D.scan_id+' · Schema '+D.schema_version+' · report.html + report.md + report.json · All data stays in this file. No network requests.';
</script></body></html>'''


def write_reports(data, out_fd):
    """Write report.json, report.md and report.html as new private files in the folder of out_fd (a descriptor)."""
    data['hotspots'] = hotspots([r for r in data['entries'] if r['kind'] == 'directory'], data['options']['top'])
    candidates = {}
    directories = [r for r in data['entries'] if r['kind'] == 'directory' and r['depth'] <= data['options']['report_depth']]
    files = [r for r in data['entries'] if r['kind'] == 'file']
    for rows in (directories, files):
        for measure in ('allocated_bytes', 'apparent_bytes'):
            for row in sorted(rows, key=lambda r: r[measure], reverse=True)[:data['options']['top']]:
                candidates[row['path']] = row
    data['display_scope'] = dict(observed_entries=len(data['entries']), html_candidates=len(candidates),
                                note='HTML contains display candidates. JSON contains all observed entries.')
    view = dict(data, entries=list(candidates.values()))
    payload = json.dumps(view, ensure_ascii=True, separators=(',', ':'))
    # The HTML parser recognizes script terminators even inside JSON strings.
    safe = payload.replace('&', '\\u0026').replace('<', '\\u003c').replace('>', '\\u003e')
    for name, text in [('report.json', json.dumps(data, ensure_ascii=True, indent=2) + '\n'),
                       ('report.md', markdown(data)), ('report.html', TEMPLATE.replace('__DATA__', safe))]:
        # New private files only, relative to the folder descriptor: no overwrite, no link followed.
        with safeio.create_file(out_fd, name) as f:
            f.write(text)
