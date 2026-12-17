const homeContent = require('../../lib/home-content');
const { openCatalog } = require('../../lib/catalog-entry');

Page({
  data: homeContent,

  onOpenCatalog(event) {
    openCatalog(wx, event.currentTarget.dataset.board);
  },
});
