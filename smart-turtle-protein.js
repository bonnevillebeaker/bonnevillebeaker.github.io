/* Smart Turtle Protein Viewer
   Copyright (C) 2027 The Bonneville Beaker
   Released under the GNU General Public License v3.0, as the other Smart Turtle tools are.
   Structures are drawn with 3Dmol.js (Rego and Koes, 2015), BSD licensed. */
(() => {
'use strict';
const $ = id => document.getElementById(id);

/* AlphaFold's own confidence bands, so a model reads the same here as on their site */
const PLDDT = [[90, '#0053d6', 'Very high, over 90'],
               [70, '#65cbf3', 'Confident, 70 to 90'],
               [50, '#ffdb13', 'Low, 50 to 70'],
               [0,  '#ff7d45', 'Very low, under 50']];
const SS = { h: '#c2410c', s: '#1f62c4', c: '#8a9a9b' };
const CHAIN = ['#1c6872', '#c2410c', '#1f62c4', '#75c84e', '#a44ac4', '#e08a1e', '#2dabba', '#963c32'];
const FORMATS = { pdb: 'pdb', ent: 'pdb', cif: 'cif', mmcif: 'cif', sdf: 'sdf', mol2: 'mol2', xyz: 'xyz', gro: 'gro', pqr: 'pqr' };

let viewer = null, model = null, spinning = false, bands = [], name = 'structure';
let held = null;   // what is loaded, so a setup file can carry it: {kind:'file'|'pdb'|'af', format, text, id}
const chainColour = new Map();

const say = t => { $('status').textContent = t; };
const fail = (box, t) => { const el = $(box); el.textContent = t || ''; el.hidden = !t; };
const ready = () => { for (const b of ['spin', 'reset', 'savePng', 'saveKit']) $(b).disabled = !model; };
const plain = s => String(s == null ? '' : s).replace(/[^\w .-]/g, '').slice(0, 60).trim() || 'structure';

/* ---- tabs, exactly as the other tools switch them ---- */
const TABS = [['loadTab', 'loadForm'], ['showTab', 'showForm'], ['regTab', 'regForm']];
for (const [tab, form] of TABS) {
  $(tab).addEventListener('click', () => {
    for (const [t, f] of TABS) { $(t).classList.toggle('active', t === tab); $(f).hidden = f !== form; }
  });
}

/* ---- drawing ---- */
function start() {
  if (viewer) return viewer;
  if (typeof $3Dmol === 'undefined') { say('The 3D library did not load, so nothing can be drawn. Check the connection and reload the page.'); fail('loadError', 'The 3D library (3Dmol.js) did not load, so a file cannot be shown.'); return null; }
  try { viewer = $3Dmol.createViewer($('gl'), { backgroundColor: '#f7fafa' }); }
  catch (e) { say('This browser could not start the 3D view.'); return null; }
  new ResizeObserver(() => { try { viewer.resize(); } catch (e) {} }).observe($('gl'));
  return viewer;
}

const plddtOf = a => { for (const [cut, hex] of PLDDT) if (a.b >= cut) return hex; return PLDDT[3][1]; };
const chainOf = a => {
  if (!chainColour.has(a.chain)) chainColour.set(a.chain, CHAIN[chainColour.size % CHAIN.length]);
  return chainColour.get(a.chain);
};

function scheme() {
  const how = $('color').value;
  if (how === 'plddt') return { colorfunc: plddtOf };
  if (how === 'chain') return { colorfunc: chainOf };
  if (how === 'ss') return { colorfunc: a => SS[a.ss] || SS.c };
  if (how === 'one') return { color: '#1c6872' };
  return { color: 'spectrum' };
}

function draw() {
  if (!viewer || !model) return;
  const style = $('style').value, paint = scheme();
  viewer.setStyle({}, {});
  if (style === 'cartoon' || style === 'cartoonstick') viewer.setStyle({}, { cartoon: Object.assign({ arrows: true }, paint) });
  if (style === 'trace') viewer.setStyle({}, { cartoon: Object.assign({ style: 'trace', thickness: 0.6 }, paint) });
  if (style === 'stick') viewer.setStyle({}, { stick: Object.assign({ radius: 0.18 }, paint) });
  if (style === 'sphere') viewer.setStyle({}, { sphere: Object.assign({ scale: 0.32 }, paint) });
  if (style === 'cartoonstick') viewer.addStyle({ not: { atom: ['N', 'C', 'O'] } }, { stick: { radius: 0.14, colorscheme: 'default' } });
  for (const b of bands) {
    const sel = { resi: b.lo + '-' + b.hi };
    if (style === 'stick') viewer.addStyle(sel, { stick: { radius: 0.18, color: b.colour } });
    else if (style === 'sphere') viewer.addStyle(sel, { sphere: { scale: 0.32, color: b.colour } });
    else viewer.addStyle(sel, { cartoon: { color: b.colour, arrows: true } });
  }
  viewer.render();
  legend();
}

function legend() {
  const box = $('legend');
  box.replaceChildren();
  const add = (colour, text) => {
    const row = document.createElement('span'), dot = document.createElement('i');
    dot.style.background = colour;
    row.append(dot, document.createTextNode(text));
    box.append(row);
  };
  const how = $('color').value;
  if (bands.length) bands.forEach(b => add(b.colour, b.name + ' (' + b.lo + ' to ' + b.hi + ')'));
  else if (how === 'plddt') PLDDT.forEach(p => add(p[1], p[2]));
  else if (how === 'ss') { add(SS.h, 'Helix'); add(SS.s, 'Sheet'); add(SS.c, 'Loop'); }
  else if (how === 'chain') [...chainColour].forEach(([c, colour]) => add(colour, 'Chain ' + c));
}

/* ---- what the file turned out to hold ---- */
function report(atoms) {
  const chains = new Map(), residues = new Set();
  let sum = 0, counted = 0, lo = Infinity, hi = -Infinity, hetatm = 0;
  for (const a of atoms) {
    residues.add(a.chain + ':' + a.resi);
    chains.set(a.chain, (chains.get(a.chain) || 0) + 1);
    if (a.hetflag) hetatm++;
    if (a.atom === 'CA') {
      counted++; sum += a.b;
      if (a.resi < lo) lo = a.resi;
      if (a.resi > hi) hi = a.resi;
    }
  }
  const lines = ['Name        ' + name,
                 'Atoms       ' + atoms.length + (hetatm ? '  (' + hetatm + ' not part of the chain)' : ''),
                 'Residues    ' + residues.size,
                 'Chains      ' + chains.size + '  (' + [...chains.keys()].join(', ') + ')'];
  if (counted) {
    lines.push('Numbering   ' + lo + ' to ' + hi);
    const mean = sum / counted;
    lines.push('Mean pLDDT  ' + mean.toFixed(1) + '  (or mean B-factor, whichever the file holds)');
    const band = PLDDT.find(p => mean >= p[0]);
    if (band) lines.push('            read as AlphaFold confidence, that is ' + band[2].toLowerCase());
  }
  $('output').textContent = lines.join('\n');
  $('viewTitle').textContent = name;
}

/* ---- loading ---- */
function load(text, format, label, where) {
  const v = start();
  if (!v) return;
  try {
    v.removeAllModels();
    bands = []; chainColour.clear();
    $('bandList').replaceChildren();
    $('readout').hidden = true;
    let atoms = [];
    for (const how of (format === 'cif' ? ['cif', 'mmcif', 'pdb'] : [format])) {
      try {
        v.removeAllModels();
        model = v.addModel(text, how);
        atoms = model.selectedAtoms({});
      } catch (e) { atoms = []; console.error(how, e); }
      if (atoms.length) { format = how; break; }
    }
    if (!atoms.length) {
      const first = text.split('\n').find(l => l.trim()) || '';
      fail('loadError', 'That file was read but held no atoms. Its first line is: ' + first.slice(0, 80));
      model = null; ready(); return;
    }
    name = label;
    held = where || { kind: 'file', format, text };
    v.setClickable({}, true, a => {
      const extra = a.b === undefined ? '' : ', pLDDT or B-factor ' + a.b.toFixed(1);
      $('readout').textContent = a.resn + ' ' + a.resi + ', chain ' + a.chain + extra;
      $('readout').hidden = false;
    });
    draw();
    v.zoomTo();
    v.render();
    report(atoms);
    $('empty').hidden = true;
    fail('loadError', '');
    afterLoad();
    say('Drag to turn it, scroll to zoom, click a residue to read it off.');
  } catch (e) {
    fail('loadError', 'That file could not be read as a structure: ' + (e && e.message ? e.message : e));
    console.error(e);
  }
  ready();
}

function openFile(f) {
  if (!f) return;
  if (!viewer && !start()) return;                   // no 3D library, no point reading the file
  if (f.size > 60e6) { fail('loadError', 'That file is larger than 60 MB.'); return; }
  if (/\.(zip|gz|bcif)$/i.test(f.name)) {
    fail('loadError', 'That is a ' + f.name.split('.').pop().toUpperCase() + '. AlphaFold Server downloads a zip: unzip it first and upload one of the .cif files inside.');
    return;
  }
  say('Reading ' + f.name);
  const reader = new FileReader();
  reader.onload = () => { const fmt = FORMATS[(f.name.split('.').pop() || '').toLowerCase()] || 'pdb';
    load(reader.result, fmt, f.name.replace(/\.[^.]*$/, ''), { kind: 'file', format: fmt, text: reader.result }); };
  reader.onerror = () => fail('loadError', 'That file could not be read.');
  reader.readAsText(f);
}

$('file').addEventListener('change', e => { openFile(e.target.files[0]); e.target.value = ''; });
$('emptyPick').addEventListener('click', () => $('file').click());

addEventListener('dragover', e => {
  if (![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault(); document.body.classList.add('over');
});
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('over'); });
addEventListener('drop', e => {
  const f = e.dataTransfer.files[0];
  if (!f) return;
  e.preventDefault(); document.body.classList.remove('over');
  openFile(f);
});

$('fetchBtn').addEventListener('click', async () => {
  const q = $('idBox').value.trim();
  if (!q) return;
  const isPdb = /^[0-9a-z]{4}$/i.test(q);
  const url = isPdb ? 'https://files.rcsb.org/download/' + q.toUpperCase() + '.pdb'
                    : 'https://alphafold.ebi.ac.uk/files/AF-' + q.toUpperCase() + '-F1-model_v4.cif';
  fail('loadError', '');
  say('Fetching ' + q.toUpperCase());
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(r.status);
    load(await r.text(), isPdb ? 'pdb' : 'cif', q.toUpperCase(), { kind: isPdb ? 'pdb' : 'af', id: q.toUpperCase() });
  } catch (e) {
    fail('loadError', 'Could not fetch ' + q.toUpperCase() + '. Check the ID, or download the file and upload it above.');
    say('Load a structure to turn it, colour it and read off residues.');
    console.error(e);
  }
});
$('idBox').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('fetchBtn').click(); } });

