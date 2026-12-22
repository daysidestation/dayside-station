/** Start only the assigned catalog lesson which the normal agenda offers now. */
export class StartCatalogMediaLesson {
  constructor({ catalog, next, dispatch, completion = null }) {
    this.catalog = catalog;
    this.next = next;
    this.dispatch = dispatch;
    this.completion = completion;
  }

  async execute(address = {}) {
    const unavailable = { status: 'unavailable', message: 'This lesson is not available right now.' };
    if (!address.learnerId || !address.subjectId || !this.catalog || !this.next) return unavailable;
    const readLesson = async () => {
      try { return await this.catalog.lesson(address); } catch { return null; }
    };
    const lesson = await readLesson();
    const unitId = lesson?.lesson?.lifecycleUnitId;
    if (!unitId) return unavailable;
    const args = { learnerId: address.learnerId, subject: address.subjectId };
    const matches = selection => selection?.kind === 'move' && selection.entry?.unitId === unitId && ['play', 'settle'].includes(selection.move?.kind);
    const preview = await this.next.peek(args);
    if (!matches(preview)) return unavailable;
    const selected = await this.next.execute(args);
    if (!matches(selected) || selected.move.kind !== preview.move.kind || !selected.sessionId) return unavailable;
    if ((await readLesson())?.lesson?.lifecycleUnitId !== unitId) return unavailable;
    if (selected.move.kind === 'settle') return this.completion ? this.completion.execute({ sessionId: selected.sessionId }) : unavailable;
    return this.dispatch ? this.dispatch.execute({ sessionId: selected.sessionId }) : unavailable;
  }
}
