import { IconApple } from '@tabler/icons-react';

/** A meal in words, logged to the signed-in person's day (deliver.js). */
export default {
  label: 'Food',
  icon: IconApple,
  title: 'Food log',
  placeholder: 'What did you eat or drink?',
  saved: 'Added to today’s food log.',
  app: { label: 'Open Health', path: '/health' },
  // A page's address says nothing about a meal.
  takesLinks: false,
};