for (const id of ['style', 'color']) $(id).addEventListener('change', draw);

$('spin').addEventListener('click', () => {
  if (!viewer) return;
  spinning = !spinning;
  $('spin').classList.toggle('active', spinning);
  viewer.spin(spinning ? 'y' : false);
});
$('reset').addEventListener('click', () => { if (viewer) { viewer.zoomTo(); viewer.render(); } });
$('savePng').addEventListener('click', () => {
  if (!viewer || !model) return;
  try {
    const a = document.createElement('a');
    a.href = viewer.pngURI();
    a.download = name + '.png';
    document.body.append(a); a.click(); a.remove();
    say('Saved ' + name + '.png');
  } catch (e) { say('This browser would not save the picture.'); }
});

/* ---- regions ---- */
$('applyReg').addEventListener('click', () => {
  bands = [];
  const bad = [];
  const lines = $('regions').value.split('\n');
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const m = /^\s*(.+?)\s+(\d+)\s*(?:-|to|–)\s*(\d+)\s*(#[0-9a-f]{6}|[a-z]+)?\s*$/i.exec(line);
    if (!m) { bad.push(i + 1); return; }
    const lo = +m[2], hi = +m[3];
    let colour = m[4];
    if (!colour) {                                   // a colour of its own, not one already typed on another line
      const taken = new Set(bands.map(x => x.colour.toLowerCase()));
      colour = CHAIN.find(c => !taken.has(c)) || CHAIN[bands.length % CHAIN.length];
    }
    bands.push({ name: m[1], lo: Math.min(lo, hi), hi: Math.max(lo, hi), colour });
  });
  fail('regError', bad.length ? 'Line ' + bad.join(', ') + ' did not read as a region. Try: RING 15-60 #c2410c' : '');
  const list = $('bandList');
  list.replaceChildren();
  for (const b of bands) {
    const row = document.createElement('div'); row.className = 'band';
    const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = b.colour;
    const nm = document.createElement('div'); nm.className = 'nm';
    const strong = document.createElement('b'); strong.textContent = b.name;
    const span = document.createElement('span'); span.textContent = 'residues ' + b.lo + ' to ' + b.hi + ', ' + b.colour;
    nm.append(strong, span);
    row.append(sw, nm);
    list.append(row);
  }
  draw();
});
$('clearReg').addEventListener('click', () => {
  bands = []; $('regions').value = ''; $('bandList').replaceChildren(); fail('regError', ''); draw();
});

