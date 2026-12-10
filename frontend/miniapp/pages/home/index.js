const { guardVisitorPage } = require('../../lib/visitor-access');
const homeContent = require('../../lib/home-content');
const { openCatalog } = require('../../lib/catalog-entry');

Page(guardVisitorPage('/pages/home/index', {
  data: homeContent,

  onOpenCatalog(event) {
    openCatalog(wx, event.currentTarget.dataset.board);
  },
}));
