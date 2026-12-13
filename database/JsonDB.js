import fs from 'fs';
import path from 'path';

/**
 * Motor de persistência atômico JsonDB para Windows e nuvem.
 * Grava em arquivo temporário antes do renameSync para evitar corrupção.
 */
export class JsonDB {
  constructor(collectionName, baseDir = path.join(process.cwd(), 'database', 'data')) {
    this.collectionName = collectionName;
    this.baseDir = baseDir;
    this.filePath = path.join(this.baseDir, `${collectionName}.json`);
    this.cache = [];
    this._init();
  }

  _init() {
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
    if (!fs.existsSync(this.filePath)) {
      this._persist([]);
      return;
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      this.cache = JSON.parse(raw);
    } catch {
      this.cache = [];
    }
  }

  _persist(data) {
    this.cache = data;
    const tempPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(this.cache, null, 2), 'utf-8');
    fs.renameSync(tempPath, this.filePath);
  }

  findAll(predicate) {
    return predicate ? this.cache.filter(predicate) : [...this.cache];
  }

  findById(id) {
    return this.cache.find((item) => item.id === id) || null;
  }

  insert(record) {
    const id =
      record.id ||
      `${this.collectionName.slice(0, 3)}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();
    const doc = { ...record, id, createdAt: now, updatedAt: now };
    this._persist([...this.cache, doc]);
    return doc;
  }

  update(id, updates) {
    const idx = this.cache.findIndex((item) => item.id === id);
    if (idx === -1) return null;
    const updated = { ...this.cache[idx], ...updates, updatedAt: new Date().toISOString() };
    const next = [...this.cache];
    next[idx] = updated;
    this._persist(next);
    return updated;
  }

  delete(id) {
    const filtered = this.cache.filter((item) => item.id !== id);
    if (filtered.length === this.cache.length) return false;
    this._persist(filtered);
    return true;
  }
}