/* ---- setup files: everything needed to show this structure again, in one file ----
   Saved here, opened here, or handed to this page by a page that embeds it. */
const KINDS = ['file', 'pdb', 'af'];

function kitNow() {
  const kit = { beakerViewer: 1, name: plain(name), style: $('style').value, color: $('color').value,
                regions: $('regions').value, spin: spinning };
  try { const v = viewer && viewer.getView(); if (Array.isArray(v)) kit.view = v.map(Number); } catch (e) {}
  if (held && held.kind === 'file') kit.source = { kind: 'file', format: held.format, text: held.text };
  else if (held && held.id) kit.source = { kind: held.kind, id: held.id };
  return kit;
}

$('saveKit').addEventListener('click', () => {
  if (!model) return;
  try {
    const file = plain(name) + '-setup.json';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(kitNow(), null, 1)], { type: 'application/json' }));
    a.download = file;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    say('Saved ' + file + '. Open it here again, or add it to a page in the headline editor.');
  } catch (e) { say('This browser would not save the setup file.'); }
});

/* a setup can come from anywhere, so nothing in it is trusted: every field is checked and coerced */
function applyKit(raw) {
  const kit = raw && typeof raw === 'object' ? raw : {};
  const pick = (id, v) => { if (v && [...$(id).options].some(o => o.value === v)) $(id).value = String(v); };
  pick('style', kit.style); pick('color', kit.color);
  $('regions').value = typeof kit.regions === 'string' ? kit.regions.slice(0, 4000) : '';
  const after = () => {
    if ($('regions').value.trim()) $('applyReg').click();
    const v = kit.view;
    if (viewer && Array.isArray(v) && v.length >= 9 && v.every(n => typeof n === 'number' && isFinite(n))) {
      try { viewer.setView(v.map(Number)); viewer.render(); } catch (e) {}
    }
    if (kit.spin === true && model && !spinning) $('spin').click();
  };
  const s = kit.source && typeof kit.source === 'object' ? kit.source : null;
  if (!s || !KINDS.includes(s.kind)) { fail('loadError', 'That setup file names no structure.'); return; }
  if (s.kind === 'file') {
    if (typeof s.text !== 'string' || !s.text.trim()) { fail('loadError', 'That setup file holds no structure.'); return; }
    const fmt = Object.values(FORMATS).includes(s.format) ? s.format : 'pdb';
    load(s.text, fmt, plain(kit.name), { kind: 'file', format: fmt, text: s.text });
    setTimeout(after, 0);
  } else {
    if (typeof s.id !== 'string' || !/^[0-9a-z]{4,12}$/i.test(s.id.trim())) { fail('loadError', 'That setup file names no usable ID.'); return; }
    $('idBox').value = s.id.trim().toUpperCase();
    $('fetchBtn').click();
    const wait = setInterval(() => { if (model) { clearInterval(wait); after(); } }, 200);
    setTimeout(() => clearInterval(wait), 20000);
  }
}

