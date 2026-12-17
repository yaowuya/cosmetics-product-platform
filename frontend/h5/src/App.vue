<script lang="ts">
import { defineComponent } from 'vue';
/** Use the approved H5 sheet without its desktop demonstration phone frame. */
export default defineComponent({name:'ShowcaseH5'});
</script>
<style>
/* uni-app rewrites button tag selectors; type selectors below bind to the keyboard-operable native controls. */

/* 1. 设计 token：色板、字体、圆角、间距、动效。 */
:root{
  --primary:#00163C;--on-primary:#FFFFFF;--primary-container:#0F2B5B;
  --secondary:#216293;--on-secondary:#FFFFFF;--secondary-container:#CEE5FF;--on-secondary-container:#003354;
  --tertiary:#005049;--on-tertiary:#FFFFFF;--tertiary-container:#B3FFF3;--on-tertiary-container:#003732;
  --error:#BA1A1A;--on-error:#FFFFFF;
  --surface:#FAF8FD;--on-surface:#1A1B1F;--on-surface-variant:#44474F;
  --surface-dim:#DBD9DE;--surface-container-lowest:#FFFFFF;--surface-container-low:#F4F3F8;--surface-container:#EFEDF2;--surface-container-high:#E9E7EC;
  --outline:#747780;--outline-variant:#C4C6D0;
  --radius-sm:6px;--radius-md:12px;--radius-lg:16px;--radius-xl:20px;--radius-full:9999px;
  --space-xs:4px;--space-sm:8px;--space-md:12px;--space-lg:16px;--space-xl:24px;--space-2xl:32px;--page-margin:16px;
  --font-sans:'PingFang SC','Noto Sans SC','Microsoft YaHei',system-ui,-apple-system,sans-serif;
  --font-mono:ui-monospace,'SFMono-Regular',Menlo,Consolas,monospace;
  --motion-state:150ms ease-out;--motion-surface:220ms cubic-bezier(.2,0,0,1);
  --nav-height:calc(53px + env(safe-area-inset-bottom,0px));
  color-scheme:light;
}

/* 2. 基础元素。 */
body,uni-page-body{margin:0;background:var(--surface);color:var(--on-surface);font:14px/1.5 var(--font-sans);-webkit-font-smoothing:antialiased}
*{box-sizing:border-box}
h1,h2,h3,p,dl,dt,dd,figure{margin:0}
img{display:block;max-width:100%}
a{color:inherit;text-decoration:none}
:where([type=button]),input,textarea{color:inherit;font:inherit}
:where([type=button]){display:inline-flex;align-items:center;justify-content:center;appearance:none;border:0;border-radius:0;background:none;line-height:1.5;margin:0;padding:0;cursor:pointer;touch-action:manipulation}
[type=button]:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--secondary);outline-offset:2px}
svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none}

/* 3. 页面骨架与底部导航。 */
.mobile-page{display:flex;flex-direction:column;height:100vh;height:100dvh;max-width:100%;overflow:hidden;background:var(--surface)}
.mobile-main{flex:1;min-height:0;overflow:auto;overscroll-behavior-y:contain}
.mobile-detail{min-height:100vh;background:var(--surface)}
.bottom-nav{flex:none;position:relative;z-index:3;width:100%;background:var(--surface-container-lowest);border-top:1px solid var(--outline-variant);height:var(--nav-height);padding:4px 8px calc(4px + env(safe-area-inset-bottom,0px));display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}
.bottom-nav a{display:flex;flex-flow:column;align-items:center;justify-content:center;gap:2px;min-width:0;line-height:1.35;font-size:11px;color:var(--on-surface-variant);border-radius:var(--radius-md)}
.mobile-nav-icon{width:40px;height:24px;display:grid;place-items:center}
.mobile-nav-icon svg{width:20px;height:20px}
.bottom-nav a.mobile-current{background:var(--secondary-container);color:var(--on-secondary-container);font-weight:500}

