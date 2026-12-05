const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 1000;

function retryable(error) {
  return error.kind === 'network' || error.kind === 'contract'
    || (error.kind === 'http' && error.status !== 404 && error.status !== 410);
}

/** 每个页面实例只给本轮打开所需的首批读取重试；同一次打开可以分阶段获取不同资源。 */
function createOpeningRetry() {
  let active;
  let hidden = false;
  const waiting = new Set();

  // 原生图片和 JSON 都等待相同间隔；隐藏暂停计时，取消会唤醒等待者并告知它退出。
  function wait(scope) {
    return new Promise(resolve => {
      let timer;
      const entry = {
        scope,
        pause() { clearTimeout(timer); timer = undefined; },
        resume() {
          if (timer === undefined) timer = setTimeout(() => finish(true), RETRY_DELAY_MS);
        },
        cancel() { finish(false); },
      };
      function finish(elapsed) {
        entry.pause();
        waiting.delete(entry);
        resolve(elapsed);
      }
      waiting.add(entry);
      if (!hidden) entry.resume();
    });
  }

  function cancel() {
    active = undefined;
    for (const entry of waiting) entry.cancel();
  }

  async function run(load) {
    cancel();
    const scope = new Map();
    active = scope;
    try {
      return await load();
    } finally {
      if (active === scope) active = undefined;
      for (const entry of waiting) if (entry.scope === scope) entry.cancel();
    }
  }

  async function read(route, request) {
    const scope = active;
    if (!scope) return request();
    if (scope.has(route)) {
      // 用户在首批数据返回前改变筛选条件，后发请求接管该路径。
      scope.set(route, false);
      return request();
    }
    scope.set(route, true);
    const current = () => scope === active && scope.get(route);
    for (let retries = 0; ; retries++) {
      try {
        return await request();
      } catch (error) {
        if (retries >= MAX_RETRIES || !retryable(error) || !current()) throw error;
        if (!await wait(scope) || !current()) throw error;
      }
    }
  }

  return {
    run, read, wait, cancel,
    pause() {
      hidden = true;
      for (const entry of waiting) entry.pause();
    },
    resume() {
      hidden = false;
      for (const entry of waiting) entry.resume();
    },
  };
}

module.exports = { createOpeningRetry, MAX_RETRIES };
