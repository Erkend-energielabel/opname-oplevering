/* Koppeling naar Firebase: biedt dezelfde functies als binnen claude.ai (db, downloads, assets), zodat de app los kan draaien. */
(function(){
  window.DLB_STANDALONE = true;
  document.addEventListener('DOMContentLoaded', function(){ document.body.classList.add('standalone'); });
  var cfg = window.FIREBASE_CONFIG || {};
  var ready = (async function(){
    if (!window.firebase || !cfg.projectId || cfg.projectId === 'VUL_IN') throw new Error('Firebase is nog niet ingesteld (firebase-config.js).');
    firebase.initializeApp(cfg);
    await firebase.auth().signInAnonymously();
    return { fs: firebase.firestore(), st: firebase.storage ? firebase.storage() : null };
  })();
  ready.catch(function(e){ console.error(e); setTimeout(function(){ try{ var m=document.getElementById('msg'); if(m){ m.textContent='⚠ Geen verbinding met de opslag: '+(e.message||e); m.classList.add('hint'); } }catch(_){} }, 1500); });
  var clean = function(d){ return JSON.parse(JSON.stringify(d === undefined ? null : d)); };
  var err = function(e){ var c = (e && e.code) || ''; if (/permission-denied/.test(c)) c = 'permission_denied'; return { code: c || 'upstream_error', message: (e && e.message) || String(e) }; };
  // Schrijven of lezen mag nooit eindeloos blijven hangen: na een halve minuut een duidelijke fout.
  var run = function(f, ms, schrijf){ if (schrijf && navigator.onLine === false) return Promise.reject({ code: 'offline', message: 'Geen internet' });
    var t; return Promise.race([f(), new Promise(function(_, no){ t = setTimeout(function(){ no({ code: 'geen_reactie', message: 'De opslag reageert niet' }); }, ms); })]).finally(function(){ clearTimeout(t); }); };
  // Per collectie één doorlopende verbinding: daarna komen alleen wijzigingen binnen, in plaats van steeds alles opnieuw te lezen (scheelt de daglimiet).
  var LIVE = { adreslijsten: 1, formulieren: 1, vragenlijsten: 1, gebruikers: 1, bestanden: 1 }, live = {}, subs = {};
  function liveVan(fs, n){ if (live[n]) return live[n]; var L = live[n] = { docs: null }; subs[n] = subs[n] || [];
    L.eerste = new Promise(function(ok, no){ fs.collection(n).onSnapshot({ includeMetadataChanges: true }, function(s){
      if (!L.docs && s.metadata.fromCache) return; var was = L.docs, nieuw = !was || s.docChanges().length > 0; L.docs = s.docs; ok(); if (nieuw) subs[n].forEach(function(x){ x.ok({ docs: s.docs.map(function(d){ return { id: d.id, exists: d.exists, data: function(){ return d.data(); } }; }) }); });
    }, function(e){ if (live[n] === L) live[n] = null; no(e); subs[n].forEach(function(x){ if (x.fout) x.fout(err(e)); }); }); }); L.eerste.catch(function(){}); return L; }
  function makeDb(fs){
    var snapOf = function(d){ return { id: d.id, exists: d.exists, data: function(){ return d.data(); } }; };
    var docApi = function(path){ var r = fs.doc(path); return {
      get: async function(){ try{ return snapOf(await run(function(){ return r.get(); }, 15000)); }catch(e){ throw err(e); } },
      set: async function(d){ try{ await run(function(){ return r.set(clean(d)); }, 30000, true); }catch(e){ throw err(e); } },
      update: async function(d){ try{ await run(function(){ return r.update(clean(d)); }, 30000, true); }catch(e){ if (e && e.code === 'not-found') { try{ await run(function(){ return r.set(clean(d), { merge: true }); }, 30000, true); return; }catch(e2){ throw err(e2); } } throw err(e); } },
      delete: async function(){ try{ await run(function(){ return r.delete(); }, 30000, true); }catch(e){ throw err(e); } }
    }; };
    var coll = function(name){ var q = fs.collection(name), sort = null, max = 0, waar = false; var c = {
      orderBy: function(f, dir){ q = q.orderBy(f, dir || 'asc'); sort = [f, dir === 'desc' ? -1 : 1]; return c; },
      limit: function(n){ if (n <= 10000) q = q.limit(n); max = n; return c; },
      where: function(f, op, v){ q = q.where(f, op, v); waar = true; return c; },
      doc: function(id){ return docApi(name + '/' + id); },
      get: async function(){ try{ if (LIVE[name] && !waar) { var L = liveVan(fs, name); await run(function(){ return L.eerste; }, 15000); var ds = L.docs.map(snapOf);
          if (sort) ds = ds.map(function(d){ return [d.data()[sort[0]], d]; }).filter(function(x){ return x[0] !== undefined; }).sort(function(a, b){ return (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) * sort[1]; }).map(function(x){ return x[1]; });
          return { docs: max ? ds.slice(0, max) : ds }; }
        var s = await run(function(){ return q.get(); }, 30000); return { docs: s.docs.map(snapOf) }; }catch(e){ throw err(e); } },
      onSnapshot: function(ok, fout){ if (LIVE[name] && !waar) { var x = { ok: ok, fout: fout }; liveVan(fs, name); subs[name].push(x); return function(){ subs[name] = subs[name].filter(function(y){ return y !== x; }); }; } return q.onSnapshot(function(s){ ok({ docs: s.docs.map(snapOf) }); }, function(e){ if (fout) fout(err(e)); }); }
    }; return c; };
    return { doc: docApi, collection: coll };
  }
  // Downloaden met de juiste bestandsnaam (bijv. "Straat 12 - Opname.pdf"). Op telefoons via het deelmenu, zodat de naam ook daar klopt.
  var downloads = { save: async function(o){ var naam = o.filename || 'bestand', f = o.data;
    try{ f = new File([o.data], naam, { type: (o.data && o.data.type) || 'application/octet-stream' }); }catch(_){}
    if (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) && navigator.canShare && f instanceof File) { try{ if (navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: naam }); return true; } }catch(e){ if (e && e.name === 'AbortError') throw { code: 'cancelled', message: 'Geannuleerd' }; } }
    var u = URL.createObjectURL(f); var a = document.createElement('a'); a.href = u; a.download = naam; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(u); }, 60000); return true; } };
  function makeAssets(st){ if (!st) return null; return {
    upload: async function(blob, o){ var type = (o && o.type) || blob.type || 'application/octet-stream'; var path = 'bestanden/' + Date.now() + '-' + Math.random().toString(36).slice(2) + '-' + String(blob.name || 'bestand').replace(/[^\w.\-]+/g, '_');
      try{ var ref = st.ref(path); await ref.put(blob, { contentType: type }); var url = await ref.getDownloadURL(); return { id: path, url: url, sizeBytes: blob.size, contentType: type }; }catch(e){ throw err(e); } },
    delete: async function(id){ try{ await st.ref(id).delete(); return { deleted: true }; }catch(e){ if (e && e.code === 'storage/object-not-found') return { deleted: false }; throw err(e); } },
    list: async function(){ return { assets: [], usage: {} }; }
  }; }
  // Bestanden via de Cloudflare-Worker (gratis opslag), als cfg.workerUrl is ingevuld; anders Firebase Storage.
  function makeWorkerAssets(base){ var tok = async function(){ await ready; return firebase.auth().currentUser.getIdToken(); };
    var fout = async function(r){ var c = 'upstream_error'; try{ c = (await r.json()).code || c; }catch(_){} throw { code: c, message: 'Bestand: ' + c }; };
    return {
      upload: async function(blob, o){ var type = (o && o.type) || blob.type || 'application/octet-stream';
        var r = await fetch(base + '/upload?name=' + encodeURIComponent(blob.name || 'bestand'), { method: 'PUT', headers: { Authorization: 'Bearer ' + await tok(), 'Content-Type': type }, body: blob });
        if (!r.ok) return fout(r); return r.json(); },
      delete: async function(id){ var r = await fetch(base + '/f/' + encodeURIComponent(id), { method: 'DELETE', headers: { Authorization: 'Bearer ' + await tok() } });
        if (!r.ok) return fout(r); return { deleted: true }; },
      list: async function(){ return { assets: [], usage: {} }; }
    }; }
  window.claude = { use: async function(name){
    try{
      if (name === 'downloads') return downloads;
      if (name === 'user') return { isOwner: function(){ return true; } }; // alleen gebruikt om de allereerste beheerder aan te maken
      var r = await ready;
      if (name === 'db') return makeDb(r.fs);
      if (name === 'assets') return cfg.workerUrl ? makeWorkerAssets(cfg.workerUrl) : makeAssets(r.st);
      return null; // sample, mcp, permissions: niet beschikbaar buiten claude.ai
    }catch(e){ return null; }
  } };
})();