/* 4. 通用控件：空态、按钮、弹层、预览戳。 */
.h5-empty{display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;text-align:center;padding:38px 18px;color:var(--on-surface-variant)}
.h5-empty strong{font-size:15px;color:var(--on-surface)}
.h5-soft,.h5-more{display:inline-flex;align-items:center;justify-content:center;background:var(--secondary-container);color:var(--on-secondary-container);border-radius:var(--radius-md);padding:7px 13px;min-height:32px;font-size:13px}
.h5-more{margin:12px auto;display:flex}
.h5-note{padding:12px 16px}
.mobile-icon{width:44px;height:42px;display:inline-grid;place-items:center;font-size:26px;background:none;border:0}
.h5-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.h5-section-head h2{font-size:16px}
.h5-overlay{position:fixed;inset:0;z-index:20;background:rgba(0,22,60,.35);display:grid;place-items:center;padding:16px}
.h5-dialog{width:min(100%,360px);max-height:82dvh;overflow:auto;padding:15px 17px;border-radius:var(--radius-lg);background:var(--surface-container-lowest);overscroll-behavior:contain}
.h5-dialog p,.h5-dialog input,.h5-dialog textarea{margin:8px 0}
.h5-dialog textarea{display:block;width:100%;padding:8px;border:1px solid var(--outline-variant);border-radius:var(--radius-sm);resize:none}
.zoom-image{width:100%;height:auto}
.qr-image{width:min(260px,100%);height:auto;margin:10px auto}
.preview-stamp{padding:6px 12px;background:var(--surface-container);font-size:12px;color:var(--on-surface-variant)}
.preview-page{min-height:100dvh}
.preview-page .company-page{height:calc(100dvh - 32px)}

/* 5. 首页：静态品牌展示，五个区块按设计稿顺序排列。 */
.home-page{display:flex;flex-direction:column;gap:var(--space-xl);padding:var(--space-lg) var(--page-margin) var(--space-2xl)}
.home-hero{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));align-items:center;gap:var(--space-xs);padding:var(--space-md);background:var(--surface-container-lowest);border:1px solid var(--outline-variant);border-radius:var(--radius-xl)}
.home-hero-copy{grid-column:span 7;display:flex;flex-direction:column;gap:var(--space-md);min-width:0}
.home-hero-copy h1{font-size:16px;line-height:1.5;font-weight:600;color:var(--primary)}
.home-hero-copy h1 span{display:block}
.home-hero-copy p{font-size:13px;line-height:1.5;color:var(--on-surface-variant);text-wrap:balance}
.home-hero-image{grid-column:span 5;width:100%;height:auto}
.home-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:var(--space-lg) var(--space-xs);background:var(--primary);color:var(--on-primary);border-radius:var(--radius-lg)}
.home-metric{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-xs);padding:0 var(--space-xs);text-align:center}
.home-metric+.home-metric{border-left:1px solid var(--primary-container)}
.home-metric strong{font-size:16px;line-height:1.5;font-weight:700;font-variant-numeric:tabular-nums}
.home-metric span{font-size:11px;line-height:1.45;color:var(--secondary-container)}
.home-bases,.home-lines{display:flex;flex-direction:column;gap:var(--space-sm)}
.home-brands{display:flex;flex-direction:column;gap:var(--space-md)}
.home-section-head{display:flex;align-items:center;justify-content:space-between;gap:var(--space-md)}
.home-section-title{display:flex;flex-direction:column}
.home-section-head h2{font-size:20px;line-height:1.4;font-weight:600;color:var(--on-surface)}
.home-bases .home-section-head h2{font-size:16px;line-height:1.5}
.home-section-en{font-family:var(--font-mono);font-size:12px;line-height:1.33;color:var(--on-surface-variant)}
.home-pill{flex:none;padding:var(--space-xs) var(--space-md);background:var(--secondary-container);color:var(--on-secondary-container);font-family:var(--font-mono);font-size:12px;line-height:1.33;border-radius:var(--radius-full)}
.home-bases-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-sm)}
.home-base-card{display:flex;flex-direction:column;overflow:hidden;background:var(--surface-container-lowest);border:1px solid var(--outline-variant);border-radius:var(--radius-md)}
.home-base-card img{width:100%;height:96px;object-fit:cover;background:var(--surface-container-low)}
.home-base-copy{display:flex;flex-direction:column;gap:var(--space-xs);padding:var(--space-sm)}
.home-base-copy strong{font-size:14px;line-height:1.43;font-weight:600;color:var(--primary)}
.home-base-copy span{font-size:11px;line-height:1.45;color:var(--on-surface-variant)}
.home-section-head a{flex:none;font-size:13px;line-height:1.38;font-weight:600;color:var(--secondary)}
.home-line-card{display:flex;align-items:center;gap:var(--space-md);min-height:64px;padding:var(--space-md) var(--space-lg);background:var(--surface-container-lowest);border:1px solid var(--outline-variant);border-radius:var(--radius-md);transition:border-color var(--motion-state)}
.home-line-card:hover{border-color:var(--secondary)}
.home-line-icon{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:var(--radius-md);background:var(--secondary-container);color:var(--on-secondary-container)}
.home-line-icon[data-tone=mint]{background:var(--tertiary-container);color:var(--on-tertiary-container)}
.home-line-copy{flex:1;min-width:0;display:flex;flex-direction:column}
.home-line-copy strong{font-size:14px;line-height:1.43;font-weight:600;color:var(--on-surface)}
.home-line-copy span{font-size:12px;line-height:1.5;color:var(--on-surface-variant)}
.home-line-arrow{flex:none;color:var(--on-surface-variant)}
.home-brand-wall{display:flex;flex-direction:column;gap:var(--space-sm);padding:var(--space-md);background:var(--surface-container-low);border:1px solid var(--outline-variant);border-radius:var(--radius-xl)}
.home-brand-row{display:grid;gap:var(--space-sm)}
.home-brand-row[data-count="3"]{grid-template-columns:repeat(3,minmax(0,1fr))}
.home-brand-row[data-count="4"]{grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--space-xs)}
.home-brand-cell{display:flex;align-items:center;justify-content:center;aspect-ratio:16/9;padding:var(--space-xs);background:var(--surface-container-lowest);border:1px solid var(--outline-variant);border-radius:var(--radius-md);overflow:hidden}
.home-brand-row[data-count="4"] .home-brand-cell{border-radius:var(--radius-sm)}
.home-brand-cell img{width:100%;height:100%;object-fit:contain}

