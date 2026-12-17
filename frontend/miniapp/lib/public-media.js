const { getPublicOrigin } = require('./config');
const { validId } = require('./public-api');

const MEDIA = /^\/api\/public\/media\/([^/]+)(?:\/(?:thumbnail|catalog-thumbnail|display-thumbnail))?$/;

function removeTempFile(platform, path) {
  if (typeof path !== 'string' || !path) return;
  try { platform.getFileSystemManager().unlink({ filePath: path, fail() {} }); } catch (_) { /* 微信也会清理临时文件。 */ }
}

/** 每次挂载通过公开媒体路由获取文件，由服务端核对当前发布状态。 */
function downloadPublicMedia(platform, url) {
  const origin = getPublicOrigin(platform);
  const path = origin && typeof url === 'string' && url.startsWith(`${origin}/`) ? url.slice(origin.length) : '';
  const match = MEDIA.exec(path);
  if (!match || match[0] !== path || !validId(match[1])) return Promise.reject(new Error('Invalid public media URL'));

  return new Promise((resolve, reject) => platform.downloadFile({
    url,
    timeout: 15000,
    success({ statusCode, tempFilePath }) {
      // 微信可能用 Range 请求整张原图并返回 206。
      if ((statusCode === 200 || statusCode === 206) && typeof tempFilePath === 'string' && tempFilePath) {
        resolve(tempFilePath);
      } else {
        removeTempFile(platform, tempFilePath);
        reject(new Error(`Media download returned ${statusCode}`));
      }
    },
    fail: reject,
  }));
}

module.exports = { downloadPublicMedia, removeTempFile };
