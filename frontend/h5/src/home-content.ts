/**
 * 首页静态内容。首页不请求后台接口，文案和图片都在这里。
 * 图片放在 `src/static/home/`，构建后以 `/static/home/` 引用。
 */

/** 首页素材的公开路径前缀。 */
export const HOME_IMAGE_ROOT = '/static/home/';

export interface HomeMetric {
  value: string;
  label: string;
}

export interface HomeBase {
  name: string;
  address: string;
  image: string;
}

export interface HomeProductLine {
  name: string;
  /** 目录板块名，用于取板块图标。 */
  board: string;
  description: string;
  href: string;
  /** 图标容器配色：blue 用次色容器，mint 用第三色容器。 */
  tone: 'blue' | 'mint';
}

export interface HomeBrand {
  alt: string;
  image: string;
}

/** 主视觉：两行标题、副标题和套组图。 */
export const hero = {
  titleLines: ['医美术后修复No.1', '电商爆品制造者'],
  subtitle: '——以医研为根基，我们用数据说话',
  image: `${HOME_IMAGE_ROOT}hero-product-set.jpg`,
  imageAlt: '医美术后修复产品套组与安瓶',
};

/** 核心实力指标条，4 项等分。 */
export const metrics: HomeMetric[] = [
  { value: '10000+', label: '储备配方' },
  { value: '100+', label: '特证产品' },
  { value: '100+', label: '医疗二类' },
  { value: '60+', label: '专家支持' },
];

/**
 * 微肽集团 4 大基地。图片与城市的对应尚未确认，先按设计稿顺序暂定；
 * 确认后只改这里的 image 和 address。
 */
export const bases: HomeBase[] = [
  { name: '广州工厂', address: '广州白云 白云湖街大朗北路', image: `${HOME_IMAGE_ROOT}factory-1.jpg` },
  { name: '佛山工厂', address: '佛山南海 狮山镇松岗松工业园', image: `${HOME_IMAGE_ROOT}factory-2.jpg` },
  { name: '湖南工厂', address: '长沙宁乡 经济技术开发区', image: `${HOME_IMAGE_ROOT}factory-3.jpg` },
  { name: '肇庆工厂', address: '广东肇庆高新区文德五街2号', image: `${HOME_IMAGE_ROOT}factory-4.jpg` },
];

/** 四大研发产线，整卡跳转产品目录。 */
export const productLines: HomeProductLine[] = [
  { name: '功效护肤', board: '护肤', description: '科学精准功效，定制好吸收的护肤配方', href: '/catalog', tone: 'blue' },
  { name: '锁鲜冻干', board: '冻干', description: '超低温冷冻，高活成分稳定在线', href: '/catalog', tone: 'mint' },
  { name: '医疗器械', board: '二类', description: '专注医美术后屏障修护，无需备案，快速出货', href: '/catalog', tone: 'blue' },
  { name: '外贸定制', board: '外贸', description: '一站式外贸定制，满足全球市场合规要求', href: '/catalog', tone: 'mint' },
];

/** 合作品牌方，按设计稿的 3-4-3-4-3-4 排布。 */
export const brandRows: HomeBrand[][] = [
  [
    { alt: 'MOUNT MURRAY 杏枝山', image: `${HOME_IMAGE_ROOT}logo-mount-murray.jpg` },
    { alt: 'YOU&PURE 羽素', image: `${HOME_IMAGE_ROOT}logo-you-pure.jpg` },
    { alt: 'EVE CHARM 伊肤泉', image: `${HOME_IMAGE_ROOT}logo-eve-charm.jpg` },
  ],
  [
    { alt: 'UDAÉR 尤黛', image: `${HOME_IMAGE_ROOT}logo-udaer-youdai.jpg` },
    { alt: 'gN Pearl 京润珍珠', image: `${HOME_IMAGE_ROOT}logo-gn-pearl.jpg` },
    { alt: '敬修堂', image: `${HOME_IMAGE_ROOT}logo-jingxiutang.jpg` },
    { alt: 'Chunjiyan 淳肌妍', image: `${HOME_IMAGE_ROOT}logo-chunjiyan.jpg` },
  ],
  [
    { alt: 'Charm&Joy 茜如娇', image: `${HOME_IMAGE_ROOT}logo-charm-joy.jpg` },
    { alt: 'UNES 优理氏', image: `${HOME_IMAGE_ROOT}logo-unes.jpg` },
    { alt: 'Facelive 斐思妮', image: `${HOME_IMAGE_ROOT}logo-facelive.jpg` },
  ],
  [
    { alt: 'TASHANTIME 她姗之时', image: `${HOME_IMAGE_ROOT}logo-tashantime.jpg` },
    { alt: 'YESTAR', image: `${HOME_IMAGE_ROOT}logo-yestar.jpg` },
    { alt: 'Skinsuit 适科肤', image: `${HOME_IMAGE_ROOT}logo-skinsuit.jpg` },
    { alt: '皮业双', image: `${HOME_IMAGE_ROOT}logo-piyeshuang.jpg` },
  ],
  [
    { alt: 'QIRAN', image: `${HOME_IMAGE_ROOT}logo-qiran.jpg` },
    { alt: 'HEXSE 韩熙贞', image: `${HOME_IMAGE_ROOT}logo-hexse.jpg` },
    { alt: 'UDAÉR', image: `${HOME_IMAGE_ROOT}logo-udaer.jpg` },
  ],
  [
    { alt: '焕皙', image: `${HOME_IMAGE_ROOT}logo-huanxi.jpg` },
    { alt: '时光定格', image: `${HOME_IMAGE_ROOT}logo-shiguangdingge.jpg` },
    { alt: 'PROVEN 珀芙研', image: `${HOME_IMAGE_ROOT}logo-proven.jpg` },
    { alt: 'NULAITE 纽莱伊美', image: `${HOME_IMAGE_ROOT}logo-nulaite.jpg` },
  ],
];
