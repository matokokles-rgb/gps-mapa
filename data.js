// Baliky oblasti: ulozenie v telefone (IndexedDB) a citanie po castiach.
"use strict";

const Store = (() => {
  const MAGIC = "GPSBALIK1\n";
  const CELL_LIMIT = 90;            // kolko rozbalenych stvorcov drzat v pamati
  let opening = null;
  let packs = [];
  const memory = new Map();         // "id|cast" -> Promise s udajmi

  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open("gpsbalik", 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          db.createObjectStore("packs", { keyPath: "id" });
          db.createObjectStore("chunks");
          db.createObjectStore("cache");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => { opening = null; reject(request.error); };
      });
    }
    return opening;
  }

  async function run(store, mode, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(store, mode);
      const request = work(transaction.objectStore(store));
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error("zápis sa prerušil"));
    });
  }

  async function loadPacks() {
    packs = await run("packs", "readonly", (s) => s.getAll());
    packs.sort((a, b) => b.imported - a.imported);       // novsi ma prednost
    return packs;
  }

  const chunkRange = (id) => IDBKeyRange.bound([id, ""], [id, "￿"]);

  async function removePack(id) {
    await run("packs", "readwrite", (s) => s.delete(id));
    await run("chunks", "readwrite", (s) => s.delete(chunkRange(id)));
    [...memory.keys()].filter((key) => key.startsWith(id + "|")).forEach((key) => memory.delete(key));
    await loadPacks();
  }

  async function importPack(file, progress) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("iPhone je príliš starý na tento formát. Treba iOS 16.4 alebo novší.");
    }
    const start = new Uint8Array(await file.slice(0, 14).arrayBuffer());
    if (start.length < 14 || new TextDecoder().decode(start.slice(0, 10)) !== MAGIC) {
      throw new Error("toto nie je balík z appky v PC (.gpsbalik)");
    }
    const length = new DataView(start.buffer).getUint32(10, true);
    const header = JSON.parse(await file.slice(14, 14 + length).text());
    if (header.format !== 1) throw new Error("balík je z inej verzie appky");
    const body = 14 + length;
    const entries = Object.entries(header.chunks);
    const end = Math.max(...entries.map(([, [offset, size]]) => offset + size));
    if (file.size < body + end) throw new Error("súbor nie je celý, prenes ho do telefónu znova");

    const id = "p" + Date.now();
    try {
      for (let i = 0; i < entries.length; i += 25) {
        const group = entries.slice(i, i + 25);
        // najprv precitat zo suboru, potom naraz zapisat: transakcia nesmie cakat na subor
        const buffers = await Promise.all(group.map(([, [offset, size]]) =>
          file.slice(body + offset, body + offset + size).arrayBuffer()));
        await run("chunks", "readwrite", (s) => {
          group.forEach(([name], n) => s.put(buffers[n], [id, name]));
        });
        progress(Math.round(100 * Math.min(entries.length, i + 25) / entries.length));
      }
      const names = {};
      entries.forEach(([name]) => { names[name] = 1; });
      const pack = { ...header, chunks: names, id, size: file.size, imported: Date.now() };
      const same = packs.filter((p) => p.name === pack.name && String(p.bbox) === String(pack.bbox));
      await run("packs", "readwrite", (s) => s.put(pack));      // az ked su vsetky casti ulozene
      for (const old of same) await removePack(old.id);
      await loadPacks();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      return pack;
    } catch (error) {
      await run("chunks", "readwrite", (s) => s.delete(chunkRange(id))).catch(() => {});
      if (error && error.name === "QuotaExceededError") {
        throw new Error("v telefóne nie je dosť miesta");
      }
      throw error;
    }
  }

  async function unpack(id, name) {
    const buffer = await run("chunks", "readonly", (s) => s.get([id, name]));
    if (!buffer) throw new Error("v balíku chýba časť, pridaj ho znova");
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).json();
  }

  function read(id, name, convert) {
    const key = `${id}|${name}`;
    let found = memory.get(key);
    if (found) {
      memory.delete(key);           // naposledy pouzite na koniec
      memory.set(key, found);
      return found;
    }
    found = unpack(id, name).then(convert || ((value) => value));
    memory.set(key, found);
    found.catch(() => memory.delete(key));
    const cells = [...memory.keys()].filter((k) => k.includes("|c/"));
    cells.slice(0, Math.max(0, cells.length - CELL_LIMIT)).forEach((k) => memory.delete(k));
    return found;
  }

  /* ---------- stvorce ---------- */
  function decodeLine(numbers) {
    const line = new Array(numbers.length / 2);
    let y = 0;
    let x = 0;
    for (let i = 0; i < line.length; i++) {
      y += numbers[2 * i];
      x += numbers[2 * i + 1];
      line[i] = [y / 1e5, x / 1e5];
    }
    return line;
  }

  const KINDS = { n: "node", w: "way", r: "relation" };

  function convertCell(records) {
    return records.map(([kind, number, shape, size, tags, lines]) => {
      const decoded = lines.map(decodeLine);
      let south = 90;
      let north = -90;
      let west = 180;
      let east = -180;
      decoded.forEach((line) => line.forEach(([lat, lon]) => {
        if (lat < south) south = lat;
        if (lat > north) north = lat;
        if (lon < west) west = lon;
        if (lon > east) east = lon;
      }));
      return { kind: KINDS[kind], number, shape, size, tags, lines: decoded,
        box: [south, west, north, east] };
    });
  }

  const contains = (pack, lat, lon) => lat >= pack.bbox[0] && lat <= pack.bbox[2]
    && lon >= pack.bbox[1] && lon <= pack.bbox[3];

  /* Balik, ktory ma bod; pri viacerych ten, kde je bod najdalej od okraja. */
  function packAt(lat, lon) {
    const depth = (p) => Math.min(lat - p.bbox[0], p.bbox[2] - lat,
      (lon - p.bbox[1]) * 0.7, (p.bbox[3] - lon) * 0.7);
    return packs.filter((p) => contains(p, lat, lon))
      .sort((a, b) => depth(b) - depth(a))[0] || null;
  }

  async function cell(pack, row, column) {
    const name = `c/${row}_${column}`;
    if (!pack.chunks[name]) return [];
    return read(pack.id, name, convertCell);
  }

  const cellOf = (pack, lat, lon) =>
    [Math.floor(lat / pack.cell[0]), Math.floor(lon / pack.cell[1])];

  const part = (pack, name) => read(pack.id, name);

  /* ---------- odpovede z internetu ---------- */
  const KEEP = 30 * 24 * 3600 * 1000;

  /* Ulozena odpoved, inak ju stiahne. Bez signalu posluzi aj starsia ulozena. */
  async function cached(key, fetcher) {
    const saved = await run("cache", "readonly", (s) => s.get(key)).catch(() => null);
    if (saved && Date.now() - saved.time < KEEP) return saved.data;
    try {
      const data = await fetcher();
      await run("cache", "readwrite", (s) => s.put({ time: Date.now(), data }, key)).catch(() => {});
      return data;
    } catch (error) {
      if (saved) return saved.data;
      throw error;
    }
  }

  /* Priame citanie a zapis do pamate; chyba pamate appku nezastavi. */
  async function saved(key) {
    const entry = await run("cache", "readonly", (s) => s.get(key)).catch(() => null);
    return entry ? entry.data : null;
  }

  async function save(key, data) {
    await run("cache", "readwrite", (s) => s.put({ time: Date.now(), data }, key)).catch(() => {});
  }

  /* Z odpovedi, ktorych kluc zacina na prefix, necha iba `keep` najnovsich. */
  async function trim(prefix, keep) {
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
    const list = [];
    await run("cache", "readonly", (s) => {
      s.openCursor(range).onsuccess = (event) => {
        const at = event.target.result;
        if (!at) return;
        list.push([at.value.time, at.primaryKey]);
        at.continue();
      };
    }).catch(() => {});
    const old = list.sort((a, b) => b[0] - a[0]).slice(keep);
    if (old.length) await run("cache", "readwrite", (s) => { old.forEach(([, key]) => s.delete(key)); }).catch(() => {});
  }

  return { loadPacks, importPack, removePack, packAt, cell, cellOf, part, cached, saved, save, trim, decodeLine,
    list: () => packs };
})();