/* 6. 海报轮播：轨道与长图阅读行为沿用现有实现，箭头和圆点按设计稿。 */
.company-page{position:relative;container-type:inline-size;display:flex;flex-direction:column;align-items:stretch;height:100%;min-height:0;background:var(--surface-container-lowest);overflow:hidden}
.poster-track{position:relative;display:flex;flex:0 1 auto;width:100%;min-width:0;min-height:0;aspect-ratio:1228/2048;max-height:calc(100% - 32px);overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;overscroll-behavior-x:contain;scrollbar-width:none}
.poster-track:only-child{max-height:100%}
.poster-slide{flex:0 0 100%;height:100%;overflow-y:auto;overflow-x:hidden;overscroll-behavior-y:contain;scroll-snap-align:start;scroll-snap-stop:always;scrollbar-width:none}
.poster-slide img{width:100%;height:auto;display:block;user-select:none;-webkit-user-drag:none}
/* 轨高取「宽 × 2048/1228」与「容器高 − 圆点行」中的较小值，箭头按同一公式居中于图片区；旧浏览器回退到前一条声明。 */
.poster-arrow{position:absolute;top:calc((100% - 32px) / 2);top:calc(min(100% - 32px, 100cqw * 2048 / 1228) / 2);transform:translateY(-50%);z-index:2;display:inline-flex;align-items:center;justify-content:center;padding:0;width:36px;height:36px;border-radius:var(--radius-full);background:rgba(255,255,255,.8);border:1px solid var(--outline-variant);color:var(--on-surface);transition:background-color var(--motion-state)}
.poster-arrow:hover{background:var(--surface-container-low)}
.poster-prev{left:12px}
.poster-next{right:12px}
.poster-dots{flex:0 0 32px;display:flex;gap:3px;align-items:center;justify-content:center;padding:1px 10px 6px}
.poster-dots [type=button]{width:21px;height:24px}
.poster-dots [type=button]::before{content:'';width:8px;height:8px;border-radius:50%;background:var(--outline-variant)}
.poster-dots [aria-current=true]::before{width:10px;height:10px;background:var(--secondary)}

