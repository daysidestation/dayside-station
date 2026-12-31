/** @implements {import('../application/ports/CallMedia.mjs').CallMedia} */
export class DirectCallMedia {
  prepare() { return 'ready'; }
  admit() { return null; }
  revoke() { return 'not_supported'; }
  end() { return 'ended'; }
}
