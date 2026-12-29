// Clips the given identity may present. An exact lookup returns at most one
// clip and adds its pinned media; a search never dereferences other IDs.
export class IClipCatalog {
  search(identity, text, exact) { throw new Error('IClipCatalog.search must be implemented'); }
}
