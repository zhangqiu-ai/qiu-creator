// QC-268: the made-up works the AI prototype runs on (synthetic), the platforms' limits as the app has them
// (packages/contracts/src/variants.ts) and what the pretend AI writes. Nothing is sent anywhere.
window.AX = (() => {
  const len = (s) => [...s].length;
  /** `base`: the work itself (創作), which every platform starts from; it has no limit of its own. */
  const NAME = {
    base: '作品',
    xiaohongshu: '小紅書',
    wechat_mp: '公眾號',
    douyin: '抖音',
    wechat_channels: '視頻號',
  };
  const LIMIT = {
    base: { title: null, summary: null, tags: null },
    xiaohongshu: { title: 20, summary: null, tags: 10 },
    wechat_mp: { title: 64, summary: 120, tags: null },
    douyin: { title: 30, summary: 1000, tags: 5 },
    wechat_channels: { title: 16, summary: 1000, tags: null },
  };
  /**
   * What the AI aims for where docs/platform-rules.md (QC-267) found a stricter value than the limit shown: 公眾號
   * titles 32; 抖音 image and text posts 20 (a video's stay at 30); 視頻號 titles 6 to 16 of Chinese, letters,
   * digits and spaces only. The counts on screen keep the app's limits.
   */
  const AIM = (work, p) =>
    p === 'wechat_mp' ? 32 : p === 'douyin' && work !== 'video' ? 20 : (LIMIT[p].title ?? 30);
  const RATIO = {
    base: [3, 4],
    xiaohongshu: [3, 4],
    wechat_mp: [2.35, 1],
    douyin: [3, 4],
    wechat_channels: [6, 7],
  };
  /** The most pictures an image post may have. */
  const PICTURES = { xiaohongshu: 18, wechat_mp: 20, douyin: 35, wechat_channels: 9 };
  const fieldName = (f, p) =>
    ({ title: '標題', summary: p === 'wechat_mp' ? '摘要' : '描述', tags: '標籤', cover: '封面' })[
      f
    ];
  const fieldsOf = (p) =>
    p !== 'base' && LIMIT[p].summary === null
      ? ['title', 'tags', 'cover']
      : ['title', 'summary', 'tags', 'cover'];

  const WORKS = {
    image: {
      kind: 'image',
      title: '阳台收成',
      tags: [],
      platforms: ['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels'],
    },
    video: {
      kind: 'video',
      title: '阳台番茄全记录！从播种到第一批红果的过程',
      tags: ['阳台种菜', '番茄', '种植日记'],
      platforms: ['douyin', 'wechat_channels'],
      facts: '0:21 · 113 KB',
    },
    article: {
      kind: 'article',
      title: '阳台种番茄的第一个夏天，从播种到第一批红果子',
      tags: ['阳台种菜', '番茄'],
      platforms: ['xiaohongshu', 'wechat_mp', 'douyin', 'wechat_channels'],
      chars: 156,
    },
  };

  // What the AI writes, per work, platform and field; "換一個" takes the next one.
  const DESC = {
    long: '三月播种，六月底收到第一批红番茄。选矮生品种、早上七点前浇水、开花时用棉签授粉，朝南的小阳台也能种成。',
    short: '三月播种，六月底收到第一批红番茄。朝南的小阳台也能种成。',
    chat: '谁说小阳台种不出番茄？三月播种，六月底就收到第一批红果。浇水放在早上七点前，开花时用棉签点一点，剩下的交给太阳。你家阳台朝哪边？',
    jar: '从一颗种子到一罐番茄酱，记录阳台种番茄的一百天：育苗、移盆、授粉、采收，每一步都拍下来了。',
  };
  const GEN = {
    image: {
      base: {
        title: ['阳台番茄丰收，顺手做了罐番茄酱', '从阳台到玻璃罐的夏天'],
        short: '阳台番茄丰收',
        summary: [
          '阳台上的番茄红透了，摘下来一半直接吃，一半熬成酱。傍晚去湖边走了走，回来正好开罐。',
          '摘番茄、熬番茄酱、傍晚去湖边散步。这就是我家阳台种菜的一天。',
        ],
      },
      xiaohongshu: {
        title: ['阳台番茄红了，顺手熬了一罐酱', '从阳台到玻璃罐的夏天'],
        short: '阳台番茄丰收',
        // 小紅書 has no description of its own: this is the work's, shared by every platform
        summary: [
          '阳台上的番茄红透了，摘下来一半直接吃，一半熬成酱。傍晚去湖边走了走，回来正好开罐。',
          '摘番茄、熬番茄酱、傍晚去湖边散步。这就是我家阳台种菜的一天。',
        ],
        tags: [['阳台种菜', '番茄', '番茄酱', '夏日厨房']],
        cover: [1, 2, 0],
      },
      wechat_mp: {
        title: ['阳台番茄丰收的一天：摘果、熬酱、去湖边散步'],
        short: '阳台番茄丰收的一天',
        summary: ['阳台上的番茄红透了，一半直接吃，一半熬成酱，傍晚再去湖边走一走。'],
        tags: [['阳台种菜', '番茄', '番茄酱']],
        cover: [1, 2, 0],
      },
      douyin: {
        title: ['阳台番茄熬成一罐酱', '从阳台到玻璃罐的夏天'],
        short: '阳台番茄丰收',
        summary: [
          '阳台上的番茄红透了，摘下来一半直接吃，一半熬成酱。你会先吃还是先熬？',
          '摘番茄、熬番茄酱、傍晚去湖边散步。这就是我家阳台种菜的一天。',
        ],
        tags: [['阳台种菜', '番茄', '番茄酱', '夏日厨房']],
        cover: [1, 2, 0],
      },
      wechat_channels: {
        title: ['阳台番茄熬成一罐酱', '从阳台到玻璃罐的夏天'],
        short: '阳台番茄丰收',
        summary: [
          '阳台上的番茄红透了，摘下来一半直接吃，一半熬成酱。傍晚去湖边走了走，回来正好开罐。',
        ],
        tags: [['阳台种菜', '番茄', '番茄酱']],
        cover: [1, 2, 0],
      },
    },
    video: {
      base: {
        title: ['朝南阳台种番茄：从播种到第一批红果', '小阳台一百天，从一颗种子到一罐番茄酱'],
        short: '阳台番茄收获记',
        summary: [DESC.long, DESC.jar, DESC.chat],
        tags: [['阳台种菜', '番茄', '种植日记']],
        cover: [0, 3, 5],
      },
      wechat_channels: {
        title: ['朝南阳台种番茄的一百天', '从播种到第一批红果', '一颗种子到一罐番茄酱'],
        short: '阳台番茄收获记',
        summary: [DESC.long, DESC.jar, DESC.chat],
        tags: [['阳台种菜', '番茄', '种植日记', '小阳台改造', '自己种菜']],
        cover: [0, 3, 5],
      },
      douyin: {
        title: [
          '朝南阳台种番茄：三月播种，六月底红了第一批',
          '小阳台一百天，从一颗种子到一罐番茄酱',
        ],
        short: '小阳台种番茄的一百天',
        summary: [DESC.chat, DESC.long, DESC.jar],
        tags: [['阳台种菜', '番茄', '种植日记', '小阳台改造', '自己种菜']],
        cover: [0, 3, 5],
      },
    },
    article: {
      base: {
        title: ['阳台种番茄的第一个夏天', '三月播种，六月底收到第一批红番茄'],
        short: '阳台番茄第一年',
        summary: [DESC.long],
        tags: [['阳台种菜', '番茄']],
        cover: [0],
      },
      xiaohongshu: {
        title: ['阳台种番茄第一年，六月底收到红果', '小阳台种番茄，从播种到红果'],
        short: '小阳台种番茄成功了',
        tags: [['阳台种菜', '番茄', '小阳台改造', '新手种菜', '种植日记']],
        cover: [0],
      },
      wechat_mp: {
        title: ['阳台种番茄的第一个夏天：从三月播种到六月底的第一批红果'],
        short: '阳台种番茄的第一个夏天',
        summary: [
          '三月播种，六月底收到第一批红番茄：选种、授粉、浇水，朝南小阳台的完整记录。',
          DESC.long,
        ],
        tags: [['阳台种菜', '番茄', '城市园艺', '新手种菜']],
        cover: [0],
      },
      douyin: {
        title: ['朝南阳台种番茄，六月底红了第一批'],
        short: '小阳台种番茄的一百天',
        summary: [DESC.chat, DESC.long],
        tags: [['阳台种菜', '番茄', '种植日记', '小阳台改造', '自己种菜']],
        cover: [0],
      },
      wechat_channels: {
        title: ['朝南阳台种番茄的一百天', '从播种到第一批红果'],
        short: '阳台番茄收获记',
        summary: [DESC.long, DESC.chat],
        tags: [['阳台种菜', '番茄', '小阳台改造']],
        cover: [0],
      },
    },
  };
  /** The best the AI managed when it cannot get under the limit (a demo case). */
  const STILL = '从播种到第一批红果的阳台番茄全过程';

  const ANALYSIS = {
    summary:
      '视频记录了在朝南阳台种番茄的过程：三月播种、移盆、人工授粉，到六月底收获第一批红果，最后用自家番茄做了一罐番茄酱。',
    moments: [
      {
        t: '0:00',
        frame: 0,
        label: '第一批红果',
        desc: '阳台上成串转红的番茄。',
        why: '成串红果占满画面，一眼看得出是番茄丰收。',
      },
      {
        t: '0:07',
        frame: 3,
        label: '做成番茄酱',
        desc: '把番茄装进玻璃罐。',
        why: '玻璃罐和番茄同框，适合讲成品。',
      },
      {
        t: '0:14',
        frame: 5,
        label: '傍晚浇水后',
        desc: '傍晚的远景收尾。',
        why: '远景留白多，方便加标题字。',
      },
    ],
    titles: [
      '阳台也能种出满盆小番茄：从播种到收获全过程',
      '朝南阳台种番茄，第一批红果终于来了',
      '阳台番茄收获记',
    ],
    fitted: {
      wechat_channels: ['阳台种出满盆小番茄', '朝南阳台的第一批红果'],
      douyin: [],
    },
    descs: [DESC.long, DESC.jar],
  };
  /** 創作 of an article: what the AI drafts, adds at the end, and makes of one paragraph. */
  const DOC = {
    emptyTitle: '周末腌一坛泡菜',
    titles: ['第一次腌泡菜，照着做就行', '一坛泡菜，从洗坛子到开坛'],
    draft: [
      [
        'p',
        '周六早上去菜市场，挑了两根白萝卜、一把豇豆和几个嫩姜。卖菜的阿姨说，泡菜不用挑最好看的，要挑最新鲜的。',
      ],
      ['h2', '一、先把坛子洗干净'],
      ['p', '泡菜坛用开水烫一遍，倒扣晾干。这一步别偷懒，坛子里有一点油或生水，整坛都可能坏掉。'],
      ['h2', '二、盐水的比例'],
      ['p', '一升水配五十克盐，烧开放凉。花椒和姜片各放一小把，想吃辣就再加几根小米椒。'],
      ['h2', '三、等它慢慢变酸'],
      ['p', '盖好坛盖，坛沿加一圈水，放在阴凉的地方。夏天三天左右就能开坛，冬天要多等几天。'],
    ],
    article: [
      [
        'p',
        '三月中旬播种，第七天出芽，第二十天移进大盆。土用的是园艺店的营养土，混了三分之一的珍珠岩。',
      ],
      ['h2', '一、选种与育苗'],
      ['p', '选了矮生的小番茄品种，植株不高，阳台也放得下。育苗盒放在窗边，每天喷一次水。'],
      [
        'p',
        '五月第一次开花，我用棉签给每朵花授粉；第一批果子在六月底转红，那天早上我在阳台站了很久。',
      ],
      ['h2', '二、浇水与日照'],
      ['p', '阳台朝南，每天能晒到六个小时，浇水放在早上七点前，盛夏时傍晚再补一次。'],
    ],
    more: [
      ['p', '到了七月，叶子开始发黄。我把底部的老叶剪掉，十天追一次肥，新花又慢慢多了起来。'],
      ['p', '这个夏天一共收了四十多颗。数量不算多，但每一颗我都记得是哪天红的。'],
    ],
    polish:
      '五月初，第一朵花开了。我用棉签替每朵花授粉，等到六月底，第一批果子终于转红。那天早上，我在阳台站了很久。',
  };
  return {
    DOC,
    AIM,
    len,
    NAME,
    LIMIT,
    RATIO,
    PICTURES,
    fieldName,
    fieldsOf,
    WORKS,
    GEN,
    STILL,
    ANALYSIS,
  };
})();
