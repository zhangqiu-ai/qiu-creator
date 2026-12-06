/*
 * qiu-creator Mobile (iPhone + iPad) Interactive Prototype Logic
 * Self-contained vanilla JS for file:// — zero network dependencies, synthetic data only.
 */
(function () {
  'use strict';

  /* =========================================================================
     1. Exact Platform Icons (@qiu-creator/platform-icons glyphs)
     ========================================================================= */
  const PLATFORM_PATHS = {
    xiaohongshu:
      'M22.405 9.879c.002.016.01.02.07.019h.725a.797.797 0 0 0 .78-.972.794.794 0 0 0-.884-.618.795.795 0 0 0-.692.794c0 .101-.002.666.001.777zm-11.509 4.808c-.203.001-1.353.004-1.685.003a2.528 2.528 0 0 1-.766-.126.025.025 0 0 0-.03.014L7.7 16.127a.025.025 0 0 0 .01.032c.111.06.336.124.495.124.66.01 1.32.002 1.981 0 .01 0 .02-.006.023-.015l.712-1.545a.025.025 0 0 0-.024-.036zM.477 9.91c-.071 0-.076.002-.076.01a.834.834 0 0 0-.01.08c-.027.397-.038.495-.234 3.06-.012.24-.034.389-.135.607-.026.057-.033.042.003.112.046.092.681 1.523.787 1.74.008.015.011.02.017.02.008 0 .033-.026.047-.044.147-.187.268-.391.371-.606.306-.635.44-1.325.486-1.706.014-.11.021-.22.03-.33l.204-2.616.022-.293c.003-.029 0-.033-.03-.034zm7.203 3.757a1.427 1.427 0 0 1-.135-.607c-.004-.084-.031-.39-.235-3.06a.443.443 0 0 0-.01-.082c-.004-.011-.052-.008-.076-.008h-1.48c-.03.001-.034.005-.03.034l.021.293c.076.982.153 1.964.233 2.946.05.4.186 1.085.487 1.706.103.215.223.419.37.606.015.018.037.051.048.049.02-.003.742-1.642.804-1.765.036-.07.03-.055.003-.112zm3.861-.913h-.872a.126.126 0 0 1-.116-.178l1.178-2.625a.025.025 0 0 0-.023-.035l-1.318-.003a.148.148 0 0 1-.135-.21l.876-1.954a.025.025 0 0 0-.023-.035h-1.56c-.01 0-.02.006-.024.015l-.926 2.068c-.085.169-.314.634-.399.938a.534.534 0 0 0-.02.191.46.46 0 0 0 .23.378.981.981 0 0 0 .46.119h.59c.041 0-.688 1.482-.834 1.972a.53.53 0 0 0-.023.172.465.465 0 0 0 .23.398c.15.092.342.12.475.12l1.66-.001c.01 0 .02-.006.023-.015l.575-1.28a.025.025 0 0 0-.024-.035zm-6.93-4.937H3.1a.032.032 0 0 0-.034.033c0 1.048-.01 2.795-.01 6.829 0 .288-.269.262-.28.262h-.74c-.04.001-.044.004-.04.047.001.037.465 1.064.555 1.263.01.02.03.033.051.033.157.003.767.009.938-.014.153-.02.3-.06.438-.132.3-.156.49-.419.595-.765.052-.172.075-.353.075-.533.002-2.33 0-4.66-.007-6.991a.032.032 0 0 0-.032-.032zm11.784 6.896c0-.014-.01-.021-.024-.022h-1.465c-.048-.001-.049-.002-.05-.049v-4.66c0-.072-.005-.07.07-.07h.863c.08 0 .075.004.075-.074V8.393c0-.082.006-.076-.08-.076h-3.5c-.064 0-.075-.006-.075.073v1.445c0 .083-.006.077.08.077h.854c.075 0 .07-.004.07.07v4.624c0 .095.008.084-.085.084-.37 0-1.11-.002-1.304 0-.048.001-.06.03-.06.03l-.697 1.519s-.014.025-.008.036c.006.01.013.008.058.008 1.748.003 3.495.002 5.243.002.03-.001.034-.006.035-.033v-1.539zm4.177-3.43c0 .013-.007.023-.02.024-.346.006-.692.004-1.037.004-.014-.002-.022-.01-.022-.024-.005-.434-.007-.869-.01-1.303 0-.072-.006-.071.07-.07l.733-.003c.041 0 .081.002.12.015.093.025.16.107.165.204.006.431.002 1.153.001 1.153zm2.67.244a1.953 1.953 0 0 0-.883-.222h-.18c-.04-.001-.04-.003-.042-.04V10.21c0-.132-.007-.263-.025-.394a1.823 1.823 0 0 0-.153-.53 1.533 1.533 0 0 0-.677-.71 2.167 2.167 0 0 0-1-.258c-.153-.003-.567 0-.72 0-.07 0-.068.004-.068-.065V7.76c0-.031-.01-.041-.046-.039H17.93s-.016 0-.023.007c-.006.006-.008.012-.008.023v.546c-.008.036-.057.015-.082.022h-.95c-.022.002-.028.008-.03.032v1.481c0 .09-.004.082.082.082h.913c.082 0 .072.128.072.128V11.19s.003.117-.06.117h-1.482c-.068 0-.06.082-.06.082v1.445s-.01.068.064.068h1.457c.082 0 .076-.006.076.079v3.225c0 .088-.007.081.082.081h1.43c.09 0 .082.007.082-.08v-3.27c0-.029.006-.035.033-.035l2.323-.003c.098 0 .191.02.28.061a.46.46 0 0 1 .274.407c.008.395.003.79.003 1.185 0 .259-.107.367-.33.367h-1.218c-.023.002-.029.008-.028.033.184.437.374.871.57 1.303a.045.045 0 0 0 .04.026c.17.005.34.002.51.003.15-.002.517.004.666-.01a2.03 2.03 0 0 0 .408-.075c.59-.18.975-.698.976-1.313v-1.981c0-.128-.01-.254-.034-.38 0 .078-.029-.641-.724-.998z',
    wechat_mp:
      'M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z',
    douyin:
      'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z',
    channels:
      'M6.6607 18.9641C6.61877 18.9147 6.56632 18.8464 6.5045 18.7545C6.2667 18.4009 5.99019 17.8492 5.70035 17.1274C5.12527 15.6952 4.56176 13.7552 4.16416 11.8007C3.76442 9.83556 3.54827 7.93245 3.62744 6.55749C3.66773 5.85789 3.77997 5.39553 3.90955 5.14053C3.93885 5.08288 3.96453 5.04507 3.98332 5.02166C3.9913 5.01173 3.99778 5.00472 4.00249 5C4.29419 5.00083 4.74151 5.16186 5.35824 5.65098C5.95837 6.12695 6.6084 6.82548 7.28541 7.68296C8.52093 9.24783 9.74868 11.2146 10.8369 13.009C10.6575 13.3241 10.4674 13.6685 10.2721 14.0226C10.1805 14.1886 10.0877 14.3568 9.99429 14.5251C9.57514 15.2801 9.13019 16.0616 8.66979 16.7698C8.20474 17.4853 7.75161 18.0822 7.3264 18.4904C7.02581 18.7788 6.80541 18.9093 6.6607 18.9641ZM12.0002 11.0762C11.0381 9.51354 9.95752 7.83986 8.85513 6.44361C8.1338 5.53 7.37382 4.69689 6.60102 4.08398C5.8464 3.4855 4.9586 3 4.00024 3C3.07752 3 2.46447 3.56952 2.12656 4.23447C1.8115 4.85447 1.67684 5.64211 1.63075 6.44251C1.53717 8.06755 1.79036 10.1644 2.2043 12.1993C2.62038 14.2448 3.21487 16.3048 3.84438 17.8726C4.15683 18.6508 4.49426 19.3491 4.84482 19.8705C5.01895 20.1295 5.22203 20.3838 5.45774 20.5834C5.68336 20.7745 6.03975 21 6.50023 21C7.39472 21 8.14787 20.4741 8.7113 19.9333C9.29983 19.3684 9.8507 18.6228 10.3466 17.8599C10.8472 17.0898 11.3203 16.2571 11.7429 15.4958C11.8284 15.3418 11.9114 15.1916 11.9919 15.0457C12 15.0606 12.008 15.0757 12.0161 15.0907C12.0845 15.2186 12.1548 15.3497 12.2269 15.4839C12.6352 16.2436 13.093 17.0787 13.584 17.8512C14.0705 18.6168 14.6191 19.3686 15.2225 19.9387C15.8116 20.4953 16.5815 21 17.5002 21C17.9607 21 18.3171 20.7745 18.5427 20.5834C18.7784 20.3838 18.9815 20.1295 19.1556 19.8705C19.5062 19.3492 19.8436 18.6508 20.1561 17.8726C20.7856 16.3049 21.3802 14.2448 21.7963 12.1993C22.2102 10.1645 22.4635 8.06756 22.3699 6.44252C22.3238 5.64211 22.1892 4.85447 21.8741 4.23447C21.5362 3.5695 20.9231 3 20.0004 3C19.042 3 18.1542 3.48548 17.3995 4.08397C16.6267 4.69687 15.8667 5.52998 15.1453 6.4436C14.0429 7.83985 12.9623 9.51354 12.0002 11.0762ZM13.1622 13.0111C14.2508 11.2161 15.479 9.24844 16.715 7.68297C17.3921 6.8255 18.0421 6.12696 18.6423 5.651C19.259 5.16187 19.7064 5.00082 19.9982 5C20.0029 5.00471 20.0093 5.01173 20.0173 5.02167C20.0361 5.04507 20.0618 5.08288 20.0911 5.14053C20.2207 5.39552 20.3329 5.85789 20.3732 6.55748C20.4524 7.93244 20.2362 9.83555 19.8364 11.8006C19.4388 13.7552 18.8753 15.6951 18.3001 17.1274C18.0103 17.8492 17.7338 18.4008 17.496 18.7545C17.4304 18.852 17.3754 18.9229 17.3322 18.9729C17.1588 18.9214 16.9153 18.7865 16.596 18.4849C16.1696 18.0821 15.7249 17.4913 15.2719 16.7785C14.8233 16.0726 14.3952 15.2935 13.9885 14.537C13.9214 14.4121 13.8545 14.2872 13.7881 14.163C13.5732 13.7617 13.3626 13.3683 13.1622 13.0111Z',
  };

  const PLATFORMS = [
    { id: 'wechat_mp', name: '公眾號', color: '#07C160', ratio: '2.35:1', titleMax: 64 },
    { id: 'xiaohongshu', name: '小紅書', color: '#FF2442', ratio: '3:4', titleMax: 20 },
    { id: 'douyin', name: '抖音', color: '#111114', ratio: '9:16', titleMax: 30 },
    { id: 'channels', name: '視頻號', color: '#FA9D3B', ratio: '3:4', titleMax: 30 },
  ];

  function platformIconSvg(platformId, size) {
    const s = size || 16;
    if (platformId === 'douyin') {
      const g = Math.round(s * 0.72);
      return `<span class="picon picon--douyin" style="width:${s}px;height:${s}px" aria-hidden="true">
        <svg width="${g}" height="${g}" viewBox="0 0 24 24">
          <path d="${PLATFORM_PATHS.douyin}" fill="#25F4EE" transform="translate(-0.9,-0.7)"/>
          <path d="${PLATFORM_PATHS.douyin}" fill="#FE2C55" transform="translate(0.9,0.7)"/>
          <path d="${PLATFORM_PATHS.douyin}" fill="#FFFFFF"/>
        </svg>
      </span>`;
    }
    const meta = PLATFORMS.find((p) => p.id === platformId) || PLATFORMS[0];
    const scale = platformId === 'xiaohongshu' ? 0.88 : 0.7;
    const g = Math.round(s * scale);
    return `<span class="picon" style="width:${s}px;height:${s}px;background:${meta.color}" aria-hidden="true">
      <svg width="${g}" height="${g}" viewBox="0 0 24 24">
        <path d="${PLATFORM_PATHS[platformId]}" fill="#FFFFFF"/>
      </svg>
    </span>`;
  }

  /* =========================================================================
     2. Clean Line Icons (24x24, stroke 1.75)
     ========================================================================= */
  const ICONS = {
    works: '<rect x="3.5" y="4" width="17" height="16" rx="3"/><path d="M8 9h8M8 13h6M8 17h4"/>',
    assets:
      '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="9.5" r="1.5"/><path d="m20 15-4.5-4.5-4.5 4.5-2-2-5 5"/>',
    conn: '<path d="M5 12.5a7 7 0 0 1 14 0"/><path d="M8.5 15.5a3.5 3.5 0 0 1 7 0"/><circle cx="12" cy="18.5" r="1.2" fill="currentColor" stroke="none"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
    chevronLeft: '<path d="m15 18-6-6 6-6"/>',
    sidebar: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
    sparkle:
      '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-4.8"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    send: '<path d="M21 3 10 14"/><path d="m21 3-7 18-4-7-7-4 18-7z"/>',
    shield:
      '<path d="M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3z"/><path d="m9.5 12 1.8 1.8 3.5-3.6"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    folder:
      '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    iphone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    ipad: '<rect x="3" y="5" width="18" height="14" rx="2.2"/><path d="M18.5 11v2"/>',
    ipadPort: '<rect x="5" y="3" width="14" height="18" rx="2.2"/><path d="M11 18.5h2"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    upload:
      '<path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    image:
      '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-5 5-2-2-6 6"/>',
  };

  function iconSvg(name, size) {
    const s = size || 18;
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  }

  /* =========================================================================
     3. Editorial Artwork Generator (100% Local Crisp Vector Illustrations)
     ========================================================================= */
  function coverArtwork(kind, aspect) {
    const vb = aspect === 'wide' ? '0 0 470 200' : '0 0 320 200';
    const w = aspect === 'wide' ? 470 : 320;
    const schemes = {
      macDesk: {
        bg1: '#EAE8F2',
        bg2: '#D8D4E8',
        acc: '#6C58A8',
        sub: '#242429',
        shapes: `
          <rect x="${w * 0.14}" y="38" width="${w * 0.72}" height="122" rx="14" fill="#FFFFFF" opacity="0.92"/>
          <rect x="${w * 0.19}" y="58" width="${w * 0.34}" height="10" rx="5" fill="#242429" opacity="0.82"/>
          <rect x="${w * 0.19}" y="78" width="${w * 0.56}" height="7" rx="3.5" fill="#64646F" opacity="0.35"/>
          <rect x="${w * 0.19}" y="93" width="${w * 0.48}" height="7" rx="3.5" fill="#64646F" opacity="0.28"/>
          <rect x="${w * 0.19}" y="116" width="84" height="24" rx="8" fill="#6C58A8" opacity="0.9"/>
          <circle cx="${w * 0.76}" cy="128" r="18" fill="#1A6E4F" opacity="0.18"/>
          <circle cx="${w * 0.76}" cy="128" r="8" fill="#1A6E4F"/>
        `,
      },
      kyoto: {
        bg1: '#F3E9DE',
        bg2: '#E7D1BC',
        acc: '#B44B32',
        sub: '#3A2E28',
        shapes: `
          <circle cx="${w * 0.74}" cy="66" r="36" fill="#D96B43" opacity="0.82"/>
          <path d="M0 155 Q ${w * 0.28} 105 ${w * 0.55} 145 T ${w} 135 L ${w} 200 L 0 200 Z" fill="#5D4A3F" opacity="0.25"/>
          <path d="M0 175 Q ${w * 0.36} 128 ${w * 0.72} 165 T ${w} 158 L ${w} 200 L 0 200 Z" fill="#3A2E28" opacity="0.65"/>
          <rect x="${w * 0.22}" y="84" width="12" height="90" fill="#B44B32"/>
          <rect x="${w * 0.42}" y="84" width="12" height="90" fill="#B44B32"/>
          <rect x="${w * 0.16}" y="76" width="${w * 0.34}" height="12" rx="4" fill="#B44B32"/>
          <rect x="${w * 0.2}" y="98" width="${w * 0.26}" height="8" rx="3" fill="#B44B32"/>
        `,
      },
      coffee: {
        bg1: '#ECEAE3',
        bg2: '#DDD8CC',
        acc: '#85580F',
        sub: '#2C2824',
        shapes: `
          <circle cx="${w * 0.5}" cy="108" r="56" fill="#FFFFFF" opacity="0.9"/>
          <circle cx="${w * 0.5}" cy="108" r="42" fill="#8A5A36"/>
          <circle cx="${w * 0.5}" cy="108" r="32" fill="#C49A6C" opacity="0.45"/>
          <path d="M${w * 0.5 - 12} 96 C ${w * 0.5} 84, ${w * 0.5 + 14} 112, ${w * 0.5} 122" stroke="#F6F2EB" stroke-width="4" fill="none" stroke-linecap="round"/>
        `,
      },
      tailscale: {
        bg1: '#E3EFE9',
        bg2: '#CBE4D8',
        acc: '#1A6E4F',
        sub: '#1E2D27',
        shapes: `
          <line x1="${w * 0.25}" y1="100" x2="${w * 0.5}" y2="100" stroke="#1A6E4F" stroke-width="3" stroke-dasharray="5 5"/>
          <line x1="${w * 0.5}" y1="100" x2="${w * 0.75}" y2="100" stroke="#1A6E4F" stroke-width="3"/>
          <rect x="${w * 0.14}" y="72" width="66" height="56" rx="12" fill="#FFFFFF"/>
          <rect x="${w * 0.43}" y="80" width="44" height="40" rx="10" fill="#1A6E4F"/>
          <rect x="${w * 0.71}" y="68" width="44" height="64" rx="10" fill="#242429"/>
          <circle cx="${w * 0.5}" cy="100" r="6" fill="#FFFFFF"/>
        `,
      },
      videoReel: {
        bg1: '#23232C',
        bg2: '#14141A',
        acc: '#FA9D3B',
        sub: '#FFFFFF',
        shapes: `
          <circle cx="${w * 0.25}" cy="56" r="64" fill="#6C58A8" opacity="0.32"/>
          <circle cx="${w * 0.78}" cy="150" r="70" fill="#FA9D3B" opacity="0.26"/>
          <circle cx="${w * 0.5}" cy="100" r="28" fill="rgba(255,255,255,0.16)"/>
          <polygon points="${w * 0.5 - 7},88 ${w * 0.5 + 13},100 ${w * 0.5 - 7},112" fill="#FFFFFF"/>
        `,
      },
      aiArt: {
        bg1: '#27203A',
        bg2: '#4B3A78',
        acc: '#B5A4ED',
        sub: '#FFFFFF',
        shapes: `
          <circle cx="${w * 0.32}" cy="84" r="56" fill="#B5A4ED" opacity="0.45"/>
          <circle cx="${w * 0.68}" cy="120" r="62" fill="#64C89B" opacity="0.3"/>
          <rect x="${w * 0.22}" y="58" width="${w * 0.56}" height="84" rx="16" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.28)"/>
        `,
      },
    };
    const sc = schemes[kind] || schemes.macDesk;
    const gid = 'g_' + kind + '_' + Math.floor(Math.random() * 100000);
    return `<svg viewBox="${vb}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${sc.bg1}"/>
          <stop offset="100%" stop-color="${sc.bg2}"/>
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#${gid})"/>
      ${sc.shapes}
    </svg>`;
  }

  /* =========================================================================
     4. Synthetic Data (Traditional Chinese, Matches qiu-creator Domain)
     ========================================================================= */
  const PROJECTS = [
    { id: 'all', name: '全部', color: null },
    { id: 'qiuge', name: '秋哥助手', color: '#6C58A8' },
    { id: 'kyoto', name: '京都旅行', color: '#D96B43' },
    { id: 'uncategorized', name: '未分類', color: '#8C8C97' },
    { id: 'trash', name: '回收站', color: '#B42323' },
  ];

  const INITIAL_WORKS = [
    {
      id: 'w1',
      title: '為什麼我把個人創作工作台留在 Mac 本機，再用 iPhone 隨身審稿',
      project: 'qiuge',
      projectName: '秋哥助手',
      type: 'article',
      typeLabel: '文章',
      status: 'ready',
      statusLabel: '待發布',
      updated: '10 分鐘前',
      words: 1840,
      revision: 14,
      art: 'macDesk',
      platforms: { wechat_mp: 'ok', xiaohongshu: 'ok', douyin: 'warn', channels: 'none' },
      excerpt:
        '雲端筆記很方便，但寫長文、管素材、發公眾號草稿箱時，把原稿與媒體留在自己的 Mac 上才真正安心。',
      paragraphs: [
        '過去兩年我試過幾乎所有雲端寫作工具，最後還是把所有 Markdown 原稿與圖片素材搬回了常開的 Mac Studio。原因很單純：檔案在自己磁碟裡，寫到一半不會突然斷線，也不怕平台改規則。',
        '真正改變節奏的，是幫 Mac 配上一個輕量的 iPhone 與 iPad 隨身審稿台。通勤路上用手機改兩句開場白、請 AI 幫忙精簡公眾號摘要，回家打開 Mac 就能接著排版，完全沒有版本打架。',
        '安全邊界也因此變得非常清楚：雲端 AI 金鑰與公眾號草稿箱密鑰只存放在 Mac 的 Keychain 裡，手機端透過 Tailscale 加密通道與最小權限權杖連線，既輕快又不用擔心密鑰外流。',
      ],
      variants: {
        wechat_mp: {
          title: '把創作原稿留在 Mac 本機：我的三端隨身審稿工作流',
          followTitle: false,
          summary:
            '原稿與媒體永遠存在自己的 Mac 上，iPhone 與 iPad 透過 Tailscale 隨身審稿、叫 AI 改寫並一鍵傳送到公眾號草稿箱。',
          tags: ['本機優先', 'Mac工作流', 'AI創作'],
          suggestions: ['效率工具', '獨立開發', '公眾號排版'],
          coverSource: '正文圖片',
        },
        xiaohongshu: {
          title: '拒絕雲端焦慮！Mac+iPhone 本機創作工作台',
          followTitle: false,
          summary: '',
          tags: ['效率工具', 'Mac必裝', '數位生活'],
          suggestions: ['iPad生產力', '自媒體工具'],
          coverSource: 'AI 配圖',
        },
        douyin: {
          title: '自媒體必看：原稿存在 Mac，手機隨時改稿發草稿箱',
          followTitle: false,
          summary: '三端同步不靠第三方雲端，所有素材原檔都在自己電腦裡。',
          tags: ['創作工具', 'Mac技巧'],
          suggestions: ['自媒體乾貨'],
          coverSource: '正文圖片',
        },
        channels: {
          title: '為什麼我把個人創作工作台留在 Mac 本機，再用 iPhone 隨身審稿',
          followTitle: true,
          summary: '',
          tags: ['Mac工作流'],
          suggestions: ['AI輔助寫作'],
          coverSource: '素材庫',
        },
      },
    },
    {
      id: 'w2',
      title: '京都哲學之道清晨散步：五個避開人潮的取景機位',
      project: 'kyoto',
      projectName: '京都旅行',
      type: 'post',
      typeLabel: '貼圖',
      status: 'review',
      statusLabel: '待審核',
      updated: '2 小時前',
      words: 620,
      revision: 8,
      art: 'kyoto',
      platforms: { wechat_mp: 'warn', xiaohongshu: 'ok', douyin: 'none', channels: 'ok' },
      excerpt: '早上六點半從銀閣寺入口往南走，水面還沒起風，石橋與紅葉的倒影最乾淨。',
      paragraphs: [
        '早上六點半從銀閣寺入口往南走，哲學之道還沒迎來旅遊團，水渠邊的石橋與晨霧是最耐看的時刻。',
        '第二個機位在法然院參道轉角，用 50mm 鏡頭稍微退後兩步，可以把苔蘚屋頂與清晨斜射的陽光一起收進畫面。',
        '拍完順路去附近的自家烘焙咖啡館吃早餐，趁記憶還溫熱，在 iPad 上把九張精選圖的順序與圖說整理好。',
      ],
      variants: {
        wechat_mp: {
          title: '京都哲學之道清晨散步：五個避開人潮的取景機位',
          followTitle: true,
          summary: '整理五個早上六點半最適合拍攝哲學之道的安靜機位與鏡頭焦段建議。',
          tags: ['京都旅行', '街頭攝影'],
          suggestions: ['日本自由行', '清晨散步'],
          coverSource: '正文圖片',
        },
        xiaohongshu: {
          title: '京都清晨 6:30｜哲學之道 5 個無人神仙機位',
          followTitle: false,
          summary: '',
          tags: ['京都攻略', '攝影機位', '日本旅行'],
          suggestions: ['小眾景點', '哲學之道'],
          coverSource: '正文圖片',
        },
        douyin: {
          title: '京都哲學之道清晨散步：五個避開人潮的取景機位',
          followTitle: true,
          summary: '清晨六點半的京都，完全沒有遊客的哲學之道。',
          tags: ['京都旅行'],
          suggestions: ['旅行vlog'],
          coverSource: '正文圖片',
        },
        channels: {
          title: '清晨六點半的京都哲學之道，五個安靜機位分享',
          followTitle: false,
          summary: '用 50mm 鏡頭記錄晨光裡的哲學之道與法然院。',
          tags: ['京都', '旅行攝影'],
          suggestions: ['城市漫步'],
          coverSource: '正文圖片',
        },
      },
    },
    {
      id: 'w3',
      title: 'Tailscale 零公網暴露：三分鐘連回常開的 Mac Studio',
      project: 'qiuge',
      projectName: '秋哥助手',
      type: 'article',
      typeLabel: '文章',
      status: 'published',
      statusLabel: '已發布',
      updated: '昨天 21:40',
      words: 2310,
      revision: 22,
      art: 'tailscale',
      platforms: { wechat_mp: 'ok', xiaohongshu: 'ok', douyin: 'ok', channels: 'ok' },
      excerpt: '不開路由器通訊埠轉發、不買公網伺服器，就能讓 iPhone 與 iPad 穩定存取本機 API。',
      paragraphs: [
        '想讓家裡的 Mac Studio 提供穩定的遠端服務，最省心的方案不是買公網 IP，而是用 Tailscale 建立點對點加密網狀網路。',
        '搭配應用層可撤銷的最小權限權杖，即使手機臨時遺失，在 Mac 上一鍵撤銷該裝置憑證即可立即阻斷存取。',
      ],
      variants: {
        wechat_mp: {
          title: 'Tailscale 零公網暴露：三分鐘連回常開的 Mac Studio',
          followTitle: true,
          summary: '不開公網通訊埠，用 Tailscale + 最小權限權杖讓手機安全連回 Mac 創作服務。',
          tags: ['Tailscale', 'Mac伺服器'],
          suggestions: ['內網穿透', '隱私安全'],
          coverSource: '正文圖片',
        },
        xiaohongshu: {
          title: '不花錢不開公網！手機直連家裡 Mac 教學',
          followTitle: false,
          summary: '',
          tags: ['Tailscale', 'Mac技巧'],
          suggestions: ['遠端辦公'],
          coverSource: 'AI 配圖',
        },
        douyin: {
          title: '三分鐘搞定手機安全連回家裡 Mac Studio',
          followTitle: false,
          summary: '全程點對點加密，延遲只有十幾毫秒。',
          tags: ['科技技巧'],
          suggestions: ['蘋果生態'],
          coverSource: '正文圖片',
        },
        channels: {
          title: 'Tailscale 零公網暴露：三分鐘連回常開的 Mac Studio',
          followTitle: true,
          summary: '不暴露公網端口的安全自架指南。',
          tags: ['MacStudio'],
          suggestions: ['網路安全'],
          coverSource: '正文圖片',
        },
      },
    },
    {
      id: 'w4',
      title: '60 秒短片分鏡：手沖淺焙耶加雪菲的注水節奏',
      project: 'uncategorized',
      projectName: '未分類',
      type: 'video',
      typeLabel: '視頻',
      status: 'draft',
      statusLabel: '創作中',
      updated: '3 天前',
      words: 340,
      revision: 4,
      art: 'videoReel',
      platforms: { wechat_mp: 'none', xiaohongshu: 'warn', douyin: 'ok', channels: 'ok' },
      excerpt: '三段式注水＋92°C 水溫特寫，用 AI 影片理解自動標出關鍵時間點與標題建議。',
      paragraphs: [
        '00:00–00:12 磨豆與乾香特寫，保留環境收音讓畫面先安靜下來。',
        '00:13–00:38 悶蒸 30 秒，中心小水流畫圈注水至 150ml，展現粉層膨脹的微距細節。',
      ],
      variants: {
        wechat_mp: {
          title: '60 秒短片分鏡：手沖淺焙耶加雪菲的注水節奏',
          followTitle: true,
          summary: '',
          tags: ['手沖咖啡'],
          suggestions: ['咖啡日常'],
          coverSource: '正文圖片',
        },
        xiaohongshu: {
          title: '60秒看懂淺焙手沖注水節奏☕️',
          followTitle: false,
          summary: '',
          tags: ['手沖咖啡', '居家咖啡館'],
          suggestions: ['耶加雪菲'],
          coverSource: '正文圖片',
        },
        douyin: {
          title: '手沖淺焙耶加雪菲：三段式注水完整節奏',
          followTitle: false,
          summary: '92度水溫、粉水比 1:15，在家也能沖出花果香。',
          tags: ['手沖咖啡', '咖啡教學'],
          suggestions: ['日常vlog'],
          coverSource: '正文圖片',
        },
        channels: {
          title: '一分鐘手沖淺焙咖啡：三段注水節奏',
          followTitle: false,
          summary: '從悶蒸到收尾，保留完整水流聲與參數。',
          tags: ['咖啡', '生活美學'],
          suggestions: ['手沖'],
          coverSource: '正文圖片',
        },
      },
    },
    {
      id: 'w5',
      title: '舊版排版筆記（已移入回收站）',
      project: 'trash',
      projectName: '回收站',
      type: 'article',
      typeLabel: '文章',
      status: 'draft',
      statusLabel: '30 天後刪除',
      updated: '5 天前',
      words: 410,
      revision: 2,
      art: 'coffee',
      platforms: { wechat_mp: 'none', xiaohongshu: 'none', douyin: 'none', channels: 'none' },
      excerpt: '早期測試用的公眾號樣式草稿，已由素箋主題取代。',
      paragraphs: ['這是一份已移至回收站的舊草稿，可在 30 天內隨時還原。'],
      variants: {
        wechat_mp: {
          title: '舊版排版筆記',
          followTitle: true,
          summary: '',
          tags: [],
          suggestions: [],
          coverSource: '正文圖片',
        },
        xiaohongshu: {
          title: '舊版排版筆記',
          followTitle: true,
          summary: '',
          tags: [],
          suggestions: [],
          coverSource: '正文圖片',
        },
        douyin: {
          title: '舊版排版筆記',
          followTitle: true,
          summary: '',
          tags: [],
          suggestions: [],
          coverSource: '正文圖片',
        },
        channels: {
          title: '舊版排版筆記',
          followTitle: true,
          summary: '',
          tags: [],
          suggestions: [],
          coverSource: '正文圖片',
        },
      },
    },
  ];

  const ASSETS = [
    {
      id: 'a1',
      name: 'mac-studio-desk.png',
      kind: 'image',
      ai: false,
      meta: '3840×2160 · 2.4 MB',
      art: 'macDesk',
    },
    {
      id: 'a2',
      name: 'kyoto-torii-dawn.jpg',
      kind: 'image',
      ai: false,
      meta: '4032×3024 · 3.1 MB',
      art: 'kyoto',
    },
    {
      id: 'a3',
      name: 'ai-cover-purple.png',
      kind: 'ai',
      ai: true,
      meta: '2350×1000 · AI 配圖',
      art: 'aiArt',
    },
    {
      id: 'a4',
      name: 'pourover-92c.mp4',
      kind: 'video',
      ai: false,
      duration: '00:58',
      meta: '1080p 60fps · 42 MB',
      art: 'videoReel',
    },
    {
      id: 'a5',
      name: 'tailscale-mesh.png',
      kind: 'image',
      ai: false,
      meta: '2400×1400 · 860 KB',
      art: 'tailscale',
    },
    {
      id: 'a6',
      name: 'morning-latte.jpg',
      kind: 'image',
      ai: false,
      meta: '3024×3024 · 1.9 MB',
      art: 'coffee',
    },
    {
      id: 'a7',
      name: 'ai-hero-editorial.png',
      kind: 'ai',
      ai: true,
      meta: '1500×2000 · AI 配圖',
      art: 'aiArt',
    },
    {
      id: 'a8',
      name: 'kyoto-walk-broll.mp4',
      kind: 'video',
      ai: false,
      duration: '01:24',
      meta: '4K 30fps · 118 MB',
      art: 'kyoto',
    },
    {
      id: 'a9',
      name: 'workspace-light.png',
      kind: 'image',
      ai: false,
      meta: '3200×1800 · 1.7 MB',
      art: 'macDesk',
    },
  ];

  /* =========================================================================
     5. Application State
     ========================================================================= */
  const state = {
    device: 'iphone', // 'iphone' | 'ipad-landscape' | 'ipad-portrait'
    theme: 'light', // 'light' | 'dark'
    fitMode: 'fit', // 'fit' | 'actual'
    tab: 'works', // 'works' | 'assets' | 'connection'
    sidebarOpen: false, // iPad portrait drawer
    projectFilter: 'all',
    typeFilter: 'all', // iPad works type segmented filter
    searchQuery: '',
    assetFilter: 'all', // 'all' | 'image' | 'video' | 'ai'
    activeWorkId: null,
    workStage: 'create', // 'create' | 'adapt' | 'publish'
    selectedParaIdx: 1,
    aiOpen: false,
    aiStreaming: false,
    aiStreamText: '',
    aiDiff: null, // { paraIdx, before, after, actionLabel }
    adaptPlatform: 'wechat_mp',
    publishPlatform: 'wechat_mp',
    wechatTheme: '素箋',
    // QC-224 4-stage WeChat draft delivery state
    draftStatus: 'idle', // 'idle' | 'running' | 'done'
    draftSteps: { layout: 'waiting', images: 'waiting', cover: 'waiting', draft: 'waiting' },
    draftImages: [
      { n: 1, label: '圖 1 · mac-studio-desk.png', status: 'waiting' },
      { n: 2, label: '圖 2 · tailscale-mesh.png', status: 'waiting' },
      { n: 3, label: '圖 3 · ai-cover-purple.png', status: 'waiting' },
    ],
    // Connection & Offline queue
    online: true,
    offlineQueueCount: 0,
    actionSheet: null, // null | 'compose' | 'upload' | { type: 'asset', asset }
    works: JSON.parse(JSON.stringify(INITIAL_WORKS)),
  };

  let draftTimers = [];
  let streamTimer = null;
  let toastTimer = null;

  /* =========================================================================
     6. Helpers
     ========================================================================= */
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function highlightHit(text, q) {
    const safe = escapeHtml(text);
    const trimmed = q.trim();
    if (!trimmed) return safe;
    const escQ = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return safe.replace(new RegExp(escQ, 'gi'), (m) => `<mark class="hit">${m}</mark>`);
  }

  function getActiveWork() {
    return state.works.find((w) => w.id === state.activeWorkId) || state.works[0];
  }

  function showToast(msg) {
    const el = document.getElementById('iosToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-show'), 2200);
  }

  function clearDraftTimers() {
    draftTimers.forEach((t) => clearTimeout(t));
    draftTimers = [];
  }

  function updateStageScale() {
    const stage = document.getElementById('protoStage');
    const scaler = document.getElementById('deviceScaler');
    const frame = document.getElementById('deviceFrame');
    if (!stage || !scaler || !frame) return;

    if (state.fitMode === 'actual') {
      scaler.style.transform = 'scale(1)';
      return;
    }

    const dims = {
      iphone: { w: 417, h: 876 },
      'ipad-landscape': { w: 1222, h: 862 },
      'ipad-portrait': { w: 862, h: 1222 },
    }[state.device];

    const availW = stage.clientWidth - 40;
    const availH = stage.clientHeight - 40;
    const scale = Math.min(1, availW / dims.w, availH / dims.h);
    scaler.style.transform = `scale(${scale.toFixed(4)})`;
  }

  /* =========================================================================
     7. Renderers
     ========================================================================= */
  function renderSidebar() {
    const worksCount = (pid) =>
      state.works.filter((w) => (pid === 'all' ? w.project !== 'trash' : w.project === pid)).length;

    const connLabel = state.online ? 'Mac Studio' : 'Mac 無法連線';
    const connMeta = state.online
      ? 'Tailscale · 延遲 12ms'
      : `離線模式 · ${state.offlineQueueCount} 筆待同步`;

    return `
      <aside class="ipad-sidebar" aria-label="側欄導覽">
        <div class="sidebar-header">
          <span class="sidebar-title">qiu-creator</span>
          <button class="ios-icon-btn ios-icon-btn--accent" data-action="open-compose" aria-label="新建作品">
            ${iconSvg('plus', 18)}
          </button>
        </div>
        <div class="sidebar-scroll">
          <div class="sidebar-section-label">作品</div>
          <button class="sidebar-item" data-action="sidebar-project" data-project="all" aria-current="${state.tab === 'works' && state.projectFilter === 'all' ? 'page' : 'false'}">
            <span class="sidebar-item__icon">${iconSvg('works', 18)}</span>
            <span class="sidebar-item__label">全部作品</span>
            <span class="sidebar-item__count">${worksCount('all')}</span>
          </button>
          <button class="sidebar-item" data-action="sidebar-project" data-project="uncategorized" aria-current="${state.tab === 'works' && state.projectFilter === 'uncategorized' ? 'page' : 'false'}">
            <span class="sidebar-item__icon">${iconSvg('folder', 18)}</span>
            <span class="sidebar-item__label">未分類</span>
            <span class="sidebar-item__count">${worksCount('uncategorized')}</span>
          </button>
          <button class="sidebar-item" data-action="sidebar-project" data-project="trash" aria-current="${state.tab === 'works' && state.projectFilter === 'trash' ? 'page' : 'false'}">
            <span class="sidebar-item__icon">${iconSvg('trash', 18)}</span>
            <span class="sidebar-item__label">回收站</span>
            <span class="sidebar-item__count">${worksCount('trash')}</span>
          </button>

          <div class="sidebar-section-label">項目</div>
          <button class="sidebar-item" data-action="sidebar-project" data-project="qiuge" aria-current="${state.tab === 'works' && state.projectFilter === 'qiuge' ? 'page' : 'false'}">
            <span class="sidebar-item__dot" style="background:#6C58A8"></span>
            <span class="sidebar-item__label">秋哥助手</span>
            <span class="sidebar-item__count">${worksCount('qiuge')}</span>
          </button>
          <button class="sidebar-item" data-action="sidebar-project" data-project="kyoto" aria-current="${state.tab === 'works' && state.projectFilter === 'kyoto' ? 'page' : 'false'}">
            <span class="sidebar-item__dot" style="background:#D96B43"></span>
            <span class="sidebar-item__label">京都旅行</span>
            <span class="sidebar-item__count">${worksCount('kyoto')}</span>
          </button>

          <div class="sidebar-section-label">媒體與服務</div>
          <button class="sidebar-item" data-action="switch-tab" data-tab="assets" aria-current="${state.tab === 'assets' ? 'page' : 'false'}">
            <span class="sidebar-item__icon">${iconSvg('assets', 18)}</span>
            <span class="sidebar-item__label">素材庫</span>
            <span class="sidebar-item__count">${ASSETS.length}</span>
          </button>
          <button class="sidebar-item" data-action="switch-tab" data-tab="connection" aria-current="${state.tab === 'connection' ? 'page' : 'false'}">
            <span class="sidebar-item__icon">${iconSvg('conn', 18)}</span>
            <span class="sidebar-item__label">Mac 連線</span>
          </button>
        </div>

        <div class="sidebar-footer">
          <button class="conn-pill" data-action="switch-tab" data-tab="connection">
            <span class="conn-dot ${state.online ? '' : 'conn-dot--offline'}"></span>
            <span class="conn-pill__text">
              <span class="conn-pill__host">${connLabel}</span>
              <span class="conn-pill__meta tabular">${connMeta}</span>
            </span>
          </button>
        </div>
      </aside>
      <div class="ipad-sidebar-scrim" data-action="close-sidebar"></div>
    `;
  }

  function renderWorksView() {
    const isIpad = state.device !== 'iphone';
    const q = state.searchQuery.trim().toLowerCase();
    const filtered = state.works.filter((w) => {
      if (state.projectFilter === 'all') {
        if (w.project === 'trash') return false;
      } else if (w.project !== state.projectFilter) {
        return false;
      }
      if (isIpad && state.typeFilter !== 'all' && w.type !== state.typeFilter) return false;
      if (q) {
        return (
          w.title.toLowerCase().includes(q) ||
          w.excerpt.toLowerCase().includes(q) ||
          w.projectName.toLowerCase().includes(q)
        );
      }
      return true;
    });

    const currentProject = PROJECTS.find((p) => p.id === state.projectFilter) || PROJECTS[0];
    const pageTitle = state.projectFilter === 'all' ? '作品' : currentProject.name;

    const cardsHtml =
      filtered.length === 0
        ? `<div style="grid-column:1/-1;text-align:center;padding:56px 20px;color:var(--ui-text-muted);font-size:14px;">
            找不到符合條件的作品
          </div>`
        : filtered
            .map((w) => {
              const dots = ['wechat_mp', 'xiaohongshu', 'douyin', 'channels']
                .map((pid) => {
                  const st = w.platforms[pid] || 'none';
                  return `<span class="plat-dot-wrap" title="${pid}">
                    ${platformIconSvg(pid, 15)}
                    <span class="plat-dot-status plat-dot-status--${st}"></span>
                  </span>`;
                })
                .join('');
              return `
                <button class="work-card work-card--compact" data-action="open-work" data-work-id="${w.id}">
                  <div class="work-card__thumb">
                    ${coverArtwork(w.art, isIpad ? 'wide' : 'sq')}
                    <span class="work-card__type-pill">${w.typeLabel}</span>
                  </div>
                  <div class="work-card__body">
                    <div>
                      <div class="work-card__top">
                        <h3 class="work-card__title">${highlightHit(w.title, state.searchQuery)}</h3>
                      </div>
                      <p class="work-card__excerpt">${highlightHit(w.excerpt, state.searchQuery)}</p>
                    </div>
                    <div class="work-card__footer">
                      <div class="work-card__meta">
                        <span class="status-badge status-badge--${w.status}">${w.statusLabel}</span>
                        <span class="tabular">${w.words} 字 · ${w.updated}</span>
                      </div>
                      <div class="platform-dots">${dots}</div>
                    </div>
                  </div>
                </button>
              `;
            })
            .join('');

    return `
      <header class="ios-navbar" id="topNavbar">
        <div class="ios-navbar__row">
          <div class="nav-left">
            <button class="ios-icon-btn ipad-sidebar-toggle" data-action="toggle-sidebar" aria-label="展開側欄">
              ${iconSvg('sidebar', 20)}
            </button>
          </div>
          <div class="nav-center">
            <span class="nav-inline-title">${escapeHtml(pageTitle)}</span>
          </div>
          <div class="nav-right">
            <button class="ios-icon-btn ios-icon-btn--accent" data-action="open-compose" aria-label="新建作品">
              ${iconSvg('plus', 18)}
            </button>
          </div>
        </div>
      </header>
      <div class="page-scroll" id="pageScroll">
        <div class="large-title-wrap">
          <h1 class="large-title">${escapeHtml(pageTitle)}</h1>
          <span class="large-subtitle">${filtered.length} 件作品</span>
        </div>

        <div class="search-row">
          <label class="ios-search-pill">
            <span style="color:var(--ui-text-muted);display:inline-flex">${iconSvg('search', 16)}</span>
            <input type="search" id="worksSearchInput" placeholder="搜尋標題、正文或項目" value="${escapeHtml(state.searchQuery)}" />
            ${
              state.searchQuery
                ? `<button type="button" class="ios-search-clear" data-action="clear-search" aria-label="清除搜尋">×</button>`
                : ''
            }
          </label>
          ${
            isIpad
              ? `<div class="ios-segmented" role="tablist" aria-label="作品類型">
                  ${[
                    ['all', '全部'],
                    ['article', '文章'],
                    ['post', '貼圖'],
                    ['video', '視頻'],
                  ]
                    .map(
                      ([id, lbl]) =>
                        `<button role="tab" aria-selected="${state.typeFilter === id}" data-action="filter-type" data-type="${id}">${lbl}</button>`,
                    )
                    .join('')}
                </div>`
              : ''
          }
        </div>

        ${
          !isIpad
            ? `<div class="chip-strip" role="group" aria-label="項目篩選">
                ${PROJECTS.map(
                  (p) => `
                  <button class="filter-chip" aria-pressed="${state.projectFilter === p.id}" data-action="filter-project" data-project="${p.id}">
                    ${p.color ? `<span class="filter-chip__dot" style="background:${p.color}"></span>` : ''}
                    ${p.name}
                  </button>
                `,
                ).join('')}
              </div>`
            : ''
        }

        <div class="works-grid">${cardsHtml}</div>
      </div>
    `;
  }

  function renderWorkDetailView() {
    const work = getActiveWork();
    let bodyHtml = '';

    if (state.workStage === 'create') {
      bodyHtml = renderCreateStage(work);
    } else if (state.workStage === 'adapt') {
      bodyHtml = renderAdaptStage(work);
    } else {
      bodyHtml = renderPublishStage(work);
    }

    return `
      <header class="ios-navbar is-solid" id="topNavbar">
        <div class="ios-navbar__row">
          <div class="nav-left">
            <button class="ios-back-btn" data-action="close-work" aria-label="返回作品列表">
              ${iconSvg('chevronLeft', 22)}
              <span>作品</span>
            </button>
          </div>
          <div class="nav-center">
            <div class="ios-segmented" role="tablist" aria-label="工作階段">
              ${[
                ['create', '創作'],
                ['adapt', '適配'],
                ['publish', '發布'],
              ]
                .map(
                  ([id, lbl]) =>
                    `<button role="tab" aria-selected="${state.workStage === id}" data-action="switch-stage" data-stage="${id}">${lbl}</button>`,
                )
                .join('')}
            </div>
          </div>
          <div class="nav-right">
            ${
              state.workStage === 'create'
                ? `<button class="ios-icon-btn ios-icon-btn--ai" aria-pressed="${state.aiOpen}" data-action="toggle-ai" aria-label="AI 助手">
                    ${iconSvg('sparkle', 18)}
                  </button>`
                : `<span class="tabular" style="font-size:12px;color:var(--ui-text-muted);padding-right:4px">r${work.revision}</span>`
            }
          </div>
        </div>
      </header>
      <div class="detail-workspace">
        ${bodyHtml}
      </div>
    `;
  }

  function renderCreateStage(work) {
    const selIdx = Math.min(state.selectedParaIdx, work.paragraphs.length - 1);
    const quotedText = work.paragraphs[selIdx] || '';

    const diffBanner =
      state.aiDiff && state.aiDiff.workId === work.id
        ? `<div class="ai-diff-card" role="status">
            <div class="ai-diff-card__head">
              <span>已直接寫入正文 · ${escapeHtml(state.aiDiff.actionLabel)} · 歷史快照 r${work.revision - 1}</span>
              <span class="tabular">Gemini 3 Pro</span>
            </div>
            <div class="ai-diff-card__body">
              <span class="diff-del">${escapeHtml(state.aiDiff.before.slice(0, 32))}…</span>
              <span class="diff-ins">${escapeHtml(state.aiDiff.after)}</span>
            </div>
            <div class="ai-diff-card__actions">
              <button class="pill-btn pill-btn--secondary" data-action="undo-ai-rewrite">
                ${iconSvg('undo', 14)}
                一鍵撤銷
              </button>
              <button class="pill-btn pill-btn--ghost" data-action="dismiss-ai-diff">保留改動</button>
            </div>
          </div>`
        : '';

    const parasHtml = work.paragraphs
      .map(
        (p, idx) => `
        <div class="editor-para ${idx === selIdx ? 'is-selected' : ''}" data-action="select-para" data-para-idx="${idx}">
          ${idx === selIdx ? `<div class="editor-para__tag">${iconSvg('sparkle', 12)} 第 ${idx + 1} 段 · 已選取 (${p.length} 字)</div>` : ''}
          <div>${escapeHtml(p)}</div>
        </div>
      `,
      )
      .join('');

    return `
      <div class="detail-canvas" style="position:relative">
        <article class="editor-article">
          <div class="editor-meta-line">
            <span class="status-badge status-badge--${work.status}">${work.statusLabel}</span>
            <span>${escapeHtml(work.projectName)}</span>
            <span>·</span>
            <span class="tabular">${state.online ? '已同步至 Mac' : '本機草稿（離線）'} · r${work.revision}</span>
          </div>
          <h1 class="editor-doc-title">${escapeHtml(work.title)}</h1>
          ${diffBanner}
          ${parasHtml}
          <h2 class="editor-h2">隨身審稿的輕量原則</h2>
          <p style="font-size:15.5px;line-height:1.8;color:var(--ui-text-secondary);margin:0;">
            點選上方任一段落即可切換 AI 引用範圍；按下「問 AI」可於底部抽屜（iPhone）或右側檢查器（iPad）即時改寫，寫入前自動留快照並支援一鍵撤銷。
          </p>
        </article>

        <div class="ios-accessory-bar" role="toolbar" aria-label="格式工具列">
          <div class="acc-tools">
            <button class="acc-btn" data-action="format-toast" data-fmt="標題 H2">H2</button>
            <button class="acc-btn" data-action="format-toast" data-fmt="粗體"><strong>B</strong></button>
            <button class="acc-btn" data-action="format-toast" data-fmt="斜體"><em>I</em></button>
            <button class="acc-btn" data-action="format-toast" data-fmt="項目清單" aria-label="清單">${iconSvg('list', 17)}</button>
            <button class="acc-btn" data-action="format-toast" data-fmt="從素材庫插圖" aria-label="插圖">${iconSvg('image', 17)}</button>
          </div>
          <button class="acc-ai-pill" data-action="open-ai">
            ${iconSvg('sparkle', 14)}
            問 AI
          </button>
        </div>
      </div>

      <div class="ai-sheet-scrim ${state.aiOpen ? 'is-open' : ''}" data-action="close-ai"></div>
      <aside class="ai-companion ${state.aiOpen ? 'is-open' : ''}" aria-label="AI 助手">
        <div class="sheet-grabber"></div>
        <div class="ai-comp__header">
          <div class="ai-comp__title">
            ${iconSvg('sparkle', 17)}
            <span>頁間 AI 助手</span>
          </div>
          <button class="ios-icon-btn" style="min-width:34px;height:34px" data-action="close-ai" aria-label="關閉 AI 助手">
            ${iconSvg('close', 16)}
          </button>
        </div>
        <div class="ai-comp__body">
          <div class="ai-quote-box">
            <div class="ai-quote-box__meta">引用段落 · 第 ${selIdx + 1} 段（${quotedText.length} 字）</div>
            <div class="ai-quote-box__text">${escapeHtml(quotedText)}</div>
          </div>

          <div class="slash-chips" role="group" aria-label="快捷指令">
            ${[
              ['/潤色', '語句更自然俐落'],
              ['/縮寫', '精簡至 60% 字數'],
              ['/擴寫', '補充具體場景細節'],
              ['/換語氣', '改為輕鬆口語'],
            ]
              .map(
                ([cmd, desc]) => `
                <button class="slash-chip" data-action="run-ai-cmd" data-cmd="${cmd}">
                  <span class="slash-chip__cmd">${cmd}</span>
                  <span>${desc}</span>
                </button>
              `,
              )
              .join('')}
          </div>

          ${
            state.aiStreaming
              ? `<div class="ai-result-box">
                  <div class="ai-result-box__status">
                    <span>正在改寫並直接寫入正文…</span>
                    <span>串流中</span>
                  </div>
                  <div>${escapeHtml(state.aiStreamText)}<span style="display:inline-block;width:2px;height:14px;background:var(--ui-accent-ai);margin-left:2px;vertical-align:middle"></span></div>
                </div>`
              : state.aiDiff && state.aiDiff.workId === work.id
                ? `<div class="ai-result-box">
                    <div class="ai-result-box__status" style="color:var(--ui-status-success)">
                      <span>✓ 已寫入正文（${escapeHtml(state.aiDiff.actionLabel)}）</span>
                      <button style="color:var(--ui-accent-ai);font-weight:600" data-action="undo-ai-rewrite">撤銷</button>
                    </div>
                    <div style="font-size:12.5px;color:var(--ui-text-secondary)">寫入前已自動保留快照 r${work.revision - 1}，隨時可於歷史還原。</div>
                  </div>`
                : `<div style="font-size:12.5px;color:var(--ui-text-muted);line-height:1.55">
                    點選上方快捷指令或輸入自訂要求。AI 會直接寫入選取段落並保留歷史快照。
                  </div>`
          }
        </div>
        <form class="ai-comp__footer" id="aiCustomForm">
          <input class="ai-input" id="aiCustomInput" type="text" placeholder="輸入指令，例如：開頭更有畫面感…" />
          <button type="submit" class="pill-btn pill-btn--ai" style="min-height:38px;border-radius:999px;padding:0 14px" aria-label="送出">
            ${iconSvg('send', 15)}
          </button>
        </form>
      </aside>
    `;
  }

  function renderAdaptStage(work) {
    const plat = PLATFORMS.find((p) => p.id === state.adaptPlatform) || PLATFORMS[0];
    const v = work.variants[plat.id];
    const titleLen = v.title.length;
    const overTitle = titleLen > plat.titleMax;

    return `
      <div class="adapt-shell">
        <div class="platform-strip" role="tablist" aria-label="目標平台">
          ${PLATFORMS.map((p) => {
            const st = work.platforms[p.id] || 'none';
            const ratioTxt = st === 'ok' ? '已就緒' : st === 'warn' ? '待完善' : '未填';
            return `
              <button class="plat-tab" role="tab" aria-selected="${state.adaptPlatform === p.id}" data-action="select-adapt-plat" data-plat="${p.id}">
                ${platformIconSvg(p.id, 18)}
                <span>${p.name}</span>
                <span class="plat-tab__ratio">${ratioTxt}</span>
              </button>
            `;
          }).join('')}
        </div>

        <div class="adapt-columns">
          <section class="adapt-ref-col" aria-label="原稿參考">
            <div class="adapt-ref-badge">原稿參考 · 唯讀 · r${work.revision}</div>
            <h2 style="margin:0 0 12px;font-size:20px;line-height:1.35">${escapeHtml(work.title)}</h2>
            ${work.paragraphs
              .map(
                (p) =>
                  `<p style="margin:0 0 12px;font-size:14.5px;line-height:1.78;color:var(--ui-text-secondary)">${escapeHtml(p)}</p>`,
              )
              .join('')}
          </section>

          <section class="adapt-form-col" aria-label="平台發布資料">
            <div class="ios-group-header">
              <span>標題（${plat.name}）</span>
              <span class="tabular" style="color:${overTitle ? 'var(--ui-status-error)' : 'var(--ui-text-muted)'}">${titleLen} / ${plat.titleMax}</span>
            </div>
            <div class="ios-inset-group">
              <div class="ios-field-row">
                <input class="ios-field-input" id="adaptTitleInput" value="${escapeHtml(v.title)}" />
                <div class="ios-field-foot">
                  <span>${v.followTitle ? '跟隨原稿標題' : '此平台已自訂'}</span>
                  <button class="pill-btn pill-btn--ghost" style="min-height:28px;font-size:12px" data-action="ai-adapt-title">
                    ${iconSvg('sparkle', 12)} AI 優化標題
                  </button>
                </div>
              </div>
            </div>

            ${
              plat.id !== 'xiaohongshu'
                ? `<div class="ios-group-header">
                    <span>${plat.id === 'wechat_mp' ? '摘要' : '描述'}</span>
                    <span class="tabular">${v.summary.length} / 120</span>
                  </div>
                  <div class="ios-inset-group">
                    <div class="ios-field-row">
                      <textarea class="ios-field-textarea" id="adaptSummaryInput" rows="3" placeholder="輸入平台摘要，或讓 AI 從正文提煉…">${escapeHtml(v.summary)}</textarea>
                      <div class="ios-field-foot">
                        <span>不跟隨原稿</span>
                        <button class="pill-btn pill-btn--ghost" style="min-height:28px;font-size:12px" data-action="ai-adapt-summary">
                          ${iconSvg('sparkle', 12)} AI 提煉
                        </button>
                      </div>
                    </div>
                  </div>`
                : ''
            }

            <div class="ios-group-header">
              <span>標籤</span>
              <span>點擊建議加入</span>
            </div>
            <div class="ios-inset-group">
              <div class="ios-field-row">
                <div class="tag-list">
                  ${v.tags
                    .map(
                      (t) =>
                        `<button class="tag-pill" data-action="remove-tag" data-tag="${escapeHtml(t)}">#${escapeHtml(t)} <span style="opacity:0.55">×</span></button>`,
                    )
                    .join('')}
                  ${v.suggestions
                    .map(
                      (s) =>
                        `<button class="tag-pill tag-pill--suggest" data-action="add-tag" data-tag="${escapeHtml(s)}">+ #${escapeHtml(s)}</button>`,
                    )
                    .join('')}
                </div>
              </div>
            </div>

            <div class="ios-group-header">
              <span>封面來源</span>
              <span class="tabular">建議比例 ${plat.ratio}</span>
            </div>
            <div class="ios-inset-group">
              <div class="ios-field-row">
                <div class="cover-preview-box">
                  ${coverArtwork(v.coverSource === 'AI 配圖' ? 'aiArt' : work.art, 'wide')}
                  <span class="cover-ratio-tag">${v.coverSource} · ${plat.ratio}</span>
                </div>
                <div class="cover-sources" role="group" aria-label="切換封面來源">
                  ${['正文圖片', 'AI 配圖', '素材庫', '相簿上傳']
                    .map(
                      (src) =>
                        `<button class="cover-src-btn" aria-pressed="${v.coverSource === src}" data-action="switch-cover-src" data-src="${src}">${src}</button>`,
                    )
                    .join('')}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  function renderPublishStage(work) {
    const plat = PLATFORMS.find((p) => p.id === state.publishPlatform) || PLATFORMS[0];
    const v = work.variants[plat.id];
    const doneImgs = state.draftImages.filter((im) => im.status === 'done').length;

    const previewCard =
      plat.id === 'wechat_mp'
        ? `<div class="sim-card">
            <div class="sim-card__top">
              <span style="display:inline-flex;align-items:center;gap:6px">${platformIconSvg('wechat_mp', 16)} <strong>公眾號正文</strong></span>
              <div style="display:flex;gap:4px">
                ${['素箋', '清單', '留白', '墨線']
                  .map(
                    (th) =>
                      `<button style="padding:2px 8px;border-radius:6px;font-size:11.5px;background:${state.wechatTheme === th ? '#242429' : '#E9E9ED'};color:${state.wechatTheme === th ? '#FFF' : '#242429'}" data-action="switch-wx-theme" data-theme-name="${th}">${th}</button>`,
                  )
                  .join('')}
              </div>
            </div>
            <div class="sim-wechat-body" data-wx-theme="${state.wechatTheme}">
              <h3>${escapeHtml(v.title)}</h3>
              <div class="sim-wechat-meta"><span>秋哥創作室</span><span>剛剛</span><span class="sim-badge">預覽＝貼進後台的樣子</span></div>
              <div style="border-radius:10px;overflow:hidden;margin-bottom:14px">${coverArtwork(work.art, 'wide')}</div>
              <p class="sim-wechat-p">${escapeHtml(work.paragraphs[0] || '')}</p>
              <p class="sim-wechat-p">${escapeHtml(work.paragraphs[1] || '')}</p>
            </div>
          </div>`
        : `<div class="sim-card">
            <div class="sim-card__top">
              <span style="display:inline-flex;align-items:center;gap:6px">${platformIconSvg(plat.id, 16)} <strong>${plat.name} 刷到時</strong></span>
              <span class="sim-badge">模擬預覽</span>
            </div>
            <div style="padding:16px">
              <div style="border-radius:12px;overflow:hidden;margin-bottom:12px">${coverArtwork(work.art, 'sq')}</div>
              <div style="font-size:16px;font-weight:700;color:#1C1B19;margin-bottom:6px">${escapeHtml(v.title)}</div>
              <div style="font-size:13px;color:#64646F;line-height:1.5">${escapeHtml(v.summary || work.excerpt)}</div>
              <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">
                ${v.tags.map((t) => `<span style="font-size:12px;color:#2F4FCF">#${escapeHtml(t)}</span>`).join('')}
              </div>
            </div>
          </div>`;

    const stepsList = [
      { key: 'layout', label: `排版正文（${state.wechatTheme}）` },
      { key: 'images', label: '上傳正文圖片' },
      { key: 'cover', label: '上傳封面圖' },
      { key: 'draft', label: '寫入公眾號草稿箱' },
    ];

    const stepStateText = (key, st) => {
      if (key === 'images' && st !== 'waiting') return `${doneImgs}/${state.draftImages.length}`;
      if (st === 'done') return '已完成';
      if (st === 'running') return '進行中';
      return '等待中';
    };

    const deliveryCard =
      plat.id === 'wechat_mp'
        ? `<div class="wx-delivery-card">
            <div class="wx-delivery__head">
              <div class="wx-delivery__acct">
                ${platformIconSvg('wechat_mp', 28)}
                <div>
                  <div class="wx-delivery__title">公眾號草稿箱 · 秋哥創作室</div>
                  <div class="wx-delivery__sub">
                    ${
                      state.draftStatus === 'done'
                        ? '已傳送到草稿箱 · 剛才'
                        : state.draftStatus === 'running'
                          ? '正在透過 Mac 本機服務上傳…'
                          : '發布檢查通過 · 0 項阻塞'
                    }
                  </div>
                </div>
              </div>
              <span class="status-badge status-badge--${state.draftStatus === 'done' ? 'published' : 'ready'}">
                ${state.draftStatus === 'done' ? '已送草稿' : '就緒'}
              </span>
            </div>

            <div class="wx-check-list">
              <div class="wx-check-item">${iconSvg('checkCircle', 15)} 標題符合長度</div>
              <div class="wx-check-item">${iconSvg('checkCircle', 15)} 摘要 120 字內</div>
              <div class="wx-check-item">${iconSvg('checkCircle', 15)} 封面 2.35:1</div>
              <div class="wx-check-item">${iconSvg('checkCircle', 15)} 草稿箱帳號已連</div>
            </div>

            ${
              state.draftStatus !== 'idle'
                ? `<ol class="dr-steps" aria-label="草稿箱上傳進度">
                    ${stepsList
                      .map((item, idx) => {
                        const st = state.draftSteps[item.key];
                        return `
                          <li class="dr-step dr-step--${st}">
                            <div class="dr-step__row">
                              <span class="dr-step__n">${st === 'done' ? iconSvg('check', 13) : idx + 1}</span>
                              <span class="dr-step__label">${item.label}</span>
                              <span class="dr-step__state">${stepStateText(item.key, st)}</span>
                            </div>
                            ${
                              item.key === 'images' && st !== 'waiting'
                                ? `<div class="dr-bar"><i style="transform:scaleX(${doneImgs / state.draftImages.length})"></i></div>
                                   <ul class="dr-images">
                                     ${state.draftImages
                                       .map(
                                         (im) => `
                                         <li class="dr-img dr-img--${im.status}">
                                           <span>${im.label}</span>
                                           <span class="dr-img__state">${im.status === 'done' ? '已上傳' : im.status === 'uploading' ? '上傳中…' : '等待中'}</span>
                                         </li>
                                       `,
                                       )
                                       .join('')}
                                   </ul>`
                                : ''
                            }
                          </li>
                        `;
                      })
                      .join('')}
                  </ol>`
                : ''
            }

            <div class="wx-delivery__actions">
              <button class="pill-btn pill-btn--primary" data-action="send-wechat-draft" ${state.draftStatus === 'running' ? 'disabled' : ''}>
                ${iconSvg('send', 16)}
                ${
                  state.draftStatus === 'running'
                    ? '傳送中…'
                    : state.draftStatus === 'done'
                      ? '重新傳送草稿'
                      : '傳到草稿箱'
                }
              </button>
              <button class="pill-btn pill-btn--secondary" data-action="copy-wechat">
                ${iconSvg('copy', 16)}
                複製排版
              </button>
            </div>
          </div>`
        : `<div class="wx-delivery-card">
            <div class="wx-delivery__head">
              <div class="wx-delivery__acct">
                ${platformIconSvg(plat.id, 28)}
                <div>
                  <div class="wx-delivery__title">${plat.name} 發布檢查</div>
                  <div class="wx-delivery__sub">此平台目前提供排版預覽與一鍵複製</div>
                </div>
              </div>
            </div>
            <div class="wx-delivery__actions">
              <button class="pill-btn pill-btn--primary" data-action="copy-wechat">
                ${iconSvg('copy', 16)}
                複製標題與正文
              </button>
            </div>
          </div>`;

    return `
      <div class="adapt-shell">
        <div class="platform-strip" role="tablist" aria-label="預覽平台">
          ${PLATFORMS.map(
            (p) => `
            <button class="plat-tab" role="tab" aria-selected="${state.publishPlatform === p.id}" data-action="select-publish-plat" data-plat="${p.id}">
              ${platformIconSvg(p.id, 18)}
              <span>${p.name}</span>
            </button>
          `,
          ).join('')}
        </div>
        <div class="publish-grid">
          ${previewCard}
          ${deliveryCard}
        </div>
      </div>
    `;
  }

  function renderAssetsView() {
    const filtered = ASSETS.filter((a) => {
      if (state.assetFilter === 'all') return true;
      if (state.assetFilter === 'ai') return a.ai;
      return a.kind === state.assetFilter;
    });

    return `
      <header class="ios-navbar" id="topNavbar">
        <div class="ios-navbar__row">
          <div class="nav-left">
            <button class="ios-icon-btn ipad-sidebar-toggle" data-action="toggle-sidebar" aria-label="展開側欄">
              ${iconSvg('sidebar', 20)}
            </button>
          </div>
          <div class="nav-center">
            <span class="nav-inline-title">素材</span>
          </div>
          <div class="nav-right">
            <button class="pill-btn pill-btn--primary" style="min-height:34px;border-radius:999px;font-size:12.5px;padding:0 12px" data-action="open-upload">
              ${iconSvg('upload', 14)}
              從相簿上傳
            </button>
          </div>
        </div>
      </header>
      <div class="page-scroll" id="pageScroll">
        <div class="large-title-wrap">
          <h1 class="large-title">素材</h1>
          <span class="large-subtitle">${filtered.length} 個檔案 · 存於 Mac</span>
        </div>

        <div class="chip-strip" role="group" aria-label="素材類型">
          ${[
            ['all', '全部'],
            ['image', '圖片'],
            ['video', '視頻'],
            ['ai', 'AI 配圖'],
          ]
            .map(
              ([id, lbl]) => `
              <button class="filter-chip" aria-pressed="${state.assetFilter === id}" data-action="filter-asset" data-asset-filter="${id}">
                ${lbl}
              </button>
            `,
            )
            .join('')}
        </div>

        <div class="assets-grid">
          ${filtered
            .map(
              (a) => `
              <button class="asset-tile" data-action="inspect-asset" data-asset-id="${a.id}" aria-label="${escapeHtml(a.name)}">
                ${coverArtwork(a.art, 'sq')}
                ${a.ai ? `<span class="asset-tile__ai">AI</span>` : ''}
                ${a.duration ? `<span class="asset-tile__badge">${a.duration}</span>` : ''}
              </button>
            `,
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function renderConnectionView() {
    const queueText =
      state.offlineQueueCount > 0
        ? `${state.offlineQueueCount} 筆待同步草稿`
        : '所有修改已同步至 Mac';

    return `
      <header class="ios-navbar" id="topNavbar">
        <div class="ios-navbar__row">
          <div class="nav-left">
            <button class="ios-icon-btn ipad-sidebar-toggle" data-action="toggle-sidebar" aria-label="展開側欄">
              ${iconSvg('sidebar', 20)}
            </button>
          </div>
          <div class="nav-center">
            <span class="nav-inline-title">連線</span>
          </div>
          <div class="nav-right"></div>
        </div>
      </header>
      <div class="page-scroll" id="pageScroll">
        <div class="large-title-wrap">
          <h1 class="large-title">連線</h1>
        </div>

        <div class="conn-wrap">
          <div class="conn-hero">
            <div class="conn-hero__top">
              <div class="conn-hero__status">
                <span class="conn-dot ${state.online ? '' : 'conn-dot--offline'}" style="width:12px;height:12px"></span>
                <div>
                  <div class="conn-hero__title">${state.online ? '已透過 Tailscale 連線' : 'Mac 無法連線（離線模式）'}</div>
                  <div class="conn-hero__sub tabular">${state.online ? 'Mac Studio · 100.84.21.9:7420' : '草稿保留在本機，恢復連線後自動提交'}</div>
                </div>
              </div>
              <button class="pill-btn pill-btn--secondary" data-action="toggle-online">
                ${state.online ? '模擬離線' : '恢復連線'}
              </button>
            </div>

            <div class="conn-metrics">
              <div class="conn-metric">
                <div class="conn-metric__val" style="color:${state.online ? 'var(--ui-status-success)' : 'var(--ui-status-warning)'}">
                  ${state.online ? '12 ms' : '—'}
                </div>
                <div class="conn-metric__label">Tailscale 延遲</div>
              </div>
              <div class="conn-metric">
                <div class="conn-metric__val">${state.offlineQueueCount}</div>
                <div class="conn-metric__label">待同步草稿</div>
              </div>
              <div class="conn-metric">
                <div class="conn-metric__val">v2.4</div>
                <div class="conn-metric__label">Mac 服務版本</div>
              </div>
            </div>
          </div>

          <div>
            <div class="ios-group-header">
              <span>離線草稿佇列</span>
              <span>${state.online ? '即時同步中' : '等待 Mac 喚醒'}</span>
            </div>
            <div class="ios-inset-group">
              <div class="ios-field-row" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
                <div>
                  <div style="font-size:14.5px;font-weight:600">${queueText}</div>
                  <div style="font-size:12px;color:var(--ui-text-muted);margin-top:2px">
                    若 Mac 上已有更高版本，同步時會進入 409 差異對照，絕不靜默覆蓋。
                  </div>
                </div>
                ${
                  state.offlineQueueCount > 0 && state.online
                    ? `<button class="pill-btn pill-btn--primary" data-action="flush-queue">立即同步</button>`
                    : ''
                }
              </div>
            </div>
          </div>

          <div>
            <div class="ios-group-header">
              <span>裝置配對與權杖</span>
              <span>QR Code / Token</span>
            </div>
            <div class="ios-inset-group">
              <div class="qr-card">
                <div class="qr-box" aria-hidden="true">
                  <svg viewBox="0 0 21 21" fill="#1C1B19">
                    <path d="M0 0h7v7H0zM1 1v5h5V1zM2 2h3v3H2zM14 0h7v7h-7zM15 1v5h5V1zM16 2h3v3h-3zM0 14h7v7H0zM1 15v5h5v-5zM2 16h3v3H2z"/>
                    <rect x="9" y="1" width="2" height="2"/><rect x="9" y="5" width="3" height="2"/>
                    <rect x="8" y="9" width="2" height="4"/><rect x="11" y="9" width="3" height="2"/>
                    <rect x="15" y="9" width="2" height="3"/><rect x="18" y="10" width="3" height="2"/>
                    <rect x="9" y="14" width="3" height="2"/><rect x="13" y="13" width="2" height="4"/>
                    <rect x="16" y="15" width="2" height="2"/><rect x="19" y="14" width="2" height="4"/>
                    <rect x="9" y="18" width="4" height="2"/><rect x="16" y="19" width="4" height="2"/>
                  </svg>
                </div>
                <div style="flex:1;min-width:0">
                  <div style="font-size:15px;font-weight:600;margin-bottom:4px">配對新的 Mac 主機</div>
                  <div style="font-size:12.5px;color:var(--ui-text-secondary);line-height:1.5;margin-bottom:10px">
                    在 Mac 端打開「設定 › 遠端連線」掃描配對碼，即可換取可隨時撤銷的裝置權杖。
                  </div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap">
                    <button class="pill-btn pill-btn--primary" style="min-height:34px" data-action="pair-toast">掃描配對碼</button>
                    <button class="pill-btn pill-btn--secondary" style="min-height:34px" data-action="token-toast">複製裝置 ID</button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="security-callout">
            ${iconSvg('shield', 20)}
            <div>
              <strong style="color:var(--ui-text-primary);display:block;margin-bottom:2px">金鑰安全邊界</strong>
              AI 金鑰與公眾號密鑰僅存於 Mac 的 Keychain，絕不下發至 iPhone 或 iPad。所有寫入皆附帶版本號與歷史快照。
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderTabBar() {
    if (state.activeWorkId) return '';
    return `
      <nav class="ios-tabbar" aria-label="主導覽">
        <button class="tabbar-btn" data-action="switch-tab" data-tab="works" aria-current="${state.tab === 'works' ? 'page' : 'false'}">
          ${iconSvg('works', 22)}
          <span>作品</span>
        </button>
        <button class="tabbar-btn" data-action="switch-tab" data-tab="assets" aria-current="${state.tab === 'assets' ? 'page' : 'false'}">
          ${iconSvg('assets', 22)}
          <span>素材</span>
        </button>
        <button class="tabbar-btn" data-action="switch-tab" data-tab="connection" aria-current="${state.tab === 'connection' ? 'page' : 'false'}">
          ${iconSvg('conn', 22)}
          <span class="tabbar-btn__badge ${state.online ? '' : 'tabbar-btn__badge--warn'}"></span>
          <span>連線</span>
        </button>
      </nav>
    `;
  }

  function renderActionSheet() {
    const open = state.actionSheet !== null;
    let content = '';
    if (state.actionSheet === 'compose') {
      content = `
        <div class="ios-actionsheet-group">
          <div class="ios-actionsheet-title">新建作品（建立於 Mac 本機）</div>
          <button class="ios-actionsheet-btn" data-action="create-work" data-wtype="article">新建文章（Markdown）</button>
          <button class="ios-actionsheet-btn" data-action="create-work" data-wtype="post">新建貼圖作品</button>
          <button class="ios-actionsheet-btn" data-action="create-work" data-wtype="video">新建視頻作品</button>
        </div>
      `;
    } else if (state.actionSheet === 'upload') {
      content = `
        <div class="ios-actionsheet-group">
          <div class="ios-actionsheet-title">上傳素材至 Mac Studio</div>
          <button class="ios-actionsheet-btn" data-action="mock-upload" data-src="照片圖庫">從照片圖庫選取</button>
          <button class="ios-actionsheet-btn" data-action="mock-upload" data-src="相機">拍攝照片或視頻</button>
          <button class="ios-actionsheet-btn" data-action="mock-upload" data-src="檔案">從「檔案」匯入</button>
          <button class="ios-actionsheet-btn" data-action="mock-upload" data-src="網址">貼上網址由 Mac 下載</button>
        </div>
      `;
    } else if (state.actionSheet && state.actionSheet.type === 'asset') {
      const a = state.actionSheet.asset;
      content = `
        <div class="ios-actionsheet-group">
          <div class="ios-actionsheet-title">${escapeHtml(a.name)} · ${escapeHtml(a.meta)}</div>
          <div style="padding:12px 16px;border-bottom:0.5px solid var(--ios-hairline)">
            <div style="border-radius:10px;overflow:hidden;max-height:170px">${coverArtwork(a.art, 'wide')}</div>
            <div style="font-size:12px;color:var(--ui-text-muted);margin-top:8px">EXIF 位置資訊：不讀取、不顯示</div>
          </div>
          <button class="ios-actionsheet-btn" data-action="mock-asset-act" data-msg="已插入到目前作品正文">插入到目前作品</button>
          <button class="ios-actionsheet-btn" data-action="mock-asset-act" data-msg="已套用為公眾號封面">設為封面</button>
        </div>
      `;
    }

    return `
      <div class="ios-actionsheet-wrap ${open ? 'is-open' : ''}" aria-hidden="${!open}">
        <div class="ios-actionsheet-scrim" data-action="close-sheet"></div>
        <div class="ios-actionsheet-panel">
          ${content}
          <div class="ios-actionsheet-group">
            <button class="ios-actionsheet-btn ios-actionsheet-btn--cancel" data-action="close-sheet">取消</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderApp() {
    const root = document.getElementById('appRoot');
    if (!root) return;
    root.dataset.sidebarOpen = String(state.sidebarOpen);

    let mainHtml = '';
    if (state.activeWorkId) {
      mainHtml = renderWorkDetailView();
    } else if (state.tab === 'works') {
      mainHtml = renderWorksView();
    } else if (state.tab === 'assets') {
      mainHtml = renderAssetsView();
    } else {
      mainHtml = renderConnectionView();
    }

    root.innerHTML = `
      ${renderSidebar()}
      <main class="app-main">
        ${mainHtml}
        ${renderTabBar()}
      </main>
      ${renderActionSheet()}
    `;

    // Bind scroll listener for translucent iOS Large Title collapse
    const scrollEl = document.getElementById('pageScroll');
    const navEl = document.getElementById('topNavbar');
    if (scrollEl && navEl && !navEl.classList.contains('is-solid')) {
      scrollEl.addEventListener(
        'scroll',
        () => {
          navEl.classList.toggle('is-scrolled', scrollEl.scrollTop > 22);
        },
        { passive: true },
      );
    }

    // Bind search input without losing focus
    const searchInput = document.getElementById('worksSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        const pos = e.target.selectionStart;
        renderApp();
        const next = document.getElementById('worksSearchInput');
        if (next) {
          next.focus();
          next.setSelectionRange(pos, pos);
        }
      });
    }

    // Bind Adapt inputs
    const titleIn = document.getElementById('adaptTitleInput');
    if (titleIn) {
      titleIn.addEventListener('input', (e) => {
        const w = getActiveWork();
        w.variants[state.adaptPlatform].title = e.target.value;
        w.variants[state.adaptPlatform].followTitle = false;
      });
    }
    const sumIn = document.getElementById('adaptSummaryInput');
    if (sumIn) {
      sumIn.addEventListener('input', (e) => {
        const w = getActiveWork();
        w.variants[state.adaptPlatform].summary = e.target.value;
      });
    }

    // Bind AI custom prompt form
    const aiForm = document.getElementById('aiCustomForm');
    if (aiForm) {
      aiForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = document.getElementById('aiCustomInput');
        const val = inp ? inp.value.trim() : '';
        if (!val) return;
        runAiRewrite(val);
      });
    }
  }

  /* =========================================================================
     8. Interactive Workflows (AI Streaming Rewrite + QC-224 4-Stage Draft Send)
     ========================================================================= */
  function runAiRewrite(cmdLabel) {
    if (state.aiStreaming) return;
    const work = getActiveWork();
    const idx = Math.min(state.selectedParaIdx, work.paragraphs.length - 1);
    const before = work.paragraphs[idx];

    const rewriteMap = {
      '/潤色':
        '真正改變創作節奏的，是為 Mac 添上一台輕量的隨身審稿台：通勤時用 iPhone 微調開場、請 AI 精煉摘要，回到桌面無縫銜接排版，徹底告別版本衝突。',
      '/縮寫':
        '配上 iPhone／iPad 隨身審稿台後，外出隨時微調段落與摘要，回到 Mac 直接排版，流暢又不怕衝突。',
      '/擴寫':
        '真正讓創作節奏從容起來的，是為常開的 Mac 配上一台輕量的 iPhone 與 iPad 隨身審稿台。清晨搭地鐵時就能滑開手機調整兩句開場白、順手請 AI 精簡公眾號摘要；晚上坐回書桌前，Mac 上的原稿早已安靜同步到位，完全沒有雲端版本打架的煩惱。',
      '/換語氣':
        '說白了，Mac 負責重活，iPhone 跟 iPad 就當你的隨身小幫手。路上靈感一來直接改兩句、叫 AI 順一下摘要，回家打開電腦剛剛好無縫接上！',
    };
    const targetText =
      rewriteMap[cmdLabel] ||
      `（依「${cmdLabel}」改寫）真正改變節奏的，是讓 Mac 守住原稿、手機負責輕量審稿與 AI 協作，三端各自做最擅長的事。`;

    state.aiStreaming = true;
    state.aiStreamText = '';
    renderApp();

    let cursor = 0;
    clearInterval(streamTimer);
    streamTimer = setInterval(() => {
      cursor += 5;
      state.aiStreamText = targetText.slice(0, cursor);
      renderApp();
      if (cursor >= targetText.length) {
        clearInterval(streamTimer);
        state.aiStreaming = false;
        work.paragraphs[idx] = targetText;
        work.revision += 1;
        state.aiDiff = {
          workId: work.id,
          paraIdx: idx,
          before,
          after: targetText,
          actionLabel: cmdLabel,
        };
        if (!state.online) state.offlineQueueCount += 1;
        renderApp();
        showToast('AI 已直接寫入正文 · 可一鍵撤銷');
      }
    }, 36);
  }

  function runWechatDraftDelivery() {
    if (state.draftStatus === 'running') return;
    clearDraftTimers();
    state.draftStatus = 'running';
    state.draftSteps = { layout: 'running', images: 'waiting', cover: 'waiting', draft: 'waiting' };
    state.draftImages.forEach((im) => {
      im.status = 'waiting';
    });
    renderApp();

    const schedule = (ms, fn) => {
      draftTimers.push(
        setTimeout(() => {
          fn();
          renderApp();
        }, ms),
      );
    };

    // Stage 1 -> Stage 2
    schedule(700, () => {
      state.draftSteps.layout = 'done';
      state.draftSteps.images = 'running';
      state.draftImages[0].status = 'uploading';
    });
    schedule(1350, () => {
      state.draftImages[0].status = 'done';
      state.draftImages[1].status = 'uploading';
    });
    schedule(1950, () => {
      state.draftImages[1].status = 'done';
      state.draftImages[2].status = 'uploading';
    });
    // Stage 2 -> Stage 3
    schedule(2550, () => {
      state.draftImages[2].status = 'done';
      state.draftSteps.images = 'done';
      state.draftSteps.cover = 'running';
    });
    // Stage 3 -> Stage 4
    schedule(3300, () => {
      state.draftSteps.cover = 'done';
      state.draftSteps.draft = 'running';
    });
    // Complete
    schedule(4150, () => {
      state.draftSteps.draft = 'done';
      state.draftStatus = 'done';
      showToast('已傳送到公眾號草稿箱');
    });
  }

  /* =========================================================================
     9. Global Event Delegation (Chrome + App)
     ========================================================================= */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const act = btn.dataset.action;

    if (act === 'set-device') {
      state.device = btn.dataset.device;
      state.sidebarOpen = false;
      document.getElementById('deviceFrame').dataset.device = state.device;
      document.querySelectorAll('[data-action="set-device"]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.device === state.device));
      });
      const dimMap = {
        iphone: '393 × 852 pt',
        'ipad-landscape': '1194 × 834 pt',
        'ipad-portrait': '834 × 1194 pt',
      };
      document.getElementById('dimPill').textContent = dimMap[state.device];
      renderApp();
      requestAnimationFrame(updateStageScale);
      return;
    }

    if (act === 'set-theme') {
      state.theme = btn.dataset.theme;
      document.documentElement.dataset.theme = state.theme;
      document.querySelectorAll('[data-action="set-theme"]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.theme === state.theme));
      });
      return;
    }

    if (act === 'set-fit') {
      state.fitMode = btn.dataset.fit;
      document.querySelectorAll('[data-action="set-fit"]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.fit === state.fitMode));
      });
      updateStageScale();
      return;
    }

    if (act === 'switch-tab') {
      state.tab = btn.dataset.tab;
      state.activeWorkId = null;
      state.sidebarOpen = false;
      renderApp();
      return;
    }

    if (act === 'sidebar-project') {
      state.tab = 'works';
      state.projectFilter = btn.dataset.project;
      state.activeWorkId = null;
      state.sidebarOpen = false;
      renderApp();
      return;
    }

    if (act === 'toggle-sidebar') {
      state.sidebarOpen = !state.sidebarOpen;
      renderApp();
      return;
    }

    if (act === 'close-sidebar') {
      state.sidebarOpen = false;
      renderApp();
      return;
    }

    if (act === 'filter-project') {
      state.projectFilter = btn.dataset.project;
      renderApp();
      return;
    }

    if (act === 'filter-type') {
      state.typeFilter = btn.dataset.type;
      renderApp();
      return;
    }

    if (act === 'clear-search') {
      state.searchQuery = '';
      renderApp();
      return;
    }

    if (act === 'open-work') {
      state.activeWorkId = btn.dataset.workId;
      state.workStage = 'create';
      state.selectedParaIdx = 1;
      state.aiOpen = state.device === 'ipad-landscape';
      state.draftStatus = 'idle';
      clearDraftTimers();
      renderApp();
      return;
    }

    if (act === 'close-work') {
      state.activeWorkId = null;
      state.aiOpen = false;
      clearDraftTimers();
      renderApp();
      return;
    }

    if (act === 'switch-stage') {
      state.workStage = btn.dataset.stage;
      if (state.workStage !== 'create') state.aiOpen = false;
      renderApp();
      return;
    }

    if (act === 'select-para') {
      state.selectedParaIdx = Number(btn.dataset.paraIdx);
      renderApp();
      return;
    }

    if (act === 'toggle-ai') {
      state.aiOpen = !state.aiOpen;
      renderApp();
      return;
    }

    if (act === 'open-ai') {
      state.aiOpen = true;
      renderApp();
      return;
    }

    if (act === 'close-ai') {
      state.aiOpen = false;
      renderApp();
      return;
    }

    if (act === 'run-ai-cmd') {
      runAiRewrite(btn.dataset.cmd);
      return;
    }

    if (act === 'undo-ai-rewrite') {
      if (state.aiDiff) {
        const w = getActiveWork();
        w.paragraphs[state.aiDiff.paraIdx] = state.aiDiff.before;
        w.revision += 1;
        state.aiDiff = null;
        renderApp();
        showToast('已撤銷 AI 改寫並恢復原段');
      }
      return;
    }

    if (act === 'dismiss-ai-diff') {
      state.aiDiff = null;
      renderApp();
      return;
    }

    if (act === 'format-toast') {
      showToast(`已套用格式：${btn.dataset.fmt}`);
      return;
    }

    if (act === 'select-adapt-plat') {
      state.adaptPlatform = btn.dataset.plat;
      renderApp();
      return;
    }

    if (act === 'ai-adapt-title') {
      const w = getActiveWork();
      const v = w.variants[state.adaptPlatform];
      v.title =
        state.adaptPlatform === 'xiaohongshu'
          ? 'Mac+iPhone 本機創作台｜原稿不丟零焦慮'
          : '把創作原稿留在 Mac 本機：三端隨身審稿與草稿箱工作流';
      v.followTitle = false;
      renderApp();
      showToast('AI 已優化平台標題');
      return;
    }

    if (act === 'ai-adapt-summary') {
      const w = getActiveWork();
      w.variants[state.adaptPlatform].summary =
        '原稿與素材留在 Mac 本機，iPhone／iPad 透過 Tailscale 隨身審稿、AI 直接改寫並支援一鍵撤銷。';
      renderApp();
      showToast('AI 已從正文提煉摘要');
      return;
    }

    if (act === 'add-tag') {
      const w = getActiveWork();
      const v = w.variants[state.adaptPlatform];
      const tag = btn.dataset.tag;
      if (!v.tags.includes(tag)) v.tags.push(tag);
      v.suggestions = v.suggestions.filter((s) => s !== tag);
      renderApp();
      return;
    }

    if (act === 'remove-tag') {
      const w = getActiveWork();
      const v = w.variants[state.adaptPlatform];
      const tag = btn.dataset.tag;
      v.tags = v.tags.filter((t) => t !== tag);
      if (!v.suggestions.includes(tag)) v.suggestions.push(tag);
      renderApp();
      return;
    }

    if (act === 'switch-cover-src') {
      const w = getActiveWork();
      w.variants[state.adaptPlatform].coverSource = btn.dataset.src;
      renderApp();
      showToast(`封面來源已切換為「${btn.dataset.src}」`);
      return;
    }

    if (act === 'select-publish-plat') {
      state.publishPlatform = btn.dataset.plat;
      renderApp();
      return;
    }

    if (act === 'switch-wx-theme') {
      state.wechatTheme = btn.dataset.themeName;
      renderApp();
      return;
    }

    if (act === 'send-wechat-draft') {
      runWechatDraftDelivery();
      return;
    }

    if (act === 'copy-wechat') {
      showToast('已複製排版內容到剪貼簿');
      return;
    }

    if (act === 'filter-asset') {
      state.assetFilter = btn.dataset.assetFilter;
      renderApp();
      return;
    }

    if (act === 'open-compose') {
      state.actionSheet = 'compose';
      renderApp();
      return;
    }

    if (act === 'open-upload') {
      state.actionSheet = 'upload';
      renderApp();
      return;
    }

    if (act === 'inspect-asset') {
      const a = ASSETS.find((x) => x.id === btn.dataset.assetId);
      if (a) {
        state.actionSheet = { type: 'asset', asset: a };
        renderApp();
      }
      return;
    }

    if (act === 'close-sheet') {
      state.actionSheet = null;
      renderApp();
      return;
    }

    if (act === 'create-work') {
      state.actionSheet = null;
      const typeLabels = { article: '文章', post: '貼圖', video: '視頻' };
      const id = 'w' + (state.works.length + 1);
      state.works.unshift({
        id,
        title: '未命名' + typeLabels[btn.dataset.wtype],
        project:
          state.projectFilter === 'all' || state.projectFilter === 'trash'
            ? 'qiuge'
            : state.projectFilter,
        projectName: '秋哥助手',
        type: btn.dataset.wtype,
        typeLabel: typeLabels[btn.dataset.wtype],
        status: 'draft',
        statusLabel: '創作中',
        updated: '剛才',
        words: 0,
        revision: 1,
        art: 'macDesk',
        platforms: { wechat_mp: 'none', xiaohongshu: 'none', douyin: 'none', channels: 'none' },
        excerpt: '從標題開始，隨時同步回 Mac 本機原稿。',
        paragraphs: ['點擊這裡開始輸入正文，或按下「問 AI」由標題起草初稿。'],
        variants: JSON.parse(JSON.stringify(INITIAL_WORKS[0].variants)),
      });
      state.activeWorkId = id;
      state.workStage = 'create';
      renderApp();
      showToast('已於 Mac 建立新作品');
      return;
    }

    if (act === 'mock-upload') {
      state.actionSheet = null;
      renderApp();
      showToast(`已從「${btn.dataset.src}」匯入 1 個素材至 Mac`);
      return;
    }

    if (act === 'mock-asset-act') {
      state.actionSheet = null;
      renderApp();
      showToast(btn.dataset.msg);
      return;
    }

    if (act === 'toggle-online') {
      state.online = !state.online;
      if (!state.online) {
        state.offlineQueueCount = Math.max(2, state.offlineQueueCount);
        showToast('已切換為離線模式 · 草稿將保留在本機');
      } else {
        showToast('已重新連線至 Mac Studio');
      }
      renderApp();
      return;
    }

    if (act === 'flush-queue') {
      state.offlineQueueCount = 0;
      renderApp();
      showToast('2 筆離線草稿已同步至 Mac');
      return;
    }

    if (act === 'pair-toast') {
      showToast('相機配對掃描已就緒（示範）');
      return;
    }

    if (act === 'token-toast') {
      showToast('已複製裝置識別碼：iphone-16pro-9a4f');
    }
  });

  window.addEventListener('resize', updateStageScale);

  // Support URL params (?device=ipad-landscape&theme=dark)
  const params = new URLSearchParams(window.location.search);
  const pDev = params.get('device');
  if (pDev && ['iphone', 'ipad-landscape', 'ipad-portrait'].includes(pDev)) {
    state.device = pDev;
  }
  const pTheme = params.get('theme');
  if (pTheme === 'dark' || pTheme === 'light') {
    state.theme = pTheme;
  }

  document.documentElement.dataset.theme = state.theme;
  const frameEl = document.getElementById('deviceFrame');
  if (frameEl) frameEl.dataset.device = state.device;

  // Sync chrome button states on boot
  document.querySelectorAll('[data-action="set-device"]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.device === state.device));
  });
  document.querySelectorAll('[data-action="set-theme"]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.theme === state.theme));
  });
  const dimPill = document.getElementById('dimPill');
  if (dimPill) {
    dimPill.textContent = {
      iphone: '393 × 852 pt',
      'ipad-landscape': '1194 × 834 pt',
      'ipad-portrait': '834 × 1194 pt',
    }[state.device];
  }

  renderApp();
  requestAnimationFrame(updateStageScale);
})();
