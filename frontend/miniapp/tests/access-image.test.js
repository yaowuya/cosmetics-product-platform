const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveOrigin } = require('../lib/config');

const origin = resolveOrigin('develop');
const original = `${origin}/api/public/media/9007199254740993`;
const imageScript = require.resolve('../components/access-image/index');
const flush = () => new Promise(setImmediate);

function mount(t, source, { lazy = false, envVersion = 'develop' } = {}) {
  const downloads = [], removed = [], events = [], observers = [];
  const previousWx = global.wx;
  const previousComponent = global.Component;
  let definition;
  global.wx = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
    downloadFile: options => { downloads.push(options); },
    getFileSystemManager: () => ({ unlink: ({ filePath }) => { removed.push(filePath); } }),
  };
  global.Component = value => { definition = value; };
  delete require.cache[imageScript];
  require(imageScript);
  const image = {
    ...definition.methods,
    data: { ...definition.data, source, lazy },
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name, detail) { events.push({ name, detail }); },
    createIntersectionObserver() {
      const observer = {
        relativeToViewport() { return this; },
        observe(_, notify) { this.notify = ratio => notify({ intersectionRatio: ratio }); },
        disconnect() { this.disconnected = true; },
      };
      observers.push(observer);
      return observer;
    },
  };
  const detach = () => definition.lifetimes.detached.call(image);
  t.after(() => {
    detach();
    delete require.cache[imageScript];
    global.Component = previousComponent;
    global.wx = previousWx;
  });
  definition.lifetimes.ready.call(image);
  function replace(nextSource) {
    image.data.source = nextSource;
    image[definition.properties.source.observer]();
  }
  return { image, downloads, removed, events, observers, replace, detach };
}

function downloaded(file, statusCode = 200) {
  return { statusCode, tempFilePath: `wxfile://${file}` };
}

function nativeEvent(file) {
  return { currentTarget: { dataset: { file: `wxfile://${file}` } }, detail: {} };
}

test('published originals use an anonymous download and release their local file on detach', async t => {
  const { image, downloads, events, removed, detach } = mount(t, original);
  assert.deepEqual(downloads.map(({ url, header = {} }) => ({ url, header })), [{ url: original, header: {} }]);
  downloads[0].success(downloaded('original', 206));
  await flush();
  assert.equal(image.data.localPath, 'wxfile://original');
  assert.equal(image.data.webp, false);
  assert.deepEqual(events, [{ name: 'downloaded', detail: { source: original, path: 'wxfile://original' } }]);
  image.imageLoaded(nativeEvent('original'));
  assert.deepEqual(events.map(({ name }) => name), ['downloaded', 'load']);

  detach();
  image.imageFailed(nativeEvent('original'));
  assert.deepEqual(removed, ['wxfile://original']);
  assert.deepEqual(events.map(({ name }) => name), ['downloaded', 'load']);
});

test('media downloads reject noncanonical URLs before making a request', async t => {
  const { image, downloads, events, replace } = mount(t, '');
  const invalid = [
    `${origin}.outside.test/api/public/media/2`, original.replace('https:', 'http:'), '/api/public/media/2',
    `${origin}/api/admin/media/2`, `${origin}/api/public/media/02`, `${origin}/api/public/media/%32`,
    `${origin}/api/public/media/9223372036854775808`, `${original}/detail`, `${original}/thumbnail/`,
    `${original}?version=1`, `${original}#image`, `${original}\n`,
  ];
  for (const [index, source] of invalid.entries()) {
    replace(source);
    await flush();
    assert.equal(image.data.localPath, '', source);
    assert.equal(events.length, index + 1, source);
  }
  assert.deepEqual(downloads, []);
  assert.ok(events.every(({ name }) => name === 'error'));
});

test('an unknown native environment cannot download media', async t => {
  const { downloads, events } = mount(t, original, { envVersion: 'preview' });
  await flush();
  assert.deepEqual(downloads, []);
  assert.deepEqual(events.map(({ name }) => name), ['error']);
});

test('a lazy gallery original requests bytes only after entering the viewport', async t => {
  const { image, downloads, observers } = mount(t, original, { lazy: true });
  const [observer] = observers;
  observer.notify(0);
  assert.equal(downloads.length, 0);
  observer.notify(1);
  observer.notify(1);
  assert.equal(observer.disconnected, true);
  assert.deepEqual(downloads.map(({ url }) => url), [original]);
  downloads[0].success(downloaded('gallery'));
  await flush();
  assert.equal(image.data.localPath, 'wxfile://gallery');
});

test('superseded and detached downloads release late files without publishing stale callbacks', async t => {
  const { image, downloads, removed, events, replace, detach } = mount(t, original);
  const thumbnail = `${origin}/api/public/media/91/catalog-thumbnail`;
  replace(thumbnail);
  assert.deepEqual(downloads.map(({ url }) => url), [original, thumbnail]);
  downloads[1].success(downloaded('current'));
  downloads[0].success(downloaded('superseded'));
  await flush();
  image.imageFailed(nativeEvent('superseded'));
  assert.equal(image.data.localPath, 'wxfile://current');
  assert.equal(image.data.webp, true);
  assert.deepEqual(events, [{ name: 'downloaded', detail: { source: thumbnail, path: 'wxfile://current' } }]);
  assert.deepEqual(removed, ['wxfile://superseded']);

  replace(original);
  detach();
  downloads[2].success(downloaded('detached'));
  await flush();
  assert.deepEqual(removed, ['wxfile://superseded', 'wxfile://current', 'wxfile://detached']);
  assert.equal(events.length, 1);
});

test('a refused repeat download cannot use the previous file and removes the error body', async t => {
  const { image, downloads, events, removed, replace } = mount(t, original);
  assert.equal(downloads.length, 1);
  downloads[0].success(downloaded('published'));
  await flush();
  for (const status of [401, 403, 404, 304]) {
    replace(original);
    assert.equal(image.data.localPath, '');
    downloads.at(-1).success(downloaded(`rejected-${status}`, status));
    await flush();
    assert.equal(events.at(-1).name, 'error');
    assert.equal(image.data.localPath, '');
  }
  assert.deepEqual(downloads.map(({ url }) => url), Array(5).fill(original));
  assert.deepEqual(removed, ['wxfile://published', ...[401, 403, 404, 304].map(status => `wxfile://rejected-${status}`)]);
});
