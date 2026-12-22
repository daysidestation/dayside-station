export class LocalMediaCatalogService {
  constructor({ source = null, installedSource = null }) {
    this.source = source;
    this.installedSource = installedSource;
  }
  get available() { return Boolean(this.source); }
  async roots() {
    if (!this.available) return { kind: 'unavailable' };
    const roots = await this.source.getRoots();
    const installed = await this.installedSource?.getList();
    const value = installed?.length ? [...roots, { path: 'starter:', label: 'Starter Library' }] : roots;
    return { kind: 'found', value };
  }
  async browse(path) {
    if (!this.available) return { kind: 'unavailable' };
    const source = path.startsWith('starter:') ? this.installedSource : this.source;
    return { kind: 'found', value: await source?.getList(path) ?? [] };
  }
  async search(text) {
    if (!this.available) return { kind: 'unavailable' };
    if (!this.installedSource) return { kind: 'found', value: await this.source.search({ text }) };
    const [local, installed] = await Promise.all([this.source.search({ text }), this.installedSource.search({ text })]);
    return { kind: 'found', value: [...(local?.items ?? local ?? []), ...(installed?.items ?? [])] };
  }
  async reindex() {
    if (!this.source) return { kind: 'unavailable' };
    this.source.clearCache(); const roots = await this.source.getRoots(); let files = 0;
    for (const root of roots) { const value = await this.source.getList(root.path); files += Array.isArray(value) ? value.length : value?.children?.length || 0; }
    return { kind: 'completed', roots: roots.length, files };
  }
}
