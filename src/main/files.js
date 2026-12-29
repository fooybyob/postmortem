import fs from 'node:fs/promises';
import path from 'node:path';

const exists = (file) => fs.access(file).then(() => true, () => false);

/** The archive's folder on this computer. */
export class Files {
  constructor(root) {
    this.root = root;
  }

  async all(folder) {
    const dir = path.join(this.root, folder);
    await fs.mkdir(dir, { recursive: true });
    const names = (await fs.readdir(dir)).filter((name) => name.endsWith('.json'));
    const found = [];
    for (const name of names) found.push({ name, text: await fs.readFile(path.join(dir, name), 'utf8') });
    return found;
  }

  async read(name) {
    try {
      return await fs.readFile(path.join(this.root, name), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  /** Writes beside the file first, so a crash never leaves half a file. */
  async write(name, text) {
    const file = path.join(this.root, name);
    const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await fs.writeFile(temp, text);
    await fs.rename(temp, file);
  }

  async remove(name) {
    await fs.rm(path.join(this.root, name), { force: true });
  }

  async setAside(name) {
    const file = path.join(this.root, name);
    let target = `${file}.damaged`;
    for (let n = 2; await exists(target); n++) target = `${file}.damaged${n}`;
    await fs.rename(file, target);
  }
}
