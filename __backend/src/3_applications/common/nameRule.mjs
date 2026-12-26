/** A name a person typed: some text, 100 characters at most, on one line. */
export const isUsableName = value => typeof value === 'string' && Boolean(value.trim())
  && value.length <= 100 && !/\p{Cc}/u.test(value);
