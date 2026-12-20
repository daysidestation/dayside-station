/** Start scoped workloads only after the assembly's contract snapshot installs. */
export function createRuntimeStartup() {
  const pending = [];
  let started = false;
  let starting = false;
  return {
    register(start) {
      if (started || starting) throw new Error('Workload startup already initiated');
      pending.push(start);
    },
    async start(install) {
      if (started || starting) throw new Error('Workload startup already initiated');
      starting = true;
      try {
        await install();
        started = true;
        for (const start of pending.splice(0)) await start();
      } finally {
        starting = false;
      }
    },
  };
}