/* 7. 产品目录，以及后台仍在使用的封面和案例页头预览。 */
.catalog-page{display:flex;flex-direction:column;overflow:hidden}
.catalog-tools{flex:none;padding-top:var(--space-md)}
.h5-search{height:36px;display:flex;align-items:center;gap:var(--space-sm);margin:0 var(--page-margin) var(--space-md);padding:0 var(--space-md);border:1px solid var(--outline-variant);border-radius:var(--radius-full);background:var(--surface-container-low);color:var(--on-surface-variant)}
.h5-search:focus-within{border-color:var(--primary)}
.h5-search [type=search]{flex:1;min-width:0;width:100%;height:100%;padding:0;border:0;outline:none;background:transparent;color:var(--on-surface);font-size:14px}
.h5-search [type=search]::placeholder{color:var(--on-surface-variant)}
.h5-search [type=search]::-webkit-search-cancel-button{display:none}
.h5-search [type=button]{width:24px;font-size:20px}
.board-tabs{display:flex;align-items:stretch;overflow-x:auto;scrollbar-width:none;height:50px;padding:0 var(--page-margin);border-bottom:1px solid var(--outline-variant)}
.board-tabs [type=button]{flex:1 0 52px;position:relative;display:flex;flex-direction:column;align-items:center;gap:var(--space-xs);padding:var(--space-xs) 0;line-height:1.4;font-size:11px;color:var(--on-surface-variant);white-space:nowrap}
.board-tabs img,.board-tabs svg{width:20px;height:20px;object-fit:contain}
.board-tabs [aria-pressed=true]{color:var(--primary);font-weight:600}
.board-tabs [aria-pressed=true]::after{content:'';position:absolute;inset:auto 0 0;height:2px;background:var(--primary)}
.catalog-body{flex:1;display:flex;min-height:0;overflow:hidden}
.category-rail{flex:0 0 88px;overflow-y:auto;scrollbar-width:none;padding:var(--space-sm) 0;background:var(--surface-container-low);border-right:1px solid var(--outline-variant)}
.category-rail [type=button]{justify-content:flex-start;width:100%;min-height:48px;padding:var(--space-sm) var(--space-md);border-left:2px solid transparent;text-align:left;font-size:12px;color:var(--on-surface-variant);overflow-wrap:anywhere}
.category-rail [aria-pressed=true]{border-left-color:var(--primary);background:var(--surface-container-lowest);color:var(--primary);font-weight:600}
.catalog-results{flex:1;min-width:0;overflow-y:auto;overscroll-behavior:contain;padding:0 var(--space-md) var(--space-xl)}
.filter-row{display:flex;align-items:center;justify-content:space-between;gap:var(--space-sm);min-height:48px;padding:var(--space-sm) 0}
.fine-filters{display:flex;align-items:center;gap:var(--space-xs);overflow-x:auto;scrollbar-width:none}
.fine-filters [type=button],.category-total{flex:none;min-height:28px;padding:var(--space-xs) var(--space-md);border-radius:var(--radius-full);background:var(--surface-container-low);color:var(--on-surface-variant);font-size:12px;white-space:nowrap}
.fine-filters [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}
.category-total{display:inline-flex;align-items:center;padding-inline:var(--space-sm);background:var(--surface-container);font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.product-card{display:flex;align-items:center;gap:var(--space-md);padding:var(--space-md);width:100%;border:1px solid var(--outline-variant);border-radius:var(--radius-md);background:var(--surface-container-lowest);text-align:left;transition:border-color var(--motion-state)}
.product-card:hover{border-color:var(--secondary)}
.product-card+.product-card{margin-top:var(--space-md)}
.product-thumb{flex:none;width:80px;height:80px;aspect-ratio:1;object-fit:contain;border-radius:var(--radius-sm)}
.no-image{background:var(--surface-container-low)}
.product-copy{display:grid;flex:1;min-width:0;gap:var(--space-xs)}
.product-copy strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--on-surface);font-size:14px;font-weight:600}
.product-copy p{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;color:var(--on-surface-variant);font-size:12px}
.product-code{display:flex;min-width:0;gap:var(--space-xs);color:var(--secondary);font:12px/1.4 var(--font-mono);white-space:nowrap}
.product-code-number{min-width:0;overflow:hidden;text-overflow:ellipsis}
.catalog-cover,.cases-hero{position:relative;overflow:hidden;display:flex;align-items:center;background:var(--surface-container-low)}
.catalog-cover{width:100%;aspect-ratio:2.6/1}
.catalog-cover>img,.cases-hero>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.catalog-cover-copy,.cases-hero>div{z-index:1;padding:var(--space-md) var(--space-xl)}
.catalog-cover-copy p,.cases-hero p{font-size:12px}
.catalog-cover-copy strong{display:block;margin-top:var(--space-xs);font-size:16px;font-weight:600}
.cases-hero{min-height:75px}
.cases-hero h1{font-size:21px;font-weight:600}
@media(max-width:374px){
  .category-rail{flex-basis:72px}
  .category-rail [type=button]{padding-inline:var(--space-sm)}
  .catalog-results{padding-inline:var(--space-sm)}
  .product-card{gap:var(--space-sm);padding:var(--space-sm)}
  .product-thumb{width:72px;height:72px}
}
@media(pointer:coarse){.h5-search [type=search]{font-size:16px}}

