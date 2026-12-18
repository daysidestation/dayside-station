export function fixture() {
  const target = {
    id: 'wb22-4-2',
    location: { book: 'Workbook', page: 22, exercise: 4, part: 2 },
    skill: 'future',
    prompt: ['당연하지.', { field: 'phrase' }, '수첩에도 적어 놨어.'],
    response: { use: 'typed@1', with: { field: 'phrase' } },
    answer: '잊어버릴까 봐',
    analogue: { prompt: '늦다', answer: '늦을까 봐' },
    release: {
      any: [
        { event: 'correct', scope: 'target' },
        {
          all: [
            { event: 'taught', scope: 'target' },
            { event: 'guidedSuccess', scope: 'analogue' },
          ],
        },
      ],
    },
    transfer: { use: 'paper@1', with: { action: 'write' } },
  };
  const lessons = ['a', 'b'].map((id, i) => ({
    schema: 'school.guided-lesson/v1',
    id,
    title: id,
    adapter: { use: 'korean@1' },
    steps: [
      {
        checkpoint: {
          rule: 'A worry is a possibility.',
          prompt: 'What could make you hurry?',
          answer: 'Being late',
          decoys: ['Having extra time'],
        },
        id: i ? 'later' : 'future',
        items: [{ id: 'test', prompt: 'Sample', answer: 'answer' }],
      },
    ],
    journey: i ? [] : [target],
  }));
  return {
    course: {
      schema: 'school.guided-course/v1',
      id: 'test',
      title: 'Course',
      lessons: lessons.map(({ id }) => ({ lessonId: id, opensOn: '2026-12-17' })),
    },
    lessons,
  };
}
