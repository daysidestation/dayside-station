/**
 * Who Dayside Dispatch is to a browser. The build puts this key in its manifest, and Chromium makes the extension's id
 * from it, the same on every computer. The station admits that one id where screens pair (`stationIngress`).
 *
 * It is a public key. Its private half was never kept: only a signed .crx file would need one.
 */
export const DISPATCH_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwfrD29CcKcu5UH11k1FSOWQIRoKHaEYw/w4kPpkIkc5kD8XaXYCF9xM9yBVvEjqPC1aMsXBoL0KeWAPMzOPoq4d8/SqM5gxbZ+iKCQRNRL6hfIQmjuZHU8rEgQH+qB0OGL/lX99rqdp+JP2ROMEnvBw9LCL/toRK0APCva5EUXRqP184MxOiAK+V238WmSIJ9hUyVkNzueNwv1w26uwYJ2kt/BnL+qQ4Sk7BOEgDPZlhl2w55T6/XhkS314fOEGJFdpAfrOAyjGRyGEv0+yI4QoNgqK+pKoNKDtnsDizbVozdRe21TCPcl931CV/fQ8mg9+9vgIeFxOnMSGyBq2k+QIDAQAB';

/** `digest` is the SHA-256 of the key's bytes, in hex. Chromium writes its first half with the letters a to p. */
export const extensionOrigin = (digest) => 'chrome-extension://'
  + [...digest.slice(0, 32)].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join('');