/* 8. 产品与预览详情。 */
.detail-view{background:var(--surface)}
.detail-header{position:sticky;top:0;z-index:2;height:52px;display:flex;align-items:center;justify-content:space-between;padding:var(--space-xs) var(--space-sm);border-bottom:1px solid var(--outline-variant);background:var(--surface-container-lowest);color:var(--primary);font-size:14px;font-weight:600}
.detail-spacer{width:44px}
.detail-photo{width:100%;aspect-ratio:16/9;height:auto;object-fit:cover;background:var(--surface-container-low)}
.detail-info{padding:var(--space-lg) var(--page-margin) var(--space-xl)}
.detail-info h1{margin:var(--space-xs) 0 var(--space-md);font-size:18px;font-weight:600;color:var(--primary);overflow-wrap:anywhere}
.detail-label,.detail-fields dt{font-size:12px;color:var(--on-surface-variant)}
.detail-fields>div{display:grid;grid-template-columns:minmax(65px,23%) minmax(0,1fr);align-items:baseline;gap:var(--space-sm);padding:var(--space-sm) 0;border-top:1px solid var(--outline-variant)}
.detail-fields dd{font-size:14px;overflow-wrap:anywhere;white-space:pre-line}
.detail-fields .h5-soft{font-size:12px}
.detail-fields .code-row strong{font-family:var(--font-mono);color:var(--secondary)}
.detail-long{width:100%;height:auto}
.h5-pill{display:inline-flex;background:var(--secondary-container);color:var(--on-secondary-container);border-radius:var(--radius-full);padding:2px var(--space-sm)}
.directory-preview{padding:var(--page-margin)}
.directory-preview h2{font-size:18px;color:var(--primary)}
.directory-preview>div{padding-block:var(--space-sm)}

