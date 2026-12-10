/** Bounded detail reads for visible catalog cards. Reset invalidates a hidden tab's queued and late results. */
function createCardCodeReader(load) {
  const cached = new Map();
  const pending = new Map();
  const waiting = [];
  let generation = 0;
  let running = 0;

  function drain() {
    while (running < 4 && waiting.length) {
      const job = waiting.shift();
      running++;
      void run(job);
    }
  }

  async function run(job) {
    let summary;
    try {
      const value = await Promise.resolve().then(() => job.generation === generation ? load(job.id) : undefined);
      if (job.generation === generation && value) {
        summary = value;
        cached.set(job.id,value);
        if (cached.size > 100) cached.delete(cached.keys().next().value);
      }
    } catch (_) { /* Failure leaves the next visible visit free to retry. */ }
    if (job.generation === generation) pending.delete(job.id);
    running--;
    job.resolve(summary);
    drain();
  }

  function read(id) {
    if (cached.has(id)) return Promise.resolve(cached.get(id));
    if (pending.has(id)) return pending.get(id);
    const promise = new Promise(resolve => waiting.push({id,resolve,generation}));
    pending.set(id,promise);
    drain();
    return promise;
  }

  function reset() {
    generation++;
    cached.clear();
    pending.clear();
    for (const job of waiting.splice(0)) job.resolve(undefined);
  }

  return {read,reset};
}

module.exports = {createCardCodeReader};
