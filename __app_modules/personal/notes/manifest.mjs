export default {
  owner: 'notes',
  experiences: [
    {
      id: 'notes', label: 'Notes', feature: 'notes', kind: 'web', order: 9,
      home: '/notes', description: 'Write and organize notes.',
      icon: { file: '@tabler/icons-react', exported: 'IconNotes' },
      entry: { file: './browser/NotesApp.jsx', exported: 'default' },
      routes: [
        { path: '/notes', activityId: 'notes' },
      ],
    },
  ],
  features: [{
    id: 'notes', title: 'Notes', group: 'Personal', order: 7,
    description: 'Personal notes',
    api: ['notes'], services: ['notes'], usedBy: ['Saving a share as a note'],
  }],
};