function openKitFile(f) {
  if (!f) return;
  if (f.size > 80e6) { fail('loadError', 'That setup file is larger than 80 MB.'); return; }
  const reader = new FileReader();
  reader.onload = () => {
    let kit;
    try { kit = JSON.parse(reader.result); } catch (e) { fail('loadError', 'That file is not a setup file this viewer can read.'); return; }
    if (!kit || kit.beakerViewer !== 1) { fail('loadError', 'That file is not a Smart Turtle viewer setup.'); return; }
    applyKit(kit);
  };
  reader.onerror = () => fail('loadError', 'That setup file could not be read.');
  reader.readAsText(f);
}
$('kitFile').addEventListener('change', e => { openKitFile(e.target.files[0]); e.target.value = ''; });

/* a page that embeds this viewer hands it a setup once the viewer says it is up */
addEventListener('message', e => {
  /* only the page this viewer sits inside may send one, and only a setup: every field is checked in applyKit.
     The origin is not pinned, because a sandboxed frame reports 'null' and a local preview reports 'file://'. */
  if (parent === window || e.source !== parent) return;
  const msg = e.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.beakerStill === 1) {
    /* the page is about to be printed and wants a picture of the structure as it stands */
    let png = '';
    try { if (viewer && model) { viewer.render(); png = viewer.pngURI(); } } catch (x) {}
    try { parent.postMessage({ beakerStill: 1, png }, e.origin && e.origin !== 'null' ? e.origin : '*'); } catch (x) {}
    return;
  }
  if (msg.beakerViewer !== 1) return;
  applyKit(msg);
});

