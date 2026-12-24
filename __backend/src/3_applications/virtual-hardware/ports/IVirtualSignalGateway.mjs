/** Carries what a virtual device says to the place where the real device's messages arrive. */
export class IVirtualSignalGateway {
  /** Whether anything in this server listens to this device. @returns {boolean} */
  reaches(_device) { throw new Error('IVirtualSignalGateway.reaches must be implemented'); }

  /** @param {Object} _device @param {{as: string}} _signal one of the signals the kinds in ../kinds describe */
  send(_device, _signal) { throw new Error('IVirtualSignalGateway.send must be implemented'); }
}
