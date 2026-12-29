export const modes = {
  'instructor-led': 'Instructor-led', supervised: 'Supervised', independent: 'Independent',
};

export const activityProtocol = 'instruct.activity.v1';
export const participantProtocol = 'instruct.participant.v1';
export const mediaProtocol = 'instruct.media.v1';
export const lessonProtocol = 'instruct.v1';

export const controls = {
  ready: ['start'], active: ['repeat', 'hold', 'next', 'finish'], paused: ['resume', 'finish'], completed: [],
};

export function cueText(activity, index) {
  const cue = activity?.cues?.[index];
  return cue?.args?.text || cue?.operation || activity?.config.instructions || activity?.section || activity?.config.material?.id || null;
}

// The installed TV loader plays a whole item. It cannot honor a clipped
// timeline, repeat window, playback rate or a private mix.
export function wholeClip({ start, end, speed, loop, mix }) {
  return start === 0 && end === undefined && speed === 1 && loop === false && mix === 'original';
}

export const clipPath = id => '/media/stream/' + encodeURIComponent(id.slice('files:'.length));
