let pending = '';
let switching = false;

/** 先登记板块，供目录 Tab 的首次加载或重新显示读取。 */
function openCatalog(platform, board = '') {
  // 连点时保持首次导航的目标，直至原生切换结束。
  if (switching) return;
  switching = true;
  pending = board;
  platform.switchTab({
    url: '/pages/catalog/index',
    success() { switching = false; },
    fail() {
      pending = '';
      switching = false;
    },
  });
}

/** 仅消费一次，普通返回目录时由目录继续使用自己的状态。 */
function takeCatalogBoard() {
  const board = pending;
  pending = '';
  return board;
}

module.exports = { openCatalog, takeCatalogBoard };
