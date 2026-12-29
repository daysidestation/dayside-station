// Runs ONLY the gallery capture script (capture.gallery.jsx), which the gate's
// default *.test.* include never collects: it writes snapshot files, it is a
// tool, not a test.
import base from '../../../_infrastructure/config/vitest.config.mjs';
const dom = base.test.projects.find(project => project.test.name === 'dom');
export default {
  ...base,
  test: {
    ...base.test,
    projects: [{ ...dom, test: { ...dom.test, include: ['tests/_fixtures/school/style-gallery/capture.gallery.jsx'] } }],
  },
};
