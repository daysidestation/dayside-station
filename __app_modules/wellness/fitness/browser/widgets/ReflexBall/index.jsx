import ReflexBall from './ReflexBall.jsx';

// Registered through the fitness widget registry (browser/index.js); as a
// `games` entry it is wrapped in the household's game gate there.
export default ReflexBall;
export const manifest = {
  id: 'reflex_ball', name: 'Reflex Ball', icon: '🥊',
  description: 'Punch the ball: how many in a row can you land?',
  // Played standing at the ball, read from across the room.
  fullscreen: true,
  modes: { standalone: true, overlay: false, sidebar: false, mini: false },
  requires: { sessionActive: false, participants: false, equipment: 'punching_ball' },
  category: 'games',
};
