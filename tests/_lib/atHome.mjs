/**
 * What the house proxy adds for a visitor who is at home: whom it asks for, and over which scheme.
 * Without the visitor's address the server takes a proxied request as one from outside.
 */
export const atHome = Object.freeze({
  'x-forwarded-proto': 'https', 'x-forwarded-for': '192.168.1.40', 'x-real-ip': '192.168.1.40',
});