/* 9. 联系我们。 */
.contact-page{display:flex;flex-direction:column;gap:var(--space-xl);min-height:100%;padding:var(--space-lg) var(--page-margin) var(--space-2xl);background:var(--surface)}
.contact-header{display:flex;align-items:flex-end;justify-content:space-between;gap:var(--space-md)}
.contact-header h1{font-size:24px;line-height:1.35;font-weight:700;color:var(--on-surface)}
.contact-header p,.contact-business header p{margin-top:var(--space-xs);font-size:14px;color:var(--on-surface-variant)}
.contact-badge{flex:none;padding:var(--space-xs) var(--space-md);border-radius:var(--radius-full);background:var(--surface-container);color:var(--on-surface-variant);font-size:11px}
.contact-content{display:grid;gap:var(--space-xl);min-width:0}
.contact-service-list{display:grid;gap:var(--space-md)}
.contact-service{position:relative;display:grid;gap:var(--space-md);padding:var(--space-lg);border:1px solid var(--outline-variant);border-radius:var(--radius-lg);background:var(--surface-container-lowest);transition:border-color var(--motion-state)}
.contact-service:hover,.contact-service:focus-within{border-color:var(--secondary)}
.contact-service-header{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--space-md)}
.contact-service-label{font-size:11px;font-weight:600;color:var(--secondary)}
.contact-service h2,.contact-business h2{font-size:20px;line-height:1.4;font-weight:600}
.contact-service h2{margin-top:var(--space-xs)}
.contact-points{display:flex;flex-wrap:wrap;gap:var(--space-xs) var(--space-md);padding:0;margin:0;list-style:none}
.contact-points li{position:relative;padding-left:10px;font-size:12px;line-height:1.5;letter-spacing:.01em;color:var(--on-surface-variant)}
/* 小圆点跟随文字颜色，浅色预览卡上也能保持精致可见。 */
.contact-points li::before{content:'';position:absolute;left:0;top:.62em;width:3px;height:3px;border-radius:50%;background:currentColor;opacity:.55}
/* 公众号说明逐行展示，保持二维码卡右侧文案的阅读节奏。 */
.contact-business-points{display:grid;gap:var(--space-xs)}
.contact-service-visual{display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:var(--radius-md);background:var(--secondary-container);color:var(--on-secondary-container)}
.contact-service-visual[data-tone=mint]{background:var(--tertiary-container);color:var(--on-tertiary-container)}
.contact-service-caption{justify-content:space-between;width:100%;padding-top:var(--space-sm);border-top:1px solid var(--outline-variant);font-size:12px;color:var(--on-surface-variant);text-align:left}
/* 服务卡整卡响应点击，同时保留原生按钮的键盘和可访问名称。 */
.contact-service-caption::after{content:'';position:absolute;inset:0;border-radius:var(--radius-lg)}
.contact-service-caption svg{width:16px;height:16px;color:var(--primary)}
.contact-service-preview{padding:var(--space-lg);border-radius:var(--radius-md);background:var(--secondary-container);color:var(--on-secondary-container)}
.contact-service-preview[data-tone=mint]{background:var(--tertiary-container);color:var(--on-tertiary-container)}
.contact-service-preview h3{font-size:18px;margin-top:var(--space-xs)}
.contact-service-preview .contact-points{margin-top:var(--space-sm)}
.contact-service-preview .contact-points li{color:inherit}
.contact-business{display:grid;gap:var(--space-md)}
.contact-business-card{display:flex;align-items:center;gap:var(--space-lg);padding:var(--space-lg);border:1px solid var(--outline-variant);border-radius:var(--radius-xl);background:var(--surface-container-lowest)}
.contact-qr-placeholder,.contact-qr-image{flex:none;width:112px;aspect-ratio:1;border:1px solid var(--outline-variant);border-radius:var(--radius-md);background:var(--surface-container-low)}
.contact-qr-image{object-fit:contain;padding:var(--space-xs)}
.contact-qr-placeholder{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-xs);color:var(--on-surface-variant);font-size:11px}
.contact-qr-placeholder svg{width:36px;height:36px;color:var(--primary);stroke-width:1.25}
.contact-business-copy{display:grid;justify-items:start;gap:var(--space-sm);flex:1;min-width:0;overflow-wrap:anywhere}
.contact-business-copy h3{font-size:16px;font-weight:600}
.contact-business-copy p{font-size:12px;color:var(--on-surface-variant)}
.contact-primary{min-height:40px;padding:var(--space-sm) var(--space-lg);border-radius:var(--radius-full);background:var(--primary);color:var(--on-primary);font-size:13px;font-weight:600;transition:background-color var(--motion-state)}
.contact-primary:hover{background:var(--primary-container)}
.h5-dialog a:not([download]){color:var(--secondary);text-decoration:underline;overflow-wrap:anywhere}
@media(max-width:374px){
  .contact-business-card{gap:var(--space-md);padding:var(--space-md)}
  .contact-primary{padding-inline:var(--space-md)}
}
@media(pointer:coarse){.contact-primary{min-height:44px}}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}
</style>
