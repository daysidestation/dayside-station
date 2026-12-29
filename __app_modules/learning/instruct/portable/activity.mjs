export const modes = {
  'instructor-led': 'Instructor-led', supervised: 'Supervised', independent: 'Independent',
};

export const lessonProtocol = 'instruct.v1';

export const controls = {
  ready: ['start'], active: ['repeat', 'hold', 'next', 'finish'], paused: ['resume', 'finish'], completed: [],
};

export function cueText(activity, index) {
  const cue = activity?.cues?.[index];
  return cue?.args?.text || cue?.operation || activity?.config.instructions || activity?.section || activity?.config.material?.id || null;
}
