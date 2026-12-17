/** 兼容旧案例入口，通过原生 Tab 返回首页。 */
Page({
  onLoad() {
    wx.switchTab({ url: '/pages/home/index' });
  },
});
