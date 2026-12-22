import { validateLearningCatalog, validateLearningDocument } from '../../domain/catalog/index.mjs';
import { validateUnit, isPublishable } from '../../domain/curriculum/unitValidation.mjs';
import { validateQuestionBank } from '../../domain/questionBankValidation.mjs';

const ITEM = 'starter:school-count-five';
const onlyKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
const ASSETS = Object.freeze({
  catalog: 'school-count-five-catalog-v1',
  notes: 'school-count-five-notes-v1',
  question: 'school-count-five-question-v1',
  answer: 'school-count-five-answer-v1',
  unit: 'school-count-five-unit-v1',
  media: 'school-count-five-media-v1',
});

/** Read installed School material only through the Starter Library's live gate. */
export class InstalledLearningCatalogRepository {
  #library; #withCurrentPolicy;
  privateQuestionBankIds = Object.freeze(['starter-count-five-bank']);
  constructor({ library, withCurrentPolicy = null } = {}) {
    if (!library || typeof library.resolveItem !== 'function') throw new Error('InstalledLearningCatalogRepository requires library');
    this.#library = library;
    this.#withCurrentPolicy = withCurrentPolicy;
  }

  async #read() {
    try {
      const item = await this.#library.resolveItem(ITEM);
      if (!item || item.packId !== 'school-math' || item.version !== '1' || item.reader !== 'school' || item.readerVersion !== '1') return null;
      if (typeof this.#library.readItemAsset !== 'function') return null;
      const roles = ['catalog', 'lesson', 'question', 'answer-key', 'unit', 'video'];
      const resources = await Promise.all(Object.values(ASSETS).map((id, index) =>
        this.#library.readItemAsset(ITEM, assets => assets.find(asset => asset.id === id && asset.role === roles[index]))));
      if (resources.some(resource => !resource)) return null;
      const values = [];
      for (const resource of resources.slice(0, 5)) {
        const chunks = [];
        for await (const chunk of resource.open()) chunks.push(chunk);
        values.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      }
      resources.forEach(resource => resource.assertAvailable());
      const [catalog, notes, question, answer, unit] = values;
      if (catalog.catalogId !== 'starter' || notes.documentId !== 'starter-count-five-notes'
        || question.id !== 'count-five' || answer.itemId !== question.id || unit.unitId !== 'starter-count-five') return null;
      const bank = { id: 'starter-count-five-bank', title: 'Count to five', items: [{ ...question, answer: answer.answer }] };
      const lesson = catalog.subjects?.[0]?.courses?.[0]?.units?.[0]?.lessons?.[0];
      const subject = catalog.subjects?.[0], course = subject?.courses?.[0], catalogUnit = course?.units?.[0];
      if (!onlyKeys(catalog, ['schema', 'catalogId', 'title', 'subjects'])
        || !onlyKeys(subject, ['subjectId', 'title', 'courses'])
        || !onlyKeys(course, ['courseId', 'title', 'units'])
        || !onlyKeys(catalogUnit, ['unitId', 'title', 'lessons'])
        || !onlyKeys(lesson, ['lessonId', 'title', 'objectives', 'modules', 'lifecycleUnitId'])
        || !onlyKeys(lesson?.modules?.[0], ['moduleId', 'type', 'documentId'])
        || !onlyKeys(notes, ['schema', 'documentId', 'title', 'blocks'])
        || notes.blocks?.length !== 3
        || notes.blocks.some(block => !onlyKeys(block, ['blockId', 'type', 'text']) || block.type !== 'prose')
        || !onlyKeys(question, ['id', 'type', 'prompt', 'choices'])
        || !onlyKeys(answer, ['itemId', 'answer'])) return null;

      if (catalog.subjects?.length !== 1 || catalog.subjects[0].subjectId !== 'math'
        || catalog.subjects[0].courses?.length !== 1 || catalog.subjects[0].courses[0].courseId !== 'number-sense'
        || catalog.subjects[0].courses[0].units?.length !== 1 || catalog.subjects[0].courses[0].units[0].unitId !== 'unit-1'
        || catalog.subjects[0].courses[0].units[0].lessons?.length !== 1 || lesson?.lessonId !== 'count-to-five'
        || lesson?.lifecycleUnitId !== unit.unitId || lesson.modules?.length !== 1
        || lesson.modules[0].type !== 'lecture_notes' || lesson.modules[0].documentId !== notes.documentId) return null;
      const checkedUnit = validateUnit(unit, { allowCheckpointAssessment: true, bankIds: new Set([bank.id]), bankItems: new Map([[bank.id, new Set(bank.items.map(item => item.id))]]), manifestIds: new Set(['starter-count-five-media']) });
      if (validateLearningCatalog(catalog).errors.length || validateLearningDocument(notes).errors.length || !validateQuestionBank(bank).ok || checkedUnit.errors.length || !isPublishable(checkedUnit.unit) || checkedUnit.unit.checkpointAssessment !== true) return null;
      return { catalog, notes: { ...notes, starterCredits: item.credits }, bank, unit: checkedUnit.unit };
    } catch { return null; }
  }

  async withCurrentCheckpointPolicy(operation) {
    if (typeof this.#withCurrentPolicy !== 'function') throw new Error('Starter Library policy is unavailable');
    return this.#withCurrentPolicy(async assertCurrent => {
      if (!await this.getUnit('starter-count-five')) throw new Error('Starter lesson is unavailable');
      assertCurrent();
      const result = await operation();
      assertCurrent();
      return result;
    });
  }

  async listCatalogs() {
    const data = await this.#read();
    return data ? [{ catalogId: data.catalog.catalogId, title: data.catalog.title }] : [];
  }
  async getCatalog(id) { return id === 'starter' ? (await this.#read())?.catalog ?? null : null; }
  async getDocument(id) { return id === 'starter-count-five-notes' ? (await this.#read())?.notes ?? null : null; }
  async getCheckpointBank(id) { return id === 'starter-count-five-bank' ? (await this.#read())?.bank ?? null : null; }
  async getUnit(id) { return id === 'starter-count-five' ? (await this.#read())?.unit ?? null : null; }
  async getManifest(id) {
    if (id !== 'starter-count-five-media' || !await this.#read()) return null;
    return { id, locator: ITEM, title: 'Count to five', durationSec: 22 };
  }
}
