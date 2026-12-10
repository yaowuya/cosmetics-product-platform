/** 与 H5 首页使用同一份文案和素材，图片随小程序打包。 */
const imageRoot = '/assets/home/';

const hero = {
  titleLines: ['医研共创 · 妆械联合', '依托医科大学团队领衔'],
  subtitle: '——专注超级功效护肤制造',
  image: `${imageRoot}hero-product-set.jpg`,
  imageAlt: '医研共创产品套组与安瓶',
};

const metrics = [
  { value: '10000+', label: '储备配方' },
  { value: '100+', label: '特证产品' },
  { value: '100+', label: '医疗二类' },
  { value: '60+', label: '专家支持' },
];

const bases = [
  { name: '广州工厂', address: '广州白云 白云湖街大朗北路', image: `${imageRoot}factory-1.jpg` },
  { name: '佛山工厂', address: '佛山南海 狮山镇松岗松工业园', image: `${imageRoot}factory-2.jpg` },
  { name: '湖南工厂', address: '长沙宁乡 经济技术开发区', image: `${imageRoot}factory-3.jpg` },
  { name: '肇庆工厂', address: '广东肇庆高新区文德五街2号', image: `${imageRoot}factory-4.jpg` },
];

const productLines = [
  { name: '功效护肤', board: '护肤', description: '科学精准功效，定制好吸收的护肤配方', icon: '/assets/catalog/droplets.png', tone: 'blue' },
  { name: '锁鲜冻干', board: '冻干', description: '超低温冷冻，高活成分稳定在线', icon: '/assets/catalog/snowflake.png', tone: 'mint' },
  { name: '医疗器械', board: '二类', description: '专注医美术后屏障修护，无需备案，快速出货', icon: '/assets/catalog/shield.png', tone: 'blue' },
  { name: '外贸定制', board: '外贸', description: '一站式外贸定制，满足全球市场合规要求', icon: '/assets/catalog/globe.png', tone: 'mint' },
];

const brandRows = [
  [
    { alt: 'MOUNT MURRAY 杏枝山', image: `${imageRoot}logo-mount-murray.jpg` },
    { alt: 'YOU&PURE 羽素', image: `${imageRoot}logo-you-pure.jpg` },
    { alt: 'EVE CHARM 伊肤泉', image: `${imageRoot}logo-eve-charm.jpg` },
  ],
  [
    { alt: 'UDAÉR 尤黛', image: `${imageRoot}logo-udaer-youdai.jpg` },
    { alt: 'gN Pearl 京润珍珠', image: `${imageRoot}logo-gn-pearl.jpg` },
    { alt: '敬修堂', image: `${imageRoot}logo-jingxiutang.jpg` },
    { alt: 'Chunjiyan 淳肌妍', image: `${imageRoot}logo-chunjiyan.jpg` },
  ],
  [
    { alt: 'Charm&Joy 茜如娇', image: `${imageRoot}logo-charm-joy.jpg` },
    { alt: 'UNES 优理氏', image: `${imageRoot}logo-unes.jpg` },
    { alt: 'Facelive 斐思妮', image: `${imageRoot}logo-facelive.jpg` },
  ],
  [
    { alt: 'TASHANTIME 她姗之时', image: `${imageRoot}logo-tashantime.jpg` },
    { alt: 'YESTAR', image: `${imageRoot}logo-yestar.jpg` },
    { alt: 'Skinsuit 适科肤', image: `${imageRoot}logo-skinsuit.jpg` },
    { alt: '皮业双', image: `${imageRoot}logo-piyeshuang.jpg` },
  ],
  [
    { alt: 'QIRAN', image: `${imageRoot}logo-qiran.jpg` },
    { alt: 'HEXSE 韩熙贞', image: `${imageRoot}logo-hexse.jpg` },
    { alt: 'UDAÉR', image: `${imageRoot}logo-udaer.jpg` },
  ],
  [
    { alt: '焕皙', image: `${imageRoot}logo-huanxi.jpg` },
    { alt: '时光定格', image: `${imageRoot}logo-shiguangdingge.jpg` },
    { alt: 'PROVEN 珀芙研', image: `${imageRoot}logo-proven.jpg` },
    { alt: 'NULAITE 纽莱伊美', image: `${imageRoot}logo-nulaite.jpg` },
  ],
].map((brands, index) => ({ key: index, brands }));

module.exports = { hero, metrics, bases, productLines, brandRows };