/* ---- presets from the address, so a page can embed one structure ----
   Smart_Turtle_Protein.html?view=1&pdb=1K4R
   Smart_Turtle_Protein.html?view=1&af=P04626&color=plddt&regions=RING:15-60:c2410c
   view=1 shows the 3D window on its own, without the bench. */
function fromUrl() {
  /* a page that inlines this tool has no address to put settings in, so it sets them on
     window.SMART_TURTLE_EMBED instead. The address still works as before. */
  const set = (typeof window.SMART_TURTLE_EMBED === 'object' && window.SMART_TURTLE_EMBED) || null;
  const q = set ? { get: k => (set[k] == null ? null : String(set[k])) } : new URLSearchParams(location.search);
  if (q.get('view') === '1') document.body.classList.add('view');
  const style = q.get('style'), colour = q.get('color');
  if (style && [...$('style').options].some(o => o.value === style)) $('style').value = style;
  if (colour && [...$('color').options].some(o => o.value === colour)) $('color').value = colour;
  const regions = q.get('regions');
  if (regions) {
    $('regions').value = regions.split(';').filter(Boolean).map(part => {
      const [name, range, colour] = part.split(':');
      return [name, range, colour ? (colour.startsWith('#') ? colour : '#' + colour) : ''].filter(Boolean).join(' ');
    }).join('\n');
  }
  const pdb = q.get('pdb'), af = q.get('af');
  if (pdb || af) {
    $('idBox').value = pdb || af;
    $('fetchBtn').click();
  }
  if (q.get('spin') === '1') setTimeout(() => { if (model && !spinning) $('spin').click(); }, 1500);
}

/* regions typed in the address are painted as soon as a structure arrives */
const afterLoad = () => { if ($('regions').value.trim() && !bands.length) $('applyReg').click(); };

start();
ready();
try { fromUrl(); } catch (e) { console.error(e); }
/* tell a page that embeds this viewer that it may send its setup now */
try { if (parent !== window) parent.postMessage({ beakerViewerReady: 1 }, '*'); } catch (e) {}
})();
