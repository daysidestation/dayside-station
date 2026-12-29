/** Find capability-compatible identifiers for the same content artifact. */
export class ContentAlternatesService {
  constructor({ contentCatalog }) {
    if (typeof contentCatalog?.findAlternates !== 'function') throw new Error('ContentAlternatesService requires contentCatalog.findAlternates()');
    this.contentCatalog = contentCatalog;
  }

  findAlternates(contentId) {
    return this.contentCatalog.findAlternates(contentId);
  }
}

export default ContentAlternatesService;
